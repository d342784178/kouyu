import { NextResponse, type NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { createGrant, type GrantCapability, type GrantResult } from '@/lib/usage/grants'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface GrantBody {
  capability?: unknown
  amount?: unknown
  expiresAtDays?: unknown
  reason?: unknown
}

/**
 * POST /api/admin/users/[id]/grants — 发放临时额度（仅管理员）。
 * body { capability: 'llm'|'tts'|'asr', amount: 正整数, expiresAtDays?: 1-365|null, reason? }
 */
export const POST = withAuth<{ params: { id: string } }>(async (request, currentUser, context) => {
  requireAdmin(currentUser)
  const targetId = context?.params?.id
  if (!targetId) {
    return NextResponse.json({ error: '缺少用户 id', code: 'INVALID_USER_ID' }, { status: 400 })
  }
  let body: GrantBody
  try {
    body = (await request.json()) as GrantBody
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON', code: 'INVALID_BODY' }, { status: 400 })
  }
  // 目标用户存在性校验：避免 FK 违例冒成 500（评审 MEDIUM）
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, targetId)).limit(1)
  if (!target) {
    return NextResponse.json({ error: '用户不存在', code: 'USER_NOT_FOUND' }, { status: 404 })
  }
  const capability = body.capability as GrantCapability
  const amount = body.amount
  const expiresAtDays =
    body.expiresAtDays === null || body.expiresAtDays === undefined || body.expiresAtDays === ''
      ? null
      : Number(body.expiresAtDays)
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : null

  const result = await createGrant({
    userId: targetId,
    capability,
    amount: typeof amount === 'number' ? amount : Number.NaN,
    expiresAtDays,
    reason,
    createdBy: currentUser.id,
  })
  if (!result.ok) {
    const errorCode = result.error ?? 'INVALID_AMOUNT'
    const messages: Record<NonNullable<GrantResult['error']>, string> = {
      INVALID_CAPABILITY: 'capability 须为 llm / tts / asr',
      INVALID_AMOUNT: 'amount 须为 1–1000000 的整数',
      INVALID_EXPIRY: 'expiresAtDays 须为 1–365 的整数或 null',
    }
    return NextResponse.json({ error: messages[errorCode], code: errorCode }, { status: 400 })
  }
  const response = NextResponse.json({ data: { grantId: result.grantId } }, { status: 201 })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
