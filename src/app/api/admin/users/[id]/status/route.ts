import { headers } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { auth } from '@/lib/auth/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface StatusBody {
  banned?: unknown
  banReason?: unknown
}

/**
 * PATCH /api/admin/users/[id]/status { banned, banReason? } — 禁用/恢复用户（仅管理员）。
 *
 * 复用 Better Auth admin 插件的 banUser / unbanUser：ban 会清除全部会话并阻止再登录；
 * 带 headers 调用以触发插件的权限中间件，且外部 /api/auth/admin/* 已被阻断。
 */
export const PATCH = withAuth<{ params: { id: string } }>(async (request, currentUser, context) => {
  requireAdmin(currentUser)
  const targetId = context?.params?.id
  if (!targetId) {
    return NextResponse.json({ error: '缺少用户 id', code: 'INVALID_USER_ID' }, { status: 400 })
  }
  let body: StatusBody
  try {
    body = (await request.json()) as StatusBody
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON', code: 'INVALID_BODY' }, { status: 400 })
  }
  if (typeof body.banned !== 'boolean') {
    return NextResponse.json({ error: 'banned 必须是布尔值', code: 'INVALID_BODY' }, { status: 400 })
  }
  const banReason = typeof body.banReason === 'string' ? body.banReason.slice(0, 200) : undefined

  const [target] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, targetId)).limit(1)
  if (!target) {
    return NextResponse.json({ error: '用户不存在', code: 'USER_NOT_FOUND' }, { status: 404 })
  }
  if (targetId === currentUser.id) {
    return NextResponse.json({ error: '不能禁用自己', code: 'CANNOT_BAN_SELF' }, { status: 400 })
  }

  const reqHeaders = await headers()

  if (body.banned) {
    // 不能禁用最后一个管理员：单条 UPDATE 条件计数，避免两步检查的竞态。
    if (target.role === 'admin') {
      const [admins] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(eq(users.role, 'admin'))
      if (Number(admins?.count ?? 0) <= 1) {
        return NextResponse.json({ error: '不能禁用最后一个管理员', code: 'LAST_ADMIN' }, { status: 400 })
      }
    }
    await auth.api.banUser({ body: { userId: targetId, banReason: banReason || '管理员禁用' }, headers: reqHeaders })
  } else {
    await auth.api.unbanUser({ body: { userId: targetId }, headers: reqHeaders })
  }

  const response = NextResponse.json({ data: { id: targetId, banned: body.banned, banReason: banReason || null } })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
