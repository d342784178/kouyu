import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import { neon } from '@neondatabase/serverless'
import TopicDetailClient from './TopicDetailClient'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: { topicId: string } }): Promise<Metadata> {
  return { title: '主题详情 - 场景学习' }
}

/** 直接查 DB，避免 SSR 内部 HTTP fetch 的 URL 双重编码问题 */
async function getTopicData(topicIdRaw: string) {
  let topicId = topicIdRaw
  try { topicId = decodeURIComponent(topicIdRaw) } catch { /* 已是明文 */ }
  try {
    const sql = neon(process.env.DATABASE_URL || '')
    const topicRows = await sql`SELECT * FROM topics WHERE id = ${topicId}`
    if (!topicRows.length) return null
    const t = topicRows[0]
    const scenes = await sql`SELECT id, name, description, difficulty, "order" FROM scenes WHERE topic_id = ${topicId} ORDER BY "order", name`
    const subCounts = await sql`SELECT s.id, count(ss.id)::int AS n FROM scenes s LEFT JOIN sub_scenes ss ON ss.scene_id = s.id WHERE s.topic_id = ${topicId} GROUP BY s.id`
    const countMap: Record<string, number> = {}
    subCounts.forEach((r: any) => { countMap[r.id] = r.n })
    return {
      topic: { id: t.id, name: t.name, category: t.category, level: t.level, description: t.description },
      breadcrumb: [{ name: t.category }, { name: t.name }],
      scenes: scenes.map((s: any) => ({ id: s.id, name: s.name, description: s.description, difficulty: s.difficulty, order: s.order, subSceneCount: countMap[s.id] || 0 })),
      nextSceneId: scenes[0]?.id || null,
    }
  } catch (error) {
    console.error('[getTopicData] 失败:', error)
    return null
  }
}

export default async function TopicPage({ params }: { params: { topicId: string } }) {
  const data = await getTopicData(params.topicId)
  if (!data) notFound()
  return <TopicDetailClient data={data} topicId={params.topicId} />
}