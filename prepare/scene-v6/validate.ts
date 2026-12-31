import { LEVELS, PRACTICE_TYPES, type DialogueMode, type ExpressionLevel, type PracticeType, type SubSceneContext } from './types'
import type { CanonicalPracticeQuestion, CanonicalQaPair, CanonicalSubSceneBundle, CanonicalVocabulary, PracticeIntentOption } from './types'

// --- validate ---
export const QA_COUNT = { min: 3, max: 5 }
export const RESOURCE_RANGE = { alternatives: { min: 1, max: 2 }, vocabulary: { min: 2, max: 3 }, followUps: { min: 2, max: 3 } }
export const WORD_LIMIT = { trigger: 16, followUp: 18, alternative: 18, response: 18 }

export interface DraftQaPair {
  dialogueMode: DialogueMode
  triggerSpeakerRole: string
  triggerText: string
  scenarioHint: string
  usageNote: string
  learningGoal: string
  followUps: { text: string; situation: string }[]
  alternatives: { text: string; level: ExpressionLevel }[]
  vocabulary: { word: string; meaning: string; level: ExpressionLevel }[]
}
export type PracticeSourceQa = Pick<DraftQaPair, 'dialogueMode' | 'triggerText' | 'alternatives' | 'vocabulary' | 'learningGoal'> & { followUps: readonly { text: string }[] }

export interface DraftResource {
  qaIndex: number
  alternatives: { text: string; level: ExpressionLevel }[]
  vocabulary: { word: string; meaning: string; level: ExpressionLevel }[]
  followUps?: { text: string }[]
}

const isRecord = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const unique = (errors: string[]): string[] => [...new Set(errors)]

export function isSocialScene(context: Pick<SubSceneContext, 'category'>): boolean { return context.category === 'social' }
export function expectedTriggerRole(context: Pick<SubSceneContext, 'category'>, mode: DialogueMode): string {
  if (mode === 'user_asks') return isSocialScene(context) ? 'peer' : 'customer'
  return isSocialScene(context) ? 'peer' : 'staff'
}

export interface QaProposalResult { errors: string[]; pairs: DraftQaPair[] }

/** Gate for the QA stage. This stage owns the dialogue skeleton only; translations never enter canonical. */
export function validateQaProposal(context: SubSceneContext, raw: unknown): QaProposalResult {
  const errors: string[] = []
  const list = isRecord(raw) && Array.isArray(raw.qaPairs) ? raw.qaPairs : []
  if (list.length < QA_COUNT.min || list.length > QA_COUNT.max) errors.push(`qaPairs must contain ${QA_COUNT.min}-${QA_COUNT.max} items; got ${list.length}`)
  const pairs: DraftQaPair[] = []
  const triggers = new Set<string>()
  let responds = 0
  list.forEach((item: any, index: number) => {
    const tag = `qaPairs[${index}]`
    if (!isRecord(item)) { errors.push(tag + ' is not an object'); return }
    const mode = item.dialogueMode as DialogueMode
    if (mode !== 'user_asks' && mode !== 'user_responds') errors.push(tag + '.dialogueMode is invalid')
    else if (mode === 'user_responds') responds++
    if (mode === 'user_asks' || mode === 'user_responds') {
      const role = expectedTriggerRole(context, mode)
      if (text(item.triggerSpeakerRole) !== role) errors.push(`${tag}.triggerSpeakerRole must be '${role}'`)
    }
    const triggerText = text(item.triggerText)
    if (!triggerText) errors.push(tag + '.triggerText is empty')
    else {
      if (!isEnglishProse(triggerText)) errors.push(tag + '.triggerText must be English')
      if (wc(triggerText) > WORD_LIMIT.trigger) errors.push(`${tag}.triggerText exceeds ${WORD_LIMIT.trigger} words`)
      if (hasBannedStructure(triggerText)) errors.push(tag + '.triggerText uses a banned B1+ structure')
      const key = norm(triggerText); if (triggers.has(key)) errors.push(tag + '.triggerText duplicates another trigger'); triggers.add(key)
    }
    for (const field of ['scenarioHint', 'usageNote', 'learningGoal'] as const) {
      const value = text(item[field])
      if (!value) errors.push(`${tag}.${field} is empty`)
      else if (!isEnglishProse(value)) errors.push(`${tag}.${field} must be written in English`)
    }
    if (text(item.usageNote).toLowerCase().startsWith('n/a')) errors.push(tag + '.usageNote must teach a real pragmatic point')
    if (text(item.learningGoal).toLowerCase().startsWith('n/a')) errors.push(tag + '.learningGoal must name a real communicative goal')
    const upsRaw = Array.isArray(item.followUps) ? item.followUps : []
    if (upsRaw.length < RESOURCE_RANGE.followUps.min || upsRaw.length > RESOURCE_RANGE.followUps.max) errors.push(`${tag}.followUps must contain ${RESOURCE_RANGE.followUps.min}-${RESOURCE_RANGE.followUps.max} turns; got ${upsRaw.length}`)
    const ups: { text: string; situation: string }[] = []
    const situations = new Set<string>()
    upsRaw.forEach((up: any, j: number) => {
      const utag = `${tag}.followUps[${j}]`; const t = text(up?.text); const situation = text(up?.situation)
      ups.push({ text: t, situation })
      if (!t) { errors.push(utag + '.text is empty'); return }
      if (!isEnglishProse(t)) errors.push(utag + '.text must be English')
      if (wc(t) > WORD_LIMIT.followUp) errors.push(`${utag}.text exceeds ${WORD_LIMIT.followUp} words`)
      if (hasBannedStructure(t)) errors.push(utag + '.text uses a banned B1+ structure')
      if (!situation) errors.push(utag + '.situation is empty')
      else if (!isEnglishProse(situation)) errors.push(utag + '.situation must be English')
      // Branch situation labels are generation metadata, never learner-visible; duplicate labels are not a learner defect.
    })
    if (ups.length > 1 && new Set(ups.map((u) => norm(u.text))).size !== ups.length) errors.push(tag + '.followUps contains duplicate wording')
    pairs.push({ dialogueMode: mode, triggerSpeakerRole: text(item.triggerSpeakerRole), triggerText, scenarioHint: text(item.scenarioHint), usageNote: text(item.usageNote), learningGoal: text(item.learningGoal), followUps: ups, alternatives: [], vocabulary: [] })
  })
  if (responds < 1) errors.push('At least one qaPair must be user_responds (the counterpart speaks first)')
  return { errors: unique(errors), pairs }
}

export interface ResourceProposalResult { errors: string[]; resources: Map<number, DraftResource> }
export interface ResourceValidationOptions { /** New plan-first mode: teachable items are optional; zero is better than filler. Legacy default remains strict. */ conditional?: boolean }
const NUMERIC_MEASURE = /^(?:[0-9]+|[a-z]+(?:[- ][a-z]+)*)\s+(?:metres?|meters?|kilometres?|kilometers?|miles?|blocks?|minutes?|hours?|seconds?|days?|weeks?|dollars?|pounds?|euros?|cents?|years?|nights?|people|guests?)$/i
function likelyCircularGloss(word: string, meaning: string): boolean {
  const head=tokens(word).map(t=>t.toLowerCase()); const body=tokens(meaning).map(t=>t.toLowerCase()); if(!head.length||!body.length)return false
  const generic=new Set(['a','an','the','to','of','in','on','for','or','and','that','which','who','means','mean','is','are','be','when','where','you','one','something','someone','used','say','called','what','by','with','at','as','it','this','refers'])
  return body.every(t=>head.includes(t)||generic.has(t))
}

/** Pure count overflow is normalized, not a content defect: keep the best valid items, still pass every semantic gate. */
function preferAlternatives(raw: any[], max: number): any[] {
  if (raw.length <= max) return raw
  const seen = new Set<string>(); const picked: any[] = []
  for (const alt of raw) {
    const t = text(alt?.text); const level = alt?.level as ExpressionLevel
    if (!t || !isEnglishProse(t) || !isCompleteEnglishSentence(t) || /[{}]/.test(t) || wc(t) > WORD_LIMIT.alternative || hasBannedStructure(t) || !LEVELS.includes(level)) continue
    const key = norm(t); if (seen.has(key)) continue
    seen.add(key); picked.push(alt); if (picked.length >= max) break
  }
  return picked.length >= RESOURCE_RANGE.alternatives.min ? picked : raw
}

/** Gate for the sentence-resources stage. Checks literal facts; intent and pedagogical value are reviewed semantically. */
export function validateResourceProposal(qaPairs: DraftQaPair[], raw: unknown, requestedIndexes: readonly number[], options: ResourceValidationOptions = {}): ResourceProposalResult {
  const conditional = options.conditional === true
  const errors: string[] = []
  const resources = new Map<number, DraftResource>()
  const list = isRecord(raw) && Array.isArray(raw.resources) ? raw.resources : []
  const expected = [...new Set(requestedIndexes)].sort((a, b) => a - b)
  const seenIndexes = new Set<number>()
  for (const item of list) {
    if (!isRecord(item)) { errors.push('resources[] contains a non-object'); continue }
    const index = typeof item.qaIndex === 'number' && Number.isInteger(item.qaIndex) ? item.qaIndex : NaN; const qa = Number.isInteger(index) ? qaPairs[index - 1] : undefined
    if (!Number.isInteger(index) || index < 1) { errors.push(`resources: invalid qaIndex ${String(item.qaIndex)}`); continue }
    if (!expected.includes(index)) { errors.push(`resources: unexpected qaIndex ${index}`); continue }
    if (seenIndexes.has(index)) { errors.push(`resources: duplicate qaIndex ${index}`); continue }
    seenIndexes.add(index)
    if (!qa) { errors.push(`resources: qaIndex ${index} is out of range`); continue }
    const tag = `Q${index}`
    const altsRaw = preferAlternatives(Array.isArray(item.alternatives) ? item.alternatives : [], RESOURCE_RANGE.alternatives.max)
    const vocabRaw = Array.isArray(item.vocabulary) ? item.vocabulary : []
    if (altsRaw.length < RESOURCE_RANGE.alternatives.min || altsRaw.length > RESOURCE_RANGE.alternatives.max) errors.push(`${tag}.alternatives must contain ${RESOURCE_RANGE.alternatives.min}-${RESOURCE_RANGE.alternatives.max} expressions; got ${altsRaw.length}`)
    if (vocabRaw.length > RESOURCE_RANGE.vocabulary.max || (!conditional && vocabRaw.length < RESOURCE_RANGE.vocabulary.min)) errors.push(`${tag}.vocabulary must contain ${conditional ? '0' : RESOURCE_RANGE.vocabulary.min}-${RESOURCE_RANGE.vocabulary.max} items; got ${vocabRaw.length}`)
    const alternatives: DraftResource['alternatives'] = []; const altKeys = new Set<string>()
    altsRaw.forEach((alt: any, j: number) => {
      const atag = `${tag}.alternatives[${j}]`; const t = text(alt?.text); const level = alt?.level as ExpressionLevel
      alternatives.push({ text: t, level })
      if (!t) { errors.push(atag + '.text is empty'); return }
      if (!isEnglishProse(t)) errors.push(atag + '.text must be English')
      if (!isCompleteEnglishSentence(t)) errors.push(atag + '.text must be a complete sentence (capitalized, ending in . ? or !, at least 3 words)')
      if (/[{}]/.test(t)) errors.push(atag + '.text must not contain brace placeholders')
      if (wc(t) > WORD_LIMIT.alternative) errors.push(`${atag}.text exceeds ${WORD_LIMIT.alternative} words`)
      if (hasBannedStructure(t)) errors.push(atag + '.text uses a banned B1+ structure')
      if (!LEVELS.includes(level)) errors.push(atag + '.level must be basic, natural, or polite')
      const key = norm(t); if (altKeys.has(key)) errors.push(atag + '.text duplicates another alternative'); altKeys.add(key)
    })
    const userResponds = qa.dialogueMode === 'user_responds'
    const finalUps = userResponds && Array.isArray(item.followUps) ? item.followUps : []
    if (userResponds) {
      if (finalUps.length > RESOURCE_RANGE.followUps.max || finalUps.length < (conditional ? 1 : RESOURCE_RANGE.followUps.min)) errors.push(`${tag}.followUps (the counterpart's reactions) must contain ${conditional ? '1' : RESOURCE_RANGE.followUps.min}-${RESOURCE_RANGE.followUps.max} turns; got ${finalUps.length}`)
    if (conditional && userResponds && finalUps.length === 0) errors.push(tag + '.followUps: at least one rewritten counterpart reply is required; provisional QA replies in user_responds are learner lines, not final counterpart reactions')
    } else if (item.followUps !== undefined) errors.push(tag + '.followUps must not be rewritten for user_asks; keep the QA stage counterpart replies')
    const followUps: { text: string }[] = []
    if (userResponds) finalUps.forEach((up: any, j: number) => {
      const utag = `${tag}.followUps[${j}]`; const t = text(up?.text); followUps.push({ text: t })
      if (!t) { errors.push(utag + '.text is empty'); return }
      if (!isEnglishProse(t)) errors.push(utag + '.text must be English')
      if (wc(t) > WORD_LIMIT.followUp) errors.push(`${utag}.text exceeds ${WORD_LIMIT.followUp} words`)
      if (hasBannedStructure(t)) errors.push(utag + '.text uses a banned B1+ structure')
      if (altKeys.has(norm(t))) errors.push(utag + '.text repeats a learner alternative verbatim')
    })
    if (userResponds && followUps.length > 1 && new Set(followUps.map((u) => norm(u.text))).size !== followUps.length) errors.push(tag + '.followUps contains duplicate reactions')
    const vocab: DraftResource['vocabulary'] = []; const words = new Set<string>()
    vocabRaw.forEach((entry: any, j: number) => {
      const vtag = `${tag}.vocabulary[${j}]`; const word = text(entry?.word); const meaning = text(entry?.meaning); const level = entry?.level as ExpressionLevel
      if (!word) { errors.push(vtag + '.word is empty'); return }
      if (!isEnglishProse(word) || !isEnglishProse(meaning)) errors.push(vtag + ' word and contextual meaning must be written in English')
      if (!meaning) errors.push(vtag + '.meaning is empty')
      if (!LEVELS.includes(level)) errors.push(vtag + '.level must be basic, natural, or polite')
      // Conditional mode: raw quantities and circular/fragment glosses are not teaching vocabulary. Omit them instead of forcing retries or filler.
      if (conditional && (NUMERIC_MEASURE.test(word) || likelyCircularGloss(word, meaning))) return
      if (words.has(word.toLowerCase())) { if (conditional) return; errors.push(`${vtag}.word duplicates another vocabulary item`) }
      words.add(word.toLowerCase())
      if (wc(word) > 4) { if (conditional) return; errors.push(vtag + '.word must be a word or fixed chunk of at most 4 words') }
      if (isSentenceFragment(word)) { if (conditional) return; errors.push(vtag + '.word is a sentence fragment, not a lexical item') }
      if (vocab.some((previous) => lexicalTargetOverlap(previous.word, word))) { if (conditional) return; errors.push(vtag + '.word overlaps another vocabulary item; choose distinct teaching targets') }
      vocab.push({ word, meaning, level })
    })
    const counterpartLines = userResponds ? [qa.triggerText, ...followUps.map((u) => u.text)] : qa.followUps.map((u) => u.text)
    const learnerLines = [...(userResponds ? [] : [qa.triggerText]), ...alternatives.map((a) => a.text)]
    const dialogueScope = [...learnerLines, ...counterpartLines].join(' ')
    if (conditional) {
      // Conditional mode omits ungrounded words instead of failing the whole QA for optional vocabulary.
      const grounded = vocab.filter((entry) => !entry.word || containsWordLoose(dialogueScope, entry.word))
      vocab.length = 0; vocab.push(...grounded)
    } else {
      vocab.forEach((entry, j) => {
        if (entry.word && !containsWordLoose(dialogueScope, entry.word)) errors.push(`${tag}.vocabulary[${j}].word '${entry.word}' does not occur (as the same lemma sequence) in this QA's actual dialogue`)
      })
    }
    resources.set(index, { qaIndex: index, alternatives, vocabulary: vocab, ...(userResponds ? { followUps } : {}) })
  }
  for (const index of expected) if (!seenIndexes.has(index)) errors.push(`resources: missing qaIndex ${index}`)
  return { errors: unique(errors), resources }
}

export interface PracticeBlueprint { n: number; total: number; productionIndexes: number[]; listeningCount: number; listeningCandidates: number[]; minCo: number; minFo: number; insufficient: boolean }

/** Blueprint fixes coverage and pairing; the model chooses CO vs FO from the learning target, not a fixed quota. */
export function practiceBlueprint(qaPairs: readonly Pick<DraftQaPair, 'dialogueMode'>[]): PracticeBlueprint {
  const n = qaPairs.length
  const insufficient = n < QA_COUNT.min || n > QA_COUNT.max
  const productionCount = Math.min(n, 4)
  const listeningCount = insufficient ? 0 : Math.max(0, 4 - productionCount)
  const listeningCandidates = qaPairs.map((q, i) => ({ i: i + 1, q })).filter((entry) => entry.q.dialogueMode === 'user_responds').map((entry) => entry.i)
  return { n, total: 4, productionIndexes: Array.from({ length: productionCount }, (_, i) => i + 1), listeningCount, listeningCandidates, minCo: productionCount >= 2 ? 1 : productionCount, minFo: productionCount >= 2 ? 1 : 0, insufficient }
}

export const NON_FACT_SLOTS = new Set(['confirmation_phrase', 'focus', 'action', 'phrase', 'opener', 'apology', 'greeting', 'closing', 'state', 'feeling', 'emotion', 'register', 'politeness', 'request_style', 'intent', 'purpose', 'speech_act', 'response_type', 'situation', 'topic', 'comment', 'slot', 'item', 'thing', 'something', 'object', 'detail', 'info', 'value', 'field', 'request_type', 'rephrasing_method', 'clarification_request', 'clarification', 'method', 'strategy', 'category', 'type', 'goal', 'communication_goal', 'repeat_request', 'politeness_marker', 'polite_word', 'filler', 'opener_word', 'closing_phrase', 'sequence', 'sequence_word', 'next_step', 'step_word', 'speed_request', 'no_additional_order', 'order_complete', 'query_focus', 'confirmation_action', 'next_action'])
const SLOT_NAME_RE = /^[a-z][a-z0-9_]*$/
/** Opt-in marker for a communicative-action rehearsal; only valid on learner-initiated (user_asks) free production. */
export const FUNCTIONAL_TASK_KIND = 'functional_realization'

export interface TargetHit { qaIndex: number; kind: 'A' | 'V'; n: number; value: string; level: ExpressionLevel }
export function resolveTarget(code: unknown, qaPairs: readonly Pick<DraftQaPair, 'alternatives' | 'vocabulary'>[]): TargetHit | null {
  const match = String(code ?? '').trim().match(/^Q(\d+)([AV])(\d+)$/); if (!match) return null
  const qaIndex = Number(match[1]); const kind = match[2] as 'A' | 'V'; const n = Number(match[3]); const qa = qaPairs[qaIndex - 1]
  if (!qa || n < 1) return null
  const item = kind === 'A' ? qa.alternatives[n - 1] : qa.vocabulary[n - 1]
  if (!item) return null
  return { qaIndex, kind, n, value: kind === 'A' ? (item as any).text : (item as any).word, level: item.level }
}

export interface PracticeProposalResult { errors: string[]; questions: Record<string, any>[] }

/** Gate for English canonical questions. It merges valuable V5 pedagogy without any Chinese-output assumptions. */
export function validatePracticeProposal(qaPairs: readonly PracticeSourceQa[], raw: unknown): PracticeProposalResult {
  const errors: string[] = []
  const list = isRecord(raw) && Array.isArray(raw.questions) ? raw.questions : []
  const plan = practiceBlueprint(qaPairs)
  if (plan.insufficient) errors.push(`A sub-scene needs ${QA_COUNT.min}-${QA_COUNT.max} QAs before practice questions can be generated`)
  if (list.length !== plan.total) errors.push(`questions must contain exactly ${plan.total} items; got ${list.length}`)
  const counts: Record<PracticeType, number> = { CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0, LISTENING: 0 }
  const productionQas = new Set<number>(); const listeningQas = new Set<number>(); const coTruths = new Set<string>(); const foChecks: { tag: string; values: string[] }[] = []
  const coveredA = new Set<string>(); const coveredV = new Set<string>()
  for (const [index, item] of list.entries()) {
    const tag = `questions[${index}]`; const type = item?.type as PracticeType
    if (!PRACTICE_TYPES.includes(type)) { errors.push(tag + '.type is invalid'); continue }
    counts[type]++
    const qaIndex = typeof item?.qaIndex === 'number' && Number.isInteger(item.qaIndex) ? item.qaIndex : NaN; const qa = Number.isInteger(qaIndex) ? qaPairs[qaIndex - 1] : undefined
    if (!qa) { errors.push(`${tag}.qaIndex is missing or out of range`); continue }
    const content = isRecord(item.content) ? item.content : {}; const ctag = `${tag} (Q${qaIndex} ${type})`
    const displayed = qa.dialogueMode === 'user_responds' ? qa.triggerText : ''
    const taskKind = content.taskKind === undefined ? undefined : String(content.taskKind)
    const functional = type === 'FREE_OUTPUT' && taskKind === FUNCTIONAL_TASK_KIND
    if (taskKind !== undefined && taskKind !== FUNCTIONAL_TASK_KIND) errors.push(ctag + ': content.taskKind is unsupported')
    if (taskKind === FUNCTIONAL_TASK_KIND && type !== 'FREE_OUTPUT') errors.push(ctag + ': functional_realization is only valid on a FREE_OUTPUT question')
    const targetsRaw = Array.isArray(item.targets) ? item.targets : []
    const resolved: TargetHit[] = []
    for (const code of targetsRaw) { const hit = resolveTarget(code, qaPairs); if (!hit) errors.push(`${ctag}: invalid target ${String(code)}`); else { resolved.push(hit); if (hit.qaIndex !== qaIndex) errors.push(`${ctag}: target ${String(code)} belongs to Q${hit.qaIndex}, not this question's Q${qaIndex}`); const key = `Q${hit.qaIndex}${hit.kind}${hit.n}`; (hit.kind === 'A' ? coveredA : coveredV).add(key) } }
    if (type === 'LISTENING') {
      if (listeningQas.has(qaIndex)) errors.push(ctag + ': only one listening question per QA is allowed'); listeningQas.add(qaIndex)
      if (qa.dialogueMode !== 'user_responds') errors.push(ctag + ': LISTENING requires a user_responds QA because the counterpart speaks the audio')
      if (resolved.length) errors.push(ctag + ': LISTENING must not declare teaching targets')
      const options = Array.isArray(content.intentOptions) ? content.intentOptions : []
      if (options.length !== 4) errors.push(`${ctag}: intentOptions must contain 4 items; got ${options.length}`)
      const texts = options.map((o: any) => text(o?.text)); const correct = options.filter((o: any) => o?.isCorrect === true).length
      if (correct !== 1) errors.push(`${ctag}: exactly one option must have isCorrect=true; got ${correct}`)
      if (texts.some((t: string) => !t)) errors.push(ctag + ': every option text must be non-empty')
      if (texts.some((t: string) => !isEnglishProse(t))) errors.push(ctag + ': options must be written in English')
      if (new Set(texts.map(norm)).size !== texts.length) errors.push(ctag + ': options must be distinct')
      const explanation = text(content.explanation)
      if (!explanation || !isEnglishProse(explanation)) errors.push(ctag + ': explanation must be a non-empty English rationale')
      if (texts.every(Boolean)) {
        const lengths = texts.map((t: string) => wc(t)); const sorted = lengths.slice().sort((a: number, b: number) => b - a); const correctIndex = options.findIndex((o: any) => o?.isCorrect === true)
        if (sorted[0] - sorted[sorted.length - 1] > 6) errors.push(`${ctag}: option word counts differ too much (${sorted[sorted.length - 1]}-${sorted[0]}); keep options parallel within 6 words`)
        if (correctIndex >= 0 && lengths[correctIndex] === sorted[0] && lengths.filter((l: number) => l === sorted[0]).length === 1 && sorted[0] - sorted[1] >= 4) errors.push(ctag + ': the correct option must not stand out as uniquely longest')
        const charLengths = texts.map((t: string) => [...t].length)
        if (Math.max(...charLengths) - Math.min(...charLengths) > 60) errors.push(ctag + ': option lengths are visibly unbalanced; use parallel wording')
      }
      continue
    }
    if (productionQas.has(qaIndex)) errors.push(ctag + ': each QA may have only one production question'); productionQas.add(qaIndex)
    const situation = text(content.situation)
  const situationSource = content.situationSource
  if (situationSource !== undefined && situationSource !== 'counterpart' && situationSource !== 'learner_goal') errors.push(ctag + ': content.situationSource must be counterpart or learner_goal'); const intent = text(content.intent)
    for (const [field, value] of [['situation', situation], ['intent', intent]] as const) {
      if (!value) errors.push(`${ctag}.${field} is empty`)
      else if (!isEnglishProse(value)) errors.push(`${ctag}.${field} must be English canonical, not a translation`)
    }
    if (intent && !/^[A-Za-z]/.test(intent)) errors.push(ctag + '.intent must describe the learner action clearly')
    const required = Array.isArray(content.requiredSlots) ? content.requiredSlots.map(text).filter(Boolean) : []
    const truth = isRecord(content.slotTruth) ? content.slotTruth : {}
    if (!required.length) errors.push(ctag + ': requiredSlots is empty')
    if (type === 'FREE_OUTPUT' && (required.length < 1 || required.length > 3)) errors.push(`${ctag}: FREE_OUTPUT needs 1-3 requiredSlots; got ${required.length}`)
    if (new Set(required).size !== required.length) errors.push(ctag + ': requiredSlots contains duplicates')
    for (const slot of required) {
      const value = text(truth[slot])
      if (!value) { errors.push(`${ctag}: slotTruth['${slot}'] is missing`); continue }
      if (!SLOT_NAME_RE.test(slot)) errors.push(`${ctag}: invalid slot name '${slot}'`)
      if (!functional && NON_FACT_SLOTS.has(slot)) errors.push(`${ctag}: slot '${slot}' names a speech act/state, not concrete content`)
      if (!isEnglishProse(value)) errors.push(`${ctag}: slotTruth['${slot}'] must be English`)
      // A free spoken recall may carry a short compound message (e.g. a two-step route); controlled blanks remain tightly bounded lexical chunks.
      const truthLimit = type === 'FREE_OUTPUT' ? 12 : 4
      if (wc(value) > truthLimit) errors.push(`${ctag}: slotTruth['${slot}'] is too long (${wc(value)} words); ${type === 'FREE_OUTPUT' ? 'keep a free-response fact within 12 words' : 'truth values must be concise facts'}`)
      if (/_(?:number|no|id|code)$/.test(slot) && new RegExp(`^(?:${slot.replace(/_(?:number|no|id|code)$/, '').replace(/_/g, ' ')})\s+(?:number|no\.?|id|code)$`, 'i').test(value)) errors.push(`${ctag}: slot '${slot}' expects a concrete identifier, not the label '${value}'`)
      if (type === 'CONTROLLED_OUTPUT' && !isLanguageChunk(value) && !isRawFactValue(value)) errors.push(`${ctag}: unreadable truth for '${slot}'`)
    }
    const acceptedRaw = Array.isArray(content.acceptedResponses) ? content.acceptedResponses : []
    const accepted: string[] = acceptedRaw.map((value: unknown) => text(value)).filter(Boolean)
    if (accepted.length < 2 || accepted.length > 3) errors.push(`${ctag}: acceptedResponses must contain 2-3 model answers; got ${accepted.length}`)
    if (new Set(accepted.map(norm)).size !== accepted.length) errors.push(ctag + ': acceptedResponses contains duplicates')
    for (const answer of accepted) {
      if (!isEnglishProse(answer) || !isCompleteEnglishSentence(answer)) errors.push(`${ctag}: accepted response is not a complete English sentence: ${answer || '(empty)'}`)
      if (wc(answer) > WORD_LIMIT.response) errors.push(`${ctag}: accepted response exceeds ${WORD_LIMIT.response} words`)
      if (hasBannedStructure(answer)) errors.push(`${ctag}: accepted response uses a banned B1+ structure`)
      if (displayed && norm(answer) === norm(displayed)) errors.push(ctag + ': accepted response merely repeats the displayed counterpart line')
    }
    if (functional) {
      // A functional rehearsal requires the learner to perform a communicative act from the QA's resources, not recall invented scene facts.
      const resources = [qa.triggerText, ...qa.alternatives.map((a) => a.text), ...qa.vocabulary.map((v) => v.word), ...qa.followUps.map((f) => f.text)].filter(Boolean)
      if (!resolved.some((h) => h.qaIndex === qaIndex && h.kind === 'V')) errors.push(ctag + ': a functional rehearsal must cite at least one vocabulary expression from its own QA (QnV<n>)')
      if (situation && accepted.some((answer) => norm(answer) && norm(situation).includes(norm(answer)))) errors.push(ctag + ': functional situation gives away an accepted response verbatim; describe the context without scripting the words to say')
      const citedTexts = resolved.map((h) => h.value).filter(Boolean)
      for (const slot of required) {
        const value = text(truth[slot]); if (!value) continue
        if (!conveysInfo(resources.join(' '), value)) errors.push(`${ctag}: functional target '${slot}'='${value}' is not an expression available in this QA's canonical resources (trigger, alternatives, vocabulary or follow-ups)`)
      }
      accepted.forEach((answer, ai) => {
        const usesCited = citedTexts.some((target) => containsWordLoose(answer, target) || norm(answer).includes(norm(target)))
        const conveysAllSlots = required.every((slot: string) => conveysInfo(answer, text(truth[slot])))
        if (!usesCited && !conveysAllSlots) errors.push(`${ctag}: acceptedResponses[${ai}] neither uses a cited target nor conveys all required meaning components from this QA`)
        if (qa.dialogueMode === 'user_asks' && !/\?[’'"]?$/.test(answer)) errors.push(`${ctag}: acceptedResponses[${ai}] for a learner-initiated functional rehearsal must be a question or confirmation question ending in ?`)
      })
      if (!accepted.some((answer) => [qa.triggerText, ...qa.alternatives.map((a) => a.text)].every((source) => norm(source) !== norm(answer)))) errors.push(ctag + ': functional acceptedResponses must offer at least one original wording beyond the trigger and accepted alternatives')
    } else {
      for (const slot of required) { const value = text(truth[slot]); if (!value) continue; accepted.forEach((answer, ai) => { if (!conveysInfo(answer, value)) errors.push(`${ctag}: acceptedResponses[${ai}] omits required content '${slot}' = '${value}'`) }) }
    if (type === 'CONTROLLED_OUTPUT') {
      const scaffold = isRecord(content.scaffold) ? content.scaffold : {}; const template = text(scaffold.template); const slots = Array.isArray(scaffold.slots) ? scaffold.slots : []
      if (!template) errors.push(ctag + ': scaffold.template is empty')
      const names = [...new Set(templateSlots(template))]; const declared = slots.map((s: any) => text(s?.name)).filter(Boolean)
      if (!names.length) errors.push(ctag + ': scaffold.template needs at least one {placeholder}')
      if (names.slice().sort().join(',') !== declared.slice().sort().join(',')) errors.push(ctag + ': template placeholders and scaffold.slots names must be identical')
      if (new Set(declared).size !== declared.length) errors.push(ctag + ': scaffold.slots contains duplicate names')
      if (!names.every((name) => required.includes(name))) errors.push(ctag + ': every placeholder name must also appear in requiredSlots')
      for (const slot of slots) {
        const name = text(slot?.name); const value = text(truth[name]); const candidates: string[] = Array.isArray(slot?.candidates) ? slot.candidates.map((value: unknown) => text(value)).filter(Boolean) : []
        if (candidates.length < 2 || candidates.length > 3) errors.push(`${ctag}: slot '${name}' must offer 2-3 candidates; got ${candidates.length}`)
        if (!candidates.includes(value)) errors.push(`${ctag}: candidates for '${name}' must include the correct value '${value}'`)
        const keys = candidates.map(norm); if (new Set(keys).size !== keys.length) errors.push(`${ctag}: candidates for '${name}' contain duplicates`)
        const numbers = candidates.map(numValue).filter((n: number | null): n is number => n !== null); const truthNumber = numValue(value)
        if (new Set(numbers).size !== numbers.length) errors.push(`${ctag}: numeric aliases in candidates for '${name}' are duplicate options`)
        if (truthNumber !== null && numbers.filter((n: number) => n === truthNumber).length !== 1) errors.push(`${ctag}: exactly one candidate for '${name}' must equal the truth`)
        for (const candidate of candidates) { if (!isEnglishProse(candidate)) errors.push(`${ctag}: candidate '${candidate}' must be English`); else if (!isLanguageChunk(candidate)) errors.push(`${ctag}: candidate '${candidate}' is not a teachable language chunk`); if (candidate && containsWord(content.hint, candidate)) errors.push(`${ctag}: hint reveals candidate '${candidate}'`) }
      }
      for (const slot of required) { if (names.includes(slot)) continue; const value = text(truth[slot]); if (value && template && !norm(template).includes(norm(value))) errors.push(`${ctag}: required fact '${slot}'='${value}' is not a blank and must appear verbatim in the template`) }
      for (const name of names) { const value = text(truth[name]); if (value && isRawFactValue(value)) errors.push(`${ctag}: blank '${name}'='${value}' is a raw fact/number/proper noun; keep it literal and practise a language chunk instead`) }
      if (names.length && !names.every((name) => isLanguageChunk(truth[name]))) errors.push(ctag + ': every blank in this controlled question must target a teachable language chunk')
      const hint = text(content.hint); if (!hint || !isEnglishProse(hint)) errors.push(ctag + ': hint must be a non-empty English teaching hint')
      if (hint && accepted.some((a) => norm(hint).includes(norm(a)))) errors.push(ctag + ': hint gives away a full accepted answer')
      const filled = fillTemplate(template, Object.fromEntries(required.map((slot: string) => [slot, text(truth[slot])]))); const sourceIndex = qa.alternatives.findIndex((alt) => norm(alt.text) === norm(filled))
      if (sourceIndex < 0) errors.push(`${ctag}: filling the scaffold gives '${filled}', which is not verbatim one of this QA's alternatives`)
      if (situation && norm(situation).includes(norm(filled))) errors.push(ctag + ': situation directly reveals the full scaffold answer')
      if (displayed && norm(filled) === norm(displayed)) errors.push(ctag + ': scaffold answer equals the displayed counterpart line')
      if (sourceIndex >= 0) {
        const hit = resolveTarget(`Q${qaIndex}A${sourceIndex + 1}`, qaPairs)
        if (!hit) errors.push(ctag + ': scaffold source alternative is missing'); else if (!resolved.some((h) => h.qaIndex === qaIndex && h.kind === 'A' && h.n === sourceIndex + 1)) errors.push(`${ctag}: targets must include Q${qaIndex}A${sourceIndex + 1}, the alternative the scaffold quotes`)
      }
      if (!resolved.some((h) => h.qaIndex === qaIndex && h.kind === 'V')) errors.push(`${ctag}: targets must include at least one vocabulary item from this QA (Q${qaIndex}V<n>)`)
      for (const slot of required) coTruths.add(norm(truth[slot]))
    } else if (!functional) {
      if (resolved.length === 0 || !resolved.some((h) => h.kind === 'A' || h.kind === 'V')) errors.push(ctag + ': FREE_OUTPUT targets must cite at least one alternative or vocabulary item')
      if (situation && accepted.some((a) => norm(a) && norm(situation).includes(norm(a)))) errors.push(ctag + ': situation gives away an accepted free-response answer verbatim')
      for (const slot of required) {
        const value = text(truth[slot]); if (!value) continue
        if (/^(first|next|then|second|last|finally|one more|again)$/i.test(value)) errors.push(`${ctag}: '${slot}'='${value}' is a sequence word, not a concrete fact`)
        if (/^(sorry|please|thank you|thanks|excuse me|hello|hi|pardon|first|next|then)$/i.test(value)) errors.push(`${ctag}: '${slot}'='${value}' is a politeness/sequence phrase, not content to convey`)
        if (numValue(value) === null && /^(this|that|these|those|it|them|here|there|one|ones)\b/i.test(value)) errors.push(`${ctag}: truth '${slot}'='${value}' starts with a vague referent`)
        if (norm(value) === norm(slot)) errors.push(`${ctag}: truth repeats the slot label '${slot}'`)
        // Only material the test taker actually sees or hears may supply facts. Accepted alternatives are hidden answer-key options, and a user_asks trigger is the learner's own future utterance, not given input.
        const groundedInSituation = containsWordLoose(situation, value)
        const groundedInDisplayed = Boolean(displayed) && containsWordLoose(displayed, value)
        if (!groundedInSituation && !groundedInDisplayed) errors.push(`${ctag}: truth '${slot}'='${value}' is not stated in the material visible to the learner (the situation${displayed ? ' or displayed counterpart line' : ''}), so the learner cannot know what to say`)
      }
      foChecks.push({ tag: ctag, values: required.map((slot: string) => norm(truth[slot])).filter(Boolean) })
    }
    } // closes factual-recall scope
  }
  if (counts.LISTENING !== plan.listeningCount) errors.push(`LISTENING count must be ${plan.listeningCount}; got ${counts.LISTENING}`)
  if (counts.CONTROLLED_OUTPUT + counts.FREE_OUTPUT !== plan.productionIndexes.length) errors.push(`Production question count must be ${plan.productionIndexes.length}; got ${counts.CONTROLLED_OUTPUT + counts.FREE_OUTPUT}`)
  if (counts.CONTROLLED_OUTPUT < plan.minCo) errors.push(`At least ${plan.minCo} CONTROLLED_OUTPUT question(s) required; got ${counts.CONTROLLED_OUTPUT}`)
  if (counts.FREE_OUTPUT < plan.minFo) errors.push(`At least ${plan.minFo} FREE_OUTPUT question(s) required; got ${counts.FREE_OUTPUT}`)
  const expectedQas = [...plan.productionIndexes].sort((a, b) => a - b).join(','); const actualQas = [...productionQas].sort((a, b) => a - b).join(',')
  if (actualQas !== expectedQas) errors.push(`Production questions must cover each of Q${expectedQas || '(none)'} exactly once; got Q${actualQas || '(none)'}`)
  for (const qaIndex of listeningQas) if (!list.some((q: any) => q?.type === 'CONTROLLED_OUTPUT' && Number(q?.qaIndex) === qaIndex)) errors.push(`LISTENING on Q${qaIndex} must pair with a CONTROLLED_OUTPUT on the same QA`)
  for (const check of foChecks) if (check.values.length && !check.values.some((value) => !coTruths.has(value))) errors.push(`${check.tag}: FREE_OUTPUT reuses only controlled-question facts; give it at least one new transferable fact`)
  const totalAlt = qaPairs.reduce((n, q) => n + q.alternatives.length, 0); const totalVocab = qaPairs.reduce((n, q) => n + q.vocabulary.length, 0)
  if (coveredA.size < Math.min(2, totalAlt)) errors.push(`At least ${Math.min(2, totalAlt)} distinct alternative(s) must be cited by targets; got ${coveredA.size}`)
  if (coveredV.size < Math.min(2, totalVocab)) errors.push(`At least ${Math.min(2, totalVocab)} distinct vocabulary item(s) must be cited by targets; got ${coveredV.size}`)
  // Only successful, fully checked proposals reach materialization.
  const questions = errors.length ? [] : list.map((item: any) => ({ ...item, situation: text(item.content?.situation), intent: text(item.content?.intent) }))
  return { errors: unique(errors), questions }
}

// --- rules ---
/** Deterministic, language-neutral English checks. Semantic quality is judged separately by a model. */

export const BANLIST = ['i would appreciate', 'i was wondering', 'i am not big on', 'would be easiest', 'if that is possible', 'cover my part', "couldn't eat another thing", 'in the mood for', 'tempt you', 'point me to']

export function norm(value: unknown): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim()
}
export function wc(value: unknown): number { return (String(value ?? '').match(/[A-Za-z']+/g) || []).length }
export function tokens(value: unknown): string[] { return norm(value).split(' ').filter(Boolean) }
export function hasBannedStructure(text: unknown): boolean {
  const lower = String(text ?? '').toLowerCase()
  return BANLIST.some((item) => lower.includes(item))
}
export function templateSlots(template: unknown): string[] {
  return [...String(template ?? '').matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1])
}
export function fillTemplate(template: unknown, truth: Record<string, unknown>): string {
  return String(template ?? '').replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name) => truth[name] === undefined ? whole : String(truth[name]))
}
export function containsWord(text: unknown, word: unknown): boolean {
  const w = String(word ?? '').trim()
  if (!w) return false
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp('(^|[^a-z])' + escaped + '([^a-z]|$)', 'i').test(String(text ?? ''))
}
export function isCompleteEnglishSentence(value: unknown): boolean {
  const text = String(value ?? '').trim()
  return /^[A-Z]/.test(text) && /[.!?]["']?$/.test(text) && wc(text) >= 3
}
/** Display/teaching prose in canonical must be English, not a residual Chinese draft. */
export function isEnglishProse(value: unknown): boolean {
  const text = String(value ?? '').trim()
  if (!/[A-Za-z]/.test(text)) return false
  return !/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text)
}

const IRREGULAR: Record<string, string> = { was: 'be', were: 'be', is: 'be', are: 'be', been: 'be', being: 'be', am: 'be', has: 'have', had: 'have', does: 'do', did: 'do', went: 'go', gone: 'go', goes: 'go', said: 'say', told: 'tell', found: 'find', got: 'get', gotten: 'get', made: 'make', took: 'take', taken: 'take', came: 'come', saw: 'see', seen: 'see', knew: 'know', known: 'know', thought: 'think', caught: 'catch', bought: 'buy', brought: 'bring', felt: 'feel', left: 'leave', stood: 'stand', sat: 'sit', ran: 'run', ate: 'eat', drank: 'drink', wrote: 'write', spoke: 'speak', paid: 'pay', met: 'meet' }
const DETERMINERS = new Set(['a', 'an', 'the', 'your', 'my', 'his', 'her', 'our', 'their', 'this', 'that', 'these', 'those'])
const MODALS = new Set(['can', 'could', 'would', 'should', 'will', 'may', 'might', 'must'])
const PERSONAL_PRONOUNS = new Set(['i', 'you', 'we', 'they', 'he', 'she', 'it', 'me', 'us', 'them', 'him', 'her'])

export function lemmatizeToken(raw: unknown): string {
  const t = String(raw ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (!t) return ''
  if (DETERMINERS.has(t)) return '@det'
  if (IRREGULAR[t]) return IRREGULAR[t]
  if (t.length > 4 && /ies$/.test(t)) return t.slice(0, -3) + 'y'
  if (t.length > 4 && /(sses|shes|ches|xes|zes)$/.test(t)) return t.slice(0, -2)
  if (t.length > 3 && /s$/.test(t) && !/(ss|us|is)$/.test(t)) return t.slice(0, -1)
  if (t.length > 4 && /ing$/.test(t)) { const base = t.slice(0, -3); return /([bcdfghjklmnpqrstvwxz])\1$/.test(base) ? base.slice(0, -1) : base }
  if (t.length > 3 && /ed$/.test(t)) { const base = t.slice(0, -2); return /([bcdfghjklmnpqrstvwxz])\1$/.test(base) ? base.slice(0, -1) : base }
  return t
}
export function normalizedTokens(value: unknown): string[] { return tokens(value).map(lemmatizeToken).filter(Boolean) }

/** Match a vocabulary item as a contiguous lemma sequence in the supplied dialogue lines. */
export function containsWordLoose(text: unknown, word: unknown): boolean {
  if (containsWord(text, word)) return true
  const want = normalizedTokens(word); const have = normalizedTokens(text)
  if (!want.length || want.length > have.length) return false
  for (let i = 0; i <= have.length - want.length; i++) {
    if (want.every((token, j) => have[i + j] === token)) return true
  }
  return false
}
const GRAMMAR_TARGET_TOKENS = new Set(['@det', 'be', 'have', 'do', 'can', 'could', 'would', 'should', 'will', 'may', 'might', 'must', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'our', 'their', 'this', 'that', 'these', 'those', 'and', 'or', 'but', 'if', 'so', 'than', 'as', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'up', 'down', 'out', 'off', 'over', 'back', 'not', 'no', 'there', 'here'])
/** Distinct lexical targets may share only closed-class grammar (e.g. 'past the park' and 'opposite the library'). Shared content lemmas, including different particles on one verb, still overlap. */
export function lexicalTargetOverlap(a: unknown, b: unknown): boolean {
  const content = (value: unknown) => new Set(normalizedTokens(value).filter((token) => !GRAMMAR_TARGET_TOKENS.has(token)))
  const first = content(a)
  return normalizedTokens(b).some((token) => !GRAMMAR_TARGET_TOKENS.has(token) && first.has(token))
}
export function tokenOverlap(a: unknown, b: unknown): boolean {
  // Compare lexical forms, not surface spellings: paycheck-style overlap is caught across plurals/inflections.
  const first = new Set(normalizedTokens(a))
  return normalizedTokens(b).some((token) => first.has(token))
}
export function isSentenceFragment(value: unknown): boolean {
  const words = tokens(value)
  return words.length >= 4 && words.some((w) => MODALS.has(w)) && words.some((w) => PERSONAL_PRONOUNS.has(w))
}

const INFO_STOPWORDS = new Set(['a', 'an', 'the', 'by', 'at', 'to', 'of', 'for', 'with', 'and', 'or', 'from', 'is', 'are', 'am', 'was', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'there', 'my', 'your', 'his', 'her', 'our', 'their', 'me', 'you', 'we', 'us', 'i', 'them', 'he', 'she', 'please', 'some', 'any', 'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might', 'have', 'has', 'had'])
export function infoTokens(value: unknown): string[] { return tokens(value).filter((token) => token && !INFO_STOPWORDS.has(token)) }
/** Content-word coverage is a generation-time consistency check, not a substitute for judging paraphrases. */
export function conveysInfo(text: unknown, truth: unknown): boolean {
  const want = infoTokens(truth)
  if (!want.length) return true
  const have = new Set(tokens(text))
  return want.every((token) => have.has(token))
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 }
export function numValue(raw: unknown): number | null {
  const value = String(raw ?? '').trim().toLowerCase()
  if (!value) return null
  if (/^\d+$/.test(value)) return Number(value)
  const bare = value.replace(/^(?:a|an)\s+/, '')
  return bare in NUMBER_WORDS ? NUMBER_WORDS[bare] : null
}
export function isRawFactValue(value: unknown): boolean {
  const v = String(value ?? '').trim()
  if (!v) return true
  // Any identifier/number mixed into words (flight 405, gate B12, at 8 p.m.) is a literal fact, not a chunk to blank.
  if (/\d/.test(v)) return true
  const numberWords = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand'
  if (tokens(v.replace(/-/g, ' ')).some((token) => new RegExp('^(?:' + numberWords + ')$').test(token))) return true
  // A proper name is a literal. Sentence-initial capitalisation is tolerated only on a multiword lower-case chunk.
  if (/[£$€¥]/.test(v)) return true
  if (/^[A-Z][a-z'’-]*$/.test(v)) return true
  if (/^[A-Z][a-z'’-]*(?:\s+[A-Z][a-z'’-]*)+$/.test(v)) return true
  if (/\s[A-Z]/.test(v)) return true
  if (/^[A-Z0-9][A-Z0-9\s-]{1,}$/.test(v)) return true
  return false
}
export function isLanguageChunk(value: unknown): boolean { const v = String(value ?? '').trim(); return Boolean(v) && !isRawFactValue(v) && /[A-Za-z]/.test(v) }

/** Stable seeded Fisher-Yates (splitmix32), so item positions are reproducible and not biased. */
export function stableShuffle<T>(items: readonly T[], seed: number): T[] {
  const result = items.slice()
  let state = (seed >>> 0) || 1
  const next = (): number => {
    state = (state + 0x9e3779b9) >>> 0
    let z = Math.imul(state ^ (state >>> 16), 0x21f0aaad) >>> 0
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0
    return (z ^ (z >>> 15)) >>> 0
  }
  for (let i = result.length - 1; i > 0; i--) {
    const j = next() % (i + 1); const temporary = result[i]; result[i] = result[j]; result[j] = temporary
  }
  return result
}
export function fnv1a(value: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0 }
  return hash >>> 0
}

// --- materialize ---
export interface FinalQa { dialogueMode: DialogueMode; triggerSpeakerRole: string; triggerText: string; scenarioHint: string; usageNote: string; learningGoal: string; alternatives: DraftQaPair['alternatives']; vocabulary: DraftQaPair['vocabulary']; followUps: { text: string }[] }

export function mergeResources(qaPairs: readonly DraftQaPair[], resources: Map<number, any>): FinalQa[] {
  return qaPairs.map((qa, i) => {
    const resource = resources.get(i + 1)
    if (!resource) throw new Error(`CANONICAL_MERGE_FAILED: missing resources for Q${i + 1}`)
    return { dialogueMode: qa.dialogueMode, triggerSpeakerRole: qa.triggerSpeakerRole, triggerText: qa.triggerText, scenarioHint: qa.scenarioHint, usageNote: qa.usageNote, learningGoal: qa.learningGoal, alternatives: resource.alternatives, vocabulary: resource.vocabulary, followUps: qa.dialogueMode === 'user_responds' ? resource.followUps ?? [] : qa.followUps }
  })
}

export function materializeQaPairs(context: SubSceneContext, pairs: readonly FinalQa[]): CanonicalQaPair[] {
  return pairs.map((qa, i) => ({
    id: `${context.subSceneId}_qa_${i + 1}`, subSceneId: context.subSceneId, dialogueMode: qa.dialogueMode, triggerText: qa.triggerText, triggerSpeakerRole: qa.triggerSpeakerRole,
    scenarioHint: qa.scenarioHint, usageNote: qa.usageNote, learningGoal: qa.learningGoal,
    followUps: qa.followUps.map((f, j) => ({ id: `fu_${j + 1}`, text: f.text, audio_url: null })),
    vocabulary: qa.vocabulary.map((v, j) => ({ id: `vocab_${j + 1}`, word: v.word, meaning: v.meaning, level: v.level })) as CanonicalVocabulary[],
    alternatives: qa.alternatives.map((a, j) => ({ id: `alt_${j + 1}`, text: a.text, level: a.level })),
    audioUrl: null, order: i + 1,
  }))
}

/** Converts checked proposals to DB/overlay-contract rows. IDs are script-owned and stable for a fixed generation order. */
export function materializePractice(context: SubSceneContext, qaPairs: readonly CanonicalQaPair[], rawQuestions: readonly Record<string, any>[]): CanonicalPracticeQuestion[] {
  const counters: Record<string, number> = { CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0, LISTENING: 0 }
  return rawQuestions.map((raw, index) => {
    const type = raw.type as CanonicalPracticeQuestion['type']; const qaIndex = Number(raw.qaIndex); const qa = qaPairs[qaIndex - 1]
    if (!qa || typeof type !== 'string') throw new Error('CANONICAL_PRACTICE_MATERIALIZE_FAILED: invalid raw question')
    counters[type] += 1; const id = `${context.subSceneId}_${type}_${counters[type]}`; const c = raw.content ?? {}; const content: Record<string, unknown> = {}
    const showsCounterpartLine = qa.dialogueMode === 'user_responds'
    let level: ExpressionLevel = 'basic'
    if (type === 'LISTENING') {
      const options: PracticeIntentOption[] = (Array.isArray(c.intentOptions) ? c.intentOptions : []).map((option: any, i: number) => ({ id: `opt_${i + 1}`, text: String(option.text).trim(), isCorrect: option.isCorrect === true }))
      content.audioUrl = null; content.explanation = String(c.explanation).trim(); content.intentOptions = stableShuffle(options, fnv1a(id)); if (showsCounterpartLine) content.speakerText = qa.triggerText
    } else {
      const required: string[] = (Array.isArray(c.requiredSlots) ? c.requiredSlots : []).map((slot: unknown) => String(slot))
      content.audioUrl = null; content.situation = String(c.situation).trim(); content.intent = String(c.intent).trim()
      content.requiredSlots = required; content.slotTruth = Object.fromEntries(required.map((slot) => [slot, String(c.slotTruth?.[slot] ?? '').trim()])); content.acceptedResponses = (Array.isArray(c.acceptedResponses) ? c.acceptedResponses : []).map((answer: unknown) => String(answer).trim())
      if (showsCounterpartLine) content.speakerText = qa.triggerText
      if (type === 'CONTROLLED_OUTPUT') {
        content.hint = String(c.hint).trim()
        const rawScaffold = (c.scaffold ?? {}) as { slots?: unknown; template?: unknown }
        const slots = (Array.isArray(rawScaffold.slots) ? rawScaffold.slots : []).map((slot: any) => ({ name: String(slot.name), candidates: stableShuffle((Array.isArray(slot.candidates) ? slot.candidates : []).map((x: unknown) => String(x).trim()), fnv1a(id + ':' + String(slot.name))) }))
        content.scaffold = { slots, template: String(rawScaffold.template ?? '').trim() }
        const filled = String((content.scaffold as { template: string }).template).replace(/\{([a-zA-Z0-9_]+)\}/g, (_whole: string, name: string) => String((content.slotTruth as Record<string, string>)[name] ?? `{${name}}`))
        const source = qa.alternatives.find((alternative) => norm(alternative.text) === norm(filled)); level = source?.level ?? 'basic'
      } else { level = qa.alternatives[0]?.level ?? 'basic'; if (c.taskKind === 'functional_realization') content.taskKind = 'functional_realization' }
    }
    return { id, subSceneId: context.subSceneId, type, qaId: qa.id, order: index + 1, level, content }
  })
}

/** Requirements exercised before any write: every materialized row still has contract-complete content. */
export function assertMaterializedBundle(bundle: CanonicalSubSceneBundle): void {
  if (typeof bundle.subSceneId !== 'string' || !bundle.subSceneId.trim()) throw new Error('MATERIALIZED_SUBSCENE_ID_INVALID')
  if (bundle.qaPairs.length < 3 || bundle.qaPairs.length > 5) throw new Error('MATERIALIZED_QA_COUNT_INVALID')
  for (const [index, qa] of bundle.qaPairs.entries()) {
    if (qa.subSceneId !== bundle.subSceneId) throw new Error('MATERIALIZED_SUBSCENE_MISMATCH: ' + qa.id)
    if (qa.id !== bundle.subSceneId + '_qa_' + (index + 1) || qa.order !== index + 1) throw new Error('MATERIALIZED_QA_IDENTITY_INVALID: ' + qa.id)
    if (!qa.learningGoal.trim() || !qa.scenarioHint.trim() || !qa.usageNote.trim()) throw new Error('MATERIALIZED_QA_FIELDS_INCOMPLETE: ' + qa.id)
    if (!qa.followUps.every((item) => item.id && item.text.trim())) throw new Error('MATERIALIZED_FOLLOWUPS_INVALID: ' + qa.id)
    if (!qa.alternatives.length) throw new Error('MATERIALIZED_RESOURCES_INVALID: ' + qa.id)
    for (const [kind, prefix, items] of [['followUps', 'fu_', qa.followUps], ['alternatives', 'alt_', qa.alternatives], ['vocabulary', 'vocab_', qa.vocabulary]] as const) {
      const ids = items.map((item) => item.id); if (new Set(ids).size !== ids.length) throw new Error("MATERIALIZED_DUPLICATE_ID: " + qa.id + "." + kind)
      if (items.some((item, itemIndex) => item.id !== prefix + (itemIndex + 1))) throw new Error('MATERIALIZED_NESTED_ID_INVALID: ' + qa.id + '.' + kind)
    }
  }
  const qaIds = new Set(bundle.qaPairs.map((q) => q.id));
  const typeCounters: Record<string, number> = { CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0, LISTENING: 0 }
  for (const [index, question] of bundle.questions.entries()) {
    if (question.subSceneId !== bundle.subSceneId) throw new Error('MATERIALIZED_SUBSCENE_MISMATCH: ' + question.id)
    const seen = typeCounters[question.type]
    if (seen === undefined || question.order !== index + 1 || question.id !== bundle.subSceneId + '_' + question.type + '_' + (seen + 1)) throw new Error('MATERIALIZED_QUESTION_IDENTITY_INVALID: ' + question.id)
    typeCounters[question.type] = seen + 1
    if (!qaIds.has(question.qaId)) throw new Error('MATERIALIZED_DANGLING_QA: ' + question.id)
    if (question.type === 'LISTENING') {
      const options = question.content.intentOptions as PracticeIntentOption[] | undefined
      if (!Array.isArray(options) || options.length !== 4 || options.filter((o) => o.isCorrect).length !== 1) throw new Error('MATERIALIZED_LISTENING_INVALID: ' + question.id)
    } else if (!String(question.content.situation ?? '').trim() || !String(question.content.intent ?? '').trim() || !Array.isArray(question.content.acceptedResponses) || wc(question.content.acceptedResponses[0]) < 1) throw new Error('MATERIALIZED_PRODUCTION_INVALID: ' + question.id)
  }
  if (bundle.questions.length < 1 || bundle.questions.length > 4) throw new Error('MATERIALIZED_QUESTION_COUNT_INVALID')
}
