import { getHomeData } from '@/lib/db/home'
import { setRequestLocale } from 'next-intl/server'
import type { AppLocale } from '@/i18n/locales'
import HomeClient from './HomeClient'

export const dynamic = 'force-dynamic'

/**
 * 首页（Server Component）：目录数据随 SSR 首屏直达。
 *
 * 旧实现是客户端挂载后先拉 `/api/scenes?pageSize=20`，再并发打 20 个
 * `/api/scenes/[id]/sub-scenes` 找 hero，首屏被 21 个 HTTP 往返拖慢；
 * 现在由 L0 一条带 sub_scene_count 的 SQL 选 hero，客户端只做展示与本机日期。
 */
export default async function Home({ params }: { params: { locale: AppLocale } }) {
  setRequestLocale(params.locale)
  const data = await getHomeData(params.locale)
  return <HomeClient data={data} />
}
