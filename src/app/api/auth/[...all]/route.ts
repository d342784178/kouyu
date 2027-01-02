import { toNextJsHandler } from 'better-auth/next-js'
import { NextResponse, type NextRequest } from 'next/server'
import { auth } from '@/lib/auth/server'

export const dynamic = 'force-dynamic'

const { GET: authGet, POST: authPost } = toNextJsHandler(auth)

/**
 * Better Auth 认证端点（/api/auth/*）：邮箱 OTP、Google OAuth 回调、会话查询/登出等。
 *
 * 0012 启用了 admin 插件，它默认会挂载 15 个 /admin/* HTTP 端点（set-role、impersonate-user、
 * create-user、remove-user 等）。本后台只需要复用插件的 ban/unban 与角色字段，
 * 因此在这里统一阻断外部对 /api/auth/admin/* 的调用；ban/unban 只允许服务端经
 * auth.api.banUser / unbanUser（带请求 headers）调用，避免扩大攻击面（B3）。
 */
function blockAdminPluginHttp(request: NextRequest): NextResponse | null {
  if (!request.nextUrl.pathname.includes('/api/auth/admin/')) return null
  const response = NextResponse.json(
    { error: '该端点不允许直接访问', code: 'ADMIN_FORBIDDEN' },
    { status: 403 },
  )
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export async function GET(request: NextRequest) {
  const blocked = blockAdminPluginHttp(request)
  if (blocked) return blocked
  return authGet(request)
}

export async function POST(request: NextRequest) {
  const blocked = blockAdminPluginHttp(request)
  if (blocked) return blocked
  return authPost(request)
}
