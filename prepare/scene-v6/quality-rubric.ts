import type { ModelReviewIssue } from './types'
import { reviewWithClient, type CompletionRequest, type LlmClient, type ReviewOptions } from './llm'
import { CANONICAL_QUALITY_RUBRIC_VERSION, REVIEW_CANONICAL_SYSTEM } from './prompts'

export { CANONICAL_QUALITY_RUBRIC_VERSION, REVIEW_CANONICAL_SYSTEM }

/** Stable issue codes. Codes are closed so findings can be calibrated, counted and routed by deterministic code. */
export const RUBRIC_CODES = [
  'COMM_FUNCTION_MISMATCH',
  'SLOT_GRAMMAR_BREAK',
  'SLOT_TRUTH_MISMATCH',
  'DISTRACTOR_DEFECT',
  'GLOSS_CONTEXT_ERROR',
  'GLOSS_CIRCULAR',
  'STUDENT_INFO_DEFECT',
  'RESPONSE_GRAMMAR',
  'RESPONSE_TRUTH_GAP',
  'FOLLOWUP_OFF_TARGET',
  'CONTEXT_CONTRADICTION',
  'TEACHING_VALUE_DEFECT',
  'LISTENING_DEFECT',
  'TARGET_LANGUAGE_VIOLATION',
  'MINOR_STYLE',
  'MINOR_WORDING',
] as const
export type RubricCode = (typeof RUBRIC_CODES)[number]
export const BLOCKER_CODES = RUBRIC_CODES.filter((code) => code !== 'MINOR_STYLE' && code !== 'MINOR_WORDING')
export const NONBLOCKER_CODES = ['MINOR_STYLE', 'MINOR_WORDING'] as const

export interface RubricRule {
  readonly code: RubricCode
  readonly check: string
  readonly dimension: string
  readonly severity: 'blocker' | 'minor'
  readonly passCondition: string
}

/** Machine-readable twin of the checklist in REVIEW_CANONICAL_SYSTEM; tests assert they stay aligned. */
export const RUBRIC_RULES: readonly RubricRule[] = [
  { code: 'COMM_FUNCTION_MISMATCH', dimension: 'C1 function/intent', severity: 'blocker', passCondition: 'situation, intent, slotTruth, template, acceptedResponses and linked learningGoal share one speech act and information category', check: 'Compare the requested category (distance/duration/place/time) across student-visible and target fields.' },
  { code: 'SLOT_GRAMMAR_BREAK', dimension: 'C2 substitution grammar', severity: 'blocker', passCondition: 'every candidate substituted into every template slot produces a grammatical, natural A2 sentence', check: 'Substitute each candidate literally into the template and read the full sentence.' },
  { code: 'SLOT_TRUTH_MISMATCH', dimension: 'C3 slot truth', severity: 'blocker', passCondition: 'slotTruth rebuilds the intended sentence and is the unique correct candidate', check: 'Fill the template with each candidate and compare with slotTruth and situation.' },
  { code: 'DISTRACTOR_DEFECT', dimension: 'C3 distractors', severity: 'blocker', passCondition: 'distractors are same-class plausible near-misses that are unambiguously wrong', check: 'Reject synonym distractors, absurd options and ambiguous near-misses.' },
  { code: 'GLOSS_CONTEXT_ERROR', dimension: 'C4 contextual gloss', severity: 'blocker', passCondition: 'meaning states the correct semantic category and sense of word in its actual source line', check: 'Locate the source line containing the vocabulary item and compare sense and category.' },
  { code: 'GLOSS_CIRCULAR', dimension: 'C4 contextual gloss', severity: 'blocker', passCondition: 'meaning does not repeat the headword or the glossed phrase', check: 'Check for headword reuse such as red traffic light -> a traffic signal with a red light.' },
  { code: 'STUDENT_INFO_DEFECT', dimension: 'C5 student-visible info', severity: 'blocker', passCondition: 'FACTUAL FREE_OUTPUT: situation or displayed speakerText states every required truth without giving away an accepted sentence; FUNCTIONAL REHEARSAL: slotTruth values are judge-only target expressions drawn from QA resources, not hidden facts; they should NOT be pre-supplied in situation/intent; the learner chooses language from resources, and situation gives sufficient pragmatic context; CONTROLLED_OUTPUT: context plus candidate contrast makes one choice defensible without displaying the missing target chunk', check: 'For factual FREE_OUTPUT compare each slotTruth with student-visible facts; for functional rehearsal verify target values come from canonical resources, are withheld from learner-facing context, and accepted responses use them in the right speech act. For CONTROLLED_OUTPUT inspect candidate contrast and hint leakage, not target occurrence in context.' },
  { code: 'RESPONSE_GRAMMAR', dimension: 'C6 response grammar', severity: 'blocker', passCondition: 'all acceptedResponses, alternatives, triggerText and followUps are grammatical complete A2 sentences', check: 'Read every sentence in full, not just keyword coverage.' },
  { code: 'RESPONSE_TRUTH_GAP', dimension: 'C6 response truth', severity: 'blocker', passCondition: 'each accepted response conveys every required truth and performs the right speech act', check: 'Compare each accepted response with requiredSlots and slotTruth.' },
  { code: 'FOLLOWUP_OFF_TARGET', dimension: 'C7 follow-up relevance', severity: 'blocker', passCondition: 'each followUp is a plausible, in-role reply to its trigger', check: 'Compare followUp text with its triggerText and role.' },
  { code: 'CONTEXT_CONTRADICTION', dimension: 'C7/C9 context consistency', severity: 'blocker', passCondition: 'facts, landmarks, directions, times and corrections stay consistent across the bundle', check: 'Cross-check followUps and questions against earlier steps.' },
  { code: 'TEACHING_VALUE_DEFECT', dimension: 'C8 teachability', severity: 'blocker', passCondition: 'slot names are concrete content categories and truths are transferable chunks tied to the linked QA', check: 'Reject vague meta slot names and arbitrary untargeted words; verify CO/FO split.' },
  { code: 'LISTENING_DEFECT', dimension: 'C8 listening', severity: 'blocker', passCondition: 'LISTENING attaches to user_responds with four parallel options, one defensible answer and a truthful explanation', check: 'Inspect intentOptions and explanation.' },
  { code: 'TARGET_LANGUAGE_VIOLATION', dimension: 'C9 language policy', severity: 'blocker', passCondition: 'canonical prose is English only and judgment fields are not translated', check: 'Scan canonical prose for support-language sentences.' },
  { code: 'MINOR_STYLE', dimension: 'nonblocker', severity: 'minor', passCondition: 'optional stylistic improvement with no learner harm', check: 'Only severity minor.' },
  { code: 'MINOR_WORDING', dimension: 'nonblocker', severity: 'minor', passCondition: 'equally correct marginally better wording', check: 'Only severity minor.' },
]

const RULE_BY_CODE = new Map<string, RubricRule>(RUBRIC_RULES.map((rule) => [rule.code, rule]))
const BUNDLE_PATH = /(?:^|[.\[])(?:qaPairs|questions|subScene|subSceneContext)\b/
const MAX_FIELD = 1200

export interface RubricIssue {
  path: string
  code: RubricCode
  severity: 'blocker' | 'minor'
  evidence: string
  reason: string
  fix: string
}

export interface CanonicalReviewInput {
  subSceneContext?: Record<string, unknown>
  subScene?: Record<string, unknown>
  qaPairs?: unknown[]
  questions?: unknown[]
  [key: string]: unknown
}

export interface CanonicalReviewOptions {
  /** Override system prompt for bounded prompt calibration; production uses REVIEW_CANONICAL_SYSTEM. */
  system?: string
  maxTokens?: number
  /** Include minor findings in issues; blockers are always included. */
  includeMinor?: boolean
  /** Cap normalized findings per response (default 12). */
  maxIssues?: number
  /** Observe the raw model envelope for calibration/telemetry. */
  onRawResponse?: (raw: Record<string, unknown>) => void
}

export interface CanonicalReviewDetailedResult {
  issues: ModelReviewIssue[]
  findings: RubricIssue[]
  blockers: RubricIssue[]
  request: CompletionRequest
}

/** Compact review input that keeps the checklist salience high and reduces token cost. */
export function buildCanonicalReviewUser(data: unknown): string {
  return [
    'Run checks C1-C9 from the rubric on this canonical English bundle. Quote exact offending text in evidence; for template slots show the full substituted sentence. Apply the anti-false-positive policy; return only verifiable issues as strict JSON.',
    JSON.stringify(data, null, 1),
  ].join('\n\n')
}

function textField(entry: Record<string, unknown>, name: string, index: number, minLength = 1): string {
  const value = entry[name]
  if (typeof value !== 'string' || value.trim().length < minLength) {
    throw new Error('RUBRIC_RESPONSE_INVALID: issues[' + index + '].' + name + ' must be a nonempty string of at least ' + minLength + ' characters')
  }
  return value.trim().slice(0, MAX_FIELD)
}

/** Normalize one raw model issue into the closed rubric contract; fail closed on schema violations. */
export function normalizeRubricEntry(entry: Record<string, unknown>, index: number): Record<string, unknown> {
  const path = textField(entry, 'path', index)
  if (!BUNDLE_PATH.test(path)) throw new Error('RUBRIC_RESPONSE_INVALID: issues[' + index + '].path must point into the supplied bundle')
  const code = textField(entry, 'code', index)
  const rule = RULE_BY_CODE.get(code)
  if (!rule) throw new Error('RUBRIC_RESPONSE_INVALID: issues[' + index + '].code is not in the closed rubric enum: ' + code)
  const severity = entry.severity
  if (severity !== 'blocker' && severity !== 'minor') throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].severity must be exactly blocker or minor')
  if (severity !== rule.severity) throw new Error('RUBRIC_RESPONSE_INVALID: issues[' + index + '].severity for ' + code + ' must be ' + rule.severity)
  const evidence = textField(entry, 'evidence', index, 6)
  const reason = textField(entry, 'reason', index, 6)
  const fix = textField(entry, 'fix', index, 6)
  return { path, code, severity, evidence, reason, fix, reasonWire: (reason + ' | Evidence: ' + evidence + ' | Fix: ' + fix).slice(0, 500) }
}

export function normalizeRubricIssues(raw: Record<string, unknown>, maxIssues = 12): RubricIssue[] {
  if (!Array.isArray(raw.issues)) throw new Error('REVIEW_RESPONSE_INVALID: expected {issues:[...]}')
  if (raw.issues.length > maxIssues) throw new Error('RUBRIC_RESPONSE_INVALID: too many issues (' + raw.issues.length + ' > ' + maxIssues + ')')
  return raw.issues.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '] must be an object')
    const normalized = normalizeRubricEntry(item as Record<string, unknown>, index)
    return { path: String(normalized.path), code: normalized.code as RubricCode, severity: normalized.severity as 'blocker' | 'minor', evidence: String(normalized.evidence), reason: String(normalized.reason), fix: String(normalized.fix) }
  })
}


/** High-precision deterministic guards for failure modes that cheap reviewers systematically rubber-stamp. */
function asArray(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function asObject(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }
function str(value: unknown): string { return typeof value === 'string' ? value : '' }
function norm(value: string): string { return value.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim() }

const DOUBLE_COMPARATIVE = /\b(easier|simpler|clearer|better|worse|bigger|smaller|longer|shorter|faster|slower|higher|lower|nearer|closer|politer|harder|friendlier)\s+(easier|simpler|clearer|better|worse|bigger|smaller|longer|shorter|faster|slower|higher|lower|nearer|closer|politer|harder|friendlier)\b/i
const DOUBLE_MARKER = /\b(?:more|less)\s+(?:easier|simpler|clearer|better|worse|bigger|smaller|longer|shorter|faster|slower|higher|lower|nearer|closer|politer|harder|friendlier)\b/i
const VAGUE_SLOTS = new Set(['chunk', 'phrase', 'intent', 'action', 'response_type', 'politeness', 'speech_act'])
const DOUBLE_FINITE = /(?:^|[.,;!?\s])(I|you|we|they)\s+(take|get|catch|ride|walk|go|see|know|have|do)\b([^.,?!;]*?)\b(goes|takes|walks|comes|runs|is|are|was|were|has|have|does|do)\b/i
const YES_THEN_QUESTION = /^(Yes|No|Sure|Of course|Exactly)[,!.]?\s+(Is|Are|Do|Does|Can|Could|Would|Will|How|What|Where|When|Which)\b/i

const STOPWORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'and', 'or', 'that', 'this', 'is', 'are'])
const NUMBER_WORDS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000 }
const GLOSS_FUNCTION_WORDS = new Set([...STOPWORDS, 'from', 'be', 'as', 'it', 'its', 'but', 'so', 'if', 'then', 'than', 'very', 'also', 'just', 'only'])
const GLOSS_CATEGORY_FILLERS = new Set(['distance', 'length', 'amount', 'number', 'unit', 'time', 'period', 'duration'])
const NEAR_DUPLICATE_FOLLOWUP_OVERLAP = 0.8

/** Content-word tokens with spelled-out numbers folded to digits and simple plurals flattened. */
function glossContentTokens(text: string, dropCategoryFillers = false): string[] {
  const raw = norm(text).replace(/[^a-z0-9]+/g, ' ').split(' ').filter((token) => token && token !== 'and')
  const out: string[] = []
  for (let i = 0; i < raw.length; ) {
    let end = i
    while (end < raw.length && (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, raw[end]) || /^\d+$/.test(raw[end]))) end++
    if (end > i) {
      let total = 0, current = 0
      for (let j = i; j < end; j++) {
        const value = Object.prototype.hasOwnProperty.call(NUMBER_WORDS, raw[j]) ? NUMBER_WORDS[raw[j]] : Number(raw[j])
        if (value === 100 || value === 1000) { current = (current || 1) * value; total += current; current = 0 }
        else current += value
      }
      out.push(String(total + current))
      i = end
    } else {
      const token = raw[i].length >= 4 && raw[i].endsWith('s') && !raw[i].endsWith('ss') ? raw[i].slice(0, -1) : raw[i]
      if (!GLOSS_FUNCTION_WORDS.has(token) && !(dropCategoryFillers && GLOSS_CATEGORY_FILLERS.has(token))) out.push(token)
      i++
    }
  }
  return out
}

function isFunctionWordOnlyGloss(word: string, meaning: string): boolean {
  const head = new Set(glossContentTokens(word, true))
  const gloss = new Set(glossContentTokens(meaning, true))
  return head.size > 0 && gloss.size > 0 && gloss.size === head.size && [...gloss].every((token) => head.has(token))
}

function contentOverlap(a: string, b: string): number {
  const left = new Set(glossContentTokens(a))
  const right = new Set(glossContentTokens(b))
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared++
  return shared / Math.min(left.size, right.size)
}


function makeFinding(path: string, code: RubricCode, evidence: string, reason: string, fix: string): RubricIssue {
  return { path, code, severity: 'blocker', evidence: evidence.slice(0, 400), reason: reason.slice(0, 400), fix: fix.slice(0, 400) }
}

function checkSubstitution(sentence: string): boolean {
  // Flag only stacked comparatives (easier simpler, more simpler), never grammatical more + adverb (more slowly).
  return DOUBLE_COMPARATIVE.test(sentence) || DOUBLE_MARKER.test(sentence)
}
function checkGloss(word: string, meaning: string): RubricIssue[] {
  const out: RubricIssue[] = []
  const w = norm(word); const m = norm(meaning)
  if (!w || !m) return out
  const tokens = w.split(/[^a-z0-9]+/).filter((token) => token && !STOPWORDS.has(token))
  const repeated: string[] = []
  if (tokens.length >= 2) {
    for (let i = 0; i + 1 < tokens.length; i++) repeated.push(tokens[i] + ' ' + tokens[i + 1])
    if (tokens.length >= 3) repeated.push(tokens[0] + ' ' + tokens[tokens.length - 1])
  }
  const circularFunctionWords = isFunctionWordOnlyGloss(word, meaning)
  // A single headword naturally reappears in an inflected form inside a real definition (block -> blocks).
  // Only the no-new-content guard applies to one-word items; exact-phrase overlap applies to multiword chunks.
  if ((tokens.length >= 2 && (m.includes(w) || repeated.some((pair) => m.includes(pair)))) || circularFunctionWords) {
    out.push(makeFinding('', 'GLOSS_CIRCULAR', word + ' -> ' + meaning, circularFunctionWords ? 'The meaning only repeats the headword plus function words, so it adds no new teaching content.' : 'The meaning repeats the headword or its distinguishing words, so it does not teach the sense.', 'Explain the phrase in different plain A2 words without restating it.'))
  }
  if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+blocks?\b/i.test(w) && /^(go|walk|move|turn|keep|follow)\b/i.test(m)) {
    out.push(makeFinding('', 'GLOSS_CONTEXT_ERROR', word + ' -> ' + meaning, 'A distance expression is glossed as an action, which misleads the learner about its meaning.', 'Gloss the phrase as a distance (for example, a distance of two street sections).'))
  }
  return out
}

/** Conservative, evidence-backed checks; returns stable RubricIssue[] with exact bundle paths. */
export function detectDeterministicRubricIssues(data: CanonicalReviewInput): RubricIssue[] {
  const findings: RubricIssue[] = []
  const questions = asArray(data.questions)
  questions.forEach((rawQuestion, questionIndex) => {
    const question = asObject(rawQuestion)
    const content = asObject(question.content)
    const prefix = 'questions[' + questionIndex + ']'
    const situation = str(content.situation); const intent = str(content.intent)
    const hint = str(content.hint); const speakerText = str(content.speakerText)
    const studentText = norm(situation + ' ' + speakerText + ' ' + hint)
    const slotTruth = asObject(content.slotTruth)
    const accepted = asArray(content.acceptedResponses)
    const scaffold = asObject(content.scaffold)
    const template = str(scaffold.template)
    const slots = asArray(scaffold.slots)

    // C1: distance vs duration mismatch between the student prompt and the target template/answers.
    if (str(question.type) === 'CONTROLLED_OUTPUT' && template) {
      const asksDistance = /\b(how far|distance|how many meters|how many blocks)\b/i.test(situation + ' ' + intent)
      const asksDuration = /\b(how long does it take|how many minutes|travel time|how long will it take)\b/i.test(template)
      const promptHasDuration = /\b(how long|minutes|time)\b/i.test(situation + ' ' + intent)
      if (asksDistance && asksDuration && !promptHasDuration) {
        findings.push(makeFinding(prefix + '.content.scaffold.template', 'COMM_FUNCTION_MISMATCH',
          'situation/intent: ' + situation + ' | template: ' + template,
          'The situation asks for distance but the template asks for duration, so the learner cannot answer truthfully.',
          'Rewrite the template to ask for distance (How far...) or change the situation to ask for duration.'))
      }
    }

    // Structural speaker-ownership invariant: in user_asks the trigger is the learner own opening,
    // never a line the learner heard from the counterpart. Detecting literal misattribution is deterministic.
    const linkedQa = asArray(data.qaPairs).find((q: any) => asObject(q).id === question.qaId)
    if (linkedQa && str((linkedQa as any).dialogueMode) === 'user_asks') {
      const learnerLine = norm(str((linkedQa as any).triggerText))
      const declared = (asArray((data as any).subSceneContext?.roleContracts)[questionIndex] as any)?.situationSource
      const counterpartRole = declared ? declared === 'counterpart' : /\b(?:heard|told you|suggested|suggestion|from the (?:local|staff|person|passerby|clerk|waiter))\b/i.test(situation)
      if (learnerLine.length >= 12 && norm(situation).includes(learnerLine) && counterpartRole) {
        findings.push(makeFinding(prefix + '.content.situation', 'CONTEXT_CONTRADICTION',
          '"' + situation.slice(0, 300) + '"',
          'The situation presents the learners own opening as something they heard from the counterpart; in user_asks the learner speaks first.',
          'Describe the prior context without quoting the learner trigger as counterpart input.'))
      }
    }

    // C2: literal substitution of every candidate into the template.
    slots.forEach((rawSlot, slotIndex) => {
      const slot = asObject(rawSlot)
      const slotName = str(slot.name)
      const candidates = asArray(slot.candidates)
      candidates.forEach((candidateRaw, candidateIndex) => {
        const candidate = str(candidateRaw)
        if (!slotName || !candidate || !template.includes('{' + slotName + '}')) return
        const sentence = template.replace('{' + slotName + '}', candidate)
        if (checkSubstitution(sentence)) {
          findings.push(makeFinding(prefix + '.content.scaffold.slots[' + slotIndex + '].candidates[' + candidateIndex + ']', 'SLOT_GRAMMAR_BREAK',
            'template "' + template + '" + candidate "' + candidate + '" -> "' + sentence + '"',
            'Substituting this candidate produces an ungrammatical or unnatural sentence that the learner would be trained to say.',
            'Replace this candidate with a same-class chunk that fits the template grammatically, or fix the template.'))
        }
      })
    })

    // C5 (FREE_OUTPUT only): the learner must be able to know required facts without hidden alternatives.
    // A controlled blank intentionally withholds its target chunk; candidate contrast, not context containment, supports recall.
    const functional = str(question.type) === 'FREE_OUTPUT' && str(content.taskKind) === 'functional_realization'
    if (str(question.type) === 'FREE_OUTPUT' && !functional) {
      for (const [slotName, rawTruth] of Object.entries(slotTruth)) {
        const truth = norm(str(rawTruth))
        const truthWords = truth.split(/[^a-z0-9]+/).filter((token) => token && !STOPWORDS.has(token))
        const covered = truthWords.length > 0 && truthWords.every((token) => new RegExp('\\b' + token + '\\b', 'i').test(studentText))
        if (truth && studentText && !covered) {
          findings.push(makeFinding(prefix + '.content.slotTruth.' + slotName, 'STUDENT_INFO_DEFECT',
            'slotTruth "' + str(rawTruth) + '" is absent from situation/speakerText/hint: "' + (situation || speakerText).slice(0, 180) + '"',
            'The learner cannot know this required fact from the information shown; hidden alternatives do not count.',
            'State the required fact in the student-visible situation or displayed speakerText.'))
        }
      }
    }

    // C8: vague meta slot labels.
    asArray(content.requiredSlots).forEach((rawName, slotIndex) => {
      const name = str(rawName).trim().toLowerCase()
      if (VAGUE_SLOTS.has(name)) {
        findings.push(makeFinding(prefix + '.content.requiredSlots[' + slotIndex + ']', 'TEACHING_VALUE_DEFECT',
          'requiredSlots[' + slotIndex + '] = "' + str(rawName) + '"',
          'A vague meta label does not name a concrete content category to assess.',
          'Rename the slot after a concrete content category (place, count, landmark, time, reason, phrase chunk).'))
      }
    })

    // C6: full-sentence grammar and pragmatic coherence of accepted responses.
    accepted.forEach((rawResponse, responseIndex) => {
      const sentence = str(rawResponse)
      if (!sentence) return
      const doubleVerb = DOUBLE_FINITE.exec(sentence)
      if (doubleVerb && !/\b(that|which|who|where|and|but|or|because|when|while|if|after|before|so|then|to|as|until|since)\b/i.test(doubleVerb[3])) {
        findings.push(makeFinding(prefix + '.content.acceptedResponses[' + responseIndex + ']', 'RESPONSE_GRAMMAR',
          '"' + sentence + '"', 'Two finite verbs are joined without a conjunction or relative clause, which is a grammar error presented as an accepted answer.',
          'Rewrite as a grammatical sentence (for example, use a relative clause or split into two clauses).'))
      }
      if (YES_THEN_QUESTION.test(sentence)) {
        findings.push(makeFinding(prefix + '.content.acceptedResponses[' + responseIndex + ']', 'RESPONSE_GRAMMAR',
          '"' + sentence + '"', 'An affirmative confirmation is immediately followed by the same question, which is pragmatically incoherent.',
          'Either answer the question or ask it, not both in one utterance.'))
      }
    })
  })

  // C4/C7: vocabulary glosses and follow-up contradictions.
  asArray(data.qaPairs).forEach((rawQa, qaIndex) => {
    const qa = asObject(rawQa)
    const prefix = 'qaPairs[' + qaIndex + ']'
    asArray(qa.vocabulary).forEach((rawVocab, vocabIndex) => {
      const vocab = asObject(rawVocab)
      for (const issue of checkGloss(str(vocab.word), str(vocab.meaning))) {
        findings.push({ ...issue, path: prefix + '.vocabulary[' + vocabIndex + '].meaning' })
      }
    })
    const followUps = asArray(qa.followUps)
    followUps.forEach((rawFollowUp, followUpIndex) => {
      const text = str(asObject(rawFollowUp).text)
      if (!text) return
      for (let earlier = 0; earlier < followUpIndex; earlier++) {
        const earlierText = str(asObject(followUps[earlier]).text)
        if (earlierText && contentOverlap(earlierText, text) > NEAR_DUPLICATE_FOLLOWUP_OVERLAP) {
          findings.push(makeFinding(prefix + '.followUps[' + followUpIndex + '].text', 'FOLLOWUP_OFF_TARGET',
            'followUps[' + earlier + ']: "' + earlierText + '" | followUps[' + followUpIndex + ']: "' + text + '"',
            'This follow-up repeats nearly the same content words as an earlier branch and adds no distinct in-role continuation.',
            'Replace this duplicate branch with a distinct, in-role follow-up or remove it.'))
          break
        }
      }
    })
    const trigger = str(qa.triggerText)
    if (/\bred (traffic )?light\b/i.test(trigger)) {
      asArray(qa.followUps).forEach((rawFollowUp, followUpIndex) => {
        const text = str(asObject(rawFollowUp).text)
        if (/\bactually\b[^.]*\b(green|blue|yellow|amber) light\b/i.test(text)) {
          findings.push(makeFinding(prefix + '.followUps[' + followUpIndex + '].text', 'CONTEXT_CONTRADICTION',
            'trigger: "' + trigger + '" | followUp: "' + text + '"',
            'The follow-up reverses the landmark color stated in the same exchange without a coherent correction.',
            'Keep the landmark consistent, or make the correction explicitly about a different intersection.'))
        }
      })
    }
  })
  return findings
}

/** Detailed rubric review; one model call, full structured findings plus legacy ModelReviewIssue[] output. */
export async function reviewCanonicalDetailed(client: LlmClient, data: CanonicalReviewInput, options: CanonicalReviewOptions = {}): Promise<CanonicalReviewDetailedResult> {
  const maxTokens = options.maxTokens ?? 3600
  const maxIssues = options.maxIssues ?? 12
  let request: CompletionRequest | undefined
  let findings: RubricIssue[] = []
  const hooks: ReviewOptions = {
    allowedCodes: RUBRIC_CODES,
    includeMinor: true,
    buildUser: buildCanonicalReviewUser,
    normalizeEntry: (entry, index) => {
      const normalized = normalizeRubricEntry(entry, index)
      return { path: normalized.path, code: normalized.code, severity: normalized.severity, reason: normalized.reasonWire }
    },
    onRawResponse: (raw) => { findings = normalizeRubricIssues(raw, maxIssues); options.onRawResponse?.(raw) },
  }
  const wrapped: LlmClient = { model: client.model, reviewer: client.reviewer, async complete(req) { request = req; return client.complete(req) } }
  const issues = await reviewWithClient(wrapped, options.system ?? REVIEW_CANONICAL_SYSTEM, data, maxTokens, hooks)
  const deterministic = detectDeterministicRubricIssues(data)
  const seen = new Set(deterministic.map((f) => f.path + '|' + f.code))
  const merged = [...deterministic, ...findings.filter((f) => !seen.has(f.path + '|' + f.code))].slice(0, maxIssues)
  const blockers = merged.filter((finding) => finding.severity === 'blocker')
  const issuesAll = blockers.map((f) => ({ path: f.path, code: f.code, blocker: true, reason: (f.reason + ' | Evidence: ' + f.evidence + ' | Fix: ' + f.fix).slice(0, 500) }))
  return { issues: options.includeMinor ? [...issuesAll, ...issues.filter((i) => !i.blocker)] : issuesAll, findings: merged, blockers, request: request as CompletionRequest }
}

/** Drop-in replacement for reviewWithClient in canonical/generate.ts; returns blocker ModelReviewIssue[]. */
export async function reviewCanonicalWithClient(client: LlmClient, data: CanonicalReviewInput, options: CanonicalReviewOptions = {}): Promise<ModelReviewIssue[]> {
  const result = await reviewCanonicalDetailed(client, data, { ...options, includeMinor: false })
  return result.issues
}

/** Bounded checklist bundle contract; subSceneContext is background context, qaPairs/questions are the checked items. */
export interface TargetedEvidenceBundle {
  subSceneContext?: Record<string, unknown>
  qaPairs: any[]
  questions: any[]
  [key: string]: unknown
}

export interface TargetedCheckItem {
  readonly id: string
  readonly path: string
  readonly focus: string
  readonly codes: readonly RubricCode[]
  readonly fields: Record<string, string>
}

export interface TargetedEvidenceOptions {
  maxTokens?: number
  maxIssues?: number
  maxChecklistItems?: number
  onRawResponse?: (raw: Record<string, unknown>) => void
}

const QA_EVIDENCE_CODES: readonly RubricCode[] = [
  'COMM_FUNCTION_MISMATCH', 'DISTRACTOR_DEFECT', 'GLOSS_CONTEXT_ERROR', 'GLOSS_CIRCULAR',
  'STUDENT_INFO_DEFECT', 'TEACHING_VALUE_DEFECT', 'FOLLOWUP_OFF_TARGET', 'CONTEXT_CONTRADICTION',
  'RESPONSE_GRAMMAR', 'RESPONSE_TRUTH_GAP', 'TARGET_LANGUAGE_VIOLATION',
]
const QUESTION_EVIDENCE_CODES: readonly RubricCode[] = [
  'COMM_FUNCTION_MISMATCH', 'SLOT_GRAMMAR_BREAK', 'SLOT_TRUTH_MISMATCH', 'DISTRACTOR_DEFECT',
  'STUDENT_INFO_DEFECT', 'RESPONSE_GRAMMAR', 'RESPONSE_TRUTH_GAP', 'TEACHING_VALUE_DEFECT',
  'LISTENING_DEFECT', 'CONTEXT_CONTRADICTION', 'TARGET_LANGUAGE_VIOLATION',
]
const TARGETED_MAX_CHECKLIST_ITEMS = 20
const TARGETED_MAX_SNIPPET = 220
const TARGETED_MAX_LIST = 6

function snippet(value: unknown, max = TARGETED_MAX_SNIPPET): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}
function objectListSnippets(value: unknown, pick: (item: Record<string, unknown>) => unknown): string[] {
  return asArray(value).slice(0, TARGETED_MAX_LIST).map((raw) => snippet(pick(asObject(raw))))
}
function stringListSnippets(value: unknown): string[] {
  return asArray(value).slice(0, TARGETED_MAX_LIST).map((raw) => snippet(raw))
}
function compactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice(0, TARGETED_MAX_LIST).map((item) => typeof item === 'string' ? snippet(item) : compactValue(item))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) out[key] = typeof child === 'string' ? snippet(child) : compactValue(child)
    return out
  }
  return typeof value === 'string' ? snippet(value) : value
}

/** Explicit bounded per-QA and per-visible-question checklist with closed codes and exact bundle paths. */
export function buildTargetedEvidenceChecklist(bundle: TargetedEvidenceBundle, maxItems = TARGETED_MAX_CHECKLIST_ITEMS): TargetedCheckItem[] {
  const items: TargetedCheckItem[] = []
  const cap = Math.max(1, Math.min(30, maxItems))
  for (const [index, rawQa] of asArray(bundle.qaPairs).entries()) {
    if (items.length >= cap) break
    const qa = asObject(rawQa)
    const id = 'qaPairs[' + index + ']'
    items.push({
      id,
      path: id,
      focus: 'Check vocabulary glosses against their source line (GLOSS_CONTEXT_ERROR, GLOSS_CIRCULAR: no new teaching content), alternative/follow-up validity (DISTRACTOR_DEFECT, FOLLOWUP_OFF_TARGET, CONTEXT_CONTRADICTION), hidden facts (STUDENT_INFO_DEFECT), and one clear speech act (COMM_FUNCTION_MISMATCH, TEACHING_VALUE_DEFECT). Also check role ownership from dialogueMode: in user_asks triggerText is the learner line and followUps are counterpart replies; in user_responds triggerText is the counterpart line. Different followUp branches may legitimately represent different outcomes (including a correction of a mistaken learner assumption); only flag an in-role defect, a single self-contradictory reply, a learner alternative that shifts the intended landmark/fact relation from the trigger, or a branch that contradicts itself, quoting the exact lines as evidence. Also judge speaker plausibility from the declared roleContract, including paraphrases: in user_responds, rewritten followUps must sound like the counterpart reacting to the learner, not like the learner speaking again.',
      codes: QA_EVIDENCE_CODES,
      fields: {
        triggerText: snippet(qa.triggerText),
        learningGoal: snippet(qa.learningGoal),
        alternatives: objectListSnippets(qa.alternatives, (a) => a.text).join(' | '),
        vocabulary: objectListSnippets(qa.vocabulary, (v) => str(v.word) + ' -> ' + str(v.meaning)).join(' | '),
        followUps: objectListSnippets(qa.followUps, (f) => f.text).join(' | '),
      },
    })
  }
  for (const [index, rawQuestion] of asArray(bundle.questions).entries()) {
    if (items.length >= cap) break
    const question = asObject(rawQuestion)
    const content = asObject(question.content)
    const scaffold = asObject(content.scaffold)
    const id = 'questions[' + index + ']'
    items.push({
      id,
      path: id,
      focus: 'Compare situation/intent facts and information category (distance vs duration, place vs time, request vs confirmation) with every acceptedResponses question and scaffold.template; check candidate uniqueness/distractors, student-visible truth for FREE_OUTPUT (functional_realization slotTruth is judge-only), concrete slot names, and response grammar/truth.',
      codes: QUESTION_EVIDENCE_CODES,
      fields: {
        type: snippet(question.type, 40),
        taskKind: snippet(content.taskKind, 40),
        situation: snippet(content.situation),
        intent: snippet(content.intent),
        requiredSlots: snippet(asArray(content.requiredSlots).join(', ')),
        slotTruth: snippet(JSON.stringify(compactValue(content.slotTruth))),
        acceptedResponses: stringListSnippets(content.acceptedResponses).join(' | '),
        hint: snippet(content.hint),
        template: snippet(scaffold.template),
        candidates: snippet(asArray(scaffold.slots).map((rawSlot) => { const slot = asObject(rawSlot); return str(slot.name) + ': ' + stringListSnippets(slot.candidates).join(' / ') }).join(' | ')),
        intentOptions: objectListSnippets(content.intentOptions, (o) => o.text).join(' | '),
        explanation: snippet(content.explanation),
      },
    })
  }
  return items
}

const TARGETED_LANGUAGE_POLICY = REVIEW_CANONICAL_SYSTEM.slice(REVIEW_CANONICAL_SYSTEM.indexOf('LANGUAGE POLICY'), REVIEW_CANONICAL_SYSTEM.indexOf('STRICT OUTPUT SCHEMA')).trim()
const TARGETED_ANTI_FALSE_POSITIVE = REVIEW_CANONICAL_SYSTEM.slice(REVIEW_CANONICAL_SYSTEM.indexOf('ANTI-FALSE-POSITIVE POLICY')).trim()
export const TARGETED_EVIDENCE_SYSTEM = [
  'You are an independent senior English-as-a-second-language editor and assessment reviewer running bounded evidence-finding checks on canonical English learning content. A deterministic gate already checked counts, word limits, IDs and literal fill-back. Do not rubber-stamp: every checklist verdict must cite verbatim text from the bundle.',
  TARGETED_LANGUAGE_POLICY,
  'CLOSED CODE ENUM: ' + RUBRIC_CODES.join(', ') + '. A checklist item may report only the codes listed for it; severity is always "blocker".',
  'TARGETED OUTPUT SCHEMA (overrides any other schema): {"items":[{"id":"<checklist id>","result":"pass","quote":"<verbatim substring>"} or {"id":"<checklist id>","result":"fail","path":"<exact JSON path>","code":"<closed code>","severity":"blocker","evidence":"<verbatim substring>","reason":"<one concrete learner-harm sentence>","fix":"<one actionable field change>"}]}.',
  'Generic audit statements, holistic pass stamps, and findings without verbatim quotes are NOT proof and are rejected. Exact JSON paths and verbatim substrings from the bundle are mandatory.',
  TARGETED_ANTI_FALSE_POSITIVE,
].join('\n\n')

export function buildTargetedEvidenceUser(bundle: TargetedEvidenceBundle, items = buildTargetedEvidenceChecklist(bundle)): string {
  const checklist = items.map((item) => [
    'id=' + item.id,
    'path=' + item.path,
    'codes=' + item.codes.join(','),
    'focus=' + item.focus,
    'fields=' + JSON.stringify(item.fields),
  ].join('\n')).join('\n\n')
  return [
    'BOUNDED EVIDENCE-FINDING REVIEW: inspect EACH checklist item below and return ONE strict JSON object, no prose or Markdown.',
    'OUTPUT SCHEMA: {"items":[{"id":"<exact checklist id>","result":"pass","quote":"<verbatim substring from that item>"} or {"id":"<exact checklist id>","result":"fail","path":"<exact JSON path in the bundle>","code":"<one closed code allowed for that id>","severity":"blocker","evidence":"<verbatim offending substring from the bundle>","reason":"<one concrete learner-harm sentence>","fix":"<one actionable field change>"}]}',
    'RULES: emit exactly one entry for every checklist id; pass requires a verbatim quote from that item, not a generic audit statement or all-pass stamp; fail requires an exact JSON path, a closed code allowed for that id, verbatim quoted evidence, reason and fix. Prioritize COMM_FUNCTION_MISMATCH (accepted questions vs situation/intent facts; duration "how long" vs distance "how far"), DISTRACTOR_DEFECT, GLOSS_CONTEXT_ERROR/GLOSS_CIRCULAR, STUDENT_INFO_DEFECT and TEACHING_VALUE_DEFECT.',
    'ANTI-FALSE-POSITIVE POLICY: do not flag valid paraphrases, spelling variants, optional fields or preferred wording without verbatim evidence; do not demand that a CONTROLLED_OUTPUT blank target appear in student-visible context, or that functional_realization slotTruth appear in situation.',
    'CHECKLIST (' + items.length + ' items):\n' + checklist,
    'BUNDLE:\n' + JSON.stringify(bundle, null, 1),
  ].join('\n\n')
}

function normalizedBundleText(bundle: unknown): string {
  return norm(JSON.stringify(bundle)).replace(/[“”"‘’]/g, "'").replace(/\\/g, '')
}
function normalizedQuote(quote: string): string {
  return norm(quote.trim().replace(/^["']+|["']+$/g, '')).replace(/[“”"‘’]/g, "'").replace(/\\/g, '')
}
function isVerbatimBundleQuote(quote: unknown, haystack: string): quote is string {
  if (typeof quote !== 'string') return false
  const normalized = normalizedQuote(quote)
  return normalized.length >= 6 && haystack.includes(normalized)
}
function collectBundlePaths(value: unknown, prefix: string, out: Set<string>, depth = 0): void {
  if (depth > 8 || out.size > 4000) return
  out.add(prefix)
  if (Array.isArray(value)) value.forEach((child, index) => collectBundlePaths(child, prefix + '[' + index + ']', out, depth + 1))
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) collectBundlePaths(child, prefix ? prefix + '.' + key : key, out, depth + 1)
  }
}

/** Bounded targeted evidence-finding review reusing the closed rubric normalization; returns blocker ModelReviewIssue[]. */
export async function reviewTargetedEvidenceWithClient(client: LlmClient, bundle: TargetedEvidenceBundle, options: TargetedEvidenceOptions = {}): Promise<ModelReviewIssue[]> {
  if (!client.reviewer) throw new Error('REVIEW_CLIENT_NOT_MARKED_INDEPENDENT')
  const maxIssues = options.maxIssues ?? 12
  const checklist = buildTargetedEvidenceChecklist(bundle, options.maxChecklistItems)
  const user = buildTargetedEvidenceUser(bundle, checklist)
  for (let attempt = 1; attempt <= 2; attempt++) {
  const hint = attempt === 2 ? '\n\nEVIDENCE SHAPE REPAIR: every quote and evidence must be an exact substring copied from the BUNDLE above; never use escaped JSON quotes or invented field names. Return the full items array.' : ''
  const raw = await client.complete({ system: TARGETED_EVIDENCE_SYSTEM, user: user + hint, maxTokens: options.maxTokens ?? 6000, temperature: 0 })
  try {
  options.onRawResponse?.(raw)
  if (!Array.isArray(raw.items)) throw new Error('TARGETED_EVIDENCE_INVALID: expected {items:[...]} with one verdict per checklist id')
  const items = raw.items as unknown[]
  if (items.length !== checklist.length || items.length > TARGETED_MAX_CHECKLIST_ITEMS + 4) throw new Error('TARGETED_EVIDENCE_INVALID: expected exactly ' + checklist.length + ' checklist verdicts, got ' + items.length)
  const haystack = normalizedBundleText(bundle)
  const exactPaths = new Set<string>()
  collectBundlePaths(bundle, '', exactPaths)
  const byId = new Map(checklist.map((item) => [item.id, item]))
  const seenIds = new Set<string>()
  const failEntries: Record<string, unknown>[] = []
  for (let index = 0; index < items.length; index++) {
    const item = asObject(items[index])
    const id = str(item.id)
    const check = byId.get(id)
    if (!check) throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].id is not a checklist id: ' + id)
    if (seenIds.has(id)) throw new Error('TARGETED_EVIDENCE_INVALID: duplicate checklist id: ' + id)
    seenIds.add(id)
    const result = item.result
    if (result === 'pass') {
      if (!isVerbatimBundleQuote(item.quote, haystack)) throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].quote must be a verbatim substring of the bundle')
      continue
    }
    if (result !== 'fail') throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].result must be pass or fail')
    const path = str(item.path)
    const code = str(item.code)
    if (!check.codes.includes(code as RubricCode)) throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].code is not allowed for ' + id + ': ' + code)
    if (!exactPaths.has(path)) throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].path is not an exact bundle path: ' + path)
    if (!isVerbatimBundleQuote(item.evidence, haystack)) throw new Error('TARGETED_EVIDENCE_INVALID: items[' + index + '].evidence must be a verbatim substring of the bundle')
    failEntries.push(item)
  }
  const modelFindings = normalizeRubricIssues({ issues: failEntries }, maxIssues)
  const deterministic = detectDeterministicRubricIssues(bundle)
  const seen = new Set(deterministic.map((f) => f.path + '|' + f.code))
  const merged = [...deterministic, ...modelFindings.filter((f) => !seen.has(f.path + '|' + f.code))].slice(0, maxIssues)
  return merged.map((f) => ({ path: f.path, code: f.code, blocker: true, reason: (f.reason + ' | Evidence: ' + f.evidence + ' | Fix: ' + f.fix).slice(0, 500) }))
  } catch (error) {
    if (attempt === 1 && String((error as Error)?.message ?? '').startsWith('TARGETED_EVIDENCE_INVALID')) continue
    throw error
  }
  }
  throw new Error('TARGETED_EVIDENCE_INVALID')
}
