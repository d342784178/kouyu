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

async function loadSceneMetadata(id: string): Promise<{
  title: string
  description: string
  category: string
  difficulty: string
  tags: string[]
} | null> {
  const result = await neonSql`
    SELECT name, description, category, difficulty, tags 
    FROM scenes 
    WHERE id = ${id}
  `

  if (!result || result.length === 0) {
    return null
  }

  const data = result[0] as {
    name: string
    description: string
    category: string
    difficulty: string
    tags: string | string[]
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
    title: data.name,
    description: data.description,
    category: data.category,
    difficulty: data.difficulty,
    tags: (tags as string[]) || []
  }
}

const cachedGetSceneMetadata = cachedCatalog(['scene-metadata'], loadSceneMetadata)

/**
 * 获取场景元数据（用于SEO）
 * @param id - 场景ID
 */
export async function getSceneMetadata(id: string): Promise<{
  title: string
  description: string
  category: string
  difficulty: string
  tags: string[]
} | null> {
  try {
    return await cachedGetSceneMetadata(id)
  } catch (error) {
    console.error(`[getSceneMetadata] 获取场景 ${id} 元数据失败:`, error)
    return null
  }
}
