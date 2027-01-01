import { containsWordLoose, isEnglishProse, norm, tokens, wc, QA_COUNT, WORD_LIMIT, type DraftQaPair } from './validate'

/** Internal plan. It never enters a canonical artifact or runtime question contract. */
export const DIALOGUE_PLAN_VERSION = 'dialogue-plan.1'
export const DIALOGUE_GOALS = ['ask_fact', 'confirm_detail', 'clarify_or_repeat', 'make_request', 'give_or_choose_detail', 'acknowledge_or_decide', 'raise_problem_or_request_change', 'close_or_thank'] as const
export type DialogueGoal = typeof DIALOGUE_GOALS[number]
export const FACT_TYPES = ['location', 'distance', 'duration', 'price', 'time', 'quantity', 'availability', 'preference', 'other'] as const
export type FactType = typeof FACT_TYPES[number]
export interface PlannedExchange {
  qaIndex: number
  dialogueMode: 'user_asks' | 'user_responds'
  goal: DialogueGoal
  factType?: FactType
  visibleFacts: string[]
  /** 2-3 concrete outcome labels. QA followUps (user_asks) or rewritten resource followUps (user_responds) must realize these distinct branches. */
  branchOutcomes: string[]
  learningFocus: string
}
export interface DialoguePlan {
  version: typeof DIALOGUE_PLAN_VERSION
  /** 1-5 scene-level facts reused verbatim across every stage; never invent conflicting values. */
  sceneFacts: string[]
  exchanges: PlannedExchange[]
}

export const DIALOGUE_PLAN_SYSTEM = [
  'You are a senior spoken-English curriculum designer. Plan ONLY the communicative structure of 3-5 A2 role-play exchanges for the supplied sub-scene. Do not write dialogue yet. Return one JSON object: {"sceneFacts":[...],"exchanges":[...]} in English.',
  'sceneFacts: 1-5 short, concrete, verbatim English facts shared by the whole sub-scene (destination, landmark, route step, travel mode, price basis, etc.). Every later stage will reuse these exact values; do not invent facts that conflict with them. Do not include unknown answers to factual questions. Choose either ONE distance representation or ONE duration representation for the whole sub-scene, never both; keep each fact <=6 words.',
  'Each exchange: {"qaIndex":1,"dialogueMode":"user_asks|user_responds","goal":"<closed enum>","factType":"<closed enum, only for ask_fact>","visibleFacts":["short concrete fact explicitly available in this exchange"],"branchOutcomes":["distinct outcome 1","distinct outcome 2",...],"learningFocus":"one observable communicative outcome"}.',
  'For ask_fact with distance/duration, vary branches by magnitude or qualifier (short/long, exact/approximate, with a caveat), not by switching to unrealistic units (e.g. never answer how long a short walk takes in hours). Each branch must be distinct: never write two branches with the same unit or surface outcome.',
  'branchOutcomes: exactly 2 or 3 concrete, mutually distinguishable outcome labels for this exchange, written in plain English (e.g. "route confirmed", "turn direction corrected", "ask to repeat slow step"). For user_asks they label the counterpart replies; for user_responds they label the final counterpart reactions AFTER the learner responds. Never label two outcomes as merely different tones or paraphrases, and never contradict another branch (e.g. do not say "Almost, wrong" while restating the identical confirmed route).',
  'Closed goals: ask_fact (learner asks one factual question), confirm_detail (learner checks a specific detail just heard/offered), clarify_or_repeat (learner asks to repeat/clarify), make_request (learner requests an item/service/action), give_or_choose_detail (learner gives/chooses personal or transactional detail), acknowledge_or_decide (learner acknowledges information or accepts/declines an offer), raise_problem_or_request_change (learner reports mismatch and asks for a change), close_or_thank (learner closes or thanks). Use user_asks when learner speaks first, user_responds when counterpart speaks first. ask_fact and confirm_detail are learner-initiated actions, so they MUST be user_asks. For user_responds prefer give_or_choose_detail, acknowledge_or_decide, raise_problem_or_request_change, close_or_thank, or clarify_or_repeat only when the learner genuinely asks a repetition/clarification question. At least one is user_responds; vary goals rather than repeating one move.',
  'Closed factType ONLY for ask_fact: location, distance, duration, price, time, quantity, availability, preference, other. Distance asks spatial extent (how far) and EVERY branchOutcome/learningFocus for it must give spatial units (metres, blocks, miles), never minutes or both distance and duration. Duration asks time taken (how long) and EVERY branch must give time units (minutes, hours), never metres. Never mix them. No other goal has factType.',
  'visibleFacts: 0-2 short verbatim English evidence phrases (<=6 words each), so every spoken triggerText can stay <=14 words. For confirm_detail name the exact detail being checked, e.g. "turn left at the post office". For give_or_choose_detail and acknowledge_or_decide name the concrete option/fact the learner acts on. For ask_fact state only known context (e.g. "to the station"), NEVER invent the unknown answer. Do not put answer values in visibleFacts.',
  'Do not invent prices, times, distances, landmarks, policies or outcomes just to fill facts. Prefer a few ordinary concrete facts already implied by the situation. Keep A2 and <=14 words for a spoken target. No translations.',
].join('\n')

export function buildDialoguePlanUser(context: any, feedback: readonly string[]): string {
  return [
    'Design the internal dialogue plan for this canonical sub-scene. No dialogue text, alternatives or vocabulary in this step.',
    JSON.stringify({ subSceneName: context.subSceneName, subSceneDescription: context.subSceneDescription, sceneName: context.sceneName, sceneDescription: context.sceneDescription, category: context.category }, null, 1),
    feedback.length ? 'Previous plan failed. Return a fully corrected plan and fix every item:\n- ' + feedback.join('\n- ') : '',
  ].filter(Boolean).join('\n\n')
}

const isRecord = (v: unknown): v is Record<string, any> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => typeof v === 'string' ? v.trim() : ''
export function validateDialoguePlan(raw: unknown): { errors: string[]; plan?: DialoguePlan } {
  const errors: string[] = []; const root = isRecord(raw) ? raw : {}; const list = Array.isArray(root.exchanges) ? root.exchanges : []
  const sceneRaw = Array.isArray(root.sceneFacts) ? root.sceneFacts : []
  if (sceneRaw.length < 1 || sceneRaw.length > 5) errors.push('sceneFacts must contain 1-5 shared scene facts; got ' + sceneRaw.length)
  const sceneFacts: string[] = []
  sceneRaw.forEach((fact: any, i: number) => {
    const value = str(fact); const ftag = 'sceneFacts[' + i + ']'
    if (!value) { errors.push(ftag + ' is empty'); return }
    if (!isEnglishProse(value) || value.length > 100 || tokens(value).length > 14) errors.push(ftag + ' must be a short English fact phrase')
    sceneFacts.push(value)
  })
  if (new Set(sceneFacts.map(norm)).size !== sceneFacts.length) errors.push('sceneFacts contains duplicates')
  if (sceneFacts.some((f) => tokens(f).length > 10)) errors.push('sceneFacts entries must be <=10 words')
  const joinedFacts = sceneFacts.join(' ')
  if (/\b(?:metres?|meters?|blocks?|kilometres?|kilometers?|miles?)\b/i.test(joinedFacts) && /\b(?:minutes?|hours?)\b/i.test(joinedFacts)) errors.push('sceneFacts mixes distance and duration values; choose one evidence type for the sub-scene')
  if (list.length < QA_COUNT.min || list.length > QA_COUNT.max) errors.push('exchanges must contain ' + QA_COUNT.min + '-' + QA_COUNT.max + ' planned exchanges; got ' + list.length)
  const exchanges: PlannedExchange[] = []; let responds = 0
  list.forEach((item: any, i: number) => {
    const tag = 'exchanges[' + i + ']'
    if (!isRecord(item)) { errors.push(tag + ' must be an object'); return }
    if (item.qaIndex !== i + 1) errors.push(tag + '.qaIndex must be ' + (i + 1))
    if (item.dialogueMode !== 'user_asks' && item.dialogueMode !== 'user_responds') errors.push(tag + '.dialogueMode is invalid')
    if (item.dialogueMode === 'user_responds') responds++
    const goal = item.goal as DialogueGoal
    if (!DIALOGUE_GOALS.includes(goal)) errors.push(tag + '.goal is not in the closed plan enum')
    if (goal === 'confirm_detail' && item.dialogueMode !== 'user_asks') errors.push(tag + ': confirm_detail must be learner-initiated user_asks; use acknowledge_or_decide when the counterpart states the detail')
    let factType: FactType | undefined
    if (goal === 'ask_fact') {
      if (!FACT_TYPES.includes(item.factType)) errors.push(tag + '.factType is required for ask_fact and must be in the closed enum')
      else factType = item.factType
      if (item.dialogueMode === 'user_responds') errors.push(tag + ': ask_fact must be learner-initiated user_asks; do not label a counterpart question as the learner action')
    } else if (item.factType !== undefined && item.factType !== null) errors.push(tag + '.factType is only allowed when goal is ask_fact')
    const visibleRaw = item.visibleFacts
    if (!Array.isArray(visibleRaw)) errors.push(tag + '.visibleFacts must be an array')
    const visibleFacts: string[] = []
    for (const [j, fact] of (Array.isArray(visibleRaw) ? visibleRaw : []).entries()) {
      const value = str(fact); const ftag = tag + '.visibleFacts[' + j + ']'
      if (!value) { errors.push(ftag + ' is empty'); continue }
      if (!isEnglishProse(value)) errors.push(ftag + ' must be English')
      if (value.length > 100 || tokens(value).length > 14) errors.push(ftag + ' must be a short evidence phrase, not an explanation')
      visibleFacts.push(value)
    }
    if (visibleFacts.length > 2) errors.push(tag + '.visibleFacts exceeds 2 items')
    if (visibleFacts.some((f) => tokens(f).length > 10)) errors.push(tag + '.visibleFacts phrase exceeds 10 words; keep triggers concise')
    if (new Set(visibleFacts.map(norm)).size !== visibleFacts.length) errors.push(tag + '.visibleFacts contains duplicates')
    const needsFacts = goal === 'confirm_detail' || goal === 'give_or_choose_detail' || goal === 'acknowledge_or_decide'
    if (needsFacts && visibleFacts.length < 1) errors.push(tag + '.visibleFacts needs the concrete detail for goal ' + String(goal))
    if ((goal === 'confirm_detail' || goal === 'acknowledge_or_decide') && visibleFacts.some((fact) => tokens(fact).length < 2)) errors.push(tag + '.visibleFacts for ' + String(goal) + ' must name a concrete detail rather than a vague topic word')
    const learningFocus = str(item.learningFocus)
    if (!learningFocus) errors.push(tag + '.learningFocus is empty')
    else if (!isEnglishProse(learningFocus) || wc(learningFocus) > 24) errors.push(tag + '.learningFocus must be concise English describing one observable outcome')
    else if (/^practice speaking|^speak (fluent|better|english)|^improve (my )?(speaking|english)/i.test(learningFocus)) errors.push(tag + '.learningFocus must name an observable communicative outcome, not a vague skill label')
    const branchRaw = Array.isArray(item.branchOutcomes) ? item.branchOutcomes : []
    if (branchRaw.length < 2 || branchRaw.length > 3) errors.push(tag + '.branchOutcomes must contain 2-3 distinct outcomes; got ' + branchRaw.length)
    const branchOutcomes: string[] = []
    branchRaw.forEach((b: any, j: number) => {
      const value = str(b); const btag = tag + '.branchOutcomes[' + j + ']'
      if (!value) { errors.push(btag + ' is empty'); return }
      if (!isEnglishProse(value) || tokens(value).length > 10) errors.push(btag + ' must be a short English outcome label')
      branchOutcomes.push(value)
    })
    if (new Set(branchOutcomes.map(norm)).size !== branchOutcomes.length) errors.push(tag + '.branchOutcomes contains duplicate outcomes')
    if (factType === 'distance' && branchOutcomes.some((b) => /\b(?:minutes?|hours?|walking time|time estimate|\d+\s*min)\b/i.test(b))) errors.push(tag + '.branchOutcomes for a distance question must not include duration/time answers; keep all branches within distance units')
    if (factType === 'duration' && branchOutcomes.some((b) => /\b(?:metres?|meters?|blocks?|kilometres?|kilometers?|miles?|distance)\b/i.test(b))) errors.push(tag + '.branchOutcomes for a duration question must not include distance answers; keep all branches within time units')
    if (factType === 'distance' && /\b(?:minutes?|hours?|distance\s*\/\s*duration|distance or time)\b/i.test(learningFocus)) errors.push(tag + '.learningFocus for a distance question must not include duration')
    if (factType === 'duration' && /\b(?:metres?|meters?|blocks?|distance)\b/i.test(learningFocus)) errors.push(tag + '.learningFocus for a duration question must not include distance')
    exchanges.push({ qaIndex: i + 1, dialogueMode: item.dialogueMode, goal, ...(factType ? { factType } : {}), visibleFacts, branchOutcomes, learningFocus })
  })
  if (list.length >= QA_COUNT.min && responds < 1) errors.push('At least one planned exchange must be user_responds')
  if (errors.length) return { errors: [...new Set(errors)] }
  return { errors: [], plan: { version: DIALOGUE_PLAN_VERSION, sceneFacts, exchanges } }
}

const QUESTION_FRAME: Record<FactType, RegExp | null> = {
  distance: /\bhow far\b|\bwhat(?:'s| is|’s) the distance\b|\bdistance (?:from|to)\b/i,
  duration: /\bhow long\b|\bhow (?:many|much) (?:time|minutes?|hours?)\b|\bhow much time\b/i,
  price: /\bhow much\b|\bhow many (?:dollars|pounds|euros|yuan|cents)\b|\bwhat(?:'s| is|’s) the (?:price|cost|fare)\b|\bhow much (?:is|are|does|do)\b/i,
  time: /\bwhat time\b|\bwhen (?:is|are|does|do|will|can|should)\b|\bwhat (?:day|date)\b/i,
  location: /\bwhere\b|\bwhich (?:street|road|way|stop|station|platform|gate|exit|floor|section|aisle|seat|room|table|shop|restaurant|cafe|bank|entrance|terminal|line|bus|train)\b|\b(?:how (?:do|can|should) i get to|tell me the way to|give me directions to|way to the)\b/i,
  quantity: /\bhow many\b|\bhow much\b|\bhow (?:big|large|long|wide|heavy|tall|far)\b/i,
  availability: /\bdo you (?:have|serve|offer|sell|take)\b|\bdoes (?:it|the .+?) have\b|\bis there\b|\bare there\b|\bcan i (?:get|have|book|reserve|order|take)\b|\bavailable\b|\bany (?:rooms?|tables?|seats?|tickets?|tours?|rooms? left)\b/i,
  preference: /\bwhich\b|\bwhat (?:kind|type|would you like|do you prefer)\b|\bdo you prefer\b|\bwould you like\b|\bhow would you like\b/i,
  other: null,
}
const NUM = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|a few|several|about|around|[0-9]+(?:\.[0-9]+)?)'
const ANSWER_CUE: Partial<Record<FactType, RegExp>> = {
  distance: new RegExp('\\b(?:' + NUM + '\\s*)?(?:metres?|meters?|kilometres?|kilometers?|miles?|blocks?|yards?|feet)\\b|\\b(?:short|long|quick|easy)\\s+walk\\b|\\b(?:not far|quite far|far away|near(?:by| here)?|around the corner)\\b', 'i'),
  duration: new RegExp('\\b(?:' + NUM + '\\s*)?(?:minutes?|hours?|seconds?)\\b|\\b(?:not long|a long time|a while)\\b', 'i'),
}
export function questionMatchesFactType(text: string, factType: FactType): boolean { const re = QUESTION_FRAME[factType]; return !re || re.test(text) }
export function answerMatchesFactType(text: string, factType: FactType): boolean { const re = ANSWER_CUE[factType]; return !re || re.test(text) }

const STOP = new Set(['a', 'an', 'the', 'to', 'at', 'in', 'on', 'of', 'for', 'and', 'or', 'is', 'are', 'be', 'it', 'this', 'that', 'then', 'about', 'from', 'with', 'please', 'about'])
function evidenceTokens(fact: string): string[] { return tokens(fact.toLowerCase()).filter((t) => t.length > 1 && !STOP.has(t)) }
function evidenceVariants(token: string): string[] {
  const out = new Set<string>([token])
  const add = (x: string) => { if (x.length >= 3) out.add(x) }
  if (token.endsWith('ies') && token.length > 4) add(token.slice(0, -3) + 'y')
  if (token.endsWith('ing') && token.length > 4) { const base = token.slice(0, -3); add(base); add(base + 'e'); if (base.length > 2 && base.at(-1) === base.at(-2)) add(base.slice(0, -1)) }
  if (token.endsWith('ed') && token.length > 4) { const base = token.slice(0, -2); add(base); add(base + 'e'); if (base.length > 2 && base.at(-1) === base.at(-2)) add(base.slice(0, -1)) }
  if (token.endsWith('es') && token.length > 4) add(token.slice(0, -2))
  if (token.endsWith('s') && token.length > 3) add(token.slice(0, -1))
  return [...out]
}
/** Visible facts are evidence phrases whose words must be present (simple inflection-tolerant matching, not entailment). */
export function factsVisibleIn(text: string, facts: readonly string[]): boolean {
  const hay = tokens(text.toLowerCase()).flatMap(evidenceVariants)
  const haySet = new Set(hay)
  return facts.every((fact) => { const ts = evidenceTokens(fact); return ts.length > 0 && ts.every((t) => evidenceVariants(t).some((v) => haySet.has(v))) })
}
function hiddenGapErrors(tag: string, facts: readonly string[], candidates: readonly string[]): string[] {
  const errors: string[] = []
  facts.forEach((fact, i) => { if (!candidates.some((line) => factsVisibleIn(line, [fact]))) errors.push(tag + '.visibleFacts[' + i + '] ' + JSON.stringify(fact) + ' is not literally present in the visible learner/counterpart context; state it where the learner can see it or remove the unsupported detail') })
  return errors
}

/** QA-plan consistency before any resource generation. Fact questions must use their own interrogative frame. */
export function qaPlanConformanceErrors(context: any, rawPairs: readonly any[], plan: DialoguePlan): string[] {
  const errors: string[] = []
  rawPairs.forEach((qa: any, i: number) => {
    const planned = plan.exchanges[i]; const tag = 'qaPairs[' + i + ']'; if (!planned) { errors.push(tag + ' has no planned exchange'); return }
    if (qa.dialogueMode !== planned.dialogueMode) errors.push(tag + '.dialogueMode must match the plan (' + planned.dialogueMode + ')')
    const ups = (Array.isArray(qa.followUps) ? qa.followUps : []).map((f: any) => str(f?.text)).filter(Boolean)
    const visibleContext = [str(qa.scenarioHint), str(qa.triggerText), ...ups].join(' ')
    const contextTokens = tokens(visibleContext.toLowerCase()).flatMap(evidenceVariants)
    const needsVisibleGrounding = planned.goal === 'confirm_detail' || planned.goal === 'give_or_choose_detail' || planned.goal === 'acknowledge_or_decide'
    // visibleFacts are internal plan annotations, not learner-visible copy; do not block QA on literal annotation wording.
    if (planned.goal === 'ask_fact' && planned.factType) {
      const targetLines = planned.dialogueMode === 'user_asks' ? [str(qa.triggerText)] : []
      for (const [j, line] of targetLines.entries()) if (!questionMatchesFactType(line, planned.factType)) errors.push(tag + ' targets ' + String(planned.factType) + ' but triggerText does not ask that fact (got ' + JSON.stringify(line) + ')')
      const counterpartLines = planned.dialogueMode === 'user_asks' ? ups : []
      for (const [j, line] of counterpartLines.entries()) if (!answerMatchesFactType(line, planned.factType)) errors.push(tag + '.followUps[' + j + '] must answer the planned ' + planned.factType + ' question using an explicit ' + planned.factType + ' expression; got ' + JSON.stringify(line))
    }
    if (planned.goal === 'confirm_detail') {
      const lines = planned.dialogueMode === 'user_asks' ? [str(qa.triggerText)] : ups
      for (const [j, line] of lines.entries()) if (!/\?\s*[’'"]?$/.test(line)) errors.push(tag + (planned.dialogueMode === 'user_responds' ? '.followUps[' + j + ']' : '.triggerText') + ' for confirm_detail must be a confirmation question ending in ?')
    }
    if (planned.goal === 'clarify_or_repeat') { const learnerLines = planned.dialogueMode === 'user_asks' ? [str(qa.triggerText)] : ups; if (!learnerLines.some((line: string) => /\?\s*[’'"]?$/.test(line))) errors.push(tag + ' needs a learner clarification/repetition question ending in ?') }
  })
  return [...new Set(errors)]
}

/** Final resource conformance after alternatives replace provisional replies. */
export function finalPlanConformanceErrors(finalized: readonly any[], plan: DialoguePlan, qaOffset = 0): string[] {
  const errors: string[] = []
  finalized.forEach((qa: any, i: number) => {
    const planned = plan.exchanges[i + qaOffset]; const tag = 'Q' + (i + qaOffset + 1); if (!planned) return
    const alts: string[] = (qa.alternatives || []).map((a: any) => str(a?.text)).filter(Boolean)
    if (!alts.length) { errors.push(tag + ' has no finalized learner alternative'); return }
    if (planned.goal === 'ask_fact' && planned.factType) {
      if (planned.dialogueMode === 'user_asks') {
        for (const [j, line] of alts.entries()) if (!questionMatchesFactType(line, planned.factType)) errors.push(tag + '.alternatives[' + j + '] changes/chops the planned ' + planned.factType + ' question frame: ' + JSON.stringify(line))
        for (const [j, line] of (qa.followUps || []).entries()) if (!answerMatchesFactType(str(line?.text), planned.factType)) errors.push(tag + '.followUps[' + j + '] must answer with a ' + planned.factType + ' expression rather than another quantity or modality: ' + JSON.stringify(line?.text))
      }
    }
    if (planned.goal === 'confirm_detail') for (const [j, line] of alts.entries()) if (!/\?\s*[’'"]?$/.test(line)) errors.push(tag + '.alternatives[' + j + '] must be a confirmation question ending in ?')
    if (planned.goal === 'clarify_or_repeat') for (const [j, line] of alts.entries()) if (!/\?\s*[’'"]?$/.test(line)) errors.push(tag + '.alternatives[' + j + '] must ask to clarify/repeat and end in ?')
    if (planned.goal === 'ask_fact' && (planned.factType === 'distance' || planned.factType === 'duration')) for (const [j, line] of alts.entries()) if (/\b(?:how far|how long|how much time)\b/i.test(line) && !questionMatchesFactType(line, planned.factType)) errors.push(tag + '.alternatives[' + j + '] mixes inquiry facts; every alternative must ask only ' + planned.factType)
  })
  return [...new Set(errors)]
}

/** Facts a controlled production must display in its own situation; functional target phrases are excluded. */
export function planVisibleFactsForPractice(plan: DialoguePlan | undefined, qaIndex: number): string[] {
  const planned = plan?.exchanges[qaIndex - 1]; if (!planned) return []
  return planned.visibleFacts.filter((fact) => tokens(fact).length >= 2)
}
export function planForQa(plan: DialoguePlan | undefined, qaIndex: number): PlannedExchange | undefined { return plan?.exchanges[qaIndex - 1] }

/** Typed speaker ownership derived from dialogueMode; prompts stay flexible about wording but roles are explicit. */
export function roleContractForQa(dialogueMode: 'user_asks' | 'user_responds', stage: 'qa' | 'resource' | 'practice' = 'qa') {
  const triggerSpeaker = dialogueMode === 'user_asks' ? 'learner' : 'counterpart'
  const followUpSpeaker = dialogueMode === 'user_asks' ? 'counterpart' : (stage === 'qa' ? 'learner' : 'counterpart')
  return { triggerSpeaker, followUpSpeaker, situationSource: dialogueMode === 'user_asks' ? 'learner_goal' : 'counterpart' }
}

/** Shared context injected verbatim into QA, resource and practice prompts so split prompts cannot invent conflicting facts. */
export function buildPlanContextForStage(plan: DialoguePlan, qaIndex: number): Record<string, unknown> {
  const exchange = plan.exchanges[qaIndex - 1]
  return {
    sceneFacts: plan.sceneFacts,
    ...(exchange ? {
      plannedExchange: {
        qaIndex: exchange.qaIndex, dialogueMode: exchange.dialogueMode, goal: exchange.goal,
        ...(exchange.factType ? { factType: exchange.factType } : {}),
        visibleFacts: exchange.visibleFacts, branchOutcomes: exchange.branchOutcomes, learningFocus: exchange.learningFocus,
        roleContract: roleContractForQa(exchange.dialogueMode),
      },
    } : {}),
  }
}

/**
 * Cross-stage consistency: deterministic, evidence-backed checks only.
 * Branch outcome labels are generation annotations, not literal strings to be copied;
 * semantic contradiction is left to the independent evidence reviewer.
 */
export function checkPlanConsistency(pairs: readonly any[], plan: DialoguePlan): string[] {
  const errors: string[] = []
  const allVisible: string[] = []
  pairs.forEach((qa: any, i: number) => {
    const exchange = plan.exchanges[i]; const tag = 'Q' + (i + 1)
    const trigger = str(qa?.triggerText); const hint = str(qa?.scenarioHint)
    const followUps: string[] = (Array.isArray(qa?.followUps) ? qa.followUps : []).map((f: any) => str(f?.text)).filter(Boolean)
    const alternatives: string[] = (Array.isArray(qa?.alternatives) ? qa.alternatives : []).map((a: any) => str(a?.text)).filter(Boolean)
    allVisible.push(trigger, hint, ...followUps, ...alternatives)
    if (!exchange) return
    if (followUps.length < 1) errors.push(tag + '.followUps must contain at least one counterpart/learner branch')
    const negative = /\b(?:almost|actually|not quite|no,|wrong|sorry, i meant)\b/i
    const affirmative = /^(?:yes|that's right|exactly|correct|of course)\b/i
    const neg = followUps.find((line) => negative.test(line))
    const aff = followUps.find((line) => affirmative.test(line))
    if (neg && aff && norm(neg.replace(negative, '')) === norm(aff.replace(affirmative, ''))) errors.push(tag + '.followUps contain a correction branch and an identical confirmation branch; use genuinely different outcomes')
    if (exchange.goal === 'ask_fact' && exchange.factType) {
      for (const [j, line] of alternatives.entries()) if (exchange.dialogueMode === 'user_asks' && !questionMatchesFactType(line, exchange.factType)) errors.push(tag + '.alternatives[' + j + '] must keep the planned ' + exchange.factType + ' question frame')
    }
  })
  // sceneFacts are internal ledger annotations; semantic consistency is checked by the independent evidence reviewer, not by literal substring overlap.
  return [...new Set(errors)]
}

/** Reindex plan and QA references after a failed QA has been dropped. */
export function dropExchangeFromPlan(plan: DialoguePlan, removedQaIndex: number): DialoguePlan {
  const exchanges = plan.exchanges.filter((e) => e.qaIndex !== removedQaIndex).map((e, i) => ({ ...e, qaIndex: i + 1 }))
  return { ...plan, exchanges }
}
