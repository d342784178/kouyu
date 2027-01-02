import { NextResponse, type NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { parseQuotaValue, type QuotaDimension } from '@/lib/usage/quota'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DIMENSIONS: QuotaDimension[] = ['llmTokens', 'ttsChars', 'asrSeconds']
const COLUMN_BY_DIMENSION = {
  llmTokens: 'quotaLlmTokens',
  ttsChars: 'quotaTtsChars',
  asrSeconds: 'quotaAsrSeconds',
} as const

interface QuotaBody {
  llmTokens?: unknown
  ttsChars?: unknown
  asrSeconds?: unknown
}

/**
 * PATCH /api/admin/users/[id]/quota — 设置三维月度额度（仅管理员）。
 * body 只传需要更新的维度；每个值 0–1000000 整数或 null（不限）。
 */
export const PATCH = withAuth<{ params: { id: string } }>(async (request, currentUser, context) => {
  requireAdmin(currentUser)
  const targetId = context?.params?.id
  if (!targetId) {
    return NextResponse.json({ error: '缺少用户 id', code: 'INVALID_USER_ID' }, { status: 400 })
  }
  let body: QuotaBody
  try {
    body = (await request.json()) as QuotaBody
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON', code: 'INVALID_BODY' }, { status: 400 })
  }
  const update: Partial<Record<(typeof COLUMN_BY_DIMENSION)[QuotaDimension], number | null>> = {}
  for (const dimension of DIMENSIONS) {
    if (!(dimension in body)) continue
    const parsed = parseQuotaValue(body[dimension] as number | null | undefined | string)
    if (parsed === 'invalid') {
      return NextResponse.json({ error: `${dimension} 须为 0–1000000 的整数或 null`, code: 'INVALID_QUOTA' }, { status: 400 })
    }
    update[COLUMN_BY_DIMENSION[dimension]] = parsed
  }
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: '至少提供一个额度维度', code: 'INVALID_BODY' }, { status: 400 })
  }
  const [updated] = await db
    .update(users)
    .set({ ...update, updatedAt: new Date() })
    .where(eq(users.id, targetId))
    .returning({
      id: users.id,
      quotaLlmTokens: users.quotaLlmTokens,
      quotaTtsChars: users.quotaTtsChars,
      quotaAsrSeconds: users.quotaAsrSeconds,
    })
  if (!updated) {
    return NextResponse.json({ error: '用户不存在', code: 'USER_NOT_FOUND' }, { status: 404 })
  }
  const response = NextResponse.json({ data: updated })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
