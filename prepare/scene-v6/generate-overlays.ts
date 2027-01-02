#!/usr/bin/env node
/** Concurrent zh/ja overlay generation from structured canonical artifacts. See prepare/scene-v6/INDEX.md. */
import fs from 'node:fs'
import path from 'node:path'
import { loadLocalEnv } from './llm'
import { createLlmClient, type LlmClient } from './llm'
import { generateOverlayFromDatabase, createOverlayRepository, type V5OverlayType } from './overlay'
import { neon } from '@neondatabase/serverless'

loadLocalEnv(process.cwd())
const DATA_DIR = path.resolve(process.env.V6_DATA_DIR || '.temp/data/v6')
const CONCURRENCY = Math.min(16, Math.max(1, Number(process.env.V6_OVERLAY_CONCURRENCY) || 8))
const MAX_ATTEMPTS = Math.min(8, Math.max(1, Number(process.env.V5_OVERLAY_MAX_ATTEMPTS) || 3))
const LOCALES = (process.env.V6_OVERLAY_LOCALES || 'zh,ja').split(',').map((s) => s.trim()).filter(Boolean)
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
const CHECK = process.argv.includes('--check')

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : (e.name.endsWith('.json') ? [p] : [])
  }).sort()
}
function overlayClient(): LlmClient {
  const env = process.env
  if (env.V5_API_TOKEN?.trim()) return createLlmClient({ provider: 'anthropic', apiBase: 'https://codekey.ai', apiKey: env.V5_API_TOKEN.trim(), model: 'claude-haiku-5-5' })
  throw new Error('INSUFFICIENT_MODEL_BALANCE: V5_API_TOKEN missing; overlay requires Claude Haiku 5.5 (no GLM fallback)')
}
function reviewerClient(): LlmClient {
  const env = process.env
  const provider = env.V5_REVIEW_PROVIDER?.trim() || 'openai'
  if (!env.V5_REVIEW_API_KEY?.trim() || !env.V5_REVIEW_MODEL?.trim()) throw new Error('MISSING_REVIEWER_CONFIG')
  return { ...createLlmClient({ provider: provider as 'openai' | 'anthropic', apiBase: env.V5_REVIEW_API_BASE?.trim() || 'http://127.0.0.1:3425/v1', apiKey: env.V5_REVIEW_API_KEY.trim(), model: env.V5_REVIEW_MODEL.trim() }), reviewer: true }
}
interface Task { locale: string; entityType: V5OverlayType; id: string }
async function tasks(): Promise<Task[]> {
  const out: Task[] = []
  const seen = new Set<string>()
  const push = (task: Task) => {
    const key = task.locale + ':' + task.entityType + ':' + task.id
    if (seen.has(key)) return
    seen.add(key)
    const target = path.join(DATA_DIR, 'overlays', task.locale, task.entityType, task.id + '.json')
    if (!fs.existsSync(target)) out.push(task)
  }
  for (const file of walk(path.join(DATA_DIR, 'canonical'))) {
    const artifact = JSON.parse(fs.readFileSync(file, 'utf8'))
    const subId = artifact?.subScene?.id
    if (!subId || (only && subId !== only)) continue
    for (const locale of LOCALES) push({ locale, entityType: 'sub_scene', id: subId })
    for (const qa of artifact.subScene.qaPairs || []) for (const locale of LOCALES) push({ locale, entityType: 'qa_pair', id: qa.id })
  }
  // Canonical DB rows are the single source of truth for overlays. Practice questions
  // are enumerated from the database so batch generation works even when local canonical
  // artifact snapshots are older than the current database state.
  if (process.env.DATABASE_URL) {
    const rows = await neon(process.env.DATABASE_URL).query('SELECT id, sub_scene_id FROM practice_questions') as any[]
    for (const row of rows) {
      if (only && row.sub_scene_id !== only) continue
      for (const locale of LOCALES) push({ locale, entityType: 'practice_question', id: row.id })
    }
  }
  return out
}
// Read-only coverage audit: DB entities that should carry an overlay for each locale
// vs `content_localizations` published rows. Local artifact files are ignored on purpose —
// file existence proved nothing about publish state (a failed publish still leaves a file).
async function coverage(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('MISSING_DATABASE_URL')
  const db = neon(process.env.DATABASE_URL)
  const pq = (await db.query('SELECT id, sub_scene_id FROM practice_questions') as any[]).map((r) => ({ type: 'practice_question' as const, id: String(r.id), sub: String(r.sub_scene_id) }))
  const qa = (await db.query('SELECT id FROM qa_pairs') as any[]).map((r) => ({ type: 'qa_pair' as const, id: String(r.id), sub: String(r.id).split('_qa_')[0] }))
  const ss = (await db.query('SELECT id FROM sub_scenes') as any[]).map((r) => ({ type: 'sub_scene' as const, id: String(r.id), sub: String(r.id) }))
  const entities = [...ss, ...qa, ...pq]
  let gaps = 0
  for (const locale of LOCALES) {
    const published = new Set((await db.query("SELECT entity_type || ':' || entity_id AS k FROM content_localizations WHERE locale = $1 AND status = 'published'", [locale]) as any[]).map((r) => String(r.k)))
    const wanted = entities.filter((e) => !only || e.sub === only)
    const missing = wanted.filter((e) => !published.has(e.type + ':' + e.id))
    const byType = new Map<string, { have: number; want: number }>()
    for (const e of wanted) {
      const t = byType.get(e.type) ?? { have: 0, want: 0 }
      t.want++; if (published.has(e.type + ':' + e.id)) t.have++
      byType.set(e.type, t)
    }
    const summary = [...byType.entries()].map(([t, v]) => `${t} ${v.have}/${v.want}`).join(' ')
    console.log('COVERAGE', JSON.stringify({ locale, published: summary, missing: missing.length }))
    for (const m of missing) { gaps++; console.error('COVERAGE_MISSING', locale, m.type, m.id) }
  }
  if (gaps) { console.error(`COVERAGE_INCOMPLETE gaps=${gaps}`); process.exitCode = 1 }
  else console.log('COVERAGE_OK')
}

async function main() {
  if (CHECK) return await coverage()
  const queue = await tasks()
  console.log('OVERLAY_QUEUE', JSON.stringify({ pending: queue.length, concurrency: CONCURRENCY, maxAttempts: MAX_ATTEMPTS, locales: LOCALES, only: only || 'all' }))
  if (!queue.length || process.argv.includes('--dry-run')) return
  if (!process.env.DATABASE_URL) throw new Error('MISSING_DATABASE_URL')
  const publish = process.argv.includes('--publish')
  const repo = createOverlayRepository(process.env.DATABASE_URL)
  const client = overlayClient(); const reviewer = reviewerClient()
  if (client.model === reviewer.model) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  let cursor = 0, ok = 0, failed = 0, balanceError = ''
  async function worker() {
    while (cursor < queue.length && !balanceError) {
      const task = queue[cursor++]
      const target = path.join(DATA_DIR, 'overlays', task.locale, task.entityType, task.id + '.json')
      try {
        const result = await generateOverlayFromDatabase(repo, task.entityType, task.id, task.locale, { client, reviewer, maxAttempts: MAX_ATTEMPTS })
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, JSON.stringify(result, null, 2))
        if (publish) {
          await repo.saveDraft(result)
          await repo.publishDraft(task.entityType, result.canonicalId, task.locale)
        }
        ok++; console.log('OK', task.locale, task.entityType, task.id, publish ? 'PUBLISHED' : '')
      } catch (e: any) {
        const msg = String(e?.message || e)
        if (/INSUFFICIENT_MODEL_BALANCE|402/.test(msg)) { balanceError = msg; break }
        failed++; console.error('FAIL', task.locale, task.entityType, task.id, msg.slice(0, 220))
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker()))
  console.log('OVERLAY_DONE', JSON.stringify({ ok, failed, pendingAfterStop: queue.length - cursor, balanceError: balanceError.slice(0, 200) }))
  if (balanceError) throw new Error(balanceError)
  if (failed) process.exitCode = 1
}
main().catch((e) => { console.error(String(e?.message || e)); process.exitCode = 1 })
