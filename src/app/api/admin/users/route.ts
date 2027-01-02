import { NextResponse, type NextRequest } from 'next/server'
import { requireAdmin, withAuth } from '@/lib/auth/api-guard'
import { getAdminUsers, parseDays, parsePage, parseSort } from '@/lib/admin/queries'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const VALID_STATUS = new Set(['all', 'active', 'banned'])

/** GET /api/admin/users?q=&status=&sort=&page=&days= — 用户用量列表 + ban 状态（仅管理员）。 */
export const GET = withAuth(async (request: NextRequest, user) => {
  requireAdmin(user)
  const params = request.nextUrl.searchParams
  const days = parseDays(params.get('days'))
  const page = parsePage(params.get('page'))
  const sort = parseSort(params.get('sort'))
  const status = params.get('status') || 'all'
  if (days === null || page === null || sort === null || !VALID_STATUS.has(status)) {
    return NextResponse.json({ error: '查询参数非法', code: 'INVALID_QUERY' }, { status: 400 })
  }
  const q = (params.get('q') || '').slice(0, 120)
  const data = await getAdminUsers({ q, status, sort, page, pageSize: 7, days })
  const response = NextResponse.json({ data })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
})
