import { redirect } from 'next/navigation'
import { getOptionalCurrentUser } from '@/lib/vocab/server/identity'
import { loginPath } from './next-path'

/**
 * 学习路由的登录闸门（服务端策略，仅服务端）。
 *
 * 产品口径：未登录可浏览目录/大纲/示范对话，只有「开始学习」进入学习路由时才要求登录。
 * 闸门放在学习路由的 server layout 里（页面多数字为 'use client'，不能顶层 await 会话），
 * 所有入口共用一个 helper，避免每个按钮/页面各写一份判断（P-15）。
 */
export async function requireLoginOrRedirect(locale: string, next: string): Promise<void> {
  const user = await getOptionalCurrentUser()
  if (!user) redirect(loginPath(locale, next))
}
