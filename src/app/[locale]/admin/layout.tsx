import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { requireLoginOrRedirect } from '@/lib/auth/require-login'
import { getOptionalCurrentUser } from '@/lib/vocab/server/identity'

/**
 * 管理后台闸门（server layout）。
 * 游客跳登录；已登录但非 admin 不暴露后台存在（notFound）。
 * API 侧另有 withAdmin 独立校验，不能只靠这里挡。
 */
export default async function AdminLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { locale: string }
}) {
  await requireLoginOrRedirect(params.locale, `/${params.locale}/admin`)
  const user = await getOptionalCurrentUser()
  if (!user || user.role !== 'admin') notFound()
  return children
}
