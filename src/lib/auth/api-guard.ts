import type { NextRequest } from 'next/server'
import { withUsageUser } from '@/lib/usage/context'
import { getCurrentUser, type CurrentUser } from '@/lib/vocab/server/identity'
import {
  AdminForbiddenError,
  DisabledUserError,
  UnauthorizedError,
  adminForbiddenResponse,
  disabledUserResponse,
  unauthorizedResponse,
} from './errors'

/**
 * 个人数据 API 的统一鉴权包装（P-10 / P-15）。
 *
 * 为什么做成包装器而不是每个路由自己 try/catch：
 *   - 8 个路由各写一遍 401 映射就是 8 份同构错误处理，改措辞/状态码要改 8 处；
 *   - 认证、错误码归一、缓存头属于路由入口职责，业务实现仍留在 handler 里只读 `user`。
 *
 * 处理顺序：先取当前用户（未登录 → 401 `UNAUTHORIZED`，被禁用 → 403 `USER_DISABLED`），
 * 再执行 handler；handler 内的非鉴权异常原样上抛（不把真实故障伪装成 401）。
 */
export function withAuth<C = unknown>(
  handler: (request: NextRequest, user: CurrentUser, context: C) => Promise<Response> | Response,
): (request: NextRequest, context: C) => Promise<Response> {
  return async (request, context) => {
    try {
      const user = await getCurrentUser()
      return await withUsageUser(user.id, () => handler(request, user, context))
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return unauthorizedResponse(request)
      }
      if (error instanceof DisabledUserError) {
        return disabledUserResponse()
      }
      if (error instanceof AdminForbiddenError) {
        return adminForbiddenResponse()
      }
      throw error
    }
  }
}

/**
 * 管理后台接口的角色校验：在 withAuth 之后调用，非 admin 抛 AdminForbiddenError，
 * 由 withAuth 统一转成 403 `ADMIN_FORBIDDEN` + `private, no-store`。
 * 所有 API 路由入口仍统一走 withAuth（auth-contract 静态守卫要求），不另造第二套包装器。
 */
export function requireAdmin(user: CurrentUser): void {
  if (user.role !== 'admin') throw new AdminForbiddenError()
}
