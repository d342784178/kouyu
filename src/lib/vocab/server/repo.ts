/**
 * 词库与复习册的数据访问（服务端）。
 *
 * 为什么用 neon 原始 SQL 而不是 Drizzle：沿用 src/app/api/phrases/route.ts:5-7 的既有做法。
 * 本仓库的 Drizzle 映射在多表 jsonb 字段上有历史问题，词条又几乎全是可空字段，
 * 走原始 SQL + 手工映射反而更可控——字段名不一致时是编译期看不见、运行期才暴露，
 * 所以映射函数单独抽出来并配上单测。
 */
import { neon } from '@neondatabase/serverless'
import type { VocabBookItem, VocabBookStats, WordEntry, WordExample } from '@/lib/vocab/types'

function sql() {
  return neon(process.env.DATABASE_URL || '')
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string')
}

function asExamples(value: unknown): WordExample[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    if (typeof rec.en !== 'string' || !rec.en) return []
    const from = rec.from === 'scene' || rec.from === 'ai' || rec.from === 'dict' ? rec.from : 'dict'
    return [{ en: rec.en, zh: typeof rec.zh === 'string' ? rec.zh : '', from }]
  })
}

/** 数据库行 → WordEntry。字段名在这一处对齐，别处不允许再映射一次 */
export function mapVocabRow(row: Record<string, unknown>): WordEntry {
  return {
    id: String(row.id ?? ''),
    word: String(row.word ?? ''),
    type: row.type === 'phrase' ? 'phrase' : 'word',
    phonetic: (row.phonetic as string | null) ?? null,
    phoneticUs: (row.phonetic_us as string | null) ?? null,
    translation: (row.translation as string | null) ?? null,
    definition: (row.definition as string | null) ?? null,
    examples: asExamples(row.examples),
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

/** 批量查词：不存在的 key 不出现在结果里（调用方按「缺 key 即 null」处理） */
export async function findWords(keys: string[]): Promise<Map<string, WordEntry>> {
  const out = new Map<string, WordEntry>()
  if (keys.length === 0) return out
  const rows = (await sql()`SELECT * FROM vocabulary WHERE id = ANY(${keys})`) as Record<string, unknown>[]
  for (const row of rows) {
    const entry = mapVocabRow(row)
    out.set(entry.id, entry)
  }
  return out
}

export async function findWord(key: string): Promise<WordEntry | null> {
  const found = await findWords([key])
  return found.get(key) ?? null
}

/** AI 释义回写：已存在则不覆盖（词库值优先于模型生成值） */
export async function saveAiWord(entry: WordEntry): Promise<void> {
  await sql()`
    INSERT INTO vocabulary (
      id, word, type, phonetic, phonetic_us, translation, definition, examples,
      frequency, bnc, collins, oxford, exchange, tags, is_ielts, source
    ) VALUES (
      ${entry.id}, ${entry.word}, ${entry.type}, ${entry.phonetic}, ${entry.phoneticUs},
      ${entry.translation}, ${entry.definition}, ${JSON.stringify(entry.examples)}::jsonb,
      ${entry.frequency}, ${entry.bnc}, ${entry.collins}, ${entry.oxford},
      ${entry.exchange}, ${JSON.stringify(entry.tags)}::jsonb, ${entry.isIelts}, ${entry.source}
    )
    ON CONFLICT (id) DO NOTHING
  `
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

export async function listBook(userId: string, query: BookQuery): Promise<{ items: VocabBookItem[]; stats: VocabBookStats }> {
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100)
  const offset = Math.max(query.offset ?? 0, 0)
  const q = (query.q ?? '').trim()
  const like = q ? `%${q.toLowerCase()}%` : null
  const filter = query.filter ?? 'all'

  const rows = (await sql()`
    SELECT uv.vocab_id, uv.sentence, uv.scene_id, uv.created_at, uv.status,
           v.word, v.phonetic, v.translation, v.is_ielts,
           s.name AS scene_name
    FROM user_vocab uv
    JOIN vocabulary v ON v.id = uv.vocab_id
    LEFT JOIN scenes s ON s.id = uv.scene_id
    WHERE uv.user_id = ${userId}
      AND (${like}::text IS NULL OR lower(v.word) LIKE ${like} OR lower(coalesce(v.translation, '')) LIKE ${like})
      AND (${filter}::text <> 'ielts' OR v.is_ielts)
      AND (${query.sceneId ?? null}::text IS NULL OR uv.scene_id = ${query.sceneId ?? null})
    ORDER BY uv.created_at DESC
    LIMIT ${limit} OFFSET ${offset}
  `) as Record<string, unknown>[]

  const stat = (await sql()`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE uv.status = 'mastered')::int AS mastered,
           count(DISTINCT uv.scene_id)::int AS scenes,
           count(*) FILTER (WHERE uv.due_at IS NOT NULL AND uv.due_at <= now())::int AS due_today
    FROM user_vocab uv
    WHERE uv.user_id = ${userId}
  `) as Record<string, unknown>[]

  const items: VocabBookItem[] = rows.map((row) => ({
    sw: String(row.vocab_id),
    word: String(row.word ?? ''),
    phonetic: (row.phonetic as string | null) ?? null,
    translation: (row.translation as string | null) ?? null,
    isIelts: Boolean(row.is_ielts),
    // id 与名字都要映射：撤销「移出」时若只带 sceneName，那条收藏的归因就永久丢了
    sceneId: (row.scene_id as string | null) ?? null,
    sceneName: (row.scene_name as string | null) ?? null,
    sentence: (row.sentence as string | null) ?? null,
    // neon 把 timestamptz 解析成 Date；String(Date) 会得到「Sat Dec 12 2026 ...」这种
    // 带时区名的本地串，前端既排不了序也格式化不了。统一转 ISO。
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ''),
  }))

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
  const rows = (await sql()`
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
  const rows = (await sql()`
    DELETE FROM user_vocab WHERE user_id = ${userId} AND vocab_id = ${sw} RETURNING id
  `) as Record<string, unknown>[]
  return rows.length > 0
}

export async function listBookKeys(userId: string): Promise<string[]> {
  const rows = (await sql()`SELECT vocab_id FROM user_vocab WHERE user_id = ${userId}`) as Record<string, unknown>[]
  return rows.map((r) => String(r.vocab_id))
}
