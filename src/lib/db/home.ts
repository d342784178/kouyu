/**
 * 首页取数（L0 数据层）。
 *
 * 第一性原理：首页只需要回答「现在该学什么」，没必要为了找第一个有环节的场景
 * 在客户端并发打 20 个 `/api/scenes/[id]/sub-scenes`（每个还要查一次按用户的进度）。
 * 这里用一条带 `sub_scene_count` 的目录 SQL 选出 hero，再只查这一个 hero 的环节：
 * 2 次 SQL 取代 21 个 HTTP 请求，并且随 SSR 首屏直达，不再有「挂载→effect→瀑布」。
 *
 * 缓存口径与 src/lib/db/cache.ts 一致：纯目录数据走 cachedCatalog，不承载用户进度。
 */
import { sql as neonSql } from './index'
import { cachedCatalog } from './cache'
import type { AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from './localizations'
import { localizeScene } from '@/lib/i18n/merge'

export interface HomeScene {
  id: string
  name: string
  category: string
  description: string
  difficulty: string
  duration?: number
  coverImage?: string | null
  topicId?: string | null
  createdAt?: string
  updatedAt?: string
  subSceneCount: number
}

export interface HomeData {
  /** 前 20 个候选场景（与改造前 `/api/scenes?pageSize=20` 同序） */
  scenes: HomeScene[]
  /** 第一个有环节的场景；全都没有时退回第一个 */
  hero: HomeScene | null
  /** hero 的环节列表（保持顺序） */
  subScenes: { id: string; title?: string }[]
}

async function loadHomeData(locale: AppLocale): Promise<HomeData> {
  const sceneRows = await neonSql`
    SELECT s.id, s.name, s.category, s.description, s.difficulty, s.tags,
           s.duration, s.topic_id, s.created_at, s.updated_at,
           (SELECT count(*)::int FROM sub_scenes ss WHERE ss.scene_id = s.id) AS sub_scene_count
    FROM scenes s
    ORDER BY s.category, s.name
    LIMIT 20
  `

  type RawScene = {
    id: string
    name: string
    category: string
    description: string
    difficulty: string
    duration: number | null
    topic_id: string | null
    created_at: string | null
    updated_at: string | null
    sub_scene_count: number
    tags: string | string[] | null
  }
  const rawRows = sceneRows as RawScene[]
  const canonicalById = new Map(rawRows.map((row) => [row.id, row as unknown as Record<string, any>]))
  const overlays = await loadUsableOverlays('scene', rawRows.map((row) => row.id), locale, canonicalById)
  const scenes: HomeScene[] = rawRows.map((raw) => {
    const row = localizeScene(raw, locale, overlays.get(raw.id)) as RawScene
    return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    difficulty: row.difficulty,
    duration: row.duration ?? undefined,
    topicId: row.topic_id,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
    subSceneCount: Number(row.sub_scene_count || 0),
  }}).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name, locale))

  const hero = scenes.find((scene) => scene.subSceneCount > 0) ?? scenes[0] ?? null
  const subRows = hero
    ? await neonSql`SELECT id FROM sub_scenes WHERE scene_id = ${hero.id} ORDER BY "order"`
    : []

  return {
    scenes,
    hero,
    subScenes: (subRows as { id: string }[]).map((row) => ({ id: row.id })),
  }
}

/** 首页目录数据：60s TTL + 在途去重；失败上抛交由 error.tsx 呈现可重试失败态 */
// Locale is an argument of the cached function, so it is part of both Next's
// cache key and the in-flight key. Never enumerate languages in code.
const cachedHomeData = cachedCatalog(['home-data'], loadHomeData)
export function getHomeData(locale: AppLocale): Promise<HomeData> {
  return cachedHomeData(locale)
}
