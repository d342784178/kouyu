/**
 * 场景数据获取模块
 * 用于服务端组件中获取场景数据
 *
 * 目录读取走 cachedCatalog（TTL 见 ./cache.ts）：数据更新后最多延迟一个 TTL 生效。
 * 这里保留各函数原有的「失败返回 null / 空数组」对外语义，但缓存只包裹会抛错的 load 函数，
 * 因此查询失败不会被当成结果缓存下来。
 */
import { sql as neonSql } from './index'
import { cachedCatalog } from './cache'
import { cache } from 'react'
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
    console.error('[getAllSceneIds] 获取场景ID列表失败:', error)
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
 * cachedCatalog 负责跨请求 TTL 缓存；React.cache 负责同一次请求内的 in-flight 去重，
 * 使 generateMetadata 与页面组件并发调用时只打一次 SQL（unstable_cache 自身不合并并发请求）。
 */
export const getSceneOverviewScene = cache(
  cachedCatalog(['scene-overview-scene'], loadSceneOverviewScene)
)

/** 场景基础信息（API 目录查询用，失败上抛） */
async function loadSceneBasicInfo(id: string) {
  const result = await neonSql`
    SELECT id, name, description, category, difficulty FROM scenes WHERE id = ${id}
  `
  return (result?.[0] as
    | { id: string; name: string; description: string; category: string; difficulty: string }
    | undefined) ?? null
}

export const getSceneBasicInfo = cache(cachedCatalog(['scene-basic-info'], loadSceneBasicInfo))
