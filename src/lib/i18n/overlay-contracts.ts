import type { ContentEntityType } from './content-hash'

/**
 * Localization overlay wire contracts.
 *
 * Canonical rows stay in the target language (English); an overlay only carries
 * the support-language fields listed here. These rules are deliberately pure
 * and dependency-free so the same schema gates publication and every runtime read.
 *
 * Two modes have different jobs:
 * - render: existing published rows are partial by design (e.g. a phrase overlay
 *   may omit optional tips). Validate only supplied fields and ID alignment, and
 *   let the merge layer fall back field-by-field to canonical.
 * - publish: new writes must carry every required field and complete canonical
 *   collections. Do not label an incomplete draft as a published overlay.
 */

export interface AlignedTextEntry {
  id: string
  translation: string
}

export interface TopicOverlayPayload {
  name: string
  description: string
}

export interface SceneOverlayPayload {
  name: string
  description: string
  tags: string[]
}

export type SubSceneOverlayPayload = TopicOverlayPayload

export interface QaPairOverlayPayload {
  triggerTranslation: string
  scenarioHint: string
  usageNote: string
  learningGoal?: string
  followUps: AlignedTextEntry[]
  alternatives: AlignedTextEntry[]
  vocabulary: Array<{ id: string; meaning: string }>
}

export interface PracticeQuestionOverlayPayload {
  situation?: string
  intent?: string
  hint?: string
  explanation?: string
  intentOptions?: Array<{ id: string; text: string }>
}

export interface PhraseOverlayPayload {
  translation: string
  pronunciationTips: string
}

export interface PhraseExampleOverlayPayload {
  translation: string
  title?: string
  desc?: string
  usage?: string
}

export interface VocabularyOverlayPayload {
  meaning: string
  /** Optional and intentionally partial: only provably aligned example glosses are stored. */
  examples?: AlignedTextEntry[]
}

export interface DictionaryOverlayPayload {
  label: string
}

export interface OverlayPayloadByEntity {
  topic: TopicOverlayPayload
  scene: SceneOverlayPayload
  sub_scene: SubSceneOverlayPayload
  qa_pair: QaPairOverlayPayload
  practice_question: PracticeQuestionOverlayPayload
  phrase: PhraseOverlayPayload
  phrase_example: PhraseExampleOverlayPayload
  vocabulary: VocabularyOverlayPayload
  dictionary: DictionaryOverlayPayload
}

export type OverlayPayload<E extends ContentEntityType> = OverlayPayloadByEntity[E]
export type OverlayValidationMode = 'render' | 'publish'

export type OverlayIssueCode =
  | 'not_object'
  | 'empty_payload'
  | 'invalid_canonical'
  | 'missing_field'
  | 'unknown_field'
  | 'invalid_type'
  | 'empty_string'
  | 'invalid_item'
  | 'invalid_length'
  | 'empty_array'
  | 'duplicate_id'
  | 'unknown_id'
  | 'missing_id'

/** Only paths, codes and generic messages are exposed; never the offending value. */
export interface OverlayValidationIssue {
  path: string
  code: OverlayIssueCode
  message: string
}

export type OverlayValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: OverlayValidationIssue[] }

export function validateOverlayPayload<E extends ContentEntityType>(
  entityType: E,
  canonical: Record<string, unknown>,
  payload: unknown,
  options: { mode: 'publish' },
): OverlayValidationResult<OverlayPayload<E>>
export function validateOverlayPayload<E extends ContentEntityType>(
  entityType: E,
  canonical: Record<string, unknown>,
  payload: unknown,
  options?: { mode?: 'render' },
): OverlayValidationResult<Partial<OverlayPayload<E>>>
export function validateOverlayPayload<E extends ContentEntityType>(
  entityType: E,
  canonical: Record<string, unknown>,
  payload: unknown,
  options?: { mode?: OverlayValidationMode },
): OverlayValidationResult<Partial<OverlayPayload<E>>>
export function validateOverlayPayload<E extends ContentEntityType>(
  entityType: E,
  canonical: Record<string, unknown>,
  payload: unknown,
  options: { mode?: OverlayValidationMode } = {},
): OverlayValidationResult<Partial<OverlayPayload<E>>> {
  const mode = options.mode ?? 'render'
  const issues: OverlayValidationIssue[] = []
  if (!isRecord(payload)) {
    return failure('$', 'not_object', 'overlay payload must be a JSON object')
  }
  if (mode === 'render' && Object.keys(payload).length === 0) {
    return failure('$', 'empty_payload', 'published overlay must carry at least one localized field')
  }
  const ctx: Context = { entityType, canonical, payload, mode, issues }
  switch (entityType) {
    case 'topic':
      validateTextField(ctx, payload, 'name', 'name', mode === 'publish')
      validateTextField(ctx, payload, 'description', 'description', mode === 'publish')
      allowOnly(ctx, payload, ['name', 'description'], '')
      break
    case 'sub_scene':
      validateTextField(ctx, payload, 'name', 'name', mode === 'publish')
      validateTextField(ctx, payload, 'description', 'description', mode === 'publish')
      allowOnly(ctx, payload, ['name', 'description'], '')
      break
    case 'scene':
      validateTextField(ctx, payload, 'name', 'name', mode === 'publish')
      validateTextField(ctx, payload, 'description', 'description', mode === 'publish')
      validateTags(ctx, canonical)
      allowOnly(ctx, payload, ['name', 'description', 'tags'], '')
      break
    case 'qa_pair':
      validateQaPair(ctx)
      break
    case 'practice_question':
      validatePracticeQuestion(ctx)
      break
    case 'phrase':
      validateTextField(ctx, payload, 'translation', 'translation', mode === 'publish')
      validateTextField(ctx, payload, 'pronunciationTips', 'pronunciationTips', mode === 'publish')
      allowOnly(ctx, payload, ['translation', 'pronunciationTips'], '')
      break
    case 'phrase_example':
      validateTextField(ctx, payload, 'translation', 'translation', mode === 'publish')
      validateTextField(ctx, payload, 'title', 'title', false)
      validateTextField(ctx, payload, 'desc', 'desc', false)
      validateTextField(ctx, payload, 'usage', 'usage', false)
      allowOnly(ctx, payload, ['translation', 'title', 'desc', 'usage'], '')
      break
    case 'vocabulary':
      validateTextField(ctx, payload, 'meaning', 'meaning', mode === 'publish')
      // Examples are optional: runtime publishes only aligned subsets and [] means
      // no matched example (the field was present but everything fell back).
      validateReferences(ctx, payload, 'examples', 'translation', vocabularyCanonicalIds(canonical), false, false, true)
      allowOnly(ctx, payload, ['meaning', 'examples'], '')
      break
    case 'dictionary':
      validateTextField(ctx, payload, 'label', 'label', mode === 'publish')
      allowOnly(ctx, payload, ['label'], '')
      break
    default: {
      const unreachable: never = entityType
      void unreachable
      addIssue(ctx, '$', 'invalid_canonical', 'unsupported overlay entity type')
    }
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, value: payload as Partial<OverlayPayload<E>> }
}

/** Publication gate: complete, well-typed and aligned before a row may claim `published`. */
export function validateOverlayForPublish<E extends ContentEntityType>(
  entityType: E,
  canonical: Record<string, unknown>,
  payload: unknown,
): OverlayValidationResult<OverlayPayload<E>> {
  return validateOverlayPayload(entityType, canonical, payload, { mode: 'publish' })
}

/**
 * A runtime rejection is an ID-alignment problem only when every issue is about
 * canonical IDs. Shape/type issues stay `invalid_payload`; mixed failures prefer
 * the payload classification so a format bug is not hidden behind a mapping label.
 */
export function isOverlayIdAlignmentFailure(issues: readonly OverlayValidationIssue[]): boolean {
  return issues.length > 0 && issues.every((issue) => issue.code === 'duplicate_id' || issue.code === 'unknown_id' || issue.code === 'missing_id')
}

type CanonicalRecord = Record<string, unknown>

interface Context {
  entityType: ContentEntityType
  canonical: CanonicalRecord
  payload: CanonicalRecord
  mode: OverlayValidationMode
  issues: OverlayValidationIssue[]
}

function failure<T>(path: string, code: OverlayIssueCode, message: string): OverlayValidationResult<T> {
  return { ok: false, issues: [{ path, code, message }] }
}

function isRecord(value: unknown): value is CanonicalRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOwn(record: CanonicalRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

function addIssue(ctx: Context, path: string, code: OverlayIssueCode, message: string): void {
  ctx.issues.push({ path, code, message })
}

function allowOnly(ctx: Context, record: CanonicalRecord, allowed: readonly string[], prefix: string): void {
  for (const key of Object.keys(record)) {
    if (allowed.includes(key)) continue
    addIssue(ctx, prefix ? `${prefix}.${key}` : key, 'unknown_field', `field "${key}" is not part of the ${ctx.entityType} overlay contract`)
  }
}

/**
 * Validate one text field. Missing fields are ignored in render mode (partial
 * legacy rows) and rejected on publication when `requiredOnPublish` is true.
 * Null, arrays, numbers and blank strings are always invalid when supplied.
 */
function validateTextField(
  ctx: Context,
  record: CanonicalRecord,
  key: string,
  path: string,
  requiredOnPublish: boolean,
): void {
  if (!hasOwn(record, key)) {
    if (ctx.mode === 'publish' && requiredOnPublish) addIssue(ctx, path, 'missing_field', `required field "${key}" is missing`)
    return
  }
  const value = record[key]
  if (typeof value !== 'string') {
    addIssue(ctx, path, 'invalid_type', `field "${key}" must be a non-empty string`)
  } else if (!value.trim()) {
    addIssue(ctx, path, 'empty_string', `field "${key}" must not be blank`)
  }
}

function validateTags(ctx: Context, canonical: CanonicalRecord): void {
  const payload = ctx.payload
  const canonicalTags = Array.isArray(canonical.tags) ? canonical.tags : []
  if (!hasOwn(payload, 'tags')) {
    if (ctx.mode === 'publish') addIssue(ctx, 'tags', 'missing_field', 'required field "tags" is missing')
    return
  }
  const value = payload.tags
  if (!Array.isArray(value)) {
    addIssue(ctx, 'tags', 'invalid_type', 'field "tags" must be an array of non-empty strings')
    return
  }
  if (value.length === 0 && canonicalTags.length > 0) {
    addIssue(ctx, 'tags', 'empty_array', 'field "tags" must not be empty when canonical tags exist')
  }
  if (ctx.mode === 'publish' && value.length !== canonicalTags.length) {
    addIssue(ctx, 'tags', 'invalid_length', 'field "tags" must contain exactly one entry per canonical tag')
  }
  value.forEach((tag, index) => {
    const path = `tags[${index}]`
    if (typeof tag !== 'string') addIssue(ctx, path, 'invalid_type', 'tag must be a non-empty string')
    else if (!tag.trim()) addIssue(ctx, path, 'empty_string', 'tag must not be blank')
  })
}

function pickCanonicalList(canonical: CanonicalRecord, camel: string, snake?: string): unknown[] {
  const value = canonical[camel] ?? (snake ? canonical[snake] : undefined)
  return Array.isArray(value) ? value : []
}

function canonicalIds(items: readonly unknown[]): string[] {
  const ids: string[] = []
  for (const item of items) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) continue
    ids.push(item.id)
  }
  return ids
}

/**
 * Mirrors extractCanonicalExamples: jsonb may arrive as a string and legacy
 * examples without an id are addressable through read-only `legacy_N` aliases.
 * Runtime saves legitimately persist those aliases in the overlay.
 */
function vocabularyCanonicalIds(canonical: CanonicalRecord): string[] {
  let list: unknown = canonical.examples
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const ids: string[] = []
  list.forEach((item, index) => {
    if (!isRecord(item) || typeof item.en !== 'string' || !item.en) return
    ids.push(typeof item.id === 'string' && item.id.trim() ? item.id : `legacy_${index + 1}`)
  })
  return ids
}

/**
 * Validate `{ id, <valueField> }[]` against canonical item IDs. Every supplied
 * entry must be an object with exactly those two fields; IDs are exact strings
 * (never model-invented order/count). Render tolerates missing canonical IDs;
 * publish requires full coverage when `requireCompleteOnPublish` is true.
 */
function validateReferences(
  ctx: Context,
  record: CanonicalRecord,
  field: string,
  valueField: string,
  canonicalItemIds: readonly string[],
  requiredOnPublish: boolean,
  requireCompleteOnPublish: boolean,
  allowEmptyWhenCanonicalExists = false,
): void {
  if (!hasOwn(record, field)) {
    if (ctx.mode === 'publish' && requiredOnPublish) addIssue(ctx, field, 'missing_field', `required field "${field}" is missing`)
    return
  }
  const entries = record[field]
  if (!Array.isArray(entries)) {
    addIssue(ctx, field, 'invalid_type', `field "${field}" must be an array of { id, ${valueField} } entries`)
    return
  }
  const canonicalSet = new Set(canonicalItemIds)
  const seen = new Set<string>()
  if (entries.length === 0 && canonicalItemIds.length > 0 && ctx.mode === 'render' && !allowEmptyWhenCanonicalExists) {
    addIssue(ctx, field, 'empty_array', `field "${field}" must not be empty when canonical entries exist`)
  }
  entries.forEach((entry, index) => {
    const entryPath = `${field}[${index}]`
    if (!isRecord(entry)) {
      addIssue(ctx, entryPath, 'invalid_item', `entry must be an object with exactly "id" and "${valueField}"`)
      return
    }
    allowOnly(ctx, entry, ['id', valueField], entryPath)
    validateTextField(ctx, entry, 'id', `${entryPath}.id`, true)
    validateTextField(ctx, entry, valueField, `${entryPath}.${valueField}`, true)
    const id = entry.id
    if (typeof id !== 'string' || !id.trim()) return
    if (seen.has(id)) {
      addIssue(ctx, `${entryPath}.id`, 'duplicate_id', `id "${id}" appears more than once in "${field}"`)
      return
    }
    seen.add(id)
    if (!canonicalSet.has(id)) {
      addIssue(ctx, `${entryPath}.id`, 'unknown_id', `id "${id}" does not exist in canonical "${field}"`)
    }
  })
  if (ctx.mode === 'publish' && requireCompleteOnPublish) {
    for (const id of canonicalItemIds) {
      if (seen.has(id)) continue
      addIssue(ctx, field, 'missing_id', `canonical id "${id}" requires an entry in "${field}"`)
    }
  }
}

function validateQaPair(ctx: Context): void {
  const { canonical, payload } = ctx
  const publish = ctx.mode === 'publish'
  validateTextField(ctx, payload, 'triggerTranslation', 'triggerTranslation', publish)
  validateTextField(ctx, payload, 'scenarioHint', 'scenarioHint', publish)
  validateTextField(ctx, payload, 'usageNote', 'usageNote', publish)
  validateTextField(ctx, payload, 'learningGoal', 'learningGoal', false)
  validateReferences(ctx, payload, 'followUps', 'translation', canonicalIds(pickCanonicalList(canonical, 'followUps', 'follow_ups')), publish, true)
  validateReferences(ctx, payload, 'alternatives', 'translation', canonicalIds(pickCanonicalList(canonical, 'alternatives')), publish, true)
  validateReferences(ctx, payload, 'vocabulary', 'meaning', canonicalIds(pickCanonicalList(canonical, 'vocabulary')), publish, true)
  allowOnly(ctx, payload, ['triggerTranslation', 'scenarioHint', 'usageNote', 'learningGoal', 'followUps', 'alternatives', 'vocabulary'], '')
}

function validatePracticeQuestion(ctx: Context): void {
  const { canonical, payload } = ctx
  const publish = ctx.mode === 'publish'
  const content = isRecord(canonical.content) ? canonical.content : canonical
  const questionType = canonical.type ?? canonical.questionType ?? canonical.question_type
  const textField = (field: string, requiredOnPublish: boolean): void => {
    validateTextField(ctx, payload, field, field, publish && requiredOnPublish)
  }
  switch (questionType) {
    case 'CONTROLLED_OUTPUT':
      textField('situation', true)
      textField('hint', true)
      textField('intent', true)
      textField('explanation', false)
      allowOnly(ctx, payload, ['situation', 'hint', 'intent', 'explanation'], '')
      return
    case 'FREE_OUTPUT':
      textField('situation', true)
      textField('intent', true)
      textField('hint', false)
      textField('explanation', false)
      allowOnly(ctx, payload, ['situation', 'intent', 'hint', 'explanation'], '')
      return
    case 'LISTENING': {
      const optionIds = canonicalIds(Array.isArray(content.intentOptions) ? content.intentOptions : [])
      if (optionIds.length === 0) {
        addIssue(ctx, 'intentOptions', 'invalid_canonical', 'LISTENING canonical content needs intentOptions with stable ids')
      }
      textField('explanation', true)
      validateReferences(ctx, payload, 'intentOptions', 'text', optionIds, publish, true)
      allowOnly(ctx, payload, ['explanation', 'intentOptions'], '')
      return
    }
    default:
      addIssue(ctx, 'type', 'invalid_canonical', 'practice question type is not supported by the overlay contract')
  }
}
