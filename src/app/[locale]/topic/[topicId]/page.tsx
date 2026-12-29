import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import { getTopicData } from '@/lib/db/topics'
import TopicDetailClient from './TopicDetailClient'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import type { AppLocale } from '@/i18n/locales'

export async function generateMetadata({ params }: { params: { locale: AppLocale; topicId: string } }): Promise<Metadata> {
  const t = await getTranslations({ locale: params.locale, namespace: 'meta' })
  return { title: t('topicDetailTitle') }
}

/** 与 `/api/topics/[id]` 共用 L0 `getTopicData`；失败上抛，不把故障缓存成「主题不存在」。 */
export default async function TopicPage({ params }: { params: { locale: AppLocale; topicId: string } }) {
  setRequestLocale(params.locale)
  const data = await getTopicData(params.locale, params.topicId)
  if (!data) notFound()
  return <TopicDetailClient data={data} topicId={params.topicId} />
}
