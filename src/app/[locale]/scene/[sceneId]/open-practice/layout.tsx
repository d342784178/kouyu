import type { ReactNode } from 'react'
import { requireLoginOrRedirect } from '@/lib/auth/require-login'

/**
 * 开放对话（准备态 / 角色选择 / 通话）登录闸门（server layout）。
 * 覆盖 open-practice 下全部子路由；回跳目标落到 open-practice，其页面会自动进入角色选择。
 */
export default async function OpenPracticeLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { locale: string; sceneId: string }
}) {
  await requireLoginOrRedirect(
    params.locale,
    `/${params.locale}/scene/${params.sceneId}/open-practice`,
  )
  return children
}
