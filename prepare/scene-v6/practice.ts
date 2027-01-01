import { buildPlanContextForStage, factsVisibleIn, planForQa, planVisibleFactsForPractice, type DialoguePlan } from './dialogue-plan'
import type { CanonicalQaPair } from './types'
import type { LlmClient } from './llm'
import { isLanguageChunk, isRawFactValue, norm, normalizedTokens, NON_FACT_SLOTS, practiceBlueprint, validatePracticeProposal, isSentenceFragment, wc } from './validate'
import { ATOMIC_FREE_OUTPUT_POLICY } from './prompts'
import { isShapeError, SHAPE_HINT, SHAPE_TEMPERATURE } from './llm'

// --- practice-atomic ---
/** Opt-in atomic path: each item is requested alone. No whole-batch count, quota or packaging rule is inherited here. */
export const ATOMIC_PRACTICE_SUPPLEMENT = [
  'SINGLE-ITEM RESPONSE: return exactly {"question":{"type":"...","qaIndex":N,"targets":[...],"content":{...}}}}. Three closing braces are required: one each for content, question and the response root. A top-level questions array is invalid. Do not return a questions array or any other requested item.',
].join('\n')

const ATOMIC_SYSTEM_HEADER = [
  'You are a senior spoken-English assessment designer. Create canonical ENGLISH practice for adult CEFR A2 learners from finalized QA exchanges. All situations, hints, intents, explanations and options are English only; support-language overlays are generated later. Return one valid JSON object only.',
  'SINGLE-ITEM MODE (authoritative): the orchestrator has already chosen the requested type and qaIndex and handles all other items separately. Return only that one requested item. Do not plan, count or output a four-question batch.',
  'TARGETS (CO/FO only; omit for LISTENING): codes Q<qaIndex>A<n> cite that QA alternatives[n-1], Q<qaIndex>V<n> cite its vocabulary[n-1]. Use only targets owned by the requested QA. The orchestrator combines items and checks global coverage; never cite another QA to satisfy a quota.',
].join('\n\n')

const ATOMIC_CONTROLLED_POLICY = [
  'CONTROLLED_OUTPUT content fields in atomic mode: situation, hint, intent, slotProposals, requiredSlots, slotTruth, acceptedResponses. Do NOT return scaffold, a template, or a flat candidate list; the server compiles the template, slot name, targets, casing and safe hint from the designated resource chunk and its grammar. A model-authored template is ignored.',
  '- The designated chunk in the user message is authoritative. Write a coherent situation and intent for that exact chunk, function and grammar frame. Include the designated chunk verbatim in at least one accepted alternative. Do not use literal {placeholder} syntax in situation.',
  '- Return content.slotProposals = [{"candidates":[{"text":"...","category":"...","frame":"..."}, ...]}]: exactly three distinct expressions, first the exact designated truth, then two plausible wrong distractors of the same grammatical category, inflection and frame family. Allowed categories: plural_noun, singular_noun, uncountable_noun, base_verb, verb_phrase, adjective, comparative_adjective, adverb, wh_frame, prepositional_phrase, noun_phrase. Allowed frames: origin, destination, landmark, direction, distance, duration, amount, count, location, time, frequency, manner, action, object.',
  '- Classify each proposal truthfully. Use noun_phrase for a noun phrase with its determiner (the bus, a taxi, the train); do not split an article into a separate closed_class candidate and never propose no article as a candidate. Keep only real teachable content. For wh_frame prefer short contrasts with proved grammar such as how far, how long, how much; never invent a category label to force acceptance. For manner adverbs legitimate comparatives such as more slowly, more clearly, more simply are parallel; never propose stacked comparatives such as more simpler or easier simpler.',
  '- The hint is a short English placeholder sentence; the server replaces it. The compiler derives a semantic slot name from the proven chunk category/frame, so the blank always names a real meaning component. acceptedResponses contains 2-3 natural complete answers that each include the target chunk in context.',
].join('\n')

const ATOMIC_LISTENING_POLICY = [
  'LISTENING content fields: explanation, intentOptions[{text,isCorrect}]. Do NOT include scaffold, hint, intent, slotTruth, taskKind or targets.',
  '- It tests understanding of the counterpart trigger in its paired user_responds QA: what the speaker is doing or what key detail or condition they convey. Write exactly four complete English options, one isCorrect:true and three false. Distractors reflect plausible mishearing or misunderstanding: wrong detail, negation reversed, roles reversed, quantity or place shifted. They must be supported by part of the utterance enough to tempt a listener, yet unambiguously wrong. Not unrelated fantasy, not the speaker next turn, not a synonym paraphrase of the correct option. Exactly one is defensible from the utterance.',
  '- Keep the four options parallel in type and similar in structure and information. Word-count spread <=6; character-length spread <=60; never make the correct option uniquely longest. Avoid give-away length or specificity. explanation is one or two English sentences citing the decisive word or phrase and explaining why the answer follows (and briefly why a tempting distractor fails). Do not merely repeat the correct option.',
].join('\n')

const ATOMIC_OUTPUT_RULES = 'Natural A2 English, American or British spelling consistent within the item, no banned B1+ frames from the QA guidance. Do not output IDs, speakerText, audioUrl or translations; the importer materializes them. Check the single-item schema, target ownership, pedagogical accuracy and the policy for the requested type before returning.'

/** Build the self-contained atomic system prompt; whole-batch generation keeps using PRACTICE_SYSTEM unchanged. */
export function buildAtomicPracticeSystem(): string {
  const roles = 'ROLE CONTRACT: content.situationSource is \'counterpart\' only when the situation refers to the counterpart\'s utterance or action; use \'learner_goal\' when it describes the learner\'s task. Never present the learner\'s own trigger as something they heard from the counterpart.'
  return [ATOMIC_PRACTICE_SUPPLEMENT, ATOMIC_SYSTEM_HEADER, ATOMIC_CONTROLLED_POLICY, ATOMIC_FREE_OUTPUT_POLICY, ATOMIC_LISTENING_POLICY, roles, ATOMIC_OUTPUT_RULES].join('\n\n')
}

export interface AtomicPracticeOptions {
  context: unknown; finalized: readonly any[]; client: LlmClient; maxAttempts: number; emit: (event: Record<string, unknown>) => void
}
type Raw = Record<string, any>
const words = (value: string) => value.trim().split(/\s+/).filter(Boolean).length
const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
export function normalizeFreeOutputLabels(question: Raw, finalized: readonly any[]): Raw {
  if (question?.type !== 'FREE_OUTPUT' || !question.content) return question
  const qa = finalized[Number(question.qaIndex) - 1]; const words = new Set((qa?.vocabulary ?? []).map((v: any) => norm(v?.word)).filter(Boolean))
  const content: Raw = question.content; const required: string[] = Array.isArray(content.requiredSlots) ? content.requiredSlots : []; const truth: Raw = content.slotTruth && typeof content.slotTruth === 'object' ? content.slotTruth : {}
  const renamed: Record<string, string> = {}; let n = 0
  for (const old of required) {
    if (!NON_FACT_SLOTS.has(old)) continue
    // A banned speech-act LABEL is cosmetic when its value is actually a validated vocabulary target (e.g. the verb 'repeat'). Never relabel non-target prose.
    if (!words.has(norm(truth[old]))) continue
    const next = ++n === 1 ? 'target_word' : 'target_word_' + n; if (!required.includes(next) && !(next in truth)) renamed[old] = next
  }
  if (!Object.keys(renamed).length) return question
  const newTruth: Raw = {}; for (const [key, value] of Object.entries(truth)) newTruth[renamed[key] ?? key] = value
  return { ...question, content: { ...content, requiredSlots: required.map((name) => renamed[name] ?? name), slotTruth: newTruth } }
}
export function extractQuestion(rawResponse: Raw | undefined, expected?: { qaIndex: number; type: string }): Raw | undefined {
  if (!rawResponse || typeof rawResponse !== 'object') return undefined
  const found: Raw[] = []
  if (rawResponse.question && typeof rawResponse.question === 'object') found.push(rawResponse.question as Raw)
  if (Array.isArray(rawResponse.questions)) found.push(...rawResponse.questions.filter((x: unknown) => Boolean(x) && typeof x === 'object') as Raw[])
  if (Array.isArray(rawResponse)) found.push(...rawResponse.filter((x: unknown) => Boolean(x) && typeof x === 'object') as Raw[])
  if (typeof (rawResponse as Raw).type === 'string') found.push(rawResponse as Raw)
  const candidates = [...new Set(found)]
  if (expected) {
    const matches = candidates.filter((q) => q.qaIndex === expected.qaIndex && q.type === expected.type)
    return matches.length === 1 ? matches[0] : undefined
  }
  return candidates.length === 1 ? candidates[0] : undefined
}
function itemErrors(finalized: readonly any[], raw: unknown): string[] {
  return validatePracticeProposal(finalized, { questions: [raw] }).errors.filter((e) => e.startsWith('questions[0]')).map((e) => e.replace(/^questions\[0\]/, 'question'))
}

interface TargetOption {
  chunk: string; syntax: ChunkSyntax; score: TargetScore; template: string; at: number;
  sourceIndex: number; vocabCode: string; req: SlotRequirement; filledTruth: string;
  templateFrame?: FrameGroup; frameConflict: boolean; vocabBacked: boolean
}
interface TargetSelection { option?: TargetOption; errors: string[]; considered: string[] }

function qaVocabulary(qa: any, qaIndex: number): Array<{ code: string; word: string }> {
  return ((qa?.vocabulary ?? []) as any[]).map((v: any, i: number) => ({ code: `Q${qaIndex}V${i + 1}`, word: String(v?.word ?? '').trim() }))
}

/** Code owns target choice: rank verifiable, teachable chunks from vocabulary and canonical alternatives. */
export function selectControlledTarget(qa: any, rawQuestion: Raw, qaIndex: number): TargetSelection {
  const vocab = qaVocabulary(qa, qaIndex)
  const alternatives: string[] = (qa?.alternatives ?? []).map((a: any) => String(a?.text ?? ''))
  const occurs = (v: { word: string }) => alternatives.some((a) => a.toLowerCase().includes(v.word.toLowerCase()))
  const presentVocab = vocab.filter((v) => isLanguageChunk(v.word) && occurs(v))
  if (!presentVocab.length) return { errors: ['no teachable resource vocabulary chunk occurs in an accepted alternative for a controlled blank; revise the resource targets'], considered: [] }
  const vocabRanked = presentVocab.map((v) => ({ ...v, score: scoreTeachability(v.word.toLowerCase(), classifyChunk(v.word.toLowerCase())) })).sort((a, b) => b.score.score - a.score.score)
  const anchorCode = vocabRanked[0].code
  const situationText = String(rawQuestion?.content?.situation ?? '') + ' ' + String(rawQuestion?.content?.intent ?? '')
  const situationFrame = questionFrame(situationText)
  const options: TargetOption[] = []
  for (const [sourceIndex, source] of alternatives.entries()) {
    const lowerSource = source.toLowerCase()
    const spans = new Set<string>()
    for (const v of presentVocab) if (lowerSource.includes(v.word.toLowerCase())) spans.add(v.word.toLowerCase())
    for (const span of extractAlternativeSpans(source)) spans.add(span)
    for (const chunk of spans) {
      const at = lowerSource.indexOf(chunk)
      if (at < 0) continue
      const template = source.slice(0, at) + '{vocab_chunk}' + source.slice(at + chunk.length)
      const capNeeded = template.startsWith('{vocab_chunk}')
      const truth = capNeeded ? cap(chunk) : chunk
      const filledTruth = template.replace('{vocab_chunk}', truth)
      const syntax = classifyChunk(chunk)
      const score = scoreTeachability(chunk, syntax)
      const req = slotRequirement(source.slice(0, at), source.slice(at + chunk.length))
      if (!req) continue
      if (requirementText(req, syntax)) continue
      if (substitutionDefect(filledTruth)) continue
      const matchingVocab = presentVocab.find((v) => v.word.toLowerCase() === chunk)
      // Finalized vocabulary targets are the pedagogical anchor; prefer them over subordinate spans.
      if (matchingVocab) { score.score += 2; score.eligible = score.score >= 3; score.reasons.push('finalized vocabulary target') }
      const templateFrame = questionFrame(filledTruth)
      options.push({ chunk, syntax, score, template, at, sourceIndex, vocabCode: matchingVocab?.code ?? anchorCode, req, filledTruth, templateFrame, frameConflict: Boolean(situationFrame && templateFrame && situationFrame !== templateFrame), vocabBacked: Boolean(matchingVocab) })
    }
  }
  options.sort((a, b) => Number(b.score.eligible) - Number(a.score.eligible) || Number(a.frameConflict) - Number(b.frameConflict) || b.score.score - a.score.score || Number(b.vocabBacked) - Number(a.vocabBacked) || a.sourceIndex - b.sourceIndex || b.chunk.length - a.chunk.length || a.at - b.at)
  const considered = options.slice(0, 5).map((o) => `'${o.chunk}' (score ${o.score.score}: ${o.score.reasons.join(', ')})`)
  const eligible = options.filter((o) => o.score.eligible)
  if (!eligible.length) return { errors: [`no verifiable teachable chunk reaches the controlled-blank threshold; best candidates: ${considered.join('; ') || '(none)'}. Choose another QA for CONTROLLED_OUTPUT, or revise vocabulary/alternatives to include a 2-4 word transferable collocation or functional frame (e.g. 'from the station', 'by the window', 'turn left') instead of a generic single word, raw fact, or meta phrase`], considered }
  const aligned = eligible.find((o) => !o.frameConflict)
  if (!aligned) return { errors: [`template question frame (${eligible[0].templateFrame}) contradicts the situation/intent frame (${situationFrame}) in '${eligible[0].filledTruth}'; choose an alternative whose question frame matches the situation, or rewrite situation/intent to match the quoted alternative`], considered }
  return { option: aligned, errors: [], considered }
}

interface CandidateDecl { text: string; category?: string; frame?: string }
function modelCandidateDeclarations(rawQuestion: Raw): CandidateDecl[] {
  const content = rawQuestion?.content ?? {}
  const proposals = Array.isArray(content.slotProposals) ? content.slotProposals : []
  const proposal = proposals.find((p: any) => p && Array.isArray(p.candidates) && (!p.name || p.name === 'vocab_chunk')) ?? proposals[0]
  const rawSlot = Array.isArray(content.scaffold?.slots) ? content.scaffold.slots[0] : undefined
  const merged = new Map<string, CandidateDecl>()
  for (const item of Array.isArray(rawSlot?.candidates) ? rawSlot.candidates : []) {
    const text = typeof item === 'string' ? item.trim().toLowerCase() : String(item?.text ?? '').trim().toLowerCase()
    if (text) merged.set(text, { text, category: typeof item === 'object' ? item?.category : undefined, frame: typeof item === 'object' ? item?.frame : undefined })
  }
  for (const item of Array.isArray(proposal?.candidates) ? proposal.candidates : []) {
    const text = typeof item === 'string' ? item.trim().toLowerCase() : String(item?.text ?? '').trim().toLowerCase()
    if (text) merged.set(text, { text, category: typeof item === 'object' ? item?.category : undefined, frame: typeof item === 'object' ? item?.frame : undefined })
  }
  return [...merged.values()]
}

/** Deterministic semantic slot name for the compiled blank; never the empty placeholder vocab_chunk. */
export function semanticSlotName(chunk: string, syntax: ChunkSyntax): string {
  const frame = syntax.frame
  if (syntax.category === 'wh_frame') {
    if (frame === 'distance') return 'distance_question'
    if (frame === 'duration') return 'duration_question'
    if (frame === 'location') return 'location_question'
    if (frame === 'time') return 'time_question'
    return 'wh_question'
  }
  if (syntax.category === 'verb_phrase' || syntax.category === 'base_verb') return frame === 'direction' ? 'direction_phrase' : 'action_phrase'
  if (syntax.category === 'prepositional_phrase') return frame && ['origin','destination','landmark','location'].includes(frame) ? frame + '_phrase' : 'location_phrase'
  if (['adverb','comparative_adjective','adjective'].includes(syntax.category)) return frame === 'manner' ? 'manner_expression' : 'description_expression'
  if (['noun_phrase','singular_noun','plural_noun','uncountable_noun'].includes(syntax.category)) return 'object_phrase'
  if (['noun_phrase','singular_noun','plural_noun','uncountable_noun'].includes(syntax.category)) return 'object_phrase'
  const head = String(syntax.head || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (/^[a-z][a-z0-9_]*$/.test(head) && head.length >= 3 && !/^(?:a|an|the|vocab|chunk|phrase|action|intent)$/.test(head)) return head + '_expression'
  return 'target_expression'
}
/** Replace only model-authored shape with canonical text; the model proposes candidate content, the grammar proves it. */
export function compileControlledQuestion(qa: any, rawQuestion: Raw, qaIndex: number, opts: { allowCompilerFallback?: boolean } = {}): { value?: Raw; errors: string[] } {
  const selection = selectControlledTarget(qa, rawQuestion, qaIndex)
  if (!selection.option) return { errors: selection.errors }
  const option = selection.option
  const lower = option.chunk.toLowerCase()
  const shape = (s: string) => option.template.startsWith('{') ? cap(s) : s
  const truth = shape(lower)
  const slot = semanticSlotName(lower, option.syntax)
  const template = option.template.replaceAll('{vocab_chunk}', '{' + slot + '}')
  const rawContent = rawQuestion?.content && typeof rawQuestion.content === 'object' ? rawQuestion.content : {}
  const errors: string[] = []
  const seen = new Set<string>([lower])
  const distractors: string[] = []; const rejected: string[] = []
  // Compiler-owned fallback pool (plan-first opt-in): canonical spans and vocabulary from this QA, still subject to the exact same grammar proof.
  const derivedPool: CandidateDecl[] = opts.allowCompilerFallback ? [] : []
  if (opts.allowCompilerFallback) for (const source of (qa.alternatives || [])) {
    for (const span of extractAlternativeSpans(String(source.text || ''))) derivedPool.push({ text: span.trim().toLowerCase() })
  }
  if (opts.allowCompilerFallback) for (const entry of (qa.vocabulary || [])) derivedPool.push({ text: String(entry.word || '').trim().toLowerCase() })
  if (opts.allowCompilerFallback && option.syntax.category === 'wh_frame') for (const frame of ['how long', 'how much', 'where', 'when']) derivedPool.push({ text: frame })
  const equivalentGroups = [['go straight', 'go ahead', 'continue straight', 'keep straight'], ['turn left', 'go left'], ['turn right', 'go right']]
  const sameMeaning = (x: string, y: string) => equivalentGroups.some((g) => g.includes(x) && g.includes(y))
  for (const candidate of [...modelCandidateDeclarations(rawQuestion), ...derivedPool]) {
    if (distractors.length >= 2) break
    const x = candidate.text
    // The contract asks the model to list the designated truth first. It is the compiled answer, not a distractor to be classified or rejected.
    if (x === lower) continue
    if (seen.has(x) || sameMeaning(x, lower) || words(x) > 4 || !isLanguageChunk(x) || isRawFactValue(x)) { rejected.push(`'${x}' duplicates the truth or is not a language chunk`); continue }
    const syntax = classifyChunk(x)
    if (syntax.category === 'unknown') { rejected.push(`'${x}' cannot be deterministically classified; declare an exact verified category in content.slotProposals or propose a clearer chunk`); continue }
    if (candidate.category && candidate.category !== syntax.category) { rejected.push(`'${x}' declared as '${candidate.category}' but the grammar proves '${syntax.category}'`); continue }
    if (candidate.frame && syntax.frame && candidate.frame !== syntax.frame) {
      const locativeLabels = new Set(['origin', 'destination', 'landmark', 'location'])
      const sameLocativeField = syntax.category === 'prepositional_phrase' && locativeLabels.has(candidate.frame) && locativeLabels.has(syntax.frame)
      if (!sameLocativeField) { rejected.push(`'${x}' declared as '${candidate.frame}' frame but the grammar proves '${syntax.frame}'`); continue }
    }
    const reqError = requirementText(option.req, syntax)
    if (reqError) { rejected.push(`'${x}' -> ${reqError}`); continue }
    const truthError = compatibleWithTruth(option.syntax, syntax)
    if (truthError) { rejected.push(`'${x}' -> ${truthError}`); continue }
    const filled = template.replace('{' + slot + '}', shape(x))
    const defect = substitutionDefect(filled)
    if (defect) { rejected.push(`'${x}' -> ${defect} in '${filled}'`); continue }
    seen.add(x); distractors.push(x)
  }
  if (distractors.length < 2) errors.push('cannot derive two distinct grammar-proven same-kind distractors from model proposals or canonical QA spans' + (rejected.length ? '; rejected: ' + rejected.slice(0, 6).join('; ') : ''))
  if (errors.length) return { errors }
  const content: Raw = {
    ...rawContent,
    hint: 'Which option fits the blank and keeps the speaker’s intended meaning? Read the whole situation and choose the most natural phrase.',
    scaffold: { template, slots: [{ name: slot, candidates: [shape(lower), ...distractors.slice(0, 2).map(shape)] }] },
    requiredSlots: [slot],
    slotTruth: { [slot]: truth },
  }
  return { value: { ...rawQuestion, targets: [option.vocabCode, `Q${qaIndex}A${option.sourceIndex + 1}`], content }, errors: [] }
}

/** Minimal single-item evidence: only the requested QA is sent. Sibling QAs stay server-side so no four-question blueprint can leak into the model request. */
export function buildAtomicPracticeUser(context: any, finalized: readonly any[], qaIndex: number, plan?: DialoguePlan, shared?: Record<string, unknown>): string {
  const q = finalized[qaIndex - 1]
  if (!q) throw new Error('ATOMIC_PRACTICE_QA_MISSING: ' + qaIndex)
  const record = {
    qaIndex, dialogueMode: q.dialogueMode, triggerText: q.triggerText, learningGoal: q.learningGoal,
    alternatives: (q.alternatives || []).map((a: any, j: number) => ({ code: `Q${qaIndex}A${j + 1}`, text: a.text, level: a.level })),
    vocabulary: (q.vocabulary || []).map((v: any, j: number) => ({ code: `Q${qaIndex}V${j + 1}`, word: v.word, meaning: v.meaning, level: v.level })),
    finalFollowUps: (q.followUps || []).map((f: any) => f.text),
  }
  return [
    `Sub-scene: ${context.subSceneName} — ${context.subSceneDescription}. Scene: ${context.sceneName}. Category: ${context.category}.`,
    `REQUESTED ITEM ONLY: qaIndex=${qaIndex}. Its finalized QA and resources are below. Other QAs and the whole-batch blueprint are intentionally omitted; the orchestrator requests them separately.`,
    JSON.stringify(record, null, 1),
  ].join('\n\n')
}

export async function generateAtomicPractice(opts: AtomicPracticeOptions): Promise<Raw[]> {
  const { finalized, client, maxAttempts, emit } = opts
  const blueprint = practiceBlueprint(finalized as any)
  if (blueprint.listeningCount > 1 || blueprint.insufficient) throw new Error('ATOMIC_PRACTICE_BLUEPRINT_UNSUPPORTED')
  const plan = blueprint.productionIndexes
  // Three QAs yield three production items plus one paired listening item; total still means outputs, not production count.
  if (plan.length !== Math.min(blueprint.n, 4)) throw new Error('ATOMIC_PRACTICE_PLAN_MISMATCH')
  const listeningQa = blueprint.listeningCount === 1 ? plan.find((i: number) => finalized[i - 1].dialogueMode === 'user_responds') : undefined
  if (blueprint.listeningCount === 1 && !listeningQa) throw new Error('ATOMIC_PRACTICE_LISTENING_PAIR_MISSING')
  // Choose the CO QA by deterministic teachability when listening does not force the pairing.
  const coCandidates = listeningQa ? [listeningQa] : plan
  const rankedCo = coCandidates.map((i: number) => ({ i, selection: selectControlledTarget(finalized[i - 1], {}, i) })).filter((entry: any) => entry.selection.option).sort((a: any, b: any) => b.selection.option!.score.score - a.selection.option!.score.score || a.i - b.i)
  const controlledIndex = rankedCo[0]?.i ?? listeningQa ?? (plan.length >= 2 ? plan[1] : undefined)
  const types = plan.map((i: number) => i === controlledIndex ? 'CONTROLLED_OUTPUT' : 'FREE_OUTPUT')
  if (blueprint.minCo > 1 || blueprint.minFo > types.filter((t) => t === 'FREE_OUTPUT').length) throw new Error('ATOMIC_PRACTICE_BLUEPRINT_UNSUPPORTED')
  const system = buildAtomicPracticeSystem()
  const rawItems: Raw[] = []
  for (const [slot, qaIndex] of plan.entries()) {
    const qa = finalized[qaIndex - 1]; const type = types[slot]
    const designated = type === 'CONTROLLED_OUTPUT' && controlledIndex === qaIndex ? rankedCo.find((e: any) => e.i === qaIndex)?.selection.option : undefined
    let feedback: string[] = []; let accepted: Raw | undefined
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const user = buildAtomicPracticeUser(opts.context, finalized, qaIndex) + `\n\nDRAFT ONLY qaIndex=${qaIndex}, type=${type}.\n` +
        (designated ? `USE THIS DESIGNATED RESOURCE CHUNK: ${JSON.stringify(designated.chunk)} (grammar: ${designated.syntax.category}${designated.syntax.frame ? ', frame ' + designated.syntax.frame : ''}; teachability ${designated.score.score}). Build the ${type} draft around exactly this teachable chunk.\n` : '') +
        (type === 'FREE_OUTPUT' ? 'FUNCTIONAL REHEARSAL: every atomic FREE_OUTPUT uses this mode, regardless of dialogueMode. Set content.taskKind to functional_realization. Perform the QA communicative action with expressions available in its resources (trigger, alternatives, vocabulary, follow-ups). For user_asks the learner speaks FIRST: return a new question/confirmation and do not invent a reply. For user_responds reply to the shown trigger: acknowledge, accept, decline, clarify etc. according to this QA. Truths are target expressions from resources, not facts the situation must state. Only situation/context and intent are shown; do not pre-supply the label truth values. Every accepted response uses a cited target and user_asks acceptances end in ?; cite at least one QnVn. Follow FUNCTIONAL REHEARSAL above.\n' : '') +
        `Already accepted items (keep places, facts and their quantities consistent with these; avoid repeating the same teaching move): ${JSON.stringify(rawItems)}\n` +
        (feedback.length ? `Fix only these errors, keep working parts unchanged:\n- ${feedback.join('\n- ')}` : '')
      emit({ event: 'model_request', stage: `practice:Q${qaIndex}`, attempt })
      let rawResponse: Raw | undefined
      try { rawResponse = await client.complete({ system, user, maxTokens: 4500, temperature: 0.2 }) as Raw } catch (error) { feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 380) + '. Return one complete, syntactically valid JSON question; keep it concise.']; emit({ event: 'deterministic_gate_rejected', stage: `practice:Q${qaIndex}`, attempt, errors: feedback, totalErrors: 1 }); continue }
      emit({ event: 'stage_model_response', stage: `practice:Q${qaIndex}`, attempt, response: rawResponse })
      const rawQuestion = extractQuestion(rawResponse, { qaIndex, type }); let candidate: Raw | undefined = rawQuestion; let errors: string[] = []
      if (!rawQuestion || typeof rawQuestion !== 'object') errors = ['question object is missing; top-level=' + Object.keys(rawResponse || {}).slice(0, 8).join(',')]
      else if (rawQuestion.type !== type) errors = [`question.type must be ${type}`]
      else if (rawQuestion.qaIndex !== qaIndex) errors = [`question.qaIndex must be ${qaIndex}`]
      else if (type === 'CONTROLLED_OUTPUT') { const compiled = compileControlledQuestion(qa, rawQuestion, qaIndex); errors = compiled.errors; candidate = compiled.value }
      else if (type === 'FREE_OUTPUT') { const normalized = normalizeFreeOutputLabels(rawQuestion, finalized); candidate = { ...normalized, content: { ...normalized.content, taskKind: 'functional_realization' } }; errors = itemErrors(finalized, candidate) }
      else { candidate = normalizeFreeOutputLabels(rawQuestion, finalized); errors = itemErrors(finalized, candidate) }
      if (!errors.length && candidate) { accepted = candidate; emit({ event: 'atomic_item_passed', stage: `practice:Q${qaIndex}`, attempt, qaIndex }); break }
      feedback = errors; emit({ event: 'deterministic_gate_rejected', stage: `practice:Q${qaIndex}`, attempt, errors: errors.slice(0, 16), totalErrors: errors.length })
    }
    if (!accepted) throw new Error(`ATOMIC_PRACTICE_ITEM_FAILED [Q${qaIndex}]: ${feedback.slice(0, 6).join(' | ')}`.slice(0, 1800))
    rawItems.push(accepted)
  }
  if (listeningQa) {
    const qa = finalized[listeningQa - 1]; let feedback: string[] = []; let accepted: Raw | undefined
    const listeningSystem = buildAtomicPracticeSystem() + '\n\nFor LISTENING return {"question":{"type":"LISTENING","qaIndex":N,"content":{"explanation":"short English why","intentOptions":[{"text":"option","isCorrect":true}, ...]}}}. Do not include targets. Write exactly four distinct English options of similar length (2-10 words), exactly one correct. Distractors must be plausible mishearings of intent/details, not silly or grammatical gibberish. The correct option must not be unique longest; explanation is English. This is a comprehension item about the counterpart utterance; its audio is not yet provisioned and must be flagged by runtime, do not pretend audio exists.'
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const user = buildAtomicPracticeUser(opts.context, finalized, listeningQa) + `\n\nDRAFT ONLY LISTENING paired with CONTROLLED_OUTPUT on qaIndex=${listeningQa}. Counterpart utterance: ${JSON.stringify(qa.triggerText)}\n` + `Earlier accepted items: ${JSON.stringify(rawItems)}\n` + (feedback.length ? `Fix only these errors:\n- ${feedback.join('\n- ')}` : '')
      emit({ event: 'model_request', stage: `practice:Q${listeningQa}:LISTENING`, attempt })
      let rawResponse: Raw | undefined
      try { rawResponse = await client.complete({ system: listeningSystem, user, maxTokens: 2500 }) as Raw } catch (error) { feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 380) + '. Return one complete, syntactically valid JSON object; keep it concise.']; emit({ event: 'deterministic_gate_rejected', stage: `practice:Q${listeningQa}:LISTENING`, attempt, errors: feedback, totalErrors: 1 }); continue }; emit({ event: 'stage_model_response', stage: `practice:Q${listeningQa}:LISTENING`, attempt, response: rawResponse })
      const rawQuestion = extractQuestion(rawResponse, { qaIndex: listeningQa, type: 'LISTENING' }); let errors: string[]
      if (!rawQuestion || typeof rawQuestion !== 'object') errors = ['question object is missing; top-level=' + Object.keys(rawResponse || {}).slice(0, 8).join(',')]
      else if (rawQuestion.type !== 'LISTENING' || rawQuestion.qaIndex !== listeningQa) errors = [`question must be LISTENING for qaIndex ${listeningQa}`]
      else errors = itemErrors(finalized, rawQuestion)
      if (!errors.length && rawQuestion) { accepted = rawQuestion; emit({ event: 'atomic_item_passed', stage: `practice:Q${listeningQa}:LISTENING`, attempt, qaIndex: listeningQa }); break }
      feedback = errors; emit({ event: 'deterministic_gate_rejected', stage: `practice:Q${listeningQa}:LISTENING`, attempt, errors: errors.slice(0, 16), totalErrors: errors.length })
    }
    if (!accepted) throw new Error(`ATOMIC_PRACTICE_LISTENING_FAILED [Q${listeningQa}]: ${feedback.slice(0, 6).join(' | ')}`.slice(0, 1800))
    rawItems.push(accepted)
  }
  return rawItems
}


export interface ConditionalPracticeOptions extends AtomicPracticeOptions { plan: DialoguePlan; deadline?: number }

/** Plan-first bounded production: skip after two unusable drafts, try another eligible QA, never pad. */
export async function generateConditionalPractice(opts: ConditionalPracticeOptions): Promise<Raw[]> {
  const { finalized, client, emit, plan: dialoguePlan } = opts
  const expired = () => Boolean(opts.deadline && Date.now() > opts.deadline)
  const n = finalized.length
  if (n < 3 || n > 5) throw new Error('CONDITIONAL_PRACTICE_QA_COUNT_UNSUPPORTED')
  const unitMax = Math.min(2, Math.max(1, opts.maxAttempts))
  const system = buildAtomicPracticeSystem()
  const accepted: Raw[] = []; let coUsed = 0; let foUsed = 0
  let calls = 0; const maxCalls = 16
  function budgetLeft(): boolean { return calls < maxCalls }
  async function tryProduction(qaIndex: number, type: string, designated?: any): Promise<Raw | undefined> {
    if (!budgetLeft() || expired()) { emit({ event: 'conditional_practice_budget_exhausted', maxCalls, deadline: expired() }); return undefined }
    const qa = finalized[qaIndex - 1]; const planned = planForQa(dialoguePlan, qaIndex); let feedback: string[] = []
    const visibleFacts = planVisibleFactsForPractice(dialoguePlan, qaIndex)
    for (let attempt = 1; attempt <= unitMax; attempt++) {
      const user = buildAtomicPracticeUser(opts.context, finalized, qaIndex, dialoguePlan) + '\n\nDRAFT ONLY qaIndex=' + qaIndex + ', type=' + type + '.\n' +
        'DIALOGUE PLAN for this QA: ' + JSON.stringify(planned) + '\n' +
        (type === 'CONTROLLED_OUTPUT'
          ? (designated ? 'USE THIS DESIGNATED RESOURCE CHUNK: ' + JSON.stringify(designated.chunk) + '. The situation must explicitly state these visible facts as concrete context: ' + JSON.stringify(visibleFacts) + '. If the facts cannot be stated naturally, do not invent them.\n' : '')
          : 'FUNCTIONAL REHEARSAL: every plan-first FREE_OUTPUT is functional. Set content.taskKind="functional_realization". Perform exactly the planned goal (' + String(planned?.goal || '') + '), using expressions from this QA resources. For user_asks ask/confirm only; do not invent a counterpart reply. For user_responds reply to the shown trigger. Truths are target expressions from resources, not hidden facts. acceptedResponses must all perform the same one action; do not append an unrelated fact question. Cite at least one QnVn.\n') +
        'Already accepted items: ' + JSON.stringify(accepted) + '\n' + (feedback.length ? 'Fix only these errors, keep working parts unchanged:\n- ' + feedback.join('\n- ') : '')
      calls++
      emit({ event: 'model_request', stage: 'practice:Q' + qaIndex, attempt })
      let rawResponse: Raw | undefined
      try { rawResponse = await client.complete({ system, user, maxTokens: 4500, temperature: 0.2 }) as Raw } catch (error) { feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 380)]; emit({ event: 'deterministic_gate_rejected', stage: 'practice:Q' + qaIndex, attempt, errors: feedback, totalErrors: 1 }); continue }
      emit({ event: 'stage_model_response', stage: 'practice:Q' + qaIndex, attempt, response: rawResponse })
      const rawQuestion = extractQuestion(rawResponse, { qaIndex, type }); let candidate: Raw | undefined = rawQuestion; let errors: string[] = []
      if (!rawQuestion || typeof rawQuestion !== 'object') errors = ['question object is missing; top-level=' + Object.keys(rawResponse || {}).slice(0, 8).join(',')]
      else if (rawQuestion.type !== type) errors = ['question.type must be ' + type]
      else if (rawQuestion.qaIndex !== qaIndex) errors = ['question.qaIndex must be ' + qaIndex]
      else if (type === 'CONTROLLED_OUTPUT') {
        const compiled = compileControlledQuestion(qa, rawQuestion, qaIndex, { allowCompilerFallback: true }); errors = compiled.errors; candidate = compiled.value
        if (!errors.length && candidate && visibleFacts.length && !factsVisibleIn(String(candidate.content?.situation ?? ''), visibleFacts)) errors = ['content.situation must explicitly state every planned visible fact: ' + JSON.stringify(visibleFacts) + '. Do not rely on hidden alternatives or invent details.']
      } else if (type === 'FREE_OUTPUT') { const normalized = normalizeFreeOutputLabels(rawQuestion, finalized); const answers = Array.isArray(normalized.content?.acceptedResponses) ? normalized.content.acceptedResponses.slice(0, 3) : normalized.content?.acceptedResponses; candidate = { ...normalized, content: { ...normalized.content, ...(answers ? { acceptedResponses: answers } : {}), taskKind: 'functional_realization' } }; errors = itemErrors(finalized, candidate) }
      else { candidate = normalizeFreeOutputLabels(rawQuestion, finalized); errors = itemErrors(finalized, candidate) }
      if (!errors.length && candidate) { emit({ event: 'atomic_item_passed', stage: 'practice:Q' + qaIndex, attempt, qaIndex }); return candidate }
      feedback = errors; emit({ event: 'deterministic_gate_rejected', stage: 'practice:Q' + qaIndex, attempt, errors: errors.slice(0, 16), totalErrors: errors.length })
    }
    emit({ event: 'conditional_item_skipped', stage: 'practice:Q' + qaIndex, qaIndex, type, errors: feedback.slice(0, 6) })
    return undefined
  }
  for (let qaIndex = 1; qaIndex <= n && accepted.length < 4; qaIndex++) {
    const qa = finalized[qaIndex - 1]; const planned = planForQa(dialoguePlan, qaIndex)
    const eligibleFacts = planVisibleFactsForPractice(dialoguePlan, qaIndex)
    const selection = selectControlledTarget(qa, {}, qaIndex)
    if (coUsed < 1 && selection.option && eligibleFacts.length > 0 && planned?.goal !== 'close_or_thank') {
      const co = await tryProduction(qaIndex, 'CONTROLLED_OUTPUT', selection.option)
      if (co) { accepted.push(co); coUsed++; continue }
    }
    if (foUsed < 3) { const fo = await tryProduction(qaIndex, 'FREE_OUTPUT'); if (fo) { accepted.push(fo); foUsed++ } }
  }
  if (accepted.length < 4) {
    const listenQa = finalized.findIndex((q: any) => q.dialogueMode === 'user_responds') + 1
    if (listenQa > 0) {
      const qa = finalized[listenQa - 1]; let feedback: string[] = []; let listen: Raw | undefined
      const listeningSystem = system + '\n\nFor LISTENING return {"question":{"type":"LISTENING","qaIndex":N,"content":{"explanation":"short English why","intentOptions":[{"text":"option","isCorrect":true}, ...]}}}. Do not include targets. Write exactly four distinct English options of similar length (2-10 words), exactly one correct. Distractors must be plausible mishearings of intent/details, not silly or grammatical gibberish. The correct option must not be unique longest; explanation is English. Audio is not yet provisioned; do not pretend audio exists.'
      for (let attempt = 1; attempt <= unitMax && budgetLeft() && !expired(); attempt++) {
        calls++
        const shapeOnly = isShapeError(feedback)
        emit({ event: 'model_request', stage: 'practice:Q' + listenQa + ':LISTENING', attempt, mode: shapeOnly ? 'shape-repair' : 'content' })
        let rawResponse: Raw | undefined
        try { rawResponse = await client.complete({ system: listeningSystem, temperature: shapeOnly ? SHAPE_TEMPERATURE : 0.2, user: (buildAtomicPracticeUser(opts.context, finalized, listenQa, dialoguePlan) + (shapeOnly ? SHAPE_HINT : '')) + '\n\nDRAFT ONLY LISTENING paired with qaIndex=' + listenQa + '. Counterpart utterance: ' + JSON.stringify(qa.triggerText) + '\nAlready accepted items: ' + JSON.stringify(accepted) + (feedback.length ? '\nFix only these errors:\n- ' + feedback.join('\n- ') : ''), maxTokens: 2500 }) as Raw } catch (error) { feedback = ['MODEL_RESPONSE_UNUSABLE: ' + String((error as Error)?.message ?? 'unknown').slice(0, 380)]; emit({ event: 'deterministic_gate_rejected', stage: 'practice:Q' + listenQa + ':LISTENING', attempt, errors: feedback, totalErrors: 1 }); continue }
        emit({ event: 'stage_model_response', stage: 'practice:Q' + listenQa + ':LISTENING', attempt, response: rawResponse })
        const rawQuestion = extractQuestion(rawResponse, { qaIndex: listenQa, type: 'LISTENING' }); let errors: string[]
        if (!rawQuestion || typeof rawQuestion !== 'object') errors = ['question object is missing; top-level=' + Object.keys(rawResponse || {}).slice(0, 8).join(',')]
        else if (rawQuestion.type !== 'LISTENING' || rawQuestion.qaIndex !== listenQa) errors = ['question must be LISTENING for qaIndex ' + listenQa]
        else errors = itemErrors(finalized, rawQuestion)
        if (!errors.length && rawQuestion) { listen = rawQuestion; emit({ event: 'atomic_item_passed', stage: 'practice:Q' + listenQa + ':LISTENING', attempt, qaIndex: listenQa }); break }
        feedback = errors; emit({ event: 'deterministic_gate_rejected', stage: 'practice:Q' + listenQa + ':LISTENING', attempt, errors: errors.slice(0, 16), totalErrors: errors.length })
      }
      if (listen) accepted.push(listen); else emit({ event: 'conditional_item_skipped', stage: 'practice:Q' + listenQa + ':LISTENING', qaIndex: listenQa, type: 'LISTENING' })
    }
  }
  if (!accepted.length) throw new Error('CONDITIONAL_PRACTICE_NO_ITEM_PASSED')
  emit({ event: 'conditional_practice_assembled', questionCount: accepted.length, skipped: Math.max(0, 4 - accepted.length) })
  return accepted
}

// --- practice-atomic-grammar ---
/** Deterministic English substitution grammar for atomic CONTROLLED_OUTPUT compilation.
 * The model proposes content; this module proves whether a candidate can legally replace a
 * blank inside the canonical alternative. Conservative by design: when category or context
 * cannot be proved, the slot is rejected with an actionable reason instead of trusted.
 */

export type ChunkCategory =
  | 'wh_frame' | 'prepositional_phrase' | 'verb_phrase' | 'gerund_phrase' | 'noun_phrase'
  | 'singular_noun' | 'plural_noun' | 'uncountable_noun'
  | 'base_verb' | 'third_singular_verb' | 'past_verb' | 'gerund'
  | 'adjective' | 'comparative_adjective' | 'superlative_adjective' | 'adverb'
  | 'closed_class' | 'unknown'

export type FrameGroup =
  | 'distance' | 'duration' | 'amount' | 'count' | 'location' | 'time' | 'frequency'
  | 'origin' | 'destination' | 'landmark' | 'direction' | 'manner' | 'action' | 'object' | 'unknown'

export interface ChunkSyntax {
  category: ChunkCategory
  number?: 'singular' | 'plural' | 'uncountable'
  verbForm?: 'base' | 'third_singular' | 'past' | 'gerund'
  degree?: 'positive' | 'comparative' | 'superlative'
  frame?: FrameGroup
  head?: string
  ambiguous?: boolean
}

export interface SlotRequirement {
  allowed: ChunkCategory[]
  number?: 'singular' | 'plural' | 'uncountable'
  verbForm?: 'base' | 'third_singular' | 'past'
  degree?: 'positive' | 'comparative' | 'superlative'
  frame?: FrameGroup
  reason: string
}

export interface TargetScore { score: number; eligible: boolean; reasons: string[] }

const set = (value: string) => new Set(value.trim().split(/\s+/))
const DETERMINERS = set('a an the this that these those my your his her our their its some any no each every another either neither')
const SINGULAR_DETERMINERS = set('a an each every another either neither')
const PLURAL_DETERMINERS = set('these those many several a few')
const PREPOSITIONS = set('from to at in on by near opposite behind beside across past through into under over around for with of about after before until without between along up down out off')
const PREP_FRAME: Record<string, FrameGroup> = { from: 'origin', to: 'destination', at: 'landmark', in: 'landmark', on: 'landmark', by: 'landmark', near: 'landmark', opposite: 'landmark', behind: 'landmark', beside: 'landmark', across: 'landmark', past: 'landmark', through: 'landmark', into: 'destination', under: 'landmark', over: 'landmark', around: 'landmark', next: 'landmark', for: 'object', with: 'manner', of: 'object', about: 'object', after: 'time', before: 'time', until: 'time', without: 'manner', between: 'landmark', along: 'landmark', up: 'direction', down: 'direction', out: 'direction', off: 'direction' }
const MODALS = set('can could would should will may might must')
const AUXILIARIES = set('do does did am is are was were be been being has have had')
const BE_VERBS = set('is are was were be been am')
const SUBJECT_PRONOUNS = set('i you he she it we they')
const OBJECT_PRONOUNS = set('me us them him her you')
const PRONOUNS = set('i you he she it we they me us them him her')
const COORDINATORS = set('and or but if so than as because while although')
const DEGREE_WORDS = set('more less most very too quite really rather so much far nearly almost')
const NUMBER_WORDS = set('one two three four five six seven eight nine ten eleven twelve')
const COMPARATIVE_ADJ = set('simpler easier clearer better worse closer farther further shorter longer bigger smaller cheaper faster slower nearer earlier later higher lower wider deeper heavier lighter warmer cooler quieter louder safer busier plainer nicer newer older younger')
const SUPERLATIVE_ADJ = set('simplest easiest clearest best worst closest farthest shortest longest biggest smallest cheapest fastest nearest earliest latest highest lowest widest deepest heaviest lightest warmest coolest quietest loudest safest busiest plainest')
const ADJECTIVES = set('unclear red green blue black white brown yellow left right next last first main central local direct easy simple clear cheap expensive big small long short near far high low fast slow quiet loud warm cold hot safe busy open closed ready sure sorry glad happy tired hungry thirsty heavy light wide narrow old new young good bad nice fine okay available flat extra single double return round straight polite friendly early daily weekly monthly silly lovely lonely only likely ugly deadly level mostly flat')
const ADJECTIVE_LY_EXCEPTIONS = set('friendly lovely early daily weekly monthly yearly silly ugly lonely only likely deadly elderly')
const ADVERBS = set('here there now then slowly quickly clearly simply politely carefully quietly loudly directly soon often always never usually already still just really very too quite rather more less back away ahead together alone well fast late early')
const PLACE_DEICTICS = set('here there')
const UNCOUNTABLE_NOUNS = set('water coffee tea milk juice money cash change traffic information luggage advice help time distance furniture news weather bread rice food music noise')
const PLURAL_ONLY_NOUNS = set('directions instructions steps phrases words terms minutes hours meters miles blocks stairs clothes glasses')
const NOUNS = set('station museum window door seat ticket passport platform bus train flight gate hotel room table menu dish street road park library bank school shop market pharmacy hospital airport square stop map phone bag box book card receipt light corner bridge tunnel exit entrance traveler passenger visitor resident clerk driver agent cashier waiter customer student teacher friend family person people place side way route direction distance minute hour meter mile block word phrase term step instruction water coffee tea milk juice money cash change traffic information luggage advice help time furniture news weather bread rice food music noise walk check turn order return change stop start plan walk')
const BASE_VERBS = set('walk go take turn check pay ask say tell show repeat explain follow wait meet leave arrive open close order book try use need want like have do make give bring call find look listen read write speak sit stand start stop continue keep get see hear put let help carry hold move drive ride fly run eat drink buy cut wash clean fix send receive return exchange choose pick decide remember forget understand know think feel hope wish prefer suggest recommend confirm state describe add remove change spell mean be')
const IRREGULAR_PAST: Record<string, string> = { went: 'go', took: 'take', said: 'say', told: 'tell', found: 'find', got: 'get', made: 'make', came: 'come', saw: 'see', knew: 'know', thought: 'think', paid: 'pay', met: 'meet', left: 'leave', stood: 'stand', sat: 'sit', ran: 'run', ate: 'eat', drank: 'drink', wrote: 'write', spoke: 'speak', bought: 'buy', brought: 'bring', felt: 'feel', caught: 'catch', had: 'have', was: 'be', were: 'be', did: 'do' }
const IRREGULAR_THIRD: Record<string, string> = { is: 'be', has: 'have', does: 'do', goes: 'go', says: 'say' }
const WH_FRAMES: Record<string, { frame: FrameGroup; head: string }> = {
  'how far': { frame: 'distance', head: 'how' },
  'how long': { frame: 'duration', head: 'how' },
  'how much': { frame: 'amount', head: 'how' },
  'how many': { frame: 'count', head: 'how' },
  'how often': { frame: 'frequency', head: 'how' },
  'how soon': { frame: 'time', head: 'how' },
  'where is': { frame: 'location', head: 'where' },
  'where are': { frame: 'location', head: 'where' },
  'where can': { frame: 'location', head: 'where' },
  'when is': { frame: 'time', head: 'when' },
  'what time': { frame: 'time', head: 'what' },
}
const DIRECTION_NOUN_FRAMES = /^(the (way|route|path) to|how to get to)$/

/** Meta/prose words and standalone function words are poor transferable teaching targets. */
const META_GENERIC = set('unclear clear simple simpler easier simply easy words word thing things something anything everything stuff kind sort bit part way ways info information detail details action phrase intent purpose method strategy type goal again more less very really just okay ok fine good bad nice right wrong please sorry yes no here there now then it this that these those one ones mean explain repeat say tell ask get make do have be can could would should will may might must')
/** Function/deictic tokens that form a grammatical frame rather than add generic content. */
const STRUCTURAL_FRAME_TOKENS = set('from to at in on by near the a an way here there how far long much many more less up down out off left right straight back')
const SKIPPABLE_OPENERS = set('just please sorry okay ok so well now first then')
const VERB_TAIL_WORDS = set('ahead back left right straight forward home here there away together alone around along across up down out off over through past by on in slowly quickly clearly simply politely carefully quietly loudly directly soon')
const poseObject = (tail: string[]): boolean => { const obj = classifyChunk(tail.join(' ')); return ['noun_phrase', 'singular_noun', 'plural_noun', 'uncountable_noun', 'prepositional_phrase'].includes(obj.category) }

const clean = (value: unknown) => norm(value).replace(/[^a-z' -]/g, ' ').replace(/\s+/g, ' ').trim()
const wordList = (value: unknown): string[] => clean(value).split(' ').filter(Boolean)
const isAdjectiveLike = (w: string) => COMPARATIVE_ADJ.has(w) || SUPERLATIVE_ADJ.has(w) || ADJECTIVES.has(w)
const isNounLike = (w: string) => NOUNS.has(w) || UNCOUNTABLE_NOUNS.has(w) || PLURAL_ONLY_NOUNS.has(w) || Boolean(depluralize(w) && NOUNS.has(depluralize(w)))
const depluralize = (w: string) => {
  if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y'
  if (w.length > 4 && /(sses|shes|ches|xes|zes)$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1)
  return ''
}
const derivedThirdSingular = (base: string) => {
  if (/(s|x|ch|sh|o)$/.test(base)) return base + 'es'
  if (base.length > 2 && /[^aeiou]y$/.test(base)) return base.slice(0, -1) + 'ies'
  return base + 's'
}
const nounNumber = (w: string): 'singular' | 'plural' | 'uncountable' | undefined => {
  if (UNCOUNTABLE_NOUNS.has(w)) return 'uncountable'
  if (PLURAL_ONLY_NOUNS.has(w)) return 'plural'
  if (/s$/.test(w) && depluralize(w)) return 'plural'
  if (NOUNS.has(w)) return 'singular'
  return undefined
}

function classifySingle(w: string): ChunkSyntax {
  if (COMPARATIVE_ADJ.has(w)) return { category: 'comparative_adjective', degree: 'comparative', head: w }
  if (SUPERLATIVE_ADJ.has(w)) return { category: 'superlative_adjective', degree: 'superlative', head: w }
  if (ADJECTIVE_LY_EXCEPTIONS.has(w)) return { category: 'adjective', degree: 'positive', head: w, ambiguous: ADVERBS.has(w) }
  if (w.length > 4 && /ly$/.test(w)) return { category: 'adverb', degree: 'positive', head: w }
  if (ADVERBS.has(w) && !ADJECTIVES.has(w)) return { category: 'adverb', degree: 'positive', head: w }
  if (w.length > 4 && /ing$/.test(w) && BASE_VERBS.has(w.slice(0, -3))) return { category: 'gerund', verbForm: 'gerund', head: w }
  if (IRREGULAR_PAST[w]) return { category: 'past_verb', verbForm: 'past', head: w }
  if (w.length > 3 && /ed$/.test(w)) {
    const stem = w.slice(0, -2)
    if (BASE_VERBS.has(stem) || BASE_VERBS.has(stem.slice(0, -1))) return { category: 'past_verb', verbForm: 'past', head: w }
  }
  if (IRREGULAR_THIRD[w]) return { category: 'third_singular_verb', verbForm: 'third_singular', head: w }
  const base = depluralize(w)
  if (base && derivedThirdSingular(base) === w && BASE_VERBS.has(base) && !isNounLike(w)) return { category: 'third_singular_verb', verbForm: 'third_singular', head: w, ambiguous: isNounLike(base) }
  if (base && (NOUNS.has(base) || PLURAL_ONLY_NOUNS.has(w))) return { category: 'plural_noun', number: 'plural', head: w }
  if (PLURAL_ONLY_NOUNS.has(w)) return { category: 'plural_noun', number: 'plural', head: w }
  if (BASE_VERBS.has(w)) return { category: 'base_verb', verbForm: 'base', head: w, ambiguous: isNounLike(w) }
  if (ADJECTIVES.has(w)) return { category: 'adjective', degree: 'positive', head: w }
  const number = nounNumber(w)
  if (number) return { category: number === 'plural' ? 'plural_noun' : number === 'uncountable' ? 'uncountable_noun' : 'singular_noun', number, head: w }
  if (DETERMINERS.has(w) || PREPOSITIONS.has(w) || MODALS.has(w) || AUXILIARIES.has(w) || PRONOUNS.has(w) || COORDINATORS.has(w)) return { category: 'closed_class', head: w }
  return { category: 'unknown', head: w }
}

/** Deterministic, conservative classification of a 1-4 word chunk. */
export function classifyChunk(raw: unknown): ChunkSyntax {
  const w = wordList(raw)
  if (!w.length || w.length > 4 || wc(String(raw ?? '')) > 4 || isRawFactValue(String(raw ?? ''))) return { category: 'unknown' }
  const t = w.join(' ')
  if (WH_FRAMES[t]) return { category: 'wh_frame', frame: WH_FRAMES[t].frame, head: WH_FRAMES[t].head }
  if (DIRECTION_NOUN_FRAMES.test(t)) return { category: 'noun_phrase', number: 'singular', frame: 'direction', head: w[w.length - 1] }
  if ((w[0] === 'more' || w[0] === 'less') && w.length >= 2) {
    const rest = classifyChunk(w.slice(1).join(' '))
    if (rest.category === 'adverb' || rest.category === 'adjective' || rest.category === 'comparative_adjective') return { ...rest, degree: 'comparative', frame: 'manner', head: t }
  }
  if (PREPOSITIONS.has(w[0]) && w.length >= 2 && w[0] !== 'to') {
    const frame = PREP_FRAME[w[0]] ?? 'landmark'
    const complement = w.slice(1)
    if (complement.length === 1 && PLACE_DEICTICS.has(complement[0])) return { category: 'prepositional_phrase', frame, head: complement[0] }
    const comp = classifyChunk(complement.join(' '))
    if (comp.category === 'unknown' || comp.category === 'closed_class' || comp.category === 'comparative_adjective' || comp.category === 'superlative_adjective' || comp.category === 'base_verb' || comp.category === 'third_singular_verb' || comp.category === 'past_verb') return { category: 'unknown' }
    return { category: 'prepositional_phrase', frame, number: comp.number, head: comp.head ?? complement[complement.length - 1] }
  }
  if (w[0] === 'to' && w.length >= 2) {
    const comp = classifyChunk(w.slice(1).join(' '))
    if (comp.category === 'base_verb' || comp.category === 'verb_phrase') return { category: 'prepositional_phrase', frame: 'destination', head: w[1] }
    if (comp.category !== 'unknown' && comp.category !== 'closed_class') return { category: 'prepositional_phrase', frame: 'destination', number: comp.number, head: comp.head ?? w[w.length - 1] }
  }
  // Common route instructions use a light verb with a determiner. Treat only conventional direction collocations as verb phrases; arbitrary verb + determiner sequences remain unproven below.
  if (/^(?:(?:turn|go) (?:left|right)|(?:make|take) a (?:left|right))$/.test(t)) return { category: 'verb_phrase', verbForm: 'base', frame: 'direction', head: w[0] }
  if (BASE_VERBS.has(w[0]) && w.length >= 2 && !DETERMINERS.has(w[1]) && !COORDINATORS.has(w[1])) {
    // Do not label any verb-prefixed word sequence a verb phrase: its complement must be a complete particle/adverb tail, an object pronoun, or a classified object phrase.
    const tail = w.slice(1)
    const particleTail = tail.every((x) => VERB_TAIL_WORDS.has(x))
    const pronounTail = tail.length === 1 && (OBJECT_PRONOUNS.has(tail[0]) || tail[0] === 'it')
    const object = poseObject(tail)
    if (!particleTail && !pronounTail && !object) return { category: 'unknown' }
    const frame: FrameGroup | undefined = /^(turn|go)$/.test(w[0]) && /^(left|right|straight)$/.test(w[1]) ? 'direction' : undefined
    return { category: 'verb_phrase', verbForm: 'base', frame, head: w[0] }
  }
  if (w[0].endsWith('ing') && w.length >= 2 && BASE_VERBS.has(w[0].slice(0, -3))) return { category: 'gerund_phrase', verbForm: 'gerund', frame: 'action', head: w[0] }
  if (DETERMINERS.has(w[0]) && w.length >= 2) {
    const rest = w.slice(1)
    // A determiner phrase needs an actual noun head; accepting adjective-only tails such as 'the main' let truncated spans ('go to the main') masquerade as grammatical targets.
    if (!rest.every((x) => isAdjectiveLike(x) || isNounLike(x) || /^(number|no|id|code)$/.test(x)) || !rest.some(isNounLike) || !isNounLike(rest[rest.length - 1])) return { category: 'unknown' }
    const head = rest[rest.length - 1]; const number = nounNumber(head)
    return { category: 'noun_phrase', number: w[0] === 'a' || w[0] === 'an' || w[0] === 'each' || w[0] === 'every' ? 'singular' : number, head }
  }
  if (COMPARATIVE_ADJ.has(w[0]) && w.length === 2 && isNounLike(w[1])) return { category: 'noun_phrase', number: nounNumber(w[1]), degree: 'comparative', frame: 'object', head: w[1] }
  if (w.length === 1) return classifySingle(w[0])
  if (w.every((x) => isAdjectiveLike(x) || isNounLike(x)) && w.some(isNounLike)) {
    const head = w[w.length - 1]; const number = nounNumber(head)
    return { category: number === 'plural' ? 'plural_noun' : number === 'uncountable' ? 'uncountable_noun' : 'noun_phrase', number, head }
  }
  return { category: 'unknown' }
}

/** Derive the grammatical requirements of a blank from its literal left/right context. */
export function slotRequirement(prefix: string, suffix: string): SlotRequirement | undefined {
  const leftAll = wordList(prefix)
  const left = leftAll.filter((w, i) => !(i < 2 && SKIPPABLE_OPENERS.has(w)))
  const right = wordList(suffix)
  if (!left.length) return { allowed: ['wh_frame', 'verb_phrase', 'base_verb', 'prepositional_phrase', 'noun_phrase', 'adverb'], reason: 'sentence-initial blank needs a verifiable opener' }
  const last = left[left.length - 1]; const prev = left[left.length - 2]
  if (last === 'how') return { allowed: ['wh_frame', 'adjective', 'adverb', 'comparative_adjective'], reason: 'after "how" (needs a wh-complement such as far/long/much)' }
  if (last === 'then') return { allowed: ['base_verb', 'verb_phrase'], verbForm: 'base', reason: 'after sequencing adverb "then" (requires a finite verb or direction verb phrase)' }
  if (DEGREE_WORDS.has(last)) {
    if (last === 'more' || last === 'less') return { allowed: ['adverb', 'adjective'], degree: 'positive', reason: 'after "' + last + '" (needs a positive adjective/adverb, never a comparative)' }
    return { allowed: ['adjective', 'adverb'], degree: 'positive', reason: 'after degree word "' + last + '"' }
  }
  if (DETERMINERS.has(last)) {
    if (SINGULAR_DETERMINERS.has(last)) return { allowed: ['singular_noun', 'noun_phrase'], number: 'singular', reason: 'after singular determiner "' + last + '"' }
    if (PLURAL_DETERMINERS.has(last)) return { allowed: ['plural_noun', 'noun_phrase'], number: 'plural', reason: 'after plural determiner "' + last + '"' }
    return { allowed: ['singular_noun', 'plural_noun', 'uncountable_noun', 'noun_phrase'], reason: 'after determiner "' + last + '" (needs a noun head)' }
  }
  if (NUMBER_WORDS.has(last)) return { allowed: ['plural_noun', 'noun_phrase'], number: last === 'one' ? 'singular' : 'plural', reason: 'after number "' + last + '"' }
  if (isAdjectiveLike(last)) {
    const hasDeterminer = left.slice(0, -1).some((w) => DETERMINERS.has(w))
    return { allowed: hasDeterminer ? ['singular_noun', 'plural_noun', 'uncountable_noun', 'noun_phrase'] : ['plural_noun', 'uncountable_noun', 'noun_phrase'], number: hasDeterminer ? undefined : 'plural', reason: 'after "' + last + '" (adjective modifies a noun head, not another adjective)' }
  }
  if (MODALS.has(last) || last === 'to' || last === 'do' || last === 'does' || last === 'did') return { allowed: ['base_verb', 'verb_phrase'], verbForm: 'base', reason: 'after "' + last + '" (requires a base verb)' }
  if ((MODALS.has(prev) || prev === 'do' || prev === 'does' || prev === 'did') && PRONOUNS.has(last)) return { allowed: ['base_verb', 'verb_phrase'], verbForm: 'base', reason: 'after "' + prev + ' ' + last + '" (inverted question requires a base verb)' }
  if (BE_VERBS.has(last)) return { allowed: ['adjective', 'comparative_adjective', 'superlative_adjective', 'singular_noun', 'plural_noun', 'uncountable_noun', 'noun_phrase', 'prepositional_phrase', 'adverb'], reason: 'after "' + last + '"' }
  if (PREPOSITIONS.has(last)) {
    if (last === 'to' && right[0] === 'the') return { allowed: ['singular_noun', 'plural_noun', 'uncountable_noun', 'noun_phrase', 'prepositional_phrase', 'adverb'], frame: 'destination', reason: 'after "to the" (needs a place noun)' }
    const frame = PREP_FRAME[last]
    return { allowed: ['singular_noun', 'plural_noun', 'uncountable_noun', 'noun_phrase', 'prepositional_phrase', 'adverb'], frame, reason: 'after preposition "' + last + '" (requires a noun phrase or place adverb)' }
  }
  if (SUBJECT_PRONOUNS.has(last)) {
    const singular = last === 'he' || last === 'she' || last === 'it'
    return { allowed: singular ? ['third_singular_verb', 'past_verb', 'verb_phrase'] : ['base_verb', 'past_verb', 'verb_phrase'], verbForm: singular ? 'third_singular' : 'base', reason: 'after subject "' + last + '"' }
  }
  if (OBJECT_PRONOUNS.has(last)) return { allowed: ['noun_phrase', 'singular_noun', 'plural_noun', 'uncountable_noun', 'prepositional_phrase', 'wh_frame', 'adverb'], reason: 'after object pronoun "' + last + '"' }
  if (BASE_VERBS.has(last)) return { allowed: ['prepositional_phrase', 'adverb', 'noun_phrase', 'singular_noun', 'plural_noun', 'uncountable_noun'], frame: right[0] === 'to' ? 'origin' : undefined, reason: 'after verb "' + last + '"' }
  return undefined
}

export function requirementText(req: SlotRequirement, syntax: ChunkSyntax): string | undefined {
  if (req.number && syntax.number && req.number !== syntax.number) return syntax.number + ' noun cannot fill a ' + req.number + ' slot (' + req.reason + ')'
  if (!req.allowed.includes(syntax.category)) return 'category ' + syntax.category + ' is not allowed (' + req.reason + ')'
  if (req.number && !syntax.number && (req.number === 'singular' || req.number === 'plural')) return 'cannot prove ' + req.number + ' number (' + req.reason + ')'
  if (req.verbForm && syntax.verbForm && req.verbForm !== syntax.verbForm) return syntax.verbForm + ' verb cannot fill a ' + req.verbForm + ' slot (' + req.reason + ')'
  if (req.degree && syntax.degree && req.degree !== syntax.degree) return syntax.degree + ' degree cannot fill a ' + req.degree + ' slot (' + req.reason + ')'
  if (req.frame && syntax.frame && req.frame !== syntax.frame) return syntax.frame + ' frame does not match required ' + req.frame + ' frame (' + req.reason + ')'
  return undefined
}

/** Truth and distractors must belong to the same grammatical/frame family; wh contrasts vary the wh-word only. */
export function compatibleWithTruth(truth: ChunkSyntax, candidate: ChunkSyntax): string | undefined {
  if (truth.category === 'wh_frame') {
    if (candidate.category !== 'wh_frame') return 'wh-frame contrast requires another wh-question frame'
    if (truth.head !== candidate.head) return 'wh-question must start with "' + truth.head + '"'
    return undefined
  }
  if (candidate.category !== truth.category) return 'category mismatch with truth (' + truth.category + ' vs ' + candidate.category + ')'
  if (truth.number && candidate.number && truth.number !== candidate.number) return 'number mismatch with truth (' + truth.number + ' vs ' + candidate.number + ')'
  if (truth.verbForm && candidate.verbForm && truth.verbForm !== candidate.verbForm) return 'verb form mismatch with truth (' + truth.verbForm + ' vs ' + candidate.verbForm + ')'
  if (truth.degree && candidate.degree && truth.degree !== candidate.degree) return 'degree mismatch with truth (' + truth.degree + ' vs ' + candidate.degree + ')'
  // Locative relations contrast in one slot: 'walk from / to / near the station' are grammatical and teach meaning.
  // Non-spatial frame contrasts (e.g. manner vs direction) remain incompatible.
  if (truth.frame && candidate.frame && truth.frame !== candidate.frame) {
    const locative = new Set<FrameGroup>(['origin', 'destination', 'landmark', 'location'])
    if (!(truth.category === 'prepositional_phrase' && locative.has(truth.frame) && locative.has(candidate.frame))) return 'frame mismatch with truth (' + truth.frame + ' vs ' + candidate.frame + ')'
  }
  return undefined
}

/** Whole-sentence surface checks, applied after substituting each candidate into the template. */
export function substitutionDefect(filled: string): string | undefined {
  const t = filled.toLowerCase()
  const det = '(a|an|the|this|that|these|those|my|your|their|our|his|her)'
  if (new RegExp('\\b' + det + '\\s+' + det + '\\b').test(t)) return 'stacked determiners'
  if (/\b(more|less|most|very|too|quite|so|really)\s+[a-z]+er\b/.test(t) && /(more|less|most|very|too|quite|so|really)\s+(simpler|easier|clearer|better|worse|closer|shorter|longer|bigger|smaller|cheaper|faster|slower|nearer|earlier|later|higher|lower)\b/.test(t)) return 'stacked degree/comparative markers'
  if (/\b(simpler|easier|clearer|better|worse|closer|shorter|longer|bigger|smaller|cheaper|faster|slower|nearer|earlier|later)\s+(simpler|easier|clearer|better|worse|closer|shorter|longer|bigger|smaller|cheaper|faster|slower|nearer|earlier|later)\b/.test(t)) return 'two comparative adjectives in a row'
  if (/\b(from|to|at|in|on|by|near|opposite|behind|beside|across|past|through|into|under|over|around)\s+(from|to|at|in|on|by|near|opposite|behind|beside|across|past|through|into|under|over|around)\b/.test(t)) return 'adjacent prepositions'
  if (/\b([a-z]+)\s+\1\b/.test(t)) return 'repeated word'
  if (/\ba\s+[aeiou]/i.test(t) && !/\ba\s+(university|user|uniform|unique|one|once|european|useful)\b/i.test(t)) return '"a" before a vowel sound'
  if (/\ban\s+[bcdfghjklmnpqrstvwxyz]/i.test(t) && !/\ban\s+(hour|honest|honor)\b/i.test(t)) return '"an" before a consonant sound'
  return undefined
}

/** Deterministic question-intent frame for distance/duration/amount consistency. */
const QUESTION_FRAMES: { frame: FrameGroup; re: RegExp }[] = [
  { frame: 'distance', re: /\bhow far\b|\bwalking distance\b|\bdistance\b|\bhow many (?:meters|miles|blocks)\b/ },
  { frame: 'duration', re: /\bhow long\b|\bhow much time\b|\bhow many minutes\b|\btime it takes\b|\bduration\b|\btakes? (?:about )?\d+ minutes?\b/ },
  { frame: 'amount', re: /\bhow much\b|\bprice\b|\bcost\b/ },
  { frame: 'count', re: /\bhow many\b/ },
  { frame: 'location', re: /\bwhere (?:is|are|can|do)\b|\blocation\b/ },
  { frame: 'time', re: /\bwhen (?:is|are|does|do)\b|\bwhat time\b/ },
]
export function questionFrame(text: unknown): FrameGroup | undefined {
  const t = String(text ?? '').toLowerCase()
  const hits = QUESTION_FRAMES.filter((entry) => entry.re.test(t)).map((entry) => entry.frame)
  return hits.length === 1 ? hits[0] : undefined
}

/** Explainable teachability score: prefers transferable 2-4 word frames over generic single words. */
export function scoreTeachability(chunk: string, syntax: ChunkSyntax): TargetScore {
  const w = wordList(chunk)
  const reasons: string[] = []
  if (!w.length || w.length > 4 || isRawFactValue(chunk) || isSentenceFragment(chunk) || syntax.category === 'unknown' || syntax.category === 'closed_class') return { score: -9, eligible: false, reasons: ['not a verifiable language chunk without raw facts or fragments'] }
  const isFrame = syntax.category === 'wh_frame' || syntax.category === 'prepositional_phrase' || syntax.category === 'verb_phrase' || syntax.frame === 'direction' || syntax.frame === 'manner'
  let score = isFrame ? 4 : w.length >= 2 ? 2 : 1
  reasons.push(isFrame ? 'recognized transferable frame' : w.length >= 2 ? 'multiword chunk' : 'single word')
  if (w.length === 2 || w.length === 3) { score += 1; reasons.push('2-3 word collocation') }
  const frameGroups: FrameGroup[] = ['direction', 'origin', 'destination', 'landmark', 'manner', 'distance', 'duration', 'amount', 'count', 'location', 'time', 'frequency']
  if (syntax.frame && frameGroups.includes(syntax.frame)) { score += 1; reasons.push('teachable ' + syntax.frame + ' frame') }
  const generic = w.filter((t) => META_GENERIC.has(t) && !(isFrame && STRUCTURAL_FRAME_TOKENS.has(t)))
  if (generic.length) { score -= 3 * Math.min(generic.length, 2); reasons.push('vague/meta word(s): ' + generic.join(', ')) }
  if (w.length === 1 && score < 3) reasons.push('single word without a transferable frame')
  return { score, eligible: score >= 3, reasons }
}

/** Pull bounded multiword spans from a canonical alternative as fallback targets. */
const SPAN_STARTS: RegExp[] = [
  /\b(?:the (?:way|route|path) to|how to get to|how\s+(?:far|long|much|many|often|soon)|where\s+(?:is|are|can|do)|what\s+time)\b/gi,
  /\b(?:more|less)\s+(?:slowly|simply|clearly|quickly|politely|carefully|quietly|loudly|directly)\b/gi,
  /\b(?:from|by|near|opposite|behind|beside|across|past|through|into|under|over|around|next to|in front of|at|in|on)\s+(?:the\s+|a\s+|an\s+)?[a-z-]+(?:\s+[a-z-]+){0,2}/gi,
  /\b(?:turn|check|walk|go|pay|ask|say|tell|show|repeat|explain|follow|wait|meet|leave|arrive|open|close|order|book|try|use|need|want|get|take)\s+[a-z-]+(?:\s+[a-z-]+){0,2}/gi,
  /\b(?:a|an|the)\s+[a-z-]+(?:\s+[a-z-]+){0,2}/gi,
]
export function extractAlternativeSpans(text: string): string[] {
  const out = new Set<string>()
  const add = (raw: string) => {
    const w = wordList(raw)
    for (let n = Math.min(4, w.length); n >= 2; n--) {
      const span = w.slice(0, n).join(' '); const last = w[n - 1]
      if (!isNounLike(last) && !PLACE_DEICTICS.has(last) && !(ADVERBS.has(last) && !ADJECTIVES.has(last)) && !BASE_VERBS.has(last) && !isAdjectiveLike(last)) continue
      if (isRawFactValue(span) || classifyChunk(span).category === 'unknown') continue
      out.add(span.toLowerCase())
    }
  }
  for (const re of SPAN_STARTS) for (const match of String(text ?? '').matchAll(re)) add(match[0])
  return [...out]
}
