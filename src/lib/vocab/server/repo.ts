/**
 * 词库与复习册的数据访问（服务端）。
 *
 * 为什么用 neon 原始 SQL 而不是 Drizzle：沿用 src/app/api/phrases/route.ts:5-7 的既有做法。
 * 本仓库的 Drizzle 映射在多表 jsonb 字段上有历史问题，词条又几乎全是可空字段，
 * 走原始 SQL + 手工映射反而更可控——字段名不一致时是编译期看不见、运行期才暴露，
 * 所以映射函数单独抽出来并配上单测。
 */
import { sql } from '@/lib/db'
import type {
  CanonicalWordEntry, CanonicalWordExample, LocalizedWordEntry, VocabBookItem, VocabBookStats, WordExample,
} from '@/lib/vocab/types'
import { DEFAULT_LOCALE, translatesTarget, type AppLocale } from '@/i18n/locales'
import { loadUsableOverlays } from '@/lib/db/localizations'
import { localizeScene, localizeVocabulary } from '@/lib/i18n/merge'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'
import { validateOverlayForPublish } from '@/lib/i18n/overlay-contracts'
import { recordI18nMetric } from '@/lib/i18n/observability'
import {
  alignExampleTranslations, extractCanonicalExamples,
  type ExplainLookup, type MeaningProvenance,
} from './explain'
import { buildBookSearchHaystack } from './search'

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string')
}

function asLocalizedExamples(value: unknown): WordExample[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    if (typeof rec.en !== 'string' || !rec.en) return []
    const from = rec.from === 'scene' || rec.from === 'ai' || rec.from === 'dict' ? rec.from : 'dict'
    return [{ en: rec.en, translation: typeof rec.translation === 'string' ? rec.translation : '', from }]
  })
}

/** Canonical DB row → language-neutral stored entry. English is the only lexical language here. */
export function mapCanonicalVocabRow(row: Record<string, unknown>): CanonicalWordEntry {
  // One read-only projection supplies ids to merge, prompts and overlay lookup.
  // Legacy rows without ids get deterministic `legacy_N` ids, never storage writes.
  const examples: CanonicalWordExample[] = extractCanonicalExamples(row.examples)
  return {
    id: String(row.id ?? ''),
    word: String(row.word ?? ''),
    type: row.type === 'phrase' ? 'phrase' : 'word',
    phonetic: (row.phonetic as string | null) ?? null,
    phoneticUs: (row.phonetic_us as string | null) ?? null,
    definition: (row.definition as string | null) ?? null,
    examples,
    frequency: Number(row.frequency ?? 0) || 0,
    bnc: Number(row.bnc ?? 0) || 0,
    tags: asStringArray(row.tags),
    isIelts: Boolean(row.is_ielts),
    collins: row.collins === null || row.collins === undefined ? null : Number(row.collins),
    oxford: Boolean(row.oxford),
    exchange: (row.exchange as string | null) ?? null,
    source: row.source === 'ai' || row.source === 'manual' ? row.source : 'ecdict',
  }
}

/** Localized projection → UI entry (kept separate from the canonical storage mapping). */
export function mapVocabRow(row: Record<string, unknown>): LocalizedWordEntry {
  const canonical = mapCanonicalVocabRow(row)
  return {
    ...canonical,
    meaning: typeof row.meaning === 'string' && row.meaning ? row.meaning : null,
    examples: asLocalizedExamples(row.examples),
  }
}

/** Canonical row + validated overlay → localized view (the one mapping used by findWords/explain). */
function toLocalizedEntry(row: Record<string, unknown>, locale: AppLocale, overlay?: Record<string, any>): LocalizedWordEntry {
  const id = String(row.id)
  const canonical = mapCanonicalVocabRow(row)
  // Merge the same canonical example projection used for overlay lookup, so
  // legacy examples keyed by a synthetic id can receive their saved gloss.
  const merged: Record<string, any> = localizeVocabulary({ ...row, examples: canonical.examples }, locale, overlay)
  const translations = new Map<string, string>()
  for (const x of Array.isArray(merged.examples) ? merged.examples : []) {
    if (typeof x?.id === 'string' && typeof x?.translation === 'string') translations.set(x.id, x.translation)
  }
  return {
    ...canonical,
    id,
    meaning: typeof merged.meaning === 'string' && merged.meaning ? merged.meaning : null,
    // Align by canonical id, never by generated order. Target-language support never shows a gloss.
    examples: canonical.examples.map((example) => ({
      en: example.en,
      translation: translatesTarget(locale) ? (translations.get(example.id) ?? '') : '',
      from: example.from,
    })),
  }
}

/**
 * 批量查词：不存在的 key 不出现在结果里（调用方按「缺 key 即 null」处理）。
 * canonical 只存英文词典字段；翻译型支持语言的释义来自经过源哈希校验的 overlay，
 * 其他 locale 没有 overlay 时安全回退英文 definition，绝不回退其他语言的释义。
 */
export async function findWords(keys: string[], locale: AppLocale = DEFAULT_LOCALE): Promise<Map<string, LocalizedWordEntry>> {
  const out = new Map<string, LocalizedWordEntry>()
  if (keys.length === 0) return out
  const rows = (await sql`SELECT * FROM vocabulary WHERE id = ANY(${keys})`) as Record<string, unknown>[]
  const canonical = new Map(rows.map((row) => [String(row.id), row]))
  const overlays = await loadUsableOverlays('vocabulary', [...canonical.keys()], locale, canonical)
  for (const row of rows) {
    const id = String(row.id)
    const entry = toLocalizedEntry(row, locale, overlays.get(id))
    out.set(entry.id, entry)
  }
  return out
}

export async function findWord(key: string, locale: AppLocale = DEFAULT_LOCALE): Promise<LocalizedWordEntry | null> {
  const found = await findWords([key], locale)
  return found.get(key) ?? null
}

/**
 * Explain-internal lookup: same localized entry as findWord, PLUS where its
 * displayed meaning came from and the canonical examples' real ids.
 *
 * localizeVocabulary falls back to canonical English `definition` when no
 * usable overlay exists, so `entry.meaning` being non-empty cannot tell
 * a support-language meaning from an English fallback. Provenance is computed here
 * from the validated overlay + canonical row instead of leaking metadata into
 * the public lookup API.
 */
export async function findWordForExplain(key: string, locale: AppLocale = DEFAULT_LOCALE): Promise<ExplainLookup> {
  if (!key) return { entry: null, meaningProvenance: 'none', canonicalExamples: [] }
  const rows = (await sql`SELECT * FROM vocabulary WHERE id = ${key}`) as Record<string, unknown>[]
  const row = rows[0]
  if (!row) return { entry: null, meaningProvenance: 'none', canonicalExamples: [] }
  const id = String(row.id)
  const overlays = await loadUsableOverlays('vocabulary', [id], locale, new Map([[id, row]]))
  const overlay = overlays.get(id)
  const entry = toLocalizedEntry(row, locale, overlay)
  // Only a validated overlay for a translating support locale supplies a support-language meaning.
  const overlayMeaning = translatesTarget(locale) && typeof overlay?.meaning === 'string' ? overlay.meaning.trim() : ''
  const canonicalDefinition = typeof row.definition === 'string' ? row.definition.trim() : ''
  const meaningProvenance: MeaningProvenance = overlayMeaning
    ? 'overlay'
    : canonicalDefinition
      ? 'canonical_definition'
      : 'none'
  return {
    entry,
    meaningProvenance,
    canonicalExamples: extractCanonicalExamples(row.examples),
  }
}

/**
 * AI 释义回写：canonical 只写英文词典字段，其他语言写经过哈希绑定的 runtime overlay。
 * 已有 canonical 不覆盖；已有非 runtime overlay 也不覆盖。
 */
export async function saveAiWord(entry: LocalizedWordEntry, locale: AppLocale = DEFAULT_LOCALE): Promise<boolean> {
  if (!entry.definition) throw new Error('canonical English definition is required')
  const canonicalInsertExamples = entry.examples.map((example, index) => ({
    id: `ex_${index + 1}`, en: example.en, from: example.from,
  }))
  await sql`
    INSERT INTO vocabulary (
      id, word, type, phonetic, phonetic_us, definition, examples,
      frequency, bnc, collins, oxford, exchange, tags, is_ielts, source
    ) VALUES (
      ${entry.id}, ${entry.word}, ${entry.type}, ${entry.phonetic}, ${entry.phoneticUs},
      ${entry.definition}, ${JSON.stringify(canonicalInsertExamples)}::jsonb,
      ${entry.frequency}, ${entry.bnc}, ${entry.collins}, ${entry.oxford},
      ${entry.exchange}, ${JSON.stringify(entry.tags)}::jsonb, ${entry.isIelts}, ${entry.source}
    )
    ON CONFLICT (id) DO NOTHING
  `
  if (!translatesTarget(locale) || !entry.meaning) return false
  const rows = (await sql`SELECT * FROM vocabulary WHERE id = ${entry.id}`) as Record<string, unknown>[]
  const canonical = rows[0]
  if (!canonical) return false
  const sourceHash = computeContentSourceHash('vocabulary', canonical)
  // Align against the canonical row actually stored (it may pre-date this call),
  // never against the generated array's positions. Unmatched glosses are dropped.
  const canonicalExamples = extractCanonicalExamples(canonical.examples)
  const examples = alignExampleTranslations(canonicalExamples, entry.examples, locale)
  const payload = { meaning: entry.meaning, examples }
  // Publication gate: never write a claimed-published runtime overlay that the
  // reader would reject (blank meaning, malformed entries, invented IDs, ...).
  const published = validateOverlayForPublish('vocabulary', canonical, payload)
  if (!published.ok) {
    recordI18nMetric('vocab.explain.overlay_failed', { locale, entityType: 'vocabulary', reason: 'invalid_output', count: 1 })
    return false
  }
  const written = (await sql`
    INSERT INTO content_localizations (
      entity_type, entity_id, locale, payload, status, source_hash, hash_version, source
    ) VALUES (
      'vocabulary', ${entry.id}, ${locale}, ${JSON.stringify(payload)}::jsonb,
      'published', ${sourceHash}, 'v1', 'runtime'
    )
    ON CONFLICT (entity_type, entity_id, locale) DO UPDATE SET
      payload = EXCLUDED.payload, status = 'published', source_hash = EXCLUDED.source_hash,
      hash_version = 'v1', updated_at = CURRENT_TIMESTAMP
    WHERE content_localizations.source = 'runtime'
    RETURNING id
  `) as Record<string, unknown>[]
  return written.length > 0
}

export interface BookQuery {
  /**
   * 只支持 'all' | 'ielts'。'recent'（最近 7 天）由客户端 filterBookItems 完成——
   * 服务端再实现一份就是第二个真源：两处判断口径一旦不同，同一个筛选在两个入口给出不同结果。
   */
  filter?: 'all' | 'ielts'
  q?: string
  sceneId?: string
  limit?: number
  offset?: number
}

export async function listBook(userId: string, query: BookQuery, locale: AppLocale = DEFAULT_LOCALE): Promise<{ items: VocabBookItem[]; stats: VocabBookStats }> {
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100)
  const offset = Math.max(query.offset ?? 0, 0)
  const q = (query.q ?? '').trim().toLowerCase()
  const filter = query.filter ?? 'all'

  // 过滤与检索在 JS 里对「canonical English + 当前 locale 本地化视图」的并集进行，
  // 不直接 LIKE 任何单语列。个人复习册规模很小；这样翻译型支持语言的学习者搜英文原词/
  // 原释义/场景原名，或搜 overlay 释义/场景名都能命中；目标语言支持不读取 overlay。
  const rows = (await sql`
    SELECT uv.vocab_id, uv.sentence, uv.scene_id, uv.created_at,
           v.id, v.word, v.phonetic, v.definition, v.examples, v.is_ielts,
           s.name AS scene_name, s.description AS scene_description, s.tags AS scene_tags
    FROM user_vocab uv
    JOIN vocabulary v ON v.id = uv.vocab_id
    LEFT JOIN scenes s ON s.id = uv.scene_id
    WHERE uv.user_id = ${userId}
      AND (${query.sceneId ?? null}::text IS NULL OR uv.scene_id = ${query.sceneId ?? null})
    ORDER BY uv.created_at DESC
  `) as Record<string, unknown>[]
  const vocabCanonical = new Map(rows.map((row) => [String(row.vocab_id), {
    id: String(row.vocab_id), word: row.word, definition: row.definition, examples: row.examples,
  }]))
  const sceneCanonical = new Map(rows.filter((row) => row.scene_id).map((row) => [String(row.scene_id), {
    id: String(row.scene_id), name: row.scene_name, description: row.scene_description, tags: row.scene_tags ?? [],
  }]))
  const [vocabOverlays, sceneOverlays] = await Promise.all([
    loadUsableOverlays('vocabulary', [...vocabCanonical.keys()], locale, vocabCanonical),
    loadUsableOverlays('scene', [...sceneCanonical.keys()], locale, sceneCanonical),
  ])
  const evaluated = rows.map((row) => {
    const sw = String(row.vocab_id)
    const merged: Record<string, any> = localizeVocabulary({ definition: row.definition }, locale, vocabOverlays.get(sw))
    const sceneId = (row.scene_id as string | null) ?? null
    const rawScene = sceneId
      ? { name: row.scene_name, description: row.scene_description, tags: row.scene_tags }
      : null
    const localizedScene: Record<string, any> | null = rawScene && sceneId
      ? localizeScene(rawScene, locale, sceneOverlays.get(sceneId))
      : null
    const item: VocabBookItem = {
      sw,
      word: String(row.word ?? ''),
      phonetic: (row.phonetic as string | null) ?? null,
      meaning: typeof merged.meaning === 'string' && merged.meaning ? merged.meaning : null,
      isIelts: Boolean(row.is_ielts),
      sceneId,
      sceneName: localizedScene?.name ? String(localizedScene.name) : null,
      sentence: (row.sentence as string | null) ?? null,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ''),
    }
    const haystack = q
      ? buildBookSearchHaystack({
        word: row.word,
        canonicalDefinition: row.definition,
        canonicalSceneName: rawScene?.name,
        canonicalSceneDescription: rawScene?.description,
        canonicalSceneTags: rawScene?.tags,
        localizedMeaning: merged.meaning,
        localizedSceneName: localizedScene?.name,
        localizedSceneDescription: localizedScene?.description,
        localizedSceneTags: localizedScene?.tags,
      })
      : ''
    return { item, haystack }
  }).filter(({ item, haystack }) => {
    if (filter === 'ielts' && !item.isIelts) return false
    if (!q) return true
    return haystack.includes(q)
  })
  const items = evaluated.slice(offset, offset + limit).map(({ item }) => item)

  const stat = (await sql`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE uv.status = 'mastered')::int AS mastered,
           count(DISTINCT uv.scene_id)::int AS scenes,
           count(*) FILTER (WHERE uv.due_at IS NOT NULL AND uv.due_at <= now())::int AS due_today
    FROM user_vocab uv
    WHERE uv.user_id = ${userId}
  `) as Record<string, unknown>[]


  const s = stat[0] ?? {}
  return {
    items,
    stats: {
      total: Number(s.total ?? 0) || 0,
      dueToday: Number(s.due_today ?? 0) || 0,
      mastered: Number(s.mastered ?? 0) || 0,
      scenes: Number(s.scenes ?? 0) || 0,
    },
  }
}

/** 收藏：已存在时只更新来源句/场景，不重置学习进度 */
export async function addBook(
  userId: string,
  sw: string,
  meta: { sceneId?: string; sentence?: string; deviceId?: string }
): Promise<'created' | 'existed'> {
  const id = `${userId}_${sw}`
  const rows = (await sql`
    INSERT INTO user_vocab (id, user_id, device_id, vocab_id, scene_id, sentence)
    VALUES (${id}, ${userId}, ${meta.deviceId ?? null}, ${sw}, ${meta.sceneId ?? null}, ${meta.sentence ?? null})
    ON CONFLICT (user_id, vocab_id) DO UPDATE SET
      sentence = COALESCE(EXCLUDED.sentence, user_vocab.sentence),
      scene_id = COALESCE(EXCLUDED.scene_id, user_vocab.scene_id),
      updated_at = CURRENT_TIMESTAMP
    RETURNING (xmax = 0) AS inserted
  `) as Record<string, unknown>[]
  return rows[0]?.inserted ? 'created' : 'existed'
}

export async function removeBook(userId: string, sw: string): Promise<boolean> {
  const rows = (await sql`
    DELETE FROM user_vocab WHERE user_id = ${userId} AND vocab_id = ${sw} RETURNING id
  `) as Record<string, unknown>[]
  return rows.length > 0
}

export async function listBookKeys(userId: string): Promise<string[]> {
  const rows = (await sql`SELECT vocab_id FROM user_vocab WHERE user_id = ${userId}`) as Record<string, unknown>[]
  return rows.map((r) => String(r.vocab_id))
}
