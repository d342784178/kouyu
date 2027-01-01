import type { ReactNode } from 'react'
import { requireLoginOrRedirect } from '@/lib/auth/require-login'

/** 练习题页登录闸门（server layout）：游客直接输入 URL 也无法绕过 */
export default async function TrainLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { locale: string; sceneId: string; subSceneId: string }
}) {
  await requireLoginOrRedirect(
    params.locale,
    `/${params.locale}/scene/${params.sceneId}/sub/${params.subSceneId}/train`,
  )
  return children
}
