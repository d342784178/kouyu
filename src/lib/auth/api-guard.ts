import type { NextRequest } from 'next/server'
import { withUsageUser } from '@/lib/usage/context'
import {
  QuotaCheckUnavailableError,
  QuotaExceededError,
  dimensionsOf,
  grantsCapacityForDimension,
  monthlyLimit,
  monthUsed,
  type QuotaDimension,
  type QuotaExceededDetail,
} from '@/lib/usage/quota'
import { getCurrentUser, type CurrentUser } from '@/lib/vocab/server/identity'
import {
  AdminForbiddenError,
  DisabledUserError,
  UnauthorizedError,
  adminForbiddenResponse,
  disabledUserResponse,
  quotaCheckUnavailableResponse,
  quotaExceededResponse,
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
 * 再做额度检查（0014 三维），最后执行 handler；handler 内的非鉴权异常原样上抛。
 */
export function withAuth<C = unknown>(
  handler: (request: NextRequest, user: CurrentUser, context: C) => Promise<Response> | Response,
): (request: NextRequest, context: C) => Promise<Response> {
  return async (request, context) => {
    try {
      const user = await getCurrentUser()
      // 额度检查在 withAuth 统一执行：只拦付费路由，非付费的目录/查词/个人数据不受影响。
      // 管理员不受额度限制，避免管理员自己被锁死在后台之外。
      if (user.role !== 'admin') {
        const dims = dimensionsOf(request.nextUrl.pathname)
        if (dims && dims.length > 0) {
          const exceeded = await checkQuotaDimensions(user, dims)
          if (exceeded) throw new QuotaExceededError(exceeded)
        }
      }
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
      if (error instanceof QuotaExceededError) {
        return quotaExceededResponse(error.detail)
      }
      if (error instanceof QuotaCheckUnavailableError) {
        return quotaCheckUnavailableResponse()
      }
      throw error
    }
  }
}

/**
 * 0014 三行语义（v2 方案 §3）：
 *   limit === null → 该维度通过，跳过全部额度查询（null = 不限，grants 无意义）
 *   limit !== null → 判 used >= limit + grantsCapacity（Σamount 总容量，不是 Σremaining）
 * 全部涉及维度均未超额才放行（混合路由如 open-test/chat 涉及 llm + tts）。
 * 返回第一个超额的明细；全部通过返回 null。
 */
async function checkQuotaDimensions(
  user: CurrentUser,
  dims: readonly QuotaDimension[],
): Promise<QuotaExceededDetail | null> {
  for (const dimension of dims) {
    const limit = monthlyLimit(user, dimension)
    if (limit === null) continue
    const [used, grants] = await Promise.all([
      monthUsed(user.id, dimension),
      grantsCapacityForDimension(user.id, dimension),
    ])
    if (used >= limit + grants) return { dimension, used, limit, grants }
  }
  return null
}

/**
 * 管理后台接口的角色校验：在 withAuth 之后调用，非 admin 抛 AdminForbiddenError，
 * 由 withAuth 统一转成 403 `ADMIN_FORBIDDEN` + `private, no-store`。
 * 所有 API 路由入口仍统一走 withAuth（auth-contract 静态守卫要求），不另造第二套包装器。
 */
export function requireAdmin(user: CurrentUser): void {
  if (user.role !== 'admin') throw new AdminForbiddenError()
}
