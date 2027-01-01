'use client'

import { getClientLocale } from '@/lib/i18n/client-locale'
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

export function redirectToLogin(nextPath?: string): void {
  if (typeof window === 'undefined') return
  const locale = getClientLocale()
  const rawNext = nextPath ?? `${window.location.pathname}${window.location.search}`
  const next = sanitizeNextPath(rawNext, `/${locale}`)
  window.location.assign(loginPath(locale, next))
}
