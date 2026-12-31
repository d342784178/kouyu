import type { LlmClient } from './llm'
import { RESOURCE_SYSTEM } from './prompts'
import { validateResourceProposal, validatePracticeProposal, type DraftQaPair } from './validate'
import { isShapeError, SHAPE_HINT, SHAPE_TEMPERATURE } from './llm'
import { buildPlanContextForStage, checkPlanConsistency, finalPlanConformanceErrors, type DialoguePlan } from './dialogue-plan'
import type { ModelReviewIssue } from './types'

// --- resources-atomic ---
/** The single-QA request gets its own output contract: no multi-object example or global batch wording is inherited. */
const SINGLE_RESOURCE_MODE = [
  'SINGLE-QA MODE (authoritative OUTPUT SHAPE): return exactly {"resources":[ONE resource object]} whose qaIndex is the single requested index. Never return sibling indexes or a multi-QA batch.',
  'Explicit field schema (every key below is required where shown): {"resources":[{"qaIndex":1,"alternatives":[{"text":"Could you say that again?","level":"polite"}],"vocabulary":[{"word":"say that again","meaning":"repeat what was said","level":"basic"}],"followUps":[{"text":"Of course. Listen carefully."}]}]}. Every alternatives entry MUST use the keys text and level; never use sentence instead of text. Every vocabulary entry MUST include word, meaning, AND level (basic, natural, or polite); omitting level is invalid. Use followUps only for user_responds, with one object per reply using the text key.',
  'Alternatives: exact 1 or 2. Vocabulary: exact 2 or 3. user_responds followUps: exact 2 or 3. Do not add extra wrapper keys or prose outside the JSON.',
  'That one resource object has qaIndex N, alternatives (exactly 1 or 2 complete learner expressions), vocabulary (exactly 2 or 3 distinct non-overlapping high-yield chunks that actually occur in the finalized lines), and for user_responds only, followUps: 2 or 3 complete replacement counterpart replies.',
  'If dialogueMode is user_responds, followUps is REQUIRED: write 2-3 new natural counterpart reactions, never omit them and never copy the provisional replies. If dialogueMode is user_asks, OMIT followUps entirely so the skeleton replies stay intact. Never output a third alternative. Never output a vocabulary item longer than four words. English only, no translations.',
].join('\n')

const CONDITIONAL_MODE = [
  'CONDITIONAL HIGH-YIELD MODE (overrides the strict counts above): alternatives remain exact 1 or 2, with the same fact type and interrogative frame for every learner line.',
  'vocabulary is 0-3: include only genuinely teachable, accurate, non-circular word/chunks. OMIT exact quantities such as "150 metres", filler, fragments, vague glosses and overlapping items. Empty [] is valid.',
  'user_responds followUps are exact 1-3: include only distinct, natural counterpart reactions that answer the actual learner lines. At least one rewritten counterpart reply is REQUIRED; provisional QA replies are learner lines and can never substitute for them. Never pad to reach a count.',
  'Return only the same single-resource shape; do not include a plan, scores or explanation.',
].join('\n')

/** Self-contained single-QA resource prompt: no whole-batch input wording or contradictory strict counts. */
export const ATOMIC_RESOURCE_SYSTEM = [
  'You are a senior spoken-English curriculum designer writing canonical ENGLISH resources for adult CEFR A2 learners from one finalized QA exchange. Return one valid JSON object only, no Markdown, no translations.',
  'INPUT: one requested qaIndex with its dialogueMode, triggerText, scenarioHint, learningGoal, provisionalFollowUps and internal dialogue plan (sceneFacts, plannedExchange, branchOutcomes). sceneFacts are shared canonical facts of the whole sub-scene: reuse their exact values. provisionalFollowUps for user_responds are provisional LEARNER lines; they are not final counterpart reactions.',
  'OUTPUT SHAPE (authoritative): {"resources":[ONE object]} with {"qaIndex":N,"alternatives":[{"text":"...","level":"basic|natural|polite"}],"vocabulary":[{"word":"...","meaning":"...","level":"basic|natural|polite"}]}; for user_responds ONLY, also include "followUps":[{"text":"..."}]. No extra keys, no sibling indexes, no prose.',
  'alternatives: exact 1-2 complete learner utterances (3-18 words, capitalised, ending in . ? or !, no braces, natural A2, no banned B1+ frames). Same communicative move and same concrete facts as the trigger/goal; vary sentence pattern or politeness, never swap destination/entity or introduce a different fact. Level: basic = shortest direct form; natural = idiomatic everyday form; polite = courteous to strangers.',
  'vocabulary: 0-3 genuinely teachable words/tight chunks (at most 4 words) that occur verbatim (after simple inflection reduction) in the final learner/counterpart lines. Give word, accurate contextual English meaning, and level. Meaning must explain what it means IN THIS EXCHANGE in plain A2 words, never circular, never a generic dictionary sense unrelated to the line, never a wrong category (directions are relative, not west/east; boarding time is not departure time). Omit exact numeric/quantity chunks, vague glosses, sentence fragments, overlapping items and duplicates. Empty [] is valid; never pad to reach a count.',
  'followUps (ONLY for user_responds): 1-3 rewritten COUNTERPART reactions AFTER hearing the learner response, each <=18 natural English words, no banned frames, no duplicate or verbatim repeat of a learner alternative. They MUST realize the planned branchOutcomes in order as genuinely different, mutually consistent consequences (e.g. resolved / extra step needed / cannot do it and offers alternative). Never copy provisionalFollowUps, which are learner lines. For user_asks OMIT followUps entirely so the validated QA replies remain intact.',
  'Before returning, verify every vocabulary chunk occurs in the final dialogue, every meaning adds new accurate information, and every counterpart reaction fits its planned outcome without contradicting another branch.',
].join('\n')

/** Only the requested QA is sent; sibling resources are neither needed nor allowed. */
export function buildAtomicResourceUser(context: any, pairs: readonly any[], qaIndex: number, feedback: readonly string[], plan?: DialoguePlan, shared?: Record<string, unknown>): string {
  const q = pairs[qaIndex - 1]
  if (!q) throw new Error('ATOMIC_RESOURCE_QA_MISSING: ' + qaIndex)
  const record: Record<string, unknown> = { qaIndex, dialogueMode: q.dialogueMode, triggerText: q.triggerText, scenarioHint: q.scenarioHint, learningGoal: q.learningGoal, provisionalFollowUps: (q.followUps || []).map((f: any) => ({ text: f.text, outcome: f.situation })) }
  if (plan) Object.assign(record, buildPlanContextForStage(plan, qaIndex))
  if (shared && Object.keys(shared).length) record.sharedContext = shared
  return [
    'Sub-scene: ' + context.subSceneName + ' — ' + context.subSceneDescription + ' (scene: ' + context.sceneName + ').',
    'Produce resources only for qaIndex ' + qaIndex + '. The finalized target QA, its provisional replies and the shared scene ledger are below; there are no sibling items in this request.',
    JSON.stringify(record, null, 1),
    feedback.length ? 'The previous proposal failed these checks. Return a fully corrected single-resource response; preserve passing material where possible and fix every listed issue.\n- ' + feedback.join('\n- ') : '',
  ].filter(Boolean).join('\n\n')
}

export interface AtomicResourcesOptions {
  context: any; pairs: readonly any[]; client: LlmClient; maxAttempts: number; emit: (event: Record<string, unknown>) => void; conditional?: boolean; plan?: DialoguePlan; sharedContext?: Record<string, unknown>; skipInvalid?: boolean; deadline?: number
}

function extractResource(raw: any, qaIndex: number): any | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const candidates = Array.isArray(raw.resources) ? raw.resources : raw.resources && typeof raw.resources === 'object' ? [raw.resources] : raw.resource && typeof raw.resource === 'object' ? [raw.resource] : typeof raw.qaIndex === 'number' ? [raw] : []
  if (candidates.length === 1) return candidates[0]
  return candidates.find((item: any) => item?.qaIndex === qaIndex)
}

export async function generateAtomicResources(opts: AtomicResourcesOptions): Promise<Map<number, any>> {
  const { context, pairs, client, maxAttempts, emit } = opts
  const result = new Map<number, any>()
  const conditional = opts.conditional === true
  const system = ATOMIC_RESOURCE_SYSTEM
  for (let qaIndex = 1; qaIndex <= pairs.length; qaIndex++) {
    let feedback: string[] = []; let accepted: any
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (opts.deadline && Date.now() > opts.deadline) { emit({ event: 'global_budget_exhausted', stage: 'resources' }); break }
      const mode = pairs[qaIndex - 1].dialogueMode === 'user_responds' ? (conditional ? 'REQUIRED: include 1-3 rewritten counterpart reactions (never learner lines); fewer is fine when only one reaction is sound. ' : 'REQUIRED: include followUps (2-3 new counterpart replies). ') : 'Omit followUps (user_asks keeps QA replies). '
      const shapeOnly = isShapeError(feedback)
      const user = buildAtomicResourceUser(context, pairs, qaIndex, feedback, conditional ? opts.plan : undefined, opts.sharedContext) + '\n\n' + mode + 'Return only the single resource for this qaIndex.' + (shapeOnly ? SHAPE_HINT : '')
      emit({ event: 'model_request', stage: 'resources:Q' + qaIndex, attempt })
      let raw: any
      try { raw = await client.complete({ system, user, maxTokens: 3600, temperature: shapeOnly ? SHAPE_TEMPERATURE : 0.3 }) } catch (error) { feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 360) + '. Return valid concise JSON.']; emit({ event: 'deterministic_gate_rejected', stage: 'resources:Q' + qaIndex, attempt, errors: feedback, totalErrors: 1 }); continue }
      emit({ event: 'stage_model_response', stage: 'resources:Q' + qaIndex, attempt, response: raw })
      const resource = extractResource(raw, qaIndex); let errors: string[] = []
      if (!resource) errors = ['resource object is missing; top-level=' + Object.keys(raw || {}).slice(0, 8).join(',')]
      else {
        const checked = validateResourceProposal(pairs as any, { resources: [resource] }, [qaIndex], { conditional })
        errors = checked.errors
        if (!errors.length) {
          const normalized = checked.resources.get(qaIndex)
          if (opts.plan && normalized) {
            const qa = pairs[qaIndex - 1] as any
            const mergedQa = { ...qa, alternatives: normalized.alternatives, vocabulary: normalized.vocabulary, followUps: qa.dialogueMode === 'user_responds' ? normalized.followUps : qa.followUps }
            errors = finalPlanConformanceErrors([mergedQa], opts.plan, qaIndex - 1)
            if (!errors.length) errors = checkPlanConsistency([mergedQa], opts.plan).filter((e) => e.startsWith('Q' + qaIndex + '.'))
          }
          if (!errors.length) accepted = normalized
        }
      }
      if (!errors.length && accepted) { result.set(qaIndex, accepted); emit({ event: 'atomic_resource_passed', stage: 'resources:Q' + qaIndex, attempt, qaIndex }); break }
      feedback = errors; emit({ event: 'deterministic_gate_rejected', stage: 'resources:Q' + qaIndex, attempt, errors: errors.slice(0, 16), totalErrors: errors.length })
    }
    if (!accepted) {
      if (opts.skipInvalid) { emit({ event: 'conditional_item_skipped', stage: 'resources:Q' + qaIndex, qaIndex, type: 'RESOURCE', errors: feedback.slice(0, 6) }); continue }
      throw new Error(('ATOMIC_RESOURCE_ITEM_FAILED [Q' + qaIndex + ']: ' + feedback.slice(0, 6).join(' | ')).slice(0, 1800))
    }
  }
  return result
}

/** Backward-compatible export name; the atomic contract is self-contained now. */
export function buildAtomicResourceSystem(): string { return ATOMIC_RESOURCE_SYSTEM }

// --- repair ---
/** Bounded, evidence-driven repair of localized semantic findings. Never relaxes a gate; only rewrites the flagged QA and dependent accepted answers once. */

export interface RepairInput {
  context: any
  client: LlmClient
  pairs: readonly DraftQaPair[] // original QA skeleton (before resource merge)
  finalized: any[]
  rawQuestions: Record<string, any>[]
  plan: DialoguePlan
  issues: readonly ModelReviewIssue[]
  emit: (event: Record<string, unknown>) => void
}
export interface RepairResult { finalized: any[]; rawQuestions: Record<string, any>[]; repairedQaIndexes: number[] }

const REPAIR_SYSTEM = [
  'You are a senior spoken-English curriculum editor. Repair ONLY the localized defects quoted by an independent reviewer. Do not rewrite unrelated QAs, change the communicative goal, invent new distances/times/landmarks, or weaken the original teaching target.',
  'Return one JSON object: {"qaIndex":N,"alternatives":[{"text":"...","level":"basic|natural|polite"}],"followUps":[{"text":"..."}],"questionFixes":[{"questionIndex":J,"acceptedResponses":["...","..."]}]}.',
  'alternatives: exact 1-2 complete learner utterances (3-18 words, capitalized, ending in . ? or !), preserving EVERY concrete detail, landmark relation (at/after/next to), direction, distance and time from the reviewer-approved trigger and scene ledger. Vary only sentence pattern or politeness, never move a landmark relation.',
  'followUps (user_responds only): 1-3 rewritten counterpart reactions that match the planned distinct outcomes and do not contradict each other or the learner lines; omit for user_asks.',
  'questionFixes: only for dependent fields explicitly flagged by the reviewer. For acceptedResponses, give 2-3 complete natural original utterances performing the same action and preserving the same landmark/fact relation. For situation, intent or explanation defects, give a corrected English field value that preserves the true speaker roles (user_asks = learner speaks first; user_responds = counterpart trigger is shown in speakerText). Omit questionFixes when nothing in dependent questions was flagged.',
  'Use exact scene facts and planned branch outcomes supplied below; return valid JSON only.',
].join('\n')

function affectedQaIndexes(issues: readonly ModelReviewIssue[], finalized: any[], rawQuestions: Record<string, any>[]): number[] {
  const set = new Set<number>()
  for (const issue of issues) {
    const qaMatch = issue.path.match(/^qaPairs\[(\d+)\]/)
    if (qaMatch) { const i = Number(qaMatch[1]); if (i >= 0 && i < finalized.length) set.add(i + 1); continue }
    const qMatch = issue.path.match(/^questions\[(\d+)\]/)
    if (qMatch) {
      const q = rawQuestions[Number(qMatch[1])]
      const qaId = q?.qaIndex
      if (Number.isInteger(qaId)) set.add(qaId)
    }
  }
  return [...set].sort((a, b) => a - b)
}

function validateQuestionFix(fixed: Record<string, any>, allFinalized: any[], original: Record<string, any>): string[] {
  if (!fixed || typeof fixed !== 'object') return ['question fix must be an object']
  if (fixed.type !== original.type) return ['question fix cannot change type']
  if (Number(fixed.qaIndex) !== Number(original.qaIndex)) return ['question fix cannot change qaIndex']
  const merged = { ...original, ...fixed, qaIndex: Number(original.qaIndex), type: original.type }
  const checked = validatePracticeProposal(allFinalized as any, { questions: [merged as any] })
  return checked.errors.filter((e) => e.startsWith('questions[0]')).map((e) => e.replace(/^questions\[0\]/, 'question'))
}

/** One bounded repair pass for at most two affected QAs; throws if the repair itself fails validation. */
export async function repairTargetedIssues(input: RepairInput): Promise<RepairResult> {
  const { context, client, pairs, finalized, rawQuestions, plan, issues, emit } = input
  const targets = affectedQaIndexes(issues, finalized, rawQuestions).slice(0, 2)
  if (!targets.length) return { finalized, rawQuestions, repairedQaIndexes: [] }
  const nextFinalized = finalized.map((q) => ({ ...q, alternatives: q.alternatives.map((a: any) => ({ ...a })), vocabulary: q.vocabulary.map((v: any) => ({ ...v })), followUps: q.followUps.map((f: any) => ({ ...f })) }))
  const nextQuestions: Record<string, any>[] = rawQuestions.map((q) => ({ ...q, content: { ...(q.content || {}) } }))
  const repairedQaIndexes: number[] = []
  for (const qaIndex of targets) {
    const base = nextFinalized[qaIndex - 1]; if (!base) continue
    const dependent = nextQuestions.map((q, questionIndex) => ({ q, questionIndex })).filter(({ q }) => Number(q.qaIndex) === qaIndex)
    const issueTexts = issues.filter((issue) => {
      const qaMatch = issue.path.match(/^qaPairs\[(\d+)\]/)
      if (qaMatch && Number(qaMatch[1]) + 1 === qaIndex) return true
      const qMatch = issue.path.match(/^questions\[(\d+)\]/)
      if (qMatch && Number(nextQuestions[Number(qMatch[1])]?.qaIndex) === qaIndex) return true
      return false
    }).map((issue) => issue.path + ' [' + issue.code + '] ' + issue.reason).slice(0, 8)
    const user = [
      'Repair qaIndex ' + qaIndex + ' of sub-scene ' + context.subSceneId + ' (' + context.subSceneName + ').',
      JSON.stringify({ ...buildPlanContextForStage(plan, qaIndex), currentQa: base, dependentQuestions: dependent.map(({ q, questionIndex }) => ({ questionIndex, ...q })), reviewerFindings: issueTexts }, null, 1),
      'Keep the fixed details and landmark relations identical to triggerText/sceneFacts. Either fix the exact quoted defect or return a fully consistent alternative set; do not add a new unrelated fact.',
    ].join('\n\n')
    const raw = await client.complete({ system: REPAIR_SYSTEM, user, maxTokens: 3200, temperature: 0.1 })
    const payload = raw as Record<string, any>
    if (Number(payload.qaIndex) !== qaIndex) throw new Error('REPAIR_QA_INDEX_MISMATCH: expected ' + qaIndex + ', got ' + String(payload.qaIndex))
    const candidateResource: any = { qaIndex, alternatives: payload.alternatives, vocabulary: base.vocabulary.map((v: any) => ({ word: v.word, meaning: v.meaning, level: v.level })) }
    if (base.dialogueMode === 'user_responds') candidateResource.followUps = payload.followUps
    const checked = validateResourceProposal(pairs as any, { resources: [candidateResource] }, [qaIndex], { conditional: true })
    if (checked.errors.length) throw new Error('REPAIR_RESOURCE_INVALID [Q' + qaIndex + ']: ' + checked.errors.slice(0, 6).join(' | '))
    const normalized = checked.resources.get(qaIndex)!
    const candidateFinal = { ...base, alternatives: normalized.alternatives, vocabulary: normalized.vocabulary, followUps: base.dialogueMode === 'user_responds' ? normalized.followUps : base.followUps }
    let errors = finalPlanConformanceErrors([candidateFinal], plan, qaIndex - 1)
    if (!errors.length) errors = checkPlanConsistency([candidateFinal], plan).filter((e) => e.startsWith('Q' + qaIndex + '.'))
    if (errors.length) throw new Error('REPAIR_PLAN_INVALID [Q' + qaIndex + ']: ' + errors.slice(0, 6).join(' | '))
    // Validate dependent question acceptedResponses replacements against the repaired QA bundle.
    const stagedFinal = nextFinalized.map((q, i) => i + 1 === qaIndex ? candidateFinal : q)
    const fixes = Array.isArray(payload.questionFixes) ? payload.questionFixes : []
    const stagedQuestions: Record<string, any>[] = nextQuestions.map((q) => ({ ...q }))
    for (const fix of fixes) {
      const j = Number(fix?.questionIndex)
      const original = stagedQuestions[j]
      if (!original || Number(original.qaIndex) !== qaIndex) throw new Error('REPAIR_QUESTION_FIX_INVALID: questionIndex ' + String(fix?.questionIndex))
      const patch: Record<string, unknown> = {}
      if (fix.acceptedResponses !== undefined) { if (!Array.isArray(fix.acceptedResponses)) throw new Error('REPAIR_QUESTION_FIX_INVALID: acceptedResponses'); patch.acceptedResponses = fix.acceptedResponses }
      if (fix.situation !== undefined) patch.situation = fix.situation
      if (fix.intent !== undefined) patch.intent = fix.intent
      if (fix.explanation !== undefined) patch.explanation = fix.explanation
      if (!Object.keys(patch).length) throw new Error('REPAIR_QUESTION_FIX_INVALID: no patched field')
      const fixedQuestion = { ...original, content: { ...original.content, ...patch } }
      const errorsQ = validateQuestionFix(fixedQuestion, stagedFinal, original)
      if (errorsQ.length) throw new Error('REPAIR_QUESTION_FIX_REJECTED [q' + j + ']: ' + errorsQ.slice(0, 6).join(' | '))
      stagedQuestions[j] = fixedQuestion
    }
    nextFinalized[qaIndex - 1] = candidateFinal
    nextQuestions.splice(0, nextQuestions.length, ...stagedQuestions)
    repairedQaIndexes.push(qaIndex)
    emit({ event: 'conditional_repair_applied', qaIndex, repairedQuestions: fixes.map((f: any) => f.questionIndex) })
  }
  return { finalized: nextFinalized, rawQuestions: nextQuestions, repairedQaIndexes }
}
