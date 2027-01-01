import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import { getTopicData } from '@/lib/db/topics'
import TopicDetailClient from './TopicDetailClient'

export async function generateMetadata({ params }: { params: { topicId: string } }): Promise<Metadata> {
  return { title: '主题详情 - 场景学习' }
}

/** 与 `/api/topics/[id]` 共用 L0 `getTopicData`；失败上抛，不把故障缓存成「主题不存在」。 */
export default async function TopicPage({ params }: { params: { topicId: string } }) {
  const data = await getTopicData(params.topicId)
  if (!data) notFound()
  return <TopicDetailClient data={data} topicId={params.topicId} />
}
