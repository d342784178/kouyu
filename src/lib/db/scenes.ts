/**
 * 场景数据获取模块
 * 用于服务端组件中获取场景数据
 *
 * 目录读取走 cachedCatalog（TTL 见 ./cache.ts）：数据更新后最多延迟一个 TTL 生效。
 * 这里保留各函数原有的「失败返回 null / 空数组」对外语义，但缓存只包裹会抛错的 load 函数，
 * 因此查询失败不会被当成结果缓存下来。
 */
import { sql as neonSql, isDynamicServerUsage } from './index'
import { cachedCatalog } from './cache'
import type { Scene } from '@/types'

// 数据库返回的原始场景数据类型
interface RawSceneData {
  id: string
  name: string
  category: string
  description: string
  difficulty: string
  duration: number
  tags: string | string[]
  created_at: string
  updated_at: string
}

async function loadSceneById(id: string): Promise<Scene | null> {
  const result = await neonSql`SELECT * FROM scenes WHERE id = ${id}`

  if (!result || result.length === 0) {
    return null
  }

  const sceneData = result[0] as RawSceneData

  let tags = sceneData.tags
  if (typeof tags === 'string') {
    tags = JSON.parse(tags)
  }

  return {
    id: sceneData.id,
    name: sceneData.name,
    category: sceneData.category,
    description: sceneData.description,
    difficulty: sceneData.difficulty,
    duration: sceneData.duration,
    tags: (tags as string[]) || [],
    createdAt: sceneData.created_at,
    updatedAt: sceneData.updated_at
  }
}

const cachedGetSceneById = cachedCatalog(['scene-by-id'], loadSceneById)

/**
 * 从数据库获取场景详情
 * @param id - 场景ID
 * @returns 场景数据或null
 */
export async function getSceneById(id: string): Promise<Scene | null> {
  try {
    return await cachedGetSceneById(id)
  } catch (error) {
    console.error(`[getSceneById] 获取场景 ${id} 失败:`, error)
    return null
  }
}

async function loadAllSceneIds(): Promise<string[]> {
  const result = await neonSql`SELECT id FROM scenes`
  return (result as { id: string }[]).map((row) => row.id)
}

const cachedGetAllSceneIds = cachedCatalog(['all-scene-ids'], loadAllSceneIds)

/**
 * 获取所有场景ID列表
 * 用于 generateStaticParams
 */
export async function getAllSceneIds(): Promise<string[]> {
  try {
    return await cachedGetAllSceneIds()
  } catch (error) {
    // Next 构建期的动态 bailout 不是数据库故障，只是控制流
    if (!isDynamicServerUsage(error)) {
      console.error('[getAllSceneIds] 获取场景ID列表失败:', error)
    }
    return []
  }
}

export interface SceneOverviewScene {
  id: string
  name: string
  description: string
  category: string
  difficulty: string
  tags: string[]
  topicId: string | null
  topicName: string | null
}

/**
 * 场景大纲页与 generateMetadata 共用的场景读取（单一真源）。
 * 一条 SQL 同时覆盖 SEO 元数据与大纲页的场景信息，避免同一请求查两遍；
 * 失败向上抛，由 error.tsx 呈现可重试失败态，不伪装成「场景不存在」。
 */
async function loadSceneOverviewScene(id: string): Promise<SceneOverviewScene | null> {
  const result = await neonSql`
    SELECT s.id, s.name, s.description, s.category, s.difficulty, s.tags,
           s.topic_id, t.name AS topic_name
    FROM scenes s
    LEFT JOIN topics t ON t.id = s.topic_id
    WHERE s.id = ${id}
  `

  if (!result || result.length === 0) {
    return null
  }

  const data = result[0] as {
    id: string
    name: string
    description: string
    category: string
    difficulty: string
    tags: string | string[]
    topic_id: string | null
    topic_name: string | null
  }

  let tags = data.tags
  if (typeof tags === 'string') {
    try {
      tags = JSON.parse(tags)
    } catch {
      tags = []
    }
  }

  return {
    id: data.id,
    name: data.name,
    description: data.description,
    category: data.category,
    difficulty: data.difficulty,
    tags: (tags as string[]) || [],
    topicId: data.topic_id,
    topicName: data.topic_name,
  }
}

/**
 * cachedCatalog 同时提供跨请求 TTL 缓存与同 key 在途去重，
 * 因此 generateMetadata 与页面组件并发调用时只打一次 SQL，无需再包 React.cache。
 */
export const getSceneOverviewScene = cachedCatalog(['scene-overview-scene'], loadSceneOverviewScene)

/** 场景基础信息（API 目录查询用，失败上抛） */
async function loadSceneBasicInfo(id: string) {
  const result = await neonSql`
    SELECT id, name, description, category, difficulty FROM scenes WHERE id = ${id}
  `
  return (result?.[0] as
    | { id: string; name: string; description: string; category: string; difficulty: string }
    | undefined) ?? null
}

export const getSceneBasicInfo = cachedCatalog(['scene-basic-info'], loadSceneBasicInfo)

/** 场景目录分页：count 与 rows 并行，纯目录读取进 cachedCatalog */
export interface ScenesPageData {
  data: {
    id: string
    name: string
    category: string
    description: string
    difficulty: string
    duration: number | null
    tags: string | string[] | null
    createdAt: string | null
    updatedAt: string | null
  }[]
  pagination: { page: number; pageSize: number; totalCount: number; totalPages: number; hasMore: boolean }
}

async function loadScenesPage(
  category: string | null,
  search: string | null,
  page: number,
  pageSize: number
): Promise<ScenesPageData> {
  const offset = (page - 1) * pageSize
  const searchPattern = search ? '%' + search + '%' : null

  const [countResult, rawScenes] = await Promise.all([
    category
      ? searchPattern
        ? neonSql`SELECT COUNT(*) as count FROM scenes WHERE category = ${category} AND (name ILIKE ${searchPattern} OR description ILIKE ${searchPattern} OR tags::text ILIKE ${searchPattern})`
        : neonSql`SELECT COUNT(*) as count FROM scenes WHERE category = ${category}`
      : searchPattern
        ? neonSql`SELECT COUNT(*) as count FROM scenes WHERE name ILIKE ${searchPattern} OR description ILIKE ${searchPattern} OR tags::text ILIKE ${searchPattern}`
        : neonSql`SELECT COUNT(*) as count FROM scenes`,
    category
      ? searchPattern
        ? neonSql`SELECT * FROM scenes WHERE category = ${category} AND (name ILIKE ${searchPattern} OR description ILIKE ${searchPattern} OR tags::text ILIKE ${searchPattern}) ORDER BY name LIMIT ${pageSize} OFFSET ${offset}`
        : neonSql`SELECT * FROM scenes WHERE category = ${category} ORDER BY name LIMIT ${pageSize} OFFSET ${offset}`
      : searchPattern
        ? neonSql`SELECT * FROM scenes WHERE name ILIKE ${searchPattern} OR description ILIKE ${searchPattern} OR tags::text ILIKE ${searchPattern} ORDER BY category, name LIMIT ${pageSize} OFFSET ${offset}`
        : neonSql`SELECT * FROM scenes ORDER BY category, name LIMIT ${pageSize} OFFSET ${offset}`,
  ])

  const totalCount = parseInt(String((countResult[0] as { count?: unknown } | undefined)?.count || '0'), 10)
  const data = (rawScenes as Record<string, unknown>[]).map((scene) => ({
    id: scene.id as string,
    name: scene.name as string,
    category: scene.category as string,
    description: scene.description as string,
    difficulty: scene.difficulty as string,
    duration: (scene.duration as number | null) ?? null,
    tags: (scene.tags as string | string[] | null) ?? null,
    createdAt: (scene.created_at as string | null) ?? null,
    updatedAt: (scene.updated_at as string | null) ?? null,
  }))
  const totalPages = Math.ceil(totalCount / pageSize)
  return { data, pagination: { page, pageSize, totalCount, totalPages, hasMore: page < totalPages } }
}

export const getScenesPage = cachedCatalog(['scenes-page'], loadScenesPage)
