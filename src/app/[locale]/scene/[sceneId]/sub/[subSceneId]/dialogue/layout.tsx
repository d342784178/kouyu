import type { ReactNode } from 'react'
import { requireLoginOrRedirect } from '@/lib/auth/require-login'

/** AI 对话/复盘页登录闸门（server layout）：游客直接输入 URL 也无法绕过 */
export default async function DialogueLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { locale: string; sceneId: string; subSceneId: string }
}) {
  await requireLoginOrRedirect(
    params.locale,
    `/${params.locale}/scene/${params.sceneId}/sub/${params.subSceneId}/dialogue`,
  )
  return children
}
