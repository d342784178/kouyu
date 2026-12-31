import { CANONICAL_PROMPT_VERSION, type CanonicalSubSceneBundle, type ModelReviewIssue, type SubSceneContext, type CanonicalPracticeQuestion, type CanonicalQaPair } from './types'
import type { LlmClient } from './llm'
import { assertMaterializedBundle, materializePractice, materializeQaPairs, mergeResources, practiceBlueprint, validatePracticeProposal, validateQaProposal, validateResourceProposal, isEnglishProse } from './validate'
import { buildPracticeUser, buildQaUser, buildResourceUser, PRACTICE_SYSTEM, QA_SYSTEM, RESOURCE_SYSTEM } from './prompts'
import { reviewCanonicalWithClient, reviewTargetedEvidenceWithClient } from './quality-rubric'
import { repairTargetedIssues, generateAtomicResources } from './resources'
import { isShapeError, SHAPE_HINT, SHAPE_TEMPERATURE } from './llm'
import { generateAtomicPractice, generateConditionalPractice } from './practice'
import { DIALOGUE_PLAN_SYSTEM, buildDialoguePlanUser, dropExchangeFromPlan, validateDialoguePlan, qaPlanConformanceErrors, checkPlanConsistency, type DialoguePlan } from './dialogue-plan'
import { createHash } from 'node:crypto'
import { neon } from '@neondatabase/serverless'

// --- generate ---
export class ContentQualityError extends Error {
  constructor(readonly stage: string, readonly details: readonly string[], message?: string) {
    super(message ?? `CONTENT_QUALITY_FAILED [${stage}]: ${details.slice(0, 6).join(' | ')}`.slice(0, 1800))
    this.name = 'ContentQualityError'
  }
}

export interface CanonicalGenerationDeps {
  client: LlmClient
  /** Must be a different model from `client`; its only output is a list of blocker/minor findings. */
  reviewer: LlmClient
  maxAttemptsPerStage?: number
  /** Opt-in item-by-item practice generation; whole-batch remains default for legacy callers. */
  atomicPractice?: boolean
  /** Opt-in per-QA resource requests so one missing followUps field cannot reject valid sibling resources. */
  atomicResources?: boolean
  /** New opt-in path: plan before dialogue, optional high-yield resources, bounded conditional practice, targeted evidence review. Requires both atomic modes. */
  planFirst?: boolean
  onEvent?: (event: Record<string, unknown>) => void
  /** Optional stage checkpoint to resume a failed outer attempt without regenerating accepted stages. */
  checkpoint?: CanonicalCheckpoint
  onCheckpoint?: (checkpoint: CanonicalCheckpoint) => void
}
export interface CanonicalCheckpoint { plan?: DialoguePlan; pairs?: any[]; resources?: Record<string, any> }

export interface CanonicalGenerationResult { bundle: CanonicalSubSceneBundle; model: string; reviewerModel: string; promptVersion: string }
export type ContentTable = 'scenes' | 'topics' | 'sub_scenes' | 'qa_pairs' | 'practice_questions'

const MAX_FEEDBACK_ITEMS = 5

/** Canonical content is born English. No input draft is accepted; every call starts from one canonical DB sub-scene. */
export async function generateCanonicalBundle(context: SubSceneContext, deps: CanonicalGenerationDeps): Promise<CanonicalGenerationResult> {
  const maxAttempts = Math.min(5, Math.max(1, deps.maxAttemptsPerStage ?? 3))
  if (!context.subSceneId.trim() || !context.subSceneName.trim() || !context.subSceneDescription.trim() || !context.sceneName.trim() || !context.category.trim()) throw new Error('CANONICAL_CONTEXT_INCOMPLETE')
  if (!deps.reviewer.reviewer) throw new Error('REVIEWER_MUST_BE_INDEPENDENT_CLIENT')
  if (deps.reviewer.model.trim() === deps.client.model.trim()) throw new Error('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
  const planFirst = deps.planFirst === true
  const deadline = Date.now() + 300_000
  if (planFirst && (!deps.atomicPractice || !deps.atomicResources)) throw new Error('PLAN_FIRST_REQUIRES_ATOMIC_RESOURCES_AND_PRACTICE')
  const emit = (event: Record<string, unknown>) => deps.onEvent?.({ ...event, model: deps.client.model, promptVersion: CANONICAL_PROMPT_VERSION })

  async function stage<T>(name: string, system: string, user: (feedback: readonly string[]) => string, accept: (raw: Record<string, unknown>) => { errors: string[]; value: T }, maxTokens: number): Promise<T> {
    let feedback: string[] = []
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (Date.now() > deadline) throw new Error('CANONICAL_BUDGET_EXCEEDED')
      const formatOnly = isShapeError(feedback)
      const shapeHint = formatOnly && attempt <= 2 ? SHAPE_HINT : ''
      emit({ event: 'model_request', stage: name, attempt, mode: formatOnly ? 'shape-repair' : 'content' })
      let raw: Record<string, unknown>
      try { raw = await deps.client.complete({ system, user: user(feedback.slice(0, MAX_FEEDBACK_ITEMS)) + shapeHint, maxTokens, temperature: formatOnly ? SHAPE_TEMPERATURE : name === 'qa' ? 0.5 : 0.3 }) } catch (error) {
        feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 360) + '. Return valid concise JSON.']
        emit({ event: 'deterministic_gate_rejected', stage: name, attempt, errors: feedback, totalErrors: 1 })
        continue
      }
      emit({ event: 'stage_model_response', stage: name, attempt, response: raw })
      const checked = accept(raw)
      if (!checked.errors.length) { emit({ event: 'stage_passed', stage: name, attempt, accepted: checked.value }); return checked.value }
      feedback = checked.errors
      emit({ event: 'deterministic_gate_rejected', stage: name, attempt, errors: checked.errors.slice(0, 12), totalErrors: checked.errors.length })
    }
    throw new ContentQualityError(name, feedback)
  }

  let dialoguePlan: DialoguePlan | undefined
  const cp: CanonicalCheckpoint = deps.checkpoint ? structuredClone(deps.checkpoint) : {}
  const saveCheckpoint = () => deps.onCheckpoint?.(structuredClone(cp))
  if (planFirst) {
    if (cp.plan) { const checked = validateDialoguePlan(cp.plan); if (checked.errors.length || !checked.plan) delete cp.plan; else dialoguePlan = checked.plan }
    if (dialoguePlan) emit({ event: 'checkpoint_resumed', stage: 'dialogue-plan' })
    else dialoguePlan = await stage('dialogue-plan', DIALOGUE_PLAN_SYSTEM, (feedback) => buildDialoguePlanUser(context, feedback), (raw) => { const checked = validateDialoguePlan(raw); return checked.errors.length || !checked.plan ? { errors: checked.errors, value: undefined as any } : { errors: [], value: checked.plan } }, 3500)
    cp.plan = dialoguePlan; saveCheckpoint()
  }
  let pairs: any[]
  if (cp.pairs && validateQaProposal(context, { qaPairs: cp.pairs } as any).errors.length === 0 && (!dialoguePlan || qaPlanConformanceErrors(context, cp.pairs, dialoguePlan).length === 0)) { pairs = cp.pairs; emit({ event: 'checkpoint_resumed', stage: 'qa' }) }
  else pairs = await stage('qa', planFirst ? QA_SYSTEM + '\n\nPLAN-CONFORMANCE (authoritative): the supplied dialogue plan fixes each exchange mode, goal and factType. Realize every planned exchange; reuse exact sceneFacts, keep every branch within the same factType (distance units only for distance, time units only for duration), and keep every visible fact literally present in the visible scenario/trigger/replies. Output ONE object {"qaPairs":[...]} with followUps nested inside each qaPair; never emit separate followUps objects. Never invent distances/times/prices or swap distance for duration just to make dialogue richer. For user_responds, followUps are the learners provisional lines: confirm_detail must make them confirmation questions ending in ?, and clarify_or_repeat must make the learners question ask for repetition/clarification. For ask_fact, how-far replies give a distance and how-long replies give a duration, not vague closeness or a bus suggestion. Do not include the plan in output.' : QA_SYSTEM, (feedback) => buildQaUser(context, feedback) + (dialoguePlan ? '\n\nSHARED SCENE LEDGER AND EXCHANGE PLAN (internal; reuse exact sceneFacts, realize each branchOutcomes as a distinct non-contradictory branch, do not echo this block):\n' + JSON.stringify(dialoguePlan, null, 1) : ''), (raw) => { const checked = validateQaProposal(context, raw); let errors = checked.errors; if (!errors.length && dialoguePlan) errors = qaPlanConformanceErrors(context, checked.pairs, dialoguePlan); return errors.length ? { errors, value: [] } : { errors: [], value: checked.pairs } }, 5000)
  cp.pairs = pairs; saveCheckpoint()
  const indexes = pairs.map((_, i) => i + 1)
  let resources: Map<number, any> | undefined
  if (cp.resources) {
    const candidate = new Map<number, any>(Object.entries(cp.resources).map(([k, v]) => [Number(k), v]))
    if (candidate.size === pairs.length && [...candidate.entries()].every(([i, r]) => validateResourceProposal(pairs, { resources: [r] }, [i], { conditional: planFirst }).errors.length === 0)) { resources = candidate; emit({ event: 'checkpoint_resumed', stage: 'resources' }) }
  }
  if (!resources) resources = deps.atomicResources
    ? await generateAtomicResources({ context, pairs, client: deps.client, maxAttempts, emit, conditional: planFirst, plan: dialoguePlan, skipInvalid: planFirst, deadline, sharedContext: planFirst && dialoguePlan ? { sceneFacts: dialoguePlan.sceneFacts } : undefined })
    : await stage('resources', RESOURCE_SYSTEM, (feedback) => buildResourceUser(context, pairs, indexes, feedback), (raw) => { const checked = validateResourceProposal(pairs, raw, indexes); return checked.errors.length ? { errors: checked.errors, value: new Map<number, any>() } : { errors: [], value: checked.resources } }, 6000)
  cp.resources = Object.fromEntries(resources); saveCheckpoint()
  let acceptedPairs = pairs as any[]
  let acceptedPlan = dialoguePlan
  if (planFirst && resources.size !== acceptedPairs.length) {
    const kept = acceptedPairs.map((_, i) => i + 1).filter((qaIndex) => resources.has(qaIndex))
    if (kept.length < 3) throw new ContentQualityError('resources', ['PLAN_FIRST_TOO_FEW_VALID_QAS: kept ' + kept.length + ', need at least 3'])
    acceptedPairs = kept.map((qaIndex) => acceptedPairs[qaIndex - 1])
    let planDraft = dialoguePlan
    const originalRemoved = pairs.map((_, i) => i + 1).filter((qaIndex) => !resources.has(qaIndex))
    for (const index of originalRemoved.slice().reverse()) if (planDraft) planDraft = dropExchangeFromPlan(planDraft, index)
    acceptedPlan = planDraft
    const remapped = new Map<number, any>()
    kept.forEach((originalIndex, newIndex) => { const value = resources.get(originalIndex); if (value) remapped.set(newIndex + 1, { ...value, qaIndex: newIndex + 1 }) })
    resources.clear(); for (const [k, v] of remapped) resources.set(k, v)
    emit({ event: 'conditional_qas_skipped', removed: originalRemoved, kept: kept.length })
  }
  const finalized = mergeResources(acceptedPairs, resources)
  if (planFirst && acceptedPlan) {
    const consistencyErrors = checkPlanConsistency(finalized, acceptedPlan)
    if (consistencyErrors.length) throw new ContentQualityError('plan-consistency', consistencyErrors)
  }
  const questions = deps.atomicPractice
    ? (planFirst && acceptedPlan ? await generateConditionalPractice({ context, finalized, client: deps.client, maxAttempts, emit, plan: acceptedPlan, deadline }) : await generateAtomicPractice({ context, finalized, client: deps.client, maxAttempts, emit }))
    : await stage('practice', PRACTICE_SYSTEM, (feedback) => buildPracticeUser(context, finalized, feedback), (raw) => { const checked = validatePracticeProposal(finalized, raw); return checked.errors.length ? { errors: checked.errors, value: [] } : { errors: [], value: checked.questions } }, 9000)

  const qaPairs = materializeQaPairs(context, finalized)
  const materializedQuestions = materializePractice(context, qaPairs, questions)
  const bundle: CanonicalSubSceneBundle = { subSceneId: context.subSceneId, qaPairs, questions: materializedQuestions }
  assertMaterializedBundle(bundle)
  emit({ event: 'deterministic_gates_passed', qaCount: qaPairs.length, questionCount: materializedQuestions.length })

  const roleContracts = questions.map((q: any) => ({ situationSource: q?.content?.situationSource, qaIndex: q?.qaIndex }))
  const reviewContext = { ...(context as unknown as Record<string, unknown>), roleContracts }
  emit({ event: 'review_request', stage: 'semantic-review', reviewer: deps.reviewer.model })
  let issues: ModelReviewIssue[] = planFirst
    ? await reviewTargetedEvidenceWithClient(deps.reviewer, { subSceneContext: reviewContext, ...bundle })
    : await reviewCanonicalWithClient(deps.reviewer, { subSceneContext: context as unknown as Record<string, unknown>, ...bundle })
  // Bounded local repair: a single real defect must not discard an otherwise valid sub-scene.
  if (issues.length && planFirst && acceptedPlan) {
    try {
      const repaired = await repairTargetedIssues({ context, client: deps.client, pairs: acceptedPairs, finalized, rawQuestions: questions, plan: acceptedPlan, issues, emit })
      if (repaired.repairedQaIndexes.length) {
        const repairedBundle = { subSceneId: context.subSceneId, qaPairs: materializeQaPairs(context, repaired.finalized), questions: materializePractice(context, materializeQaPairs(context, repaired.finalized), repaired.rawQuestions) }
        assertMaterializedBundle(repairedBundle)
        issues = await reviewTargetedEvidenceWithClient(deps.reviewer, { subSceneContext: { ...reviewContext, roleContracts: repaired.rawQuestions.map((q: any) => ({ situationSource: q?.content?.situationSource, qaIndex: q?.qaIndex })) }, ...repairedBundle })
        if (!issues.length) return { bundle: repairedBundle, model: deps.client.model, reviewerModel: deps.reviewer.model, promptVersion: CANONICAL_PROMPT_VERSION }
      }
    } catch (error: any) { emit({ event: 'conditional_repair_failed', error: String(error?.message ?? error).slice(0, 600) }) }
  }
  if (issues.length) {
    emit({ event: 'semantic_review_blocked', reviewer: deps.reviewer.model, issues })
    const details = issues.map((issue) => `${issue.blocker ? 'blocker' : 'minor'} ${issue.path} [${issue.code}] ${issue.reason}`)
    throw new ContentQualityError('semantic-review', details, `CONTENT_REVIEW_BLOCKED: ${details.slice(0, 8).join(' | ')}`.slice(0, 2400))
  }
  emit({ event: 'semantic_review_passed', reviewer: deps.reviewer.model })
  return { bundle, model: deps.client.model, reviewerModel: deps.reviewer.model, promptVersion: CANONICAL_PROMPT_VERSION }
}

// --- v5-pipeline ---
/** V5 content production, phase 1: English canonical sub-scene content. Reuses the reviewed content-v6 engine. */

export const REGEN_SCHEMA = 'content-v5-canonical.1'
export const METADATA_PROMPT_VERSION = 'v5-meta-en.1'

export interface OutlineScene { id: string; name: string; description: string; category: string }
export interface OutlineSubScene { id: string; sceneId: string; name: string; description: string; order: number; estimatedMinutes?: number }
export interface CanonicalSubSceneRecord extends OutlineSubScene { name: string; description: string; estimatedMinutes: number; qaPairs: CanonicalQaPair[]; questions: CanonicalPracticeQuestion[] }
export interface CanonicalArtifact {
  schemaVersion: typeof REGEN_SCHEMA; sceneId: string; subSceneId: string; generatedAt: string; model: string; reviewerModel: string
  metadataPromptVersion: string; promptVersion: string; subScene: CanonicalSubSceneRecord
}
export interface CanonicalGenerationDeps { client: LlmClient; reviewer: LlmClient; maxAttempts?: number; atomicPractice?: boolean; atomicResources?: boolean; planFirst?: boolean; onEvent?: (event: Record<string, unknown>) => void }

/** Canonical metadata is authored in English before English QA; old bilingual outline labels are only source material. */
export function metadataPrompts(scene: Pick<OutlineScene, 'name'>, sub: OutlineSubScene) {
  return {
    system: [
      'You author canonical English metadata for an English-speaking practice catalogue.',
      'Return one JSON object only: {"name":string,"description":string}.',
      'name: a concise natural English sub-scene title; do not include Chinese or a slash.',
      'description: one or two natural English sentences describing the learner communicative situation. It must be a complete, self-contained English description that can guide dialogue generation.',
      'Do not translate word for word if the source is unnatural. Keep the same scene, learner role and practical goal. No markdown fences, no extra keys.',
    ].join(' '),
    user: JSON.stringify({ sceneId: sub.sceneId, sceneName: scene.name, subSceneId: sub.id, subSceneLabel: sub.name, subSceneOutline: sub.description, order: sub.order }),
  }
}

export function validateMetadata(raw: unknown): { ok: true; value: { name: string; description: string } } | { ok: false; errors: string[] } {
  const errors: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['metadata must be an object with only name and description'] }
  const obj = raw as Record<string, unknown>
  if (Object.keys(obj).some((k) => k !== 'name' && k !== 'description')) errors.push('metadata has unexpected keys')
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const description = typeof obj.description === 'string' ? obj.description.trim() : ''
  if (!name) errors.push('name is required')
  else if (name.length > 120) errors.push('name must be at most 120 characters')
  if (name && !/^[A-Za-z0-9]/.test(name)) errors.push('name must start with an English letter or digit')
  if (name && (/[-/]/.test(name) || !isEnglishProse(name))) errors.push('name must be natural English without slashes')
  if (!description) errors.push('description is required')
  else if (description.length < 20 || description.length > 480) errors.push('description must be 20-480 characters')
  if (description && !isEnglishProse(description)) errors.push('description must be natural English prose')
  if (description && (!/[.!?]["']?$/.test(description) || description.split(/\s+/).length < 5)) errors.push('description must contain at least one complete English sentence')
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, description } }
}

export async function generateMetadata(scene: Pick<OutlineScene, 'name'>, sub: OutlineSubScene, client: LlmClient, maxAttempts = 3, emit?: (event: Record<string, unknown>) => void): Promise<{ name: string; description: string }> {
  const prompts = metadataPrompts(scene, sub)
  let feedback: string[] = []
  for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt++) {
    emit?.({ event: 'metadata_request', subSceneId: sub.id, attempt, promptVersion: METADATA_PROMPT_VERSION })
    let raw: Record<string, unknown>
    try { raw = await client.complete({ ...prompts, user: prompts.user + (feedback.length ? '\nPrevious attempt was rejected: ' + feedback.join('; ') : ''), maxTokens: 700, temperature: 0.2 }) }
    catch (error: any) { throw new Error('METADATA_GENERATION_FAILED [' + sub.id + ']: ' + String(error?.message ?? error)) }
    emit?.({ event: 'metadata_response', subSceneId: sub.id, attempt, response: raw })
    const checked = validateMetadata(raw)
    if (checked.ok) return checked.value
    // Pure title-punctuation normalization: slashes and hyphens in a title are formatting, not a content defect.
    if (checked.errors.length === 1 && checked.errors[0] === 'name must be natural English without slashes') {
      const original = String((raw as Record<string, unknown>).name ?? '')
      const normalized = { ...raw, name: original.trim().replace(/\s*\/\s*/g, ' & ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim() }
      const rechecked = validateMetadata(normalized)
      if (rechecked.ok) { emit?.({ event: 'metadata_normalized', subSceneId: sub.id, original, normalized: rechecked.value.name }); return rechecked.value }
    }
    feedback = checked.errors
    emit?.({ event: 'metadata_gate_rejected', subSceneId: sub.id, attempt, errors: feedback })
  }
  throw new Error('METADATA_QUALITY_FAILED [' + sub.id + ']: ' + feedback.join(' | '))
}

/** One canonical sub-scene per artifact: no scene-wide merge can silently blend a failed run into prior results. */
export async function generateCanonicalArtifact(scene: OutlineScene, canonicalScene: Pick<SubSceneContext, 'sceneId' | 'sceneName' | 'sceneDescription' | 'category'>, sub: OutlineSubScene, deps: CanonicalGenerationDeps): Promise<CanonicalArtifact> {
  if (sub.sceneId !== scene.id || canonicalScene.sceneId !== scene.id) throw new Error('CANONICAL_SCENE_MISMATCH: ' + sub.id)
  const emit = deps.onEvent ?? (() => {})
  const metadata = await generateMetadata(scene, sub, deps.client, deps.maxAttempts, emit)
  const context: SubSceneContext = {
    subSceneId: sub.id, subSceneName: metadata.name, subSceneDescription: metadata.description,
    sceneId: canonicalScene.sceneId, sceneName: canonicalScene.sceneName, sceneDescription: canonicalScene.sceneDescription, category: canonicalScene.category,
  }
  const result = await generateCanonicalBundle(context, { client: deps.client, reviewer: deps.reviewer, maxAttemptsPerStage: deps.maxAttempts, atomicPractice: deps.atomicPractice, atomicResources: deps.atomicResources, planFirst: deps.planFirst, checkpoint: deps.checkpoint, onCheckpoint: deps.onCheckpoint, onEvent: emit })
  const record: CanonicalSubSceneRecord = {
    id: sub.id, sceneId: sub.sceneId, name: metadata.name, description: metadata.description,
    order: sub.order, estimatedMinutes: sub.estimatedMinutes ?? 5,
    qaPairs: result.bundle.qaPairs.map((q) => ({ ...q, subSceneId: sub.id })),
    questions: result.bundle.questions.map((q) => ({ ...q, subSceneId: sub.id })),
  }
  const artifact: CanonicalArtifact = {
    schemaVersion: REGEN_SCHEMA, sceneId: sub.sceneId, subSceneId: sub.id,
    generatedAt: new Date().toISOString(), model: result.model, reviewerModel: result.reviewerModel,
    metadataPromptVersion: METADATA_PROMPT_VERSION, promptVersion: result.promptVersion, subScene: record,
  }
  const errors = validateCanonicalArtifact(artifact)
  if (errors.length) throw new Error('CANONICAL_ARTIFACT_INVALID [' + sub.id + ']: ' + errors.join(' | '))
  return artifact
}

export function validateCanonicalArtifact(value: unknown): string[] {
  const errors: string[] = []
  const a = value as Partial<CanonicalArtifact> | null
  if (!a || a.schemaVersion !== REGEN_SCHEMA) return ['schemaVersion must be ' + REGEN_SCHEMA]
  const s = a.subScene
  if (!s || !s.id || !s.sceneId || s.sceneId !== a.sceneId || s.id !== a.subSceneId) return ['artifact scene/sub-scene ids are inconsistent']
  if (!a.model || !a.reviewerModel || a.model === a.reviewerModel) errors.push('generator and reviewer provenance must be present and distinct')
  if (!a.generatedAt || Number.isNaN(Date.parse(a.generatedAt))) errors.push('generatedAt must be ISO time')
  if (!a.promptVersion || !a.metadataPromptVersion) errors.push('prompt versions are required')
  const metaCheck = validateMetadata({ name: s.name, description: s.description })
  if (!metaCheck.ok) errors.push('canonical metadata: ' + metaCheck.errors.join(', '))
  if (!Number.isInteger(s.order) || s.order < 1) errors.push('sub-scene order must be a positive integer')
  if (!Number.isInteger(s.estimatedMinutes) || s.estimatedMinutes < 1) errors.push('estimatedMinutes must be a positive integer')
  if (!Array.isArray(s.qaPairs) || s.qaPairs.length < 3 || s.qaPairs.length > 5) errors.push('qaPairs must contain 3-5 canonical pairs')
  if (!Array.isArray(s.questions) || s.questions.length < 1 || s.questions.length > 4) errors.push('questions must contain 1-4 canonical questions')
  const qas = Array.isArray(s.qaPairs) ? s.qaPairs : []
  const qaIds = new Set(qas.map((q) => q.id))
  if (qaIds.size !== qas.length) errors.push('duplicate qa id')
  for (const q of qas) {
    if (!qaIds.has(q.id) || !/^.+_qa_\d+$/.test(q.id) || q.subSceneId !== s.id) errors.push('bad qa identity: ' + q.id)
    if (!q.triggerText || !isEnglishProse(q.triggerText)) errors.push('qa ' + q.id + ' trigger must be English canonical prose')
    if (!q.learningGoal || !q.usageNote || !q.scenarioHint || !isEnglishProse(q.learningGoal) || !isEnglishProse(q.usageNote) || !isEnglishProse(q.scenarioHint)) errors.push('qa ' + q.id + ' canonical teaching fields must be English')
    if ('triggerTextCn' in q || 'triggerTranslation' in q) errors.push('qa ' + q.id + ' artifact must not contain localized copy')
    for (const [field, arr] of [['followUps', q.followUps], ['vocabulary', q.vocabulary], ['alternatives', q.alternatives]] as const) {
      if (!Array.isArray(arr)) { errors.push('qa ' + q.id + ' ' + field + ' must be an array'); continue }
      const ids = arr.map((x: any) => x.id)
      if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) errors.push('qa ' + q.id + ' ' + field + ' need unique stable ids')
    }
    if ((q.vocabulary ?? []).some((v: any) => !v.meaning || !isEnglishProse(v.meaning))) errors.push('qa ' + q.id + ' vocabulary meanings must be English canonical')
  }
  if (Array.isArray(s.questions)) {
    const ids = new Set<string>()
    for (const q of s.questions) {
      if (!q.id || ids.has(q.id)) errors.push('duplicate or missing question id')
      ids.add(q.id)
      if (!/^.+_(CONTROLLED_OUTPUT|FREE_OUTPUT|LISTENING)_\d+$/.test(q.id) || q.subSceneId !== s.id) errors.push('bad question identity: ' + q.id)
      if (!qaIds.has(q.qaId)) errors.push('question ' + q.id + ' references unknown qa')
      if (!['CONTROLLED_OUTPUT', 'FREE_OUTPUT', 'LISTENING'].includes(q.type)) errors.push('question ' + q.id + ' has unsupported type')
      if (!q.content || typeof q.content !== 'object' || Array.isArray(q.content)) errors.push('question ' + q.id + ' requires content')
    }
  }
  return errors
}

export type DbQuery = (text: string, params?: unknown[]) => Promise<any[]>
export function databaseQuery(databaseUrl: string): DbQuery {
  if (!databaseUrl?.trim()) throw new Error('MISSING_DATABASE_URL')
  const sql = neon(databaseUrl.trim())
  return async (text, params = []) => await sql.query(text, params) as any[]
}

export async function loadCanonicalScene(query: DbQuery, sceneId: string): Promise<Pick<SubSceneContext, 'sceneId' | 'sceneName' | 'sceneDescription' | 'category'> | null> {
  const rows = await query('SELECT id, name, description, category FROM scenes WHERE id = $1', [sceneId])
  const r = rows[0]
  if (!r) return null
  const category = String(r.category ?? '')
  if (!/^(travel|food|shop|service|transit|social)$/.test(category)) throw new Error('CANONICAL_SCENE_CATEGORY_NOT_KEY: ' + sceneId)
  const scene = { sceneId: String(r.id), sceneName: String(r.name ?? '').trim(), sceneDescription: String(r.description ?? '').trim(), category }
  if (!scene.sceneName || !scene.sceneDescription || !isEnglishProse(scene.sceneName) || !isEnglishProse(scene.sceneDescription)) throw new Error('CANONICAL_SCENE_NOT_ENGLISH_READY: ' + sceneId)
  return scene
}

/** Atomic bootstrap: insert canonical sub-scene + QA + questions together, only into an unoccupied id. */
export async function insertCanonicalArtifact(query: DbQuery, artifact: CanonicalArtifact): Promise<{ insertedSubScenes: number; insertedQaPairs: number; insertedQuestions: number }> {
  const errors = validateCanonicalArtifact(artifact)
  if (errors.length) throw new Error('CANONICAL_ARTIFACT_INVALID: ' + errors.join(' | '))
  const s = artifact.subScene
  const subRows = [{ id: s.id, scene_id: s.sceneId, name: s.name, description: s.description, sub_order: s.order, estimated_minutes: s.estimatedMinutes }]
  const qaRows = s.qaPairs.map((q) => ({ id: q.id, sub_scene_id: s.id, dialogue_mode: q.dialogueMode, trigger_text: q.triggerText, trigger_speaker_role: q.triggerSpeakerRole, scenario_hint: q.scenarioHint, usage_note: q.usageNote, learning_goal: q.learningGoal, follow_ups: q.followUps, vocabulary: q.vocabulary, alternatives: q.alternatives, audio_url: q.audioUrl ?? null, qa_order: q.order }))
  const questionRows = s.questions.map((q) => ({ id: q.id, sub_scene_id: s.id, type: q.type, qa_id: q.qaId, question_order: q.order, level: q.level, content: q.content }))
  const statement = [
    'WITH source_sub AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, scene_id text, name text, description text, sub_order integer, estimated_minutes integer)),',
    'inserted_sub AS (INSERT INTO sub_scenes (id, scene_id, name, description, "order", estimated_minutes) SELECT id, scene_id, name, description, sub_order, estimated_minutes FROM source_sub WHERE EXISTS (SELECT 1 FROM scenes s WHERE s.id = source_sub.scene_id) AND NOT EXISTS (SELECT 1 FROM sub_scenes ss WHERE ss.id = source_sub.id) AND NOT EXISTS (SELECT 1 FROM qa_pairs q WHERE q.sub_scene_id = source_sub.id) AND NOT EXISTS (SELECT 1 FROM practice_questions p WHERE p.sub_scene_id = source_sub.id) RETURNING id),',
    'source_qa AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(id text, sub_scene_id text, dialogue_mode text, trigger_text text, trigger_speaker_role text, scenario_hint text, usage_note text, learning_goal text, follow_ups jsonb, vocabulary jsonb, alternatives jsonb, audio_url text, qa_order integer)),',
    'inserted_qa AS (INSERT INTO qa_pairs (id, sub_scene_id, dialogue_mode, trigger_text, trigger_speaker_role, scenario_hint, usage_note, learning_goal, follow_ups, vocabulary, alternatives, audio_url, "order") SELECT id, sub_scene_id, dialogue_mode, trigger_text, trigger_speaker_role, scenario_hint, usage_note, learning_goal, follow_ups, vocabulary, alternatives, audio_url, qa_order FROM source_qa WHERE (SELECT count(*) FROM inserted_sub) = 1 RETURNING id),',
    'source_questions AS (SELECT * FROM jsonb_to_recordset($3::jsonb) AS x(id text, sub_scene_id text, type text, qa_id text, question_order integer, level text, content jsonb)),',
    'inserted_questions AS (INSERT INTO practice_questions (id, sub_scene_id, type, qa_id, "order", level, content) SELECT id, sub_scene_id, type, qa_id, question_order, level, content FROM source_questions WHERE (SELECT count(*) FROM inserted_qa) = (SELECT count(*) FROM source_qa) RETURNING id)',
    "SELECT jsonb_build_object('insertedSubScenes', (SELECT count(*) FROM inserted_sub), 'insertedQaPairs', (SELECT count(*) FROM inserted_qa), 'insertedQuestions', (SELECT count(*) FROM inserted_questions)) AS result",
  ].join(' ')
  const rows = await query(statement, [JSON.stringify(subRows), JSON.stringify(qaRows), JSON.stringify(questionRows)])
  const result = rows[0]?.result
  if (!result || Number(result.insertedSubScenes) !== 1 || Number(result.insertedQaPairs) !== s.qaPairs.length || Number(result.insertedQuestions) !== s.questions.length) {
    throw new Error('CANONICAL_INSERT_REFUSED: ' + s.id + ' is occupied, its scene is missing, or counts changed; no partial write was committed')
  }
  return { insertedSubScenes: 1, insertedQaPairs: Number(result.insertedQaPairs), insertedQuestions: Number(result.insertedQuestions) }
}

export function canonicalArtifactHash(artifact: CanonicalArtifact): string {
  return createHash('sha256').update(JSON.stringify(artifact)).digest('hex')
}
