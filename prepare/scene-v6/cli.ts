import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalArtifactHash, databaseQuery, generateCanonicalArtifact, insertCanonicalArtifact, loadCanonicalScene, validateCanonicalArtifact, type CanonicalArtifact, type OutlineScene, type OutlineSubScene } from './pipeline'
import { generateOverlayFromDatabase, isV5OverlayType, overlayRepository } from './overlay'
import { createLlmClient, generationClientFromEnv, reviewClientFromEnv, type LlmClient } from './llm'

// --- cli ---
/** Automatic V5 CLI. canonical -> English canonical artifact; overlay -> zh draft; --publish -> gate-approved draft only. No human-signoff workflow is part of this entry. */

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT_DIR = path.resolve(HERE, '../scene-v4/scripts')
const REPO_ROOT = path.resolve(HERE, '../..')
const DEFAULT_CANONICAL = path.join(SCRIPT_DIR, '../data/canonical-v5')
const DEFAULT_OVERLAYS = path.join(SCRIPT_DIR, '../data/overlays-v5')
const LOCAL_ENV = path.join(REPO_ROOT, '.env.local')

function readLocalEnv(file = LOCAL_ENV) {
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue
    const i = t.indexOf('='); if (i <= 0) continue
    const k = t.slice(0, i).trim(); const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    if (!(k in process.env)) process.env[k] = v
  }
}
function parse(argv: string[]) { const values: Record<string, string> = {}; const flags = new Set<string>(); for (let i = 0; i < argv.length; i++) { const x = argv[i]; if (x === '--') continue; if (!x.startsWith('--')) throw new Error('UNEXPECTED_ARGUMENT: ' + x); const key = x.slice(2); if (['apply','publish','dry-run','validate-only','apply-only','help'].includes(key)) flags.add(key); else { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new Error('MISSING_OPTION_VALUE: --' + key); values[key] = v } } return { values, flags } }
function writeJson(file: string, value: unknown) { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = file + '.tmp-' + process.pid; fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8'); fs.renameSync(temp, file) }
function readJson(file: string): any { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function help() { console.log([
  'V5 English canonical + localized overlay pipeline',
  '  node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical [--scene ID] [--only SUB_ID] [--limit N] [--dry-run]',
  '  node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --validate-only',
  '  node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --apply-only --only SUB_ID',
  '  node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs overlay --type sub_scene|qa_pair --id DB_ID [--locale zh] [--apply]',
  '  node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs overlay --type sub_scene|qa_pair --id DB_ID --locale zh --publish',
  ].join('\n')) }
function loadOutline(sceneFilter?: string, only?: string, limit = 0) {
  const scenes = readJson(path.join(SCRIPT_DIR, '../scenes/scenes.json')) as OutlineScene[]
  if (!Array.isArray(scenes)) throw new Error('OUTLINE_SCENES_INVALID')
  const byId = new Map(scenes.map((s) => [s.id, s]))
  const tasks: { scene: OutlineScene; sub: OutlineSubScene }[] = []
  const dir = path.join(SCRIPT_DIR, '../scenes/sub-scenes')
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const outline = readJson(path.join(dir, name)); const scene = byId.get(outline.sceneId); if (!scene) throw new Error('OUTLINE_SCENE_UNKNOWN: ' + outline.sceneId)
    if (sceneFilter && scene.id !== sceneFilter) continue
    for (const sub of outline.subScenes as OutlineSubScene[]) { if (sub.sceneId !== scene.id) throw new Error('OUTLINE_SUBSCENE_MISMATCH: ' + sub.id); if (only && sub.id !== only) continue; tasks.push({ scene, sub }) }
  }
  return limit > 0 ? tasks.slice(0, limit) : tasks
}
function artifactPath(outDir: string, id: string) { return path.join(outDir, id + '.json') }
function overlayPath(outDir: string, locale: string, type: string, id: string) { return path.join(outDir, locale, type, id + '.json') }

export async function runCli(argv: string[]): Promise<void> {
  readLocalEnv()
  if (argv.includes('--help') || !argv.length) { help(); return }
  const command = argv[0]; const rest = argv.slice(1)
  if (command === 'canonical') return await runCanonical(parse(rest))
  if (command === 'overlay') return await runOverlay(parse(rest))
    throw new Error('UNKNOWN_COMMAND: ' + command)
}

async function runCanonical(args: ReturnType<typeof parse>) {
  const { values, flags } = args; const outDir = path.resolve(values.out || DEFAULT_CANONICAL)
  if (flags.has('validate-only')) {
    const files = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((n) => n.endsWith('.json')).sort() : []
    if (!files.length) throw new Error('NO_CANONICAL_ARTIFACTS: ' + outDir)
    let failed = 0
    for (const file of files) { const errors = validateCanonicalArtifact(readJson(path.join(outDir, file))); console.log((errors.length ? 'FAIL ' : 'OK   ') + file + (errors.length ? ' :: ' + errors.join(' | ') : '')); if (errors.length) failed++ }
    if (failed) process.exitCode = 1
    return
  }
  if (flags.has('apply-only')) {
    if (!values.only) throw new Error('APPLY_ONLY_REQUIRES_ONLY_SUBSCENE_ID')
    const artifact = readJson(artifactPath(outDir, values.only)) as CanonicalArtifact
    const inserted = await insertCanonicalArtifact(databaseQuery(process.env.DATABASE_URL || ''), artifact)
    console.log('APPLIED ' + values.only + ' ' + JSON.stringify(inserted) + ' sha256=' + canonicalArtifactHash(artifact))
    return
  }
  const tasks = loadOutline(values.scene, values.only, values.limit ? Number(values.limit) : 0)
  if (!tasks.length) throw new Error('NO_MATCHING_SUBSCENES')
  if (flags.has('dry-run')) { for (const { scene, sub } of tasks) console.log('PLAN canonical ' + scene.id + ' / ' + sub.id + ' ' + sub.name); return }
  const client = generationClientFromV5Env(); const reviewer = reviewClientFromV5Env()
  if (client.model.trim() === reviewer.model.trim()) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  let ok = 0; const failures: { subSceneId: string; error: string }[] = []
  for (const { scene, sub } of tasks) {
    const target = artifactPath(outDir, sub.id)
    if (!flags.has('apply') && fs.existsSync(target)) { console.log('SKIP existing ' + sub.id + ' (use --only to regenerate an unreleased artifact)'); continue }
    try {
      const dbq = databaseQuery(process.env.DATABASE_URL || ''); const canonicalScene = await loadCanonicalScene(dbq, scene.id)
      if (!canonicalScene) throw new Error('CANONICAL_SCENE_NOT_FOUND: ' + scene.id)
      console.log('GEN ' + sub.id + ' model=' + client.model + ' reviewer=' + reviewer.model)
      const captureDir = process.env.V5_CAPTURE_DIR ? path.resolve(process.env.V5_CAPTURE_DIR) : ''
      let responseSeq = 0
      const artifact = await generateCanonicalArtifact(scene, canonicalScene, sub, { client, reviewer, maxAttempts: Math.min(5, Math.max(1, Number(process.env.V5_MAX_ATTEMPTS) || 3)), atomicPractice: process.env.V5_PRACTICE_MODE !== 'whole', atomicResources: process.env.V5_RESOURCE_MODE !== 'whole', planFirst: process.env.V5_PLAN_MODE !== 'legacy' && process.env.V5_RESOURCE_MODE !== 'whole' && process.env.V5_PRACTICE_MODE !== 'whole', onEvent: (e) => {
        if (/passed|rejected|blocked|request/.test(String(e.event))) console.log('  ' + JSON.stringify(e))
        if (captureDir && (e.event === 'stage_model_response' || e.event === 'metadata_response')) { fs.mkdirSync(captureDir, { recursive: true }); responseSeq++; writeJson(path.join(captureDir, sub.id + '.' + String(responseSeq).padStart(2, '0') + '.' + e.event + '.' + String(e.stage || 'metadata').replace(/[^a-zA-Z0-9_-]+/g, '-') + '.' + e.attempt + '.json'), e) }
      } })
      writeJson(target, artifact)
      ok++
      let inserted: unknown = null
      if (flags.has('apply')) inserted = await insertCanonicalArtifact(dbq, artifact)
      console.log('OK ' + sub.id + ' ' + artifactPath(outDir, sub.id) + ' sha256=' + canonicalArtifactHash(artifact) + (inserted ? ' applied=' + JSON.stringify(inserted) : ' artifact-only'))
    } catch (error: any) { failures.push({ subSceneId: sub.id, error: String(error?.message ?? error) }); console.error('FAIL ' + sub.id + ' :: ' + String(error?.message ?? error)) }
  }
  console.log('DONE ok=' + ok + ' failed=' + failures.length)
  if (failures.length) process.exitCode = 1
}

async function runOverlay(args: ReturnType<typeof parse>) {
  const { values, flags } = args; const type = values.type || ''; const id = values.id || ''; const locale = values.locale || 'zh'; const outDir = path.resolve(values.out || DEFAULT_OVERLAYS)
  if (!isV5OverlayType(type)) throw new Error('OVERLAY_TYPE_REQUIRED: --type sub_scene|qa_pair')
  if (!id) throw new Error('OVERLAY_ID_REQUIRED: --id <canonical database key>')
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new Error('OVERLAY_ID_INVALID')
  if (locale !== 'zh') throw new Error('OVERLAY_LOCALE_UNSUPPORTED: ' + locale)
  const repo = overlayRepository(process.env.DATABASE_URL || '')
  if (flags.has('publish')) {
    if (flags.has('apply')) throw new Error('CHOOSE_EITHER_APPLY_OR_PUBLISH')
    const published = await repo.publishDraft(type, id, locale)
    console.log('PUBLISHED ' + type + ':' + id + ' locale=' + locale + ' sourceHash=' + published.sourceHash)
    return
  }
  const client = overlayClientFromV5Env(); const reviewer = reviewClientFromV5Env()
  if (client.model.trim() === reviewer.model.trim()) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  console.log('GEN overlay ' + type + ':' + id + ' locale=' + locale + ' model=' + client.model + ' reviewer=' + reviewer.model)
  const result = await generateOverlayFromDatabase(repo, type, id, locale, { client, reviewer, maxAttempts: 3, onEvent: (e) => { if (/passed|rejected|blocked|request/.test(String(e.event))) console.log('  ' + JSON.stringify(e)) } })
  writeJson(overlayPath(outDir, locale, type, id), result)
  console.log('OK ' + type + ':' + id + ' hash=' + result.sourceHash + ' artifact=' + overlayPath(outDir, locale, type, id))
  if (flags.has('apply')) { await repo.saveDraft(result); console.log('DRAFT_SAVED ' + type + ':' + id + ' (not published; run --publish after review)') }
}

// --- providers ---
type Env = Record<string, string | undefined>
function hasAll(env: Env, keys: string[]) { return keys.every((key) => Boolean(env[key]?.trim())) }

/** Prefer the explicit multilingual contract; legacy V5 names remain useful for the existing codekey deployment. */
export function generationClientFromV5Env(env: Env = process.env): LlmClient {
  if (hasAll(env, ['CONTENT_LLM_PROVIDER', 'CONTENT_LLM_API_BASE', 'CONTENT_LLM_API_KEY', 'CONTENT_LLM_MODEL'])) return generationClientFromEnv()
  const provider = env.V5_PROVIDER?.trim() || 'anthropic'
  if (provider !== 'openai' && provider !== 'anthropic') throw new Error('INVALID_MODEL_PROVIDER: V5_PROVIDER must be anthropic or openai')
  const apiBase = env.V5_API_BASE?.trim() || (provider === 'openai' ? 'https://integrate.api.nvidia.com/v1' : 'https://codekey.ai')
  const apiKey = env.V5_API_TOKEN?.trim() || env.NVIDIA_API_KEY?.trim() || ''
  return createLlmClient({ provider, apiBase, apiKey, model: env.V5_MODEL?.trim() || 'claude-sonnet-5-5' })
}

export function reviewClientFromV5Env(env: Env = process.env): LlmClient {
  if (hasAll(env, ['CONTENT_REVIEW_PROVIDER', 'CONTENT_REVIEW_API_BASE', 'CONTENT_REVIEW_API_KEY', 'CONTENT_REVIEW_MODEL'])) return reviewClientFromEnv()
  const provider = env.V5_REVIEW_PROVIDER?.trim() || 'openai'
  if (provider !== 'openai' && provider !== 'anthropic') throw new Error('INVALID_MODEL_PROVIDER: V5_REVIEW_PROVIDER must be openai or anthropic')
  const apiBase = env.V5_REVIEW_API_BASE?.trim() || (provider === 'openai' ? (env.V5_SEMANTIC_BASE?.trim() || 'https://open.bigmodel.cn/api/paas/v4') : 'https://codekey.ai')
  const apiKey = env.V5_REVIEW_API_KEY?.trim() || env.V5_SEMANTIC_TOKEN?.trim() || env.GLM_API_KEY?.trim() || ''
  const model = env.V5_REVIEW_MODEL?.trim() || env.V5_SEMANTIC_MODEL?.trim() || 'glm-4-flash'
  return { ...createLlmClient({ provider, apiBase, apiKey, model }), reviewer: true }
}

/** Overlay translation defaults to Claude Haiku 5.5 (Anthropic protocol), falling back to GLM-4-flash when only GLM_API_KEY is present. Override with V5_OVERLAY_* env vars. */
export function overlayClientFromV5Env(env: Env = process.env): LlmClient {
  if (hasAll(env, ['V5_OVERLAY_API_BASE', 'V5_OVERLAY_API_KEY', 'V5_OVERLAY_MODEL'])) return createLlmClient({ provider: (env.V5_OVERLAY_PROVIDER?.trim() || 'openai') as 'openai' | 'anthropic', apiBase: String(env.V5_OVERLAY_API_BASE), apiKey: String(env.V5_OVERLAY_API_KEY), model: String(env.V5_OVERLAY_MODEL) })
  const apiKey = env.V5_OVERLAY_API_KEY?.trim() || env.V5_API_TOKEN?.trim() || ''
  if (apiKey) return createLlmClient({ provider: (env.V5_OVERLAY_PROVIDER?.trim() || 'anthropic') as 'openai' | 'anthropic', apiBase: env.V5_OVERLAY_API_BASE?.trim() || 'https://codekey.ai', apiKey, model: env.V5_OVERLAY_MODEL?.trim() || 'claude-haiku-5-5' })
  const glmKey = env.GLM_API_KEY?.trim() || ''
  if (glmKey) return createLlmClient({ provider: 'openai', apiBase: env.V5_OVERLAY_API_BASE?.trim() || 'https://open.bigmodel.cn/api/paas/v4', apiKey: glmKey, model: env.V5_OVERLAY_MODEL?.trim() || 'glm-4-flash' })
  throw new Error('MISSING_OVERLAY_API_KEY: set V5_API_TOKEN, GLM_API_KEY or V5_OVERLAY_API_KEY')
}
