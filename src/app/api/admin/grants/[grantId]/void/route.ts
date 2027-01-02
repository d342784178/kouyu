import { headers } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { voidGrant } from '@/lib/usage/grants'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /api/admin/grants/[grantId]/void — 作废未用完的临时额度（仅管理员）。 */
export const POST = withAuth<{ params: { grantId: string } }>(async (request, currentUser, context) => {
  requireAdmin(currentUser)
  const grantId = context?.params?.grantId
  if (!grantId) {
    return NextResponse.json({ error: '缺少 grantId', code: 'INVALID_GRANT_ID' }, { status: 400 })
  }
  const voided = await voidGrant(grantId, currentUser.id)
  if (voided === null) {
    return NextResponse.json({ error: '发放记录不存在或已作废', code: 'GRANT_NOT_VOIDABLE' }, { status: 404 })
  }
  const response = NextResponse.json({ data: { grantId, voidedRemaining: voided } })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
