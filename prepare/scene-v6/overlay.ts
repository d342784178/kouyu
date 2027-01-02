import type { LlmClient } from './llm'
import type { OverlayGenerationResult, OverlayEntityType } from './types'
import { getLocaleConfig, type LocaleConfig } from '../../src/i18n/locales'
import { computeContentSourceHash, projectCanonicalForHash, type ContentEntityType } from '../../src/lib/i18n/content-hash'
import { validateOverlayForPublish, type OverlayValidationIssue } from '../../src/lib/i18n/overlay-contracts'
import { OVERLAY_PROMPT_VERSION, type ModelReviewIssue } from './types'
import { reviewWithClient } from './llm'
import { REVIEW_OVERLAY_SYSTEM, buildOverlayUser, expectedOverlayKeys, overlaySystem, translatablePaths } from './prompts'
import { neon } from '@neondatabase/serverless'

// --- v5-overlay ---
/** V5 phase 2: localized overlays, addressed only by canonical DB identity. */

export const V5_OVERLAY_TYPES = ['sub_scene', 'qa_pair', 'practice_question'] as const
export type V5OverlayType = (typeof V5_OVERLAY_TYPES)[number]
export function isV5OverlayType(value: string): value is V5OverlayType { return (V5_OVERLAY_TYPES as readonly string[]).includes(value) }
export interface OverlayDeps { client: LlmClient; reviewer: LlmClient; maxAttempts?: number; onEvent?: (event: Record<string, unknown>) => void }

/** Only (entity type, canonical DB key) is accepted; no outline, translation draft or old *_cn field enters this path. */
export async function generateOverlayFromDatabase(repo: Pick<OverlayRepository, 'loadCanonical'>, entityType: V5OverlayType, canonicalId: string, locale: string, deps: OverlayDeps): Promise<OverlayGenerationResult> {
  if (!isV5OverlayType(entityType)) throw new Error('OVERLAY_UNSUPPORTED_V5_ENTITY: ' + String(entityType))
  if (getLocaleConfig(locale as any).code !== locale || !getLocaleConfig(locale as any).translatesTarget) throw new Error('OVERLAY_LOCALE_UNSUPPORTED: ' + locale)
  if (!canonicalId.trim()) throw new Error('OVERLAY_CANONICAL_ID_MISSING')
  const canonical = await repo.loadCanonical(entityType, canonicalId)
  if (!canonical) throw new Error('OVERLAY_CANONICAL_ROW_NOT_FOUND: ' + entityType + ':' + canonicalId)
  return await generateOverlay(entityType as OverlayEntityType, canonical, locale, deps)
}
export function overlayRepository(databaseUrl: string): OverlayRepository { return createOverlayRepository(databaseUrl) }

// --- overlay-generate ---
export class OverlayQualityError extends Error {
  constructor(readonly stage: 'deterministic' | 'semantic-review', readonly details: readonly string[]) {
    super(`OVERLAY_QUALITY_FAILED [${stage}]: ${details.slice(0, 8).join(' | ')}`.slice(0, 2000)); this.name = 'OverlayQualityError'
  }
}

export interface OverlayGenerationDeps {
  client: LlmClient
  reviewer: LlmClient
  maxAttempts?: number
  onEvent?: (event: Record<string, unknown>) => void
}

function trimDeep(value: unknown): unknown {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map(trimDeep)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, trimDeep(item)]))
  return value
}

function atPointer(root: unknown, pointer: string): string {
  let node: any = root
  for (const raw of pointer.split('/').slice(1)) { const key = raw.replace(/~1/g, '/').replace(/~0/g, '~'); node = Array.isArray(node) ? node[Number(key)] : node?.[key] }
  return typeof node === 'string' ? node : ''
}

/** Deterministic gate reuses the EXACT publication contract consumed at runtime. No duplicate field rules. */
export function checkOverlayDraft(entityType: OverlayEntityType, semantic: Record<string, any>, draft: unknown, locale: LocaleConfig): { errors: string[]; payload: Record<string, unknown> | null } {
  const normalized = trimDeep(draft)
  if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) return { errors: ['payload must be a JSON object'], payload: null }
  const payload = normalized as Record<string, unknown>
  const errors: string[] = []
  const expected = expectedOverlayKeys(entityType, semantic).slice().sort()
  const actual = Object.keys(payload).slice().sort()
  if (actual.join('|') !== expected.join('|')) errors.push(`top-level fields must be exactly: ${expected.join(', ')}; got ${actual.join(', ') || '(none)'}`)
  const verdict = validateOverlayForPublish(entityType, semantic, payload)
  if (!verdict.ok) { for (const issue of verdict.issues as OverlayValidationIssue[]) errors.push(`${issue.path} [${issue.code}] ${issue.message}`); return { errors, payload: null } }
  if (errors.length) return { errors, payload: null }
  // The published runtime validator proves shape and ID alignment; the script adds only target-language presence checks here.
  if (locale.code !== 'zh' && locale.code !== 'ja') throw new Error(`OVERLAY_LANGUAGE_GATE_UNSUPPORTED: ${locale.code}`)
  const script = locale.code === 'ja' ? /[\u3040-\u30ff\u3400-\u9fff]/ : /[\u3400-\u9fff]/
  for (const pointer of translatablePaths(entityType, semantic, payload)) {
    const value = atPointer(payload, pointer)
    if (!script.test(value)) errors.push(`${pointer} must contain natural ${locale.promptName} prose, not only Latin text or codes`)
  }
  return errors.length ? { errors, payload: null } : { errors: [], payload }
}

/** Input is one canonical database row (never an old translation). Output is a reviewed draft payload; publishing is a separate explicit repository action. */
export async function generateOverlay(entityType: OverlayEntityType, canonicalRow: Record<string, unknown>, localeCode: string, deps: OverlayGenerationDeps): Promise<OverlayGenerationResult> {
  const locale = getLocaleConfig(localeCode as any)
  if (locale.code !== localeCode) throw new Error(`OVERLAY_LOCALE_UNSUPPORTED: ${localeCode}`)
  if (!locale.translatesTarget) throw new Error(`OVERLAY_LOCALE_IS_CANONICAL_TARGET: ${localeCode}`)
  const canonical = canonicalRow as Record<string, any>
  const canonicalId = typeof canonical.id === 'string' ? canonical.id : ''
  if (!canonicalId.trim()) throw new Error('OVERLAY_CANONICAL_ID_MISSING')
  if (!deps.reviewer.reviewer) throw new Error('REVIEWER_MUST_BE_INDEPENDENT_CLIENT')
  if (deps.reviewer.model.trim() === deps.client.model.trim()) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  const semantic = projectCanonicalForHash(entityType as ContentEntityType, canonicalRow)
  if (Object.keys(semantic).length < 2 || expectedOverlayKeys(entityType, semantic).length === 0) throw new Error('OVERLAY_CANONICAL_UNSUPPORTED_TYPE_OR_SHAPE')
  const sourceHash = computeContentSourceHash(entityType as ContentEntityType, canonicalRow, 'v1')
  const maxAttempts = Math.min(5, Math.max(1, deps.maxAttempts ?? 3))
  const emit = (event: Record<string, unknown>) => deps.onEvent?.({ ...event, entityType, canonicalId, locale: locale.code, model: deps.client.model, promptVersion: OVERLAY_PROMPT_VERSION })
  const system = overlaySystem(entityType, locale)
  let feedback: string[] = []
  let lastFailureStage: OverlayQualityError['stage'] = 'deterministic'
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    emit({ event: 'overlay_model_request', attempt })
    const raw = await deps.client.complete({ system, user: buildOverlayUser(entityType, semantic, locale, feedback.slice(0, 32)), maxTokens: 6500, temperature: 0.2 })
    const check = checkOverlayDraft(entityType, semantic, raw, locale)
    if (check.errors.length) {
      feedback = check.errors
      lastFailureStage = 'deterministic'
      emit({ event: 'overlay_gate_rejected', attempt, errors: check.errors.slice(0, 12), totalErrors: check.errors.length })
      continue
    }
    const payload = check.payload!
    emit({ event: 'overlay_review_request', attempt, reviewer: deps.reviewer.model })
    const issues: ModelReviewIssue[] = await reviewWithClient(deps.reviewer, REVIEW_OVERLAY_SYSTEM, { entityType, locale: locale.promptName, canonical: semantic, draft: payload }, 2400)
    if (issues.length) {
      feedback = issues.map((issue) => `${issue.path} [${issue.code}] ${issue.reason}`)
      lastFailureStage = 'semantic-review'
      emit({ event: 'overlay_semantic_review_rejected', attempt, issues })
      continue
    }
    emit({ event: 'overlay_review_passed', attempt, reviewer: deps.reviewer.model })
    return { entityType, canonicalId, locale: locale.code, payload, sourceHash, model: deps.client.model, promptVersion: OVERLAY_PROMPT_VERSION }
  }
  throw new OverlayQualityError(lastFailureStage, feedback)
}

// --- overlay-repo ---
const TABLE: Record<OverlayEntityType, string> = { topic: 'topics', scene: 'scenes', sub_scene: 'sub_scenes', qa_pair: 'qa_pairs', practice_question: 'practice_questions' }
export interface StoredOverlay { entityType: OverlayEntityType; entityId: string; locale: string; payload: Record<string, unknown>; status: string; sourceHash: string | null; hashVersion: string; source: string; model: string | null; promptVersion: string | null }
/** Optional query seam for offline unit tests. Production always uses Neon HTTP. */
export type OverlayQuery = (text: string, params?: unknown[]) => Promise<any[]>
export interface OverlayRepository {
  loadCanonical(entityType: OverlayEntityType, canonicalId: string): Promise<Record<string, unknown> | null>
  getOverlay(entityType: OverlayEntityType, canonicalId: string, locale: string): Promise<StoredOverlay | null>
  /** Draft-only. Validates the same contract as publish, never overwrites published/legacy/manual/runtime rows. */
  saveDraft(result: OverlayGenerationResult): Promise<StoredOverlay>
  /** Rechecks current canonical and draft, then locks that exact canonical snapshot and flips that exact reviewed draft in one database statement. */
  publishDraft(entityType: OverlayEntityType, canonicalId: string, locale: string): Promise<OverlayGenerationResult>
}

export function createOverlayRepository(databaseUrl: string, query?: OverlayQuery): OverlayRepository {
  let run: OverlayQuery
  if (query) run = query
  else {
    if (!databaseUrl?.trim()) throw new Error('MISSING_DATABASE_URL')
    const sql = neon(databaseUrl)
    run = async (text, params = []) => await sql.query(text, params) as any[]
  }
  async function rows(text: string, params: unknown[] = []): Promise<any[]> { return await run(text, params) }
  function table(entityType: OverlayEntityType): string { const name = TABLE[entityType]; if (!name) throw new Error('OVERLAY_UNSUPPORTED_ENTITY_TYPE: ' + String(entityType)); return name }
  function supportLocale(localeCode: string) {
    const locale = getLocaleConfig(localeCode as any)
    if (locale.code !== localeCode) throw new Error('OVERLAY_LOCALE_UNSUPPORTED: ' + localeCode)
    if (!locale.translatesTarget) throw new Error('OVERLAY_LOCALE_IS_CANONICAL_TARGET: ' + localeCode)
    return locale
  }
  async function loadCanonical(entityType: OverlayEntityType, canonicalId: string): Promise<Record<string, unknown> | null> {
    const name = table(entityType)
    const found = await rows('SELECT row_to_json(t) AS row FROM ' + name + ' t WHERE t.id = $1', [canonicalId])
    let row = found[0]?.row
    if (typeof row === 'string') row = JSON.parse(row)
    return row && typeof row === 'object' && !Array.isArray(row) ? row : null
  }
  async function getOverlay(entityType: OverlayEntityType, canonicalId: string, locale: string): Promise<StoredOverlay | null> {
    const found = await rows('SELECT entity_type, entity_id, locale, payload, status, source_hash, hash_version, source, model, prompt_version FROM content_localizations WHERE entity_type = $1 AND entity_id = $2 AND locale = $3', [entityType, canonicalId, locale])
    const r = found[0]; if (!r) return null
    let payload = r.payload; if (typeof payload === 'string') payload = JSON.parse(payload)
    return { entityType: r.entity_type, entityId: r.entity_id, locale: r.locale, payload, status: r.status, sourceHash: r.source_hash, hashVersion: r.hash_version, source: r.source, model: r.model ?? null, promptVersion: r.prompt_version ?? null }
  }
  return {
    loadCanonical, getOverlay,
    async saveDraft(result) {
      table(result.entityType)
      const locale = supportLocale(result.locale)
      if (!result.canonicalId?.trim()) throw new Error('OVERLAY_CANONICAL_ID_MISSING')
      if (!result.model?.trim() || !result.promptVersion?.trim()) throw new Error('OVERLAY_DRAFT_PROVENANCE_MISSING')
      const canonical = await loadCanonical(result.entityType, result.canonicalId)
      if (!canonical) throw new Error('OVERLAY_CANONICAL_ROW_NOT_FOUND: ' + result.canonicalId)
      const currentHash = computeContentSourceHash(result.entityType as ContentEntityType, canonical, 'v1')
      if (currentHash !== result.sourceHash) throw new Error('OVERLAY_DRAFT_STALE_BEFORE_SAVE')
      // A repository caller cannot bypass generation's shape/ID/language checks and poisons an existing draft.
      const semantic = projectCanonicalForHash(result.entityType as ContentEntityType, canonical)
      const checked = checkOverlayDraft(result.entityType, semantic, result.payload, locale)
      if (checked.errors.length || !checked.payload) throw new Error('OVERLAY_DRAFT_INVALID: ' + checked.errors.slice(0, 8).join(' | '))
      const existing = await getOverlay(result.entityType, result.canonicalId, result.locale)
      if (existing && !(existing.status === 'draft' && existing.source === 'llm')) throw new Error('OVERLAY_WRITE_PROTECTED: existing ' + existing.status + '/' + existing.source + ' row is not overwritten by this pipeline')
      const saved = await rows(
        "INSERT INTO content_localizations (entity_type, entity_id, locale, payload, status, source_hash, hash_version, source, model, prompt_version, reviewed_at) VALUES ($1,$2,$3,$4::jsonb,'draft',$5,'v1','llm',$6,$7,NULL) ON CONFLICT (entity_type, entity_id, locale) DO UPDATE SET payload = EXCLUDED.payload, status = 'draft', source_hash = EXCLUDED.source_hash, hash_version = 'v1', model = EXCLUDED.model, prompt_version = EXCLUDED.prompt_version, reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE content_localizations.status = 'draft' AND content_localizations.source = 'llm' RETURNING entity_id",
        [result.entityType, result.canonicalId, result.locale, JSON.stringify(checked.payload), result.sourceHash, result.model.trim(), result.promptVersion.trim()])
      if (!saved.length) throw new Error('OVERLAY_DRAFT_WRITE_REJECTED: row changed or is protected')
      return (await getOverlay(result.entityType, result.canonicalId, result.locale))!
    },
    async publishDraft(entityType, canonicalId, localeCode) {
      const canonicalTable = table(entityType)
      const locale = supportLocale(localeCode)
      const canonical = await loadCanonical(entityType, canonicalId); if (!canonical) throw new Error('OVERLAY_CANONICAL_ROW_NOT_FOUND: ' + canonicalId)
      const draft = await getOverlay(entityType, canonicalId, locale.code); if (!draft) throw new Error('OVERLAY_DRAFT_NOT_FOUND')
      if (draft.status !== 'draft' || draft.source !== 'llm') throw new Error('OVERLAY_PUBLISH_REQUIRES_LLM_DRAFT: found ' + draft.status + '/' + draft.source)
      const hash = computeContentSourceHash(entityType as ContentEntityType, canonical, 'v1')
      if (draft.sourceHash !== hash || draft.hashVersion !== 'v1') throw new Error('OVERLAY_DRAFT_STALE: canonical changed since draft was generated')
      const semantic = projectCanonicalForHash(entityType as ContentEntityType, canonical)
      const check = checkOverlayDraft(entityType, semantic, draft.payload, locale)
      if (check.errors.length) throw new Error('OVERLAY_DRAFT_INVALID: ' + check.errors.slice(0, 8).join(' | '))
      // One statement owns the concurrency boundary: first lock the exact canonical row that was validated, then flip the exact reviewed draft.
      // A concurrent canonical edit/delete makes the guarded SELECT FOR UPDATE return no row; a concurrent draft edit fails the payload/hash guards.
      const canonicalSnapshot = JSON.stringify(canonical)
      const changed = await rows(
        'WITH canonical_guard AS (SELECT c.id FROM ' + canonicalTable + ' c WHERE c.id = $2 AND to_jsonb(c) = $6::jsonb FOR UPDATE) ' +
        "UPDATE content_localizations SET status = 'published', reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE entity_type = $1 AND entity_id = $2 AND locale = $3 AND status = 'draft' AND source = 'llm' AND source_hash = $4 AND hash_version = 'v1' AND payload = $5::jsonb AND EXISTS (SELECT 1 FROM canonical_guard) RETURNING entity_id",
        [entityType, canonicalId, locale.code, hash, JSON.stringify(check.payload), canonicalSnapshot])
      if (!changed.length) throw new Error('OVERLAY_PUBLISH_STATE_CHANGED: draft, payload or canonical snapshot changed concurrently')
      return { entityType, canonicalId, locale: locale.code, payload: check.payload!, sourceHash: hash, model: draft.model ?? '', promptVersion: draft.promptVersion ?? '' }
    },
  }
}
