/**
 * 把 prepare/vocab/data/vocab_ielts_bnc3000.jsonl 导入 vocabulary 表。
 *
 * 幂等：ON CONFLICT (id) DO UPDATE，重复跑只刷新内容，不产生重复行，
 * 也不会因为 user_vocab 的外键而失败。
 *
 * 用法：node prepare/vocab/scripts/import-vocab-db.mjs [--dry]
 */
import { neon } from '@neondatabase/serverless'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..', '..')
const DATA = path.join(here, '..', 'data', 'vocab_ielts_bnc3000.jsonl')

// 读 .env.local：脚本在 Node 里跑，Next 的自动注入不生效
const envFile = path.join(root, '.env.local')
for (const line of fs.readFileSync(envFile, 'utf-8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/)
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const rows = fs.readFileSync(DATA, 'utf-8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))

console.log('rows in file:', rows.length)
if (process.argv.includes('--dry')) process.exit(0)

const sql = neon(process.env.DATABASE_URL)
const BATCH = 250
let done = 0

for (let i = 0; i < rows.length; i += BATCH) {
  const batch = rows.slice(i, i + BATCH)
  const payload = batch.map((r) => ({
    id: r.id,
    word: r.word,
    type: r.type,
    phonetic: r.phonetic,
    phonetic_us: r.phoneticUs,
    translation: r.translation,
    definition: r.definition,
    examples: JSON.stringify(r.examples ?? []),
    frequency: r.frequency ?? 0,
    bnc: r.bnc ?? 0,
    collins: r.collins,
    oxford: r.oxford ?? false,
    exchange: r.exchange,
    tags: JSON.stringify(r.tags ?? []),
    is_ielts: r.isIelts ?? false,
    source: r.source ?? 'ecdict',
  }))

  await sql`
    INSERT INTO vocabulary (
      id, word, type, phonetic, phonetic_us, translation, definition, examples,
      frequency, bnc, collins, oxford, exchange, tags, is_ielts, source
    )
    SELECT
      x.id, x.word, x.type, x.phonetic, x.phonetic_us, x.translation, x.definition,
      x.examples::jsonb, x.frequency, x.bnc, x.collins, x.oxford, x.exchange,
      x.tags::jsonb, x.is_ielts, x.source
    FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) AS x(
      id text, word text, type text, phonetic text, phonetic_us text,
      translation text, definition text, examples text, frequency int, bnc int,
      collins int, oxford boolean, exchange text, tags text, is_ielts boolean, source text
    )
    ON CONFLICT (id) DO UPDATE SET
      word = EXCLUDED.word, type = EXCLUDED.type,
      phonetic = EXCLUDED.phonetic, phonetic_us = EXCLUDED.phonetic_us,
      translation = EXCLUDED.translation, definition = EXCLUDED.definition,
      examples = EXCLUDED.examples, frequency = EXCLUDED.frequency, bnc = EXCLUDED.bnc,
      collins = EXCLUDED.collins, oxford = EXCLUDED.oxford, exchange = EXCLUDED.exchange,
      tags = EXCLUDED.tags, is_ielts = EXCLUDED.is_ielts, source = EXCLUDED.source,
      updated_at = CURRENT_TIMESTAMP
  `
  done += batch.length
  process.stdout.write(`\r  imported ${done}/${rows.length}`)
}

const stat = await sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE is_ielts)::int AS ielts, count(*) FILTER (WHERE phonetic IS NOT NULL)::int AS ph FROM vocabulary`
console.log('\ndone. total=%d ielts=%d phonetic=%d', stat[0].n, stat[0].ielts, stat[0].ph)
