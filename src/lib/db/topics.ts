/**
 * 主题目录数据访问（L0 数据层）。
 *
 * 单一真源：`/api/topics`、`/api/topics/[id]` 与 `app/topic/[topicId]/page.tsx` 共用这里，
 * 避免同一组 SQL 一份走 cachedCatalog、一份裸 no-store 而漂移（P-15）。
 * count 与 rows 并行，纯目录读取统一进 cachedCatalog，不承载用户进度。
 */
import { sql } from './index'
import { cachedCatalog } from './cache'

export interface TopicListItem {
  id: string
  name: string
  category: string
  level: string | null
  coverImage: string | null
  order: number
  sceneCount: number
}

export interface TopicsPageData {
  data: TopicListItem[]
  pagination: { page: number; pageSize: number; totalCount: number; hasMore: boolean }
}

async function loadTopicsPage(category: string | null, page: number, pageSize: number): Promise<TopicsPageData> {
  const offset = (page - 1) * pageSize
  const [rows, countRows] = await Promise.all([
    category
      ? sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id WHERE t.category = ${category} GROUP BY t.id ORDER BY t."order" LIMIT ${pageSize} OFFSET ${offset}`
      : sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id GROUP BY t.id ORDER BY t.category, t."order" LIMIT ${pageSize} OFFSET ${offset}`,
    category
      ? sql`SELECT count(*)::int AS n FROM topics WHERE category = ${category}`
      : sql`SELECT count(*)::int AS n FROM topics`,
  ])

  const data = (rows as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    category: r.category as string,
    level: (r.level as string | null) ?? null,
    coverImage: (r.cover_image as string | null) ?? null,
    order: Number(r.order || 0),
    sceneCount: Number(r.scene_count || 0),
  }))
  const totalCount = Number((countRows[0] as { n?: number } | undefined)?.n || 0)
  return { data, pagination: { page, pageSize, totalCount, hasMore: page * pageSize < totalCount } }
}

export const getTopicsPage = cachedCatalog(['topics-page'], loadTopicsPage)

export interface TopicDetailData {
  topic: {
    id: string
    name: string
    category: string
    level: string | null
    description: string | null
    coverImage: string | null
  }
  scenes: {
    id: string
    name: string
    description: string
    difficulty: string
    order: number
    subSceneCount: number
  }[]
  nextSceneId: string | null
}

async function loadTopicData(topicIdRaw: string): Promise<TopicDetailData | null> {
  let topicId = topicIdRaw
  try { topicId = decodeURIComponent(topicIdRaw) } catch { /* 已是明文 */ }

  const [topicRows, scenes, subCounts] = await Promise.all([
    sql`SELECT * FROM topics WHERE id = ${topicId}`,
    sql`SELECT id, name, description, difficulty, "order" FROM scenes WHERE topic_id = ${topicId} ORDER BY "order", name`,
    sql`SELECT s.id, count(ss.id)::int AS n FROM scenes s LEFT JOIN sub_scenes ss ON ss.scene_id = s.id WHERE s.topic_id = ${topicId} GROUP BY s.id`,
  ])
  if (!topicRows.length) return null

  const t = topicRows[0] as Record<string, unknown>
  const countMap: Record<string, number> = {}
  for (const r of subCounts as { id: string; n: number }[]) countMap[r.id] = Number(r.n || 0)

  const sceneList = (scenes as Record<string, unknown>[]).map((s) => ({
    id: s.id as string,
    name: s.name as string,
    description: s.description as string,
    difficulty: s.difficulty as string,
    order: Number(s.order || 0),
    subSceneCount: countMap[s.id as string] || 0,
  }))

  return {
    topic: {
      id: t.id as string,
      name: t.name as string,
      category: t.category as string,
      level: (t.level as string | null) ?? null,
      description: (t.description as string | null) ?? null,
      coverImage: (t.cover_image as string | null) ?? null,
    },
    scenes: sceneList,
    nextSceneId: sceneList[0]?.id ?? null,
  }
}

export const getTopicData = cachedCatalog(['topic-data'], loadTopicData)
