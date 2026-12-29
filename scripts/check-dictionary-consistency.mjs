#!/usr/bin/env node
// 字典一致性校验（改迁移/种子/导入脚本后跑一次，需要 DATABASE_URL 或 .env.local）
// 校验：scenes/topics.category ⊆ dictionaries(scene-category)、scenes.difficulty ⊆ dictionaries(scene-difficulty)，
// 且每条被引用的 key 都有非空 canonical 英文 label 与已发布的 zh overlay label。失败退出码 1。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { neon } from '@neondatabase/serverless'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const envFile = path.join(root, '.env.local')
if (!process.env.DATABASE_URL && fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i < 0) continue
    const k = t.slice(0, i).trim()
    let v = t.slice(i + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    if (!process.env[k]) process.env[k] = v
  }
}
if (!process.env.DATABASE_URL) {
  console.log('[dictionary-consistency] SKIP: DATABASE_URL 未设置')
  process.exit(0)
}

const sql = neon(process.env.DATABASE_URL)
const fails = []

async function checkColumn(label, table, column, dictType) {
  const rows = await sql.query(
    'SELECT DISTINCT ' + column + ' AS v FROM ' + table + ' ORDER BY 1'
  )
  const dict = await sql.query(
    'SELECT key, label FROM dictionaries WHERE type = $1', [dictType]
  )
  const zhOverlays = await sql.query(
    `SELECT entity_id, payload->>'label' AS label
       FROM content_localizations
      WHERE entity_type = 'dictionary' AND locale = 'zh' AND status = 'published'
        AND source_hash IS NOT NULL AND entity_id = ANY($1::text[])`,
    [dict.map((r) => dictType + ':' + r.key)]
  )
  const dictMap = new Map(dict.map((r) => [r.key, r.label]))
  const zhMap = new Map(zhOverlays.map((r) => [r.entity_id, r.label]))
  for (const r of rows) {
    if (!dictMap.has(r.v)) fails.push(label + ' 使用了字典 ' + dictType + ' 中不存在的 key: ' + r.v)
    else if (!dictMap.get(r.v)) fails.push(label + ' 的字典项 ' + r.v + ' 缺少 canonical 英文文案')
    else if (!zhMap.get(dictType + ':' + r.v)) fails.push(label + ' 的字典项 ' + r.v + ' 缺少已发布的 zh overlay 文案')
  }
  return { observed: rows.map((r) => r.v), dict: [...dictMap.keys()] }
}

const sc = await checkColumn('scenes.category', 'scenes', 'category', 'scene-category')
const tc = await checkColumn('topics.category', 'topics', 'category', 'scene-category')
const sd = await checkColumn('scenes.difficulty', 'scenes', 'difficulty', 'scene-difficulty')

if (fails.length) {
  console.error('[dictionary-consistency] FAIL')
  for (const f of fails) console.error('  - ' + f)
  process.exit(1)
}
console.log('[dictionary-consistency] PASS')
console.log('  scenes.category  :', sc.observed.join(', '))
console.log('  topics.category  :', tc.observed.join(', '))
console.log('  scenes.difficulty:', sd.observed.join(', '))
console.log('  dict scene-category  :', sc.dict.join(', '))
console.log('  dict scene-difficulty:', sd.dict.join(', '))
