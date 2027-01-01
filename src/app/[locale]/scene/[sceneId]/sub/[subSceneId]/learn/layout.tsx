import type { ReactNode } from 'react'
import { requireLoginOrRedirect } from '@/lib/auth/require-login'

/**
 * 逐句精学页登录闸门（server layout）。
 * 页面本身是客户端组件；闸门放在 layout 里，游客直接输入 URL 也无法绕过。
 */
export default async function LearnLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { locale: string; sceneId: string; subSceneId: string }
}) {
  await requireLoginOrRedirect(
    params.locale,
    `/${params.locale}/scene/${params.sceneId}/sub/${params.subSceneId}/learn`,
  )
  return children
}
