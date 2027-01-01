#!/usr/bin/env node
/** Concurrent canonical sub-scene generation with stage checkpoint resume. See prepare/scene-v6/INDEX.md. */
import fs from 'node:fs'
import path from 'node:path'
import { loadLocalEnv } from './llm'
import { generationClientFromV5Env, reviewClientFromV5Env } from './cli'
import { databaseQuery, generateCanonicalArtifact, loadCanonicalScene, type OutlineScene, type OutlineSubScene } from './pipeline'
import type { CanonicalCheckpoint } from './pipeline'

loadLocalEnv(process.cwd())
const DATA_DIR = path.resolve(process.env.V6_DATA_DIR || '.temp/data/v6')
const CANONICAL_DIR = path.join(DATA_DIR, 'canonical')
const CHECKPOINT_DIR = path.join(DATA_DIR, 'checkpoints')
const CONCURRENCY = Math.min(6, Math.max(1, Number(process.env.V6_CANONICAL_CONCURRENCY) || 3))
const OUTER_ATTEMPTS = Math.min(10, Math.max(1, Number(process.env.V6_CANONICAL_OUTER_ATTEMPTS) || 5))
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
const dryRun = process.argv.includes('--dry-run')

function loadOutline(): { scene: OutlineScene; sub: OutlineSubScene }[] {
  const root = path.resolve('prepare/scene-v4/scenes')
  const scenes = JSON.parse(fs.readFileSync(path.join(root, 'scenes.json'), 'utf8')) as OutlineScene[]
  const byId = new Map(scenes.map((s) => [s.id, s]))
  const tasks: { scene: OutlineScene; sub: OutlineSubScene }[] = []
  for (const name of fs.readdirSync(path.join(root, 'sub-scenes')).filter((n) => n.endsWith('.json')).sort()) {
    const outline = JSON.parse(fs.readFileSync(path.join(root, 'sub-scenes', name), 'utf8'))
    const scene = byId.get(outline.sceneId); if (!scene) throw new Error('OUTLINE_SCENE_UNKNOWN: ' + outline.sceneId)
    for (const sub of outline.subScenes as OutlineSubScene[]) if (!only || sub.id === only) tasks.push({ scene, sub })
  }
  return tasks
}
function checkpointPath(subId: string) { return path.join(CHECKPOINT_DIR, subId + '.json') }
function loadCheckpoint(subId: string): CanonicalCheckpoint | undefined {
  const p = checkpointPath(subId)
  if (!fs.existsSync(p)) return undefined
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return undefined }
}
async function main() {
  const tasks = loadOutline().filter(({ sub }) => !fs.existsSync(path.join(CANONICAL_DIR, sub.sceneId, sub.id + '.json')))
  console.log('CANONICAL_QUEUE', JSON.stringify({ pending: tasks.length, concurrency: CONCURRENCY, outerAttempts: OUTER_ATTEMPTS, only: only || 'all' }))
  if (dryRun || !tasks.length) return
  if (!process.env.DATABASE_URL) throw new Error('MISSING_DATABASE_URL')
  const client = generationClientFromV5Env(); const reviewer = reviewClientFromV5Env()
  if (client.model.trim() === reviewer.model.trim()) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  const dbq = databaseQuery(process.env.DATABASE_URL)
  const canonicalScenes = new Map<string, any>()
  for (const { scene } of tasks) if (!canonicalScenes.has(scene.id)) { const c = await loadCanonicalScene(dbq, scene.id); if (!c) throw new Error('CANONICAL_SCENE_NOT_FOUND: ' + scene.id); canonicalScenes.set(scene.id, c) }
  fs.mkdirSync(CHECKPOINT_DIR, { recursive: true })
  let cursor = 0, ok = 0, failed = 0, balanceError = ''
  async function worker() {
    while (cursor < tasks.length && !balanceError) {
      const { scene, sub } = tasks[cursor++]
      let passed = false
      for (let attempt = 1; attempt <= OUTER_ATTEMPTS && !balanceError; attempt++) {
        const events: string[] = []
        try {
          const checkpoint = loadCheckpoint(sub.id)
          const artifact = await generateCanonicalArtifact(scene, canonicalScenes.get(scene.id), sub, {
            client, reviewer, maxAttempts: 3, atomicPractice: true, atomicResources: true, planFirst: true, checkpoint,
            onCheckpoint: (cp) => fs.writeFileSync(checkpointPath(sub.id), JSON.stringify(cp)),
            onEvent: (e) => { if (e.event !== 'stage_model_response') events.push(JSON.stringify(e)) },
          })
          fs.mkdirSync(path.join(CANONICAL_DIR, sub.sceneId), { recursive: true })
          fs.writeFileSync(path.join(CANONICAL_DIR, sub.sceneId, sub.id + '.json'), JSON.stringify(artifact, null, 2))
          fs.rmSync(checkpointPath(sub.id), { force: true })
          fs.writeFileSync(path.join(DATA_DIR, 'canonical-' + sub.id + '.log'), events.join('\n'))
          passed = true; ok++; console.log('PASS', sub.id, 'attempt=' + attempt); break
        } catch (e: any) {
          const msg = String(e?.message || e)
          fs.writeFileSync(path.join(DATA_DIR, 'canonical-' + sub.id + '.log'), events.join('\n') + '\nFAIL ' + msg)
          if (/INSUFFICIENT_MODEL_BALANCE|402/.test(msg)) { balanceError = msg; break }
          console.error('RETRY', sub.id, 'attempt=' + attempt, msg.slice(0, 180))
        }
      }
      if (!passed && !balanceError) { failed++; console.error('FAIL', sub.id, 'after', OUTER_ATTEMPTS, 'attempts') }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, () => worker()))
  console.log('CANONICAL_DONE', JSON.stringify({ ok, failed, pendingAfterStop: tasks.length - cursor, balanceError: balanceError.slice(0, 200) }))
  if (balanceError) throw new Error(balanceError)
  if (failed) process.exitCode = 1
}
main().catch((e) => { console.error(String(e?.message || e)); process.exitCode = 1 })
