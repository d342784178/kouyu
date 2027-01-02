import { NextResponse, type NextRequest } from 'next/server'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { getAdminOverview, parseDays } from '@/lib/admin/queries'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /api/admin/overview?days=30 — 近 N 天付费能力总览（仅管理员）。 */
export const GET = withAuth(async (request: NextRequest, user) => {
  requireAdmin(user)
  const days = parseDays(request.nextUrl.searchParams.get('days'))
  if (days === null) {
    return NextResponse.json({ error: 'days 必须是 1-365 的整数', code: 'INVALID_DAYS' }, { status: 400 })
  }
  const data = await getAdminOverview(days)
  const response = NextResponse.json({ data })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
