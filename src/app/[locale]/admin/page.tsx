import { setRequestLocale } from 'next-intl/server'
import { isAppLocale } from '@/i18n/locales'
import { notFound } from 'next/navigation'
import PageShell from '@/components/ui/PageShell'
import { getAdminOverview, getAdminUsers } from '@/lib/admin/queries'
import AdminClient from './AdminClient'

export const dynamic = 'force-dynamic'

/** 付费用量管理后台首屏（服务端取数，客户端仅做筛选/翻页/禁用刷新）。 */
export default async function AdminPage({ params }: { params: { locale: string } }) {
  if (!isAppLocale(params.locale)) notFound()
  setRequestLocale(params.locale)

  const [overview, userList] = await Promise.all([
    getAdminOverview(30),
    getAdminUsers({ sort: 'calls', page: 1, pageSize: 7, days: 30 }),
  ])

  return (
    <PageShell wide>
      <AdminClient initialOverview={overview} initialUsers={userList} />
    </PageShell>
  )
}
