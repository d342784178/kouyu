import { redirect } from 'next/navigation'
import { hasLocale } from 'next-intl'
import { routing } from '@/i18n/routing'
import { getOptionalCurrentUser } from '@/lib/vocab/server/identity'
import { sanitizeNextPath } from '@/lib/auth/next-path'
import { googleAuthEnabled } from '@/lib/auth/server'
import LoginClient from './LoginClient'

export const dynamic = 'force-dynamic'

/**
 * 独立登录页（服务端壳）：/login、/login?next=<站内路径>。
 *
 * - 已登录再访问登录页：直接跳回 next 或首页，不再展示表单；
 * - next 只接受站内相对路径（防开放重定向）；
 * - Google 按钮是否展示由服务端环境变量决定（未配置就不暴露坏按钮）。
 */
export default async function LoginPage({
  params,
  searchParams,
}: {
  params: { locale: string }
  searchParams?: { next?: string | string[]; error?: string | string[] }
}) {
  if (!hasLocale(routing.locales, params.locale)) {
    redirect(`/${routing.defaultLocale}/login`)
  }

  const rawNext = Array.isArray(searchParams?.next) ? searchParams?.next[0] : searchParams?.next
  const next = sanitizeNextPath(rawNext, `/${params.locale}`)

  const user = await getOptionalCurrentUser()
  if (user) redirect(next)

  const rawError = Array.isArray(searchParams?.error) ? searchParams?.error[0] : searchParams?.error

  return (
    <LoginClient
      locale={params.locale}
      next={next}
      googleEnabled={googleAuthEnabled}
      initialErrorKey={rawError ? 'googleFailed' : null}
    />
  )
}
