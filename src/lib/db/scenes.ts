import { sql as neonSql, isDynamicServerUsage } from './index'
import { cachedCatalog } from './cache'
import type { Scene } from '@/types'
import { DEFAULT_LOCALE, translatesTarget, type AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from './localizations'
import { localizeScene, localizeTopic } from '@/lib/i18n/merge'

type RawScene = Record<string, any>

function parseTags(tags: unknown): string[] {
  if (Array.isArray(tags)) return tags as string[]
  if (typeof tags === 'string') {
    try { const parsed = JSON.parse(tags); return Array.isArray(parsed) ? parsed : [] } catch { return [] }
  }
  return []
}

/**
 * Search haystack for one scene: raw canonical English (name/description/tags)
 * UNION the current locale view (overlay fields when usable, canonical fallback
 * otherwise). Both sides use the same parse/case rules; for en they coincide.
 */
export function buildSceneSearchHaystack(raw: RawScene, merged: RawScene, mergedTags: unknown = parseTags(merged.tags)): string {
  return [
    raw.name, raw.description, ...parseTags(raw.tags),
    merged.name, merged.description, ...parseTags(mergedTags),
  ]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ')
    .toLowerCase()
}

function toScene(row: RawScene, locale: AppLocale, overlay?: Record<string, any>): Scene {
  const merged = localizeScene(row, locale, overlay)
  return {
    id: row.id,
    name: merged.name,
    category: row.category,
    description: merged.description,
    difficulty: row.difficulty,
    duration: row.duration,
    tags: parseTags(merged.tags),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function loadSceneById(locale: AppLocale, id: string): Promise<Scene | null> {
  const result = await neonSql`SELECT * FROM scenes WHERE id = ${id}`
  if (!result || result.length === 0) return null
  const row = result[0] as RawScene
  const overlays = await loadUsableOverlays('scene', [id], locale, new Map([[id, row]]))
  return toScene(row, locale, overlays.get(id))
}

async function loadAllSceneIds(): Promise<string[]> {
  const result = await neonSql`SELECT id FROM scenes`
  return (result as { id: string }[]).map((row) => row.id)
}
const cachedGetAllSceneIds = cachedCatalog(['all-scene-ids'], loadAllSceneIds)

export async function getAllSceneIds(): Promise<string[]> {
  try { return await cachedGetAllSceneIds() } catch (error) {
    if (!isDynamicServerUsage(error)) console.error('[getAllSceneIds] failed:', error)
    return []
  }
}

const cachedSceneById = cachedCatalog(['scene-by-id'], loadSceneById)
export async function getSceneById(id: string, locale: AppLocale = DEFAULT_LOCALE): Promise<Scene | null> {
  try { return await cachedSceneById(locale, id) } catch (error) {
    console.error(`[getSceneById] failed for ${id}:`, error)
    return null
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

async function loadSceneOverviewScene(locale: AppLocale, id: string): Promise<SceneOverviewScene | null> {
  const result = await neonSql`
    SELECT s.id, s.name, s.description, s.category, s.difficulty, s.tags,
           s.topic_id, t.name AS topic_name, t.description AS topic_description
    FROM scenes s LEFT JOIN topics t ON t.id = s.topic_id WHERE s.id = ${id}
  `
  if (!result || result.length === 0) return null
  const row = result[0] as RawScene
  const sceneOverlays = await loadUsableOverlays('scene', [id], locale, new Map([[id, row]]))
  const merged = localizeScene(row, locale, sceneOverlays.get(id))
  let topicName: string | null = row.topic_name ?? null
  if (row.topic_id && translatesTarget(locale)) {
    const topicOverlays = await loadUsableOverlays('topic', [row.topic_id], locale, new Map([[row.topic_id, { id: row.topic_id, name: row.topic_name, description: row.topic_description }]]))
    topicName = localizeTopic({ name: row.topic_name, description: row.topic_description }, locale, topicOverlays.get(row.topic_id)).name ?? null
  }
  return {
    id: row.id,
    name: merged.name,
    description: merged.description,
    category: row.category,
    difficulty: row.difficulty,
    tags: parseTags(merged.tags),
    topicId: row.topic_id,
    topicName,
  }
}

const cachedOverviewScene = cachedCatalog(['scene-overview-scene'], loadSceneOverviewScene)
export function getSceneOverviewScene(id: string, locale: AppLocale = DEFAULT_LOCALE): Promise<SceneOverviewScene | null> {
  return cachedOverviewScene(locale, id)
}

async function loadSceneBasicInfo(locale: AppLocale, id: string) {
  const result = await neonSql`SELECT id, name, description, category, difficulty, tags FROM scenes WHERE id = ${id}`
  if (!result?.[0]) return null
  const row = result[0] as Record<string, any>
  const overlays = await loadUsableOverlays('scene', [id], locale, new Map([[id, row]]))
  const merged = localizeScene(row, locale, overlays.get(id))
  return { id: row.id as string, name: merged.name as string, description: merged.description as string, category: row.category as string, difficulty: row.difficulty as string }
}
const cachedSceneBasicInfo = cachedCatalog(['scene-basic-info'], loadSceneBasicInfo)
export function getSceneBasicInfo(id: string, locale: AppLocale = DEFAULT_LOCALE) {
  return cachedSceneBasicInfo(locale, id)
}

export interface ScenesPageData {
  data: {
    id: string; name: string; category: string; description: string; difficulty: string
    duration: number | null; tags: string | string[] | null; createdAt: string | null; updatedAt: string | null
  }[]
  pagination: { page: number; pageSize: number; totalCount: number; totalPages: number; hasMore: boolean }
}

/**
 * Search matches canonical English AND the current locale overlay (title/description/tags).
 * Data volume is small, so filtering/sorting in one place guarantees zh queries like 「餐厅」 work.
 */
async function loadScenesPage(locale: AppLocale, category: string | null, search: string | null, page: number, pageSize: number): Promise<ScenesPageData> {
  const rows = (await neonSql`SELECT * FROM scenes ORDER BY id`) as RawScene[]
  const overlays = await loadUsableOverlays('scene', rows.map((r) => r.id), locale, new Map(rows.map((r) => [r.id, r])))
  const needle = search?.trim().toLowerCase() ?? ''
  const filtered = rows.map((raw) => {
    const merged = localizeScene(raw, locale, overlays.get(raw.id))
    const tags = parseTags(merged.tags)
    return { raw, merged, tags }
  }).filter(({ raw, merged, tags }) => {
    if (category && raw.category !== category) return false
    if (!needle) return true
    const haystack = buildSceneSearchHaystack(raw, merged, tags)
    return haystack.includes(needle)
  }).sort((a, b) => String(a.raw.category).localeCompare(String(b.raw.category)) || String(a.merged.name).localeCompare(String(b.merged.name), locale) || String(a.raw.id).localeCompare(String(b.raw.id)))
  const totalCount = filtered.length
  const totalPages = Math.ceil(totalCount / pageSize)
  const start = (page - 1) * pageSize
  const data = filtered.slice(start, start + pageSize).map(({ raw, merged, tags }) => ({
    id: raw.id, name: merged.name, category: raw.category, description: merged.description, difficulty: raw.difficulty,
    duration: raw.duration ?? null, tags, createdAt: raw.created_at ?? null, updatedAt: raw.updated_at ?? null,
  }))
  return { data, pagination: { page, pageSize, totalCount, totalPages, hasMore: page < totalPages } }
}

const cachedScenesPage = cachedCatalog(['scenes-page'], loadScenesPage)
export function getScenesPage(locale: AppLocale, category: string | null, search: string | null, page: number, pageSize: number): Promise<ScenesPageData> {
  return cachedScenesPage(locale, category, search, page, pageSize)
}
