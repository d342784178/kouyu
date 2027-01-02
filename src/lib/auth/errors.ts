import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

/**
 * 未登录/会话失效的统一错误类型（L0）。
 *
 * 单独放在这里而不是 identity.ts：单测对 `@/lib/vocab/server/identity` 做
 * `vi.mock` 时只 mock `getCurrentUser`，若类定义在同一模块里，`instanceof` 会拿到
 * undefined 导致 TypeError。错误类独立成模块，identity 与 api-guard 共用同一份。
 */
export class UnauthorizedError extends Error {
  readonly code = 'UNAUTHORIZED'
  constructor(message = 'Unauthorized') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

/**
 * 已登录但被管理员禁用（Better Auth admin 插件 banned=true）。
 * 与 UnauthorizedError 分开放：单测对 identity.ts 做 vi.mock 时只 mock getCurrentUser，
 * 独立模块保证 instanceof 判断稳定。
 */
export class DisabledUserError extends Error {
  readonly code = 'USER_DISABLED'
  constructor(message = 'User disabled') {
    super(message)
    this.name = 'DisabledUserError'
  }
}

export class AdminForbiddenError extends Error {
  readonly code = 'ADMIN_FORBIDDEN'
  constructor(message = 'Admin required') {
    super(message)
    this.name = 'AdminForbiddenError'
  }
}

/**
 * 统一 401 响应：`code` 稳定（`UNAUTHORIZED`）供调用方分支，`error` 按请求 locale 本地化；
 * 缓存头 `private, no-store`（个人数据响应不得被 CDN 缓存）。
 */
export async function unauthorizedResponse(request: NextRequest): Promise<NextResponse> {
  const { locale } = resolveRequestLocale(request)
  const t = await getServerT(locale, 'server')
  const response = NextResponse.json(
    { error: t('api.auth.unauthorized'), code: 'UNAUTHORIZED' },
    { status: 401 },
  )
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

/** 禁用用户的统一 403 响应；管理后台为纯中文，不接多语言目录。 */
export function disabledUserResponse(): NextResponse {
  const response = NextResponse.json(
    { error: '账号已被禁用', code: 'USER_DISABLED' },
    { status: 403 },
  )
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

/** 非管理员访问后台接口的统一 403 响应。 */
export function adminForbiddenResponse(): NextResponse {
  const response = NextResponse.json(
    { error: '需要管理员权限', code: 'ADMIN_FORBIDDEN' },
    { status: 403 },
  )
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
