import { NextResponse, type NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { parseMonthlyQuota } from '@/lib/usage/quota'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH /api/admin/users/[id]/quota { monthlyQuota: number | null }
 * 设置用户自然月付费调用额度；null=不限额，0=禁止付费能力。仅管理员。
 */
export const PATCH = withAuth<{ params: { id: string } }>(async (request, currentUser, context) => {
  requireAdmin(currentUser)
  const targetId = context?.params?.id
  if (!targetId) {
    return NextResponse.json({ error: '缺少用户 id', code: 'INVALID_USER_ID' }, { status: 400 })
  }
  let body: { monthlyQuota?: unknown }
  try {
    body = (await request.json()) as { monthlyQuota?: unknown }
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON', code: 'INVALID_BODY' }, { status: 400 })
  }
  const quota = parseMonthlyQuota(body.monthlyQuota)
  if (quota === 'invalid') {
    return NextResponse.json({ error: '额度须为 0–1000000 的整数或 null', code: 'INVALID_QUOTA' }, { status: 400 })
  }
  const [updated] = await db
    .update(users)
    .set({ monthlyQuota: quota, updatedAt: new Date() })
    .where(eq(users.id, targetId))
    .returning({ id: users.id, monthlyQuota: users.monthlyQuota })
  if (!updated) {
    return NextResponse.json({ error: '用户不存在', code: 'USER_NOT_FOUND' }, { status: 404 })
  }
  const response = NextResponse.json({ data: updated })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
