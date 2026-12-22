import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import { sql } from '@/lib/db'
import { cachedCatalog } from '@/lib/db/cache'
import TopicDetailClient from './TopicDetailClient'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: { topicId: string } }): Promise<Metadata> {
  return { title: '主题详情 - 场景学习' }
}

/**
 * 直接查 DB，避免 SSR 内部 HTTP fetch 的 URL 双重编码问题。
 * 目录数据走 cachedCatalog（TTL 默认 60s）：数据更新后最多延迟一个 TTL 生效。
 * 查询失败直接上抛，不把故障缓存成"主题不存在"。
 */
async function loadTopicData(topicIdRaw: string) {
  let topicId = topicIdRaw
  try { topicId = decodeURIComponent(topicIdRaw) } catch { /* 已是明文 */ }
  const topicRows = await sql`SELECT * FROM topics WHERE id = ${topicId}`
  if (!topicRows.length) return null
  const t = topicRows[0]
  const scenes = await sql`SELECT id, name, description, difficulty, "order" FROM scenes WHERE topic_id = ${topicId} ORDER BY "order", name`
  const subCounts = await sql`SELECT s.id, count(ss.id)::int AS n FROM scenes s LEFT JOIN sub_scenes ss ON ss.scene_id = s.id WHERE s.topic_id = ${topicId} GROUP BY s.id`
  const countMap: Record<string, number> = {}
  subCounts.forEach((r: any) => { countMap[r.id] = r.n })
  return {
    // cover_image 一并下发：封面的解析规则在 lib/scene-learning/topic-cover.ts，服务端只负责取数。
    topic: { id: t.id, name: t.name, category: t.category, level: t.level, description: t.description, coverImage: (t.cover_image as string | null) ?? null },
    scenes: scenes.map((s: any) => ({ id: s.id, name: s.name, description: s.description, difficulty: s.difficulty, order: s.order, subSceneCount: countMap[s.id] || 0 })),
    nextSceneId: scenes[0]?.id || null,
  }
}

const getTopicData = cachedCatalog(['topic-data'], loadTopicData)

export default async function TopicPage({ params }: { params: { topicId: string } }) {
  const data = await getTopicData(params.topicId)
  if (!data) notFound()
  return <TopicDetailClient data={data} topicId={params.topicId} />
}