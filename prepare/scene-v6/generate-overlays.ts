#!/usr/bin/env node
/** Concurrent zh/ja overlay generation from structured canonical artifacts. See prepare/scene-v6/INDEX.md. */
import fs from 'node:fs'
import path from 'node:path'
import { loadLocalEnv } from './llm'
import { createLlmClient, type LlmClient } from './llm'
import { generateOverlayFromDatabase, createOverlayRepository } from './overlay'

loadLocalEnv(process.cwd())
const DATA_DIR = path.resolve(process.env.V6_DATA_DIR || '.temp/data/v6')
const CONCURRENCY = Math.min(8, Math.max(1, Number(process.env.V6_OVERLAY_CONCURRENCY) || 4))
const MAX_ATTEMPTS = Math.min(8, Math.max(1, Number(process.env.V5_OVERLAY_MAX_ATTEMPTS) || 3))
const LOCALES = (process.env.V6_OVERLAY_LOCALES || 'zh,ja').split(',').map((s) => s.trim()).filter(Boolean)
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''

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
interface Task { locale: string; entityType: 'sub_scene' | 'qa_pair'; id: string }
function tasks(): Task[] {
  const out: Task[] = []
  for (const file of walk(path.join(DATA_DIR, 'canonical'))) {
    const artifact = JSON.parse(fs.readFileSync(file, 'utf8'))
    const subId = artifact?.subScene?.id
    if (!subId || (only && subId !== only)) continue
    const items: Task[] = []
    for (const locale of LOCALES) items.push({ locale, entityType: 'sub_scene', id: subId })
    for (const qa of artifact.subScene.qaPairs || []) for (const locale of LOCALES) items.push({ locale, entityType: 'qa_pair', id: qa.id })
    for (const t of items) {
      const target = path.join(DATA_DIR, 'overlays', t.locale, t.entityType, t.id + '.json')
      if (!fs.existsSync(target)) out.push(t)
    }
  }
  return out
}
async function main() {
  const queue = tasks()
  console.log('OVERLAY_QUEUE', JSON.stringify({ pending: queue.length, concurrency: CONCURRENCY, maxAttempts: MAX_ATTEMPTS, locales: LOCALES, only: only || 'all' }))
  if (!queue.length || process.argv.includes('--dry-run')) return
  if (!process.env.DATABASE_URL) throw new Error('MISSING_DATABASE_URL')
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
        ok++; console.log('OK', task.locale, task.entityType, task.id)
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
