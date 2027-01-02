'use client'

import { getClientLocale } from '@/lib/i18n/client-locale'
import { emitQuotaExceeded } from '@/lib/usage/quota-notice'
import type { QuotaDimension } from '@/lib/usage/dimensions'
import { loginPath, sanitizeNextPath } from './next-path'

/**
 * 客户端 401 兜底（L0 浏览器纯工具，仅用于会话过期/被撤销的低频边界）。
 *
 * 正常路径由服务端学习路由 layout 闸门拦截；这里只处理「页面已打开、会话失效后
 * 个人数据接口返回 401」的情况：带上当前路径跳登录页，登录后回原位置。
 * 登录 URL 与 next 校验复用 next-path 的单一真源，不在此处重新拼字符串。
 */
export function isUnauthorizedResponse(response: Response): boolean {
  return response.status === 401
}

/** 0014：额度用尽（403）。仅判断状态码；具体维度由 readQuotaError 解析。 */
export function isQuotaExceededResponse(response: Response): boolean {
  return response.status === 403
}

export type { QuotaDimension }

/**
 * 解析 403 响应里的 `{ code: 'QUOTA_EXCEEDED', details: { dimension } }`。
 * 非额度 403（如 USER_DISABLED / ADMIN_FORBIDDEN）返回 null，调用方不应提示额度。
 * 用 clone 读取，避免消费原 response——调用方后续仍可 `res.json()` 走既有失败分支。
 */
export async function readQuotaError(response: Response): Promise<QuotaDimension | null> {
  if (!isQuotaExceededResponse(response)) return null
  try {
    const reader = typeof response.clone === 'function' ? response.clone() : response
    const body = (await reader.json()) as { code?: unknown; details?: { dimension?: unknown } }
    if (body?.code !== 'QUOTA_EXCEEDED') return null
    const dim = body.details?.dimension
    return dim === 'llmTokens' || dim === 'ttsChars' || dim === 'asrSeconds' ? dim : 'llmTokens'
  } catch {
    return null
  }
}

export function redirectToLogin(nextPath?: string): void {
  if (typeof window === 'undefined') return
  const locale = getClientLocale()
  const rawNext = nextPath ?? `${window.location.pathname}${window.location.search}`
  const next = sanitizeNextPath(rawNext, `/${locale}`)
  window.location.assign(loginPath(locale, next))
}

/**
 * 统一的 403 额度分支：读 body、发提示事件、返回是否已处理。
 * 调用方在 `!res.ok` 分支第一行调用；true 表示已弹出额度提示，可提前 return。
 */
export async function handleQuotaResponse(response: Response): Promise<boolean> {
  const dimension = await readQuotaError(response)
  if (!dimension) return false
  emitQuotaExceeded(dimension)
  return true
}
