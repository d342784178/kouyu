#!/usr/bin/env node
/** Reusable structured data import for prepare/scene-v6 outputs. See prepare/scene-v6/INDEX.md. */
import fs from 'node:fs'
import path from 'node:path'
import { neon } from '@neondatabase/serverless'
import { loadLocalEnv } from './llm'
import { canonicalArtifactHash, insertCanonicalArtifact, validateCanonicalArtifact, type CanonicalArtifact } from './pipeline'
import { createOverlayRepository } from './overlay'
import type { OverlayGenerationResult } from './types'

loadLocalEnv(process.cwd())
const DATA_DIR = path.resolve(process.env.V6_DATA_DIR || '.temp/data/v6')
const args = process.argv.slice(2)
const cmd = args[0] || 'status'
const flag = (name: string) => args.includes('--' + name)
const value = (name: string) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined }
const apply = flag('apply')
const sql = neon(process.env.DATABASE_URL || '')
const query = async (text: string, params: unknown[] = []) => await sql.query(text, params) as any[]
const repo = createOverlayRepository(process.env.DATABASE_URL || '', query)

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : (e.name.endsWith('.json') ? [p] : [])
  }).sort()
}
function canonicalFiles(): string[] { return walk(path.join(DATA_DIR, 'canonical')) }
function overlayFiles(locale?: string, type?: string): string[] {
  const root = path.join(DATA_DIR, 'overlays')
  const locales = locale && locale !== 'all' ? [locale] : (fs.existsSync(root) ? fs.readdirSync(root).filter((x) => fs.statSync(path.join(root, x)).isDirectory()) : [])
  return locales.flatMap((loc) => {
    const ldir = path.join(root, loc)
    if (!fs.existsSync(ldir)) return []
    const types = type && type !== 'all' ? [type] : fs.readdirSync(ldir).filter((x) => fs.statSync(path.join(ldir, x)).isDirectory())
    return types.flatMap((t) => walk(path.join(ldir, t)))
  }).sort()
}

async function status() {
  const cf = canonicalFiles(), of = overlayFiles()
  const counts = await query('SELECT (SELECT count(*)::int FROM sub_scenes) AS sub_scenes, (SELECT count(*)::int FROM qa_pairs) AS qa_pairs, (SELECT count(*)::int FROM practice_questions) AS practice_questions, (SELECT count(*)::int FROM content_localizations WHERE entity_type IN (\'sub_scene\',\'qa_pair\',\'practice_question\')) AS sub_localizations')
  console.log(JSON.stringify({ dataDir: DATA_DIR, canonicalFiles: cf.length, overlayFiles: of.length, db: counts[0] }, null, 2))
}

async function clearSubSceneData() {
  if (!apply) throw new Error('PASS --apply TO CLEAR DATABASE ROWS')
  if (!process.env.DATABASE_URL) throw new Error('MISSING_DATABASE_URL')
  const backupDir = path.join(DATA_DIR, 'backup')
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const snapshot = {
    createdAt: new Date().toISOString(),
    sub_scenes: await query('SELECT * FROM sub_scenes ORDER BY id'),
    qa_pairs: await query('SELECT * FROM qa_pairs ORDER BY id'),
    practice_questions: await query('SELECT * FROM practice_questions ORDER BY id'),
    content_localizations: await query("SELECT * FROM content_localizations WHERE entity_type IN ('sub_scene','qa_pair','practice_question') ORDER BY entity_type, entity_id, locale"),
  }
  const backupPath = path.join(backupDir, 'pre-regeneration-' + stamp + '.json')
  fs.writeFileSync(backupPath, JSON.stringify(snapshot, null, 2))
  console.log('BACKUP', backupPath, JSON.stringify({ sub_scenes: snapshot.sub_scenes.length, qa_pairs: snapshot.qa_pairs.length, practice_questions: snapshot.practice_questions.length, localizations: snapshot.content_localizations.length }))
  const statements = [
    "DELETE FROM content_localizations WHERE entity_type IN ('sub_scene','qa_pair','practice_question')",
    'DELETE FROM practice_questions',
    'DELETE FROM qa_pairs',
    'DELETE FROM sub_scenes',
  ]
  await sql.transaction(statements.map((text) => sql.query(text)))
  console.log('CLEARED sub_scenes, qa_pairs, practice_questions and their content_localizations')
}

async function importCanonical(only?: string) {
  const files = canonicalFiles().filter((f) => !only || path.basename(f, '.json') === only)
  let ok = 0, failed = 0
  for (const file of files) {
    const artifact = JSON.parse(fs.readFileSync(file, 'utf8')) as CanonicalArtifact
    const id = artifact.subScene?.id || path.basename(file, '.json')
    try {
      const errors = validateCanonicalArtifact(artifact)
      if (errors.length) throw new Error('CANONICAL_ARTIFACT_INVALID: ' + errors.join(' | '))
      if (apply) {
        await query('DELETE FROM practice_questions WHERE sub_scene_id = $1::text', [id])
        await query('DELETE FROM qa_pairs WHERE sub_scene_id = $1::text', [id])
        await query('DELETE FROM sub_scenes WHERE id = $1::text', [id])
        const r = await insertCanonicalArtifact(query, artifact)
        console.log('IMPORTED canonical', id, JSON.stringify(r), 'sha=' + canonicalArtifactHash(artifact).slice(0, 12))
      } else console.log('DRY canonical', id, 'sha=' + canonicalArtifactHash(artifact).slice(0, 12))
      ok++
    } catch (e: any) { failed++; console.error('FAIL canonical', id, String(e?.message || e).slice(0, 300)) }
  }
  console.log('CANONICAL SUMMARY', JSON.stringify({ ok, failed, apply }))
  if (failed) process.exitCode = 1
}

async function importOverlays(locale?: string, type?: string, publish = false) {
  const files = overlayFiles(locale, type)
  let ok = 0, failed = 0
  for (const file of files) {
    const rel = path.relative(path.join(DATA_DIR, 'overlays'), file).split(path.sep)
    const [loc, entityType, idWithJson] = rel
    const id = path.basename(idWithJson, '.json')
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const result: OverlayGenerationResult = parsed.payload ? parsed : {
        entityType: entityType as any, canonicalId: id, locale: loc, payload: parsed,
        sourceHash: parsed.sourceHash || '', model: parsed.model || '', promptVersion: parsed.promptVersion || '',
      }
      if (apply) {
        if (publish) { const r = await repo.publishDraft(entityType as any, id, loc); console.log('PUBLISHED overlay', loc, entityType, id, 'sha=' + r.sourceHash.slice(0, 12)) }
        else { const r = await repo.saveDraft(result); console.log('IMPORTED overlay', loc, entityType, id, 'status=' + r.status, 'sha=' + r.sourceHash?.slice(0, 12)) }
      } else console.log('DRY overlay', loc, entityType, id)
      ok++
    } catch (e: any) { failed++; console.error('FAIL overlay', loc, entityType, id, String(e?.message || e).slice(0, 300)) }
  }
  console.log('OVERLAY SUMMARY', JSON.stringify({ ok, failed, apply, publish }))
  if (failed) process.exitCode = 1
}

async function main() {
  if (cmd === 'status') return await status()
  if (cmd === 'clear') return await clearSubSceneData()
  if (cmd === 'import') {
    const only = value('only')
    const locale = value('locale')
    const type = value('type')
    const canonical = flag('canonical') || (!flag('overlays') && !locale && !type)
    const overlays = flag('overlays') || Boolean(locale || type)
    if (canonical) await importCanonical(only)
    if (overlays) await importOverlays(locale, type, flag('publish'))
    return
  }
  throw new Error('UNKNOWN_COMMAND: ' + cmd + ' (status | clear | import)')
}
main().catch((e) => { console.error(String(e?.message || e)); process.exitCode = 1 })
