import { describe, expect, it } from 'vitest'
import { REVIEW_CANONICAL_SYSTEM } from '../../../prepare/scene-v6/prompts'
import {
  BLOCKER_CODES, CANONICAL_QUALITY_RUBRIC_VERSION, NONBLOCKER_CODES, RUBRIC_CODES, RUBRIC_RULES,
  buildCanonicalReviewUser, detectDeterministicRubricIssues, normalizeRubricEntry, normalizeRubricIssues,
  reviewCanonicalDetailed, reviewCanonicalWithClient,
} from '../../../prepare/scene-v6/quality-rubric'
import type { LlmClient } from '../../../prepare/scene-v6/llm'

function reviewer(reply: Record<string, unknown>): { client: LlmClient; requests: { system: string; user: string; maxTokens?: number; temperature?: number }[] } {
  const requests: { system: string; user: string; maxTokens?: number; temperature?: number }[] = []
  return {
    requests,
    client: { model: 'glm-4-flash', reviewer: true, async complete(request) { requests.push(request); return reply } },
  }
}

/** Regression fixtures quote strings observed in .temp/canonical-atomic-batch drafts; no network calls. */
const SUB5_LIKE = {
  qaPairs: [
    {
      triggerText: 'Sure. First, walk two blocks north.',
      vocabulary: [
        { word: 'two blocks north', meaning: 'go forward past two streets, keeping the city grid to your left' },
        { word: 'red traffic light', meaning: 'a traffic signal with a red light that means stop' },
        { word: 'old red barn', meaning: 'a barn that is old and painted red, used as a sign to find your way' },
      ],
      followUps: [{ text: 'Yes—now look for the park on your right.' }],
    },
    { triggerText: 'Then turn left at the red traffic light.', followUps: [{ text: 'Close—actually, it’s a green light.' }] },
  ],
  questions: [
    { type: 'FREE_OUTPUT', content: { situation: 'A local resident gives you directions, but you find them hard to follow.', intent: 'Tell the resident that the directions were unclear.', requiredSlots: ['chunk'], slotTruth: { chunk: 'unclear' }, acceptedResponses: ['Sorry, that was unclear—can you say it in simpler words?'] } },
    { type: 'CONTROLLED_OUTPUT', content: { situation: 'A local resident explains directions to you, but you still find the words too difficult.', intent: 'Ask the resident to explain the directions using simpler words.', requiredSlots: ['vocab_chunk'], slotTruth: { vocab_chunk: 'words' }, acceptedResponses: ['Could you explain it in simpler words?'], hint: 'Choose the most natural phrase.', scaffold: { template: 'Can you explain it in easier {vocab_chunk}?', slots: [{ name: 'vocab_chunk', candidates: ['simpler', 'easier', 'words'] }] } } },
    { type: 'FREE_OUTPUT', content: { situation: 'They say: Then turn left at the red traffic light.', speakerText: 'Then turn left at the red traffic light.', slotTruth: { landmark: 'red traffic light' }, acceptedResponses: ['So I go left where the traffic light is red.'] } },
  ],
}

const SUB2_LIKE = {
  qaPairs: [{ triggerText: 'So the bus goes to Central Station, then I walk to the museum?', vocabulary: [{ word: 'walk to the museum', meaning: 'go on foot from one place to the museum' }], followUps: [] }],
  questions: [
    { type: 'FREE_OUTPUT', content: { situation: 'You just heard that the bus goes to Central Station. Now confirm the next part of the route.', intent: 'Say the full route using walk to the museum.', requiredSlots: ['route_summary'], slotTruth: { route_summary: 'walk to the museum' }, acceptedResponses: ['So the bus goes to Central Station, and then I walk to the museum.'] } },
    { type: 'CONTROLLED_OUTPUT', content: { situation: 'You arrive at Central Station by bus. You want to ask how far you must walk to get to the museum.', intent: 'Ask how far the museum is from the station on foot.', requiredSlots: ['vocab_chunk'], slotTruth: { vocab_chunk: 'from the station' }, acceptedResponses: ['How far is it on foot from Central Station to the museum?'], hint: 'Choose the natural phrase.', scaffold: { template: 'How long does it take to walk {vocab_chunk} to the museum?', slots: [{ name: 'vocab_chunk', candidates: ['the airport', 'central station', 'from the station'] }] } } },
    { type: 'FREE_OUTPUT', content: { situation: 'You hear: The bus goes straight to Central Station. From there, walk two blocks.', speakerText: 'The bus goes straight to Central Station. From there, walk two blocks.', slotTruth: { route_confirmation: 'goes straight' }, acceptedResponses: [
      'So the bus goes straight to Central Station, then I walk two blocks to the museum.',
      'I take the bus goes straight to Central Station, and after that walk two blocks.',
      'I take the bus that goes straight to Central Station, and after that walk two blocks.',
    ] } },
  ],
}

const SUB3_LIKE = {
  qaPairs: [],
  questions: [{ type: 'CONTROLLED_OUTPUT', content: { situation: 'You are approaching a turn and want to ask whether there is a park or a café near that turning point.', intent: 'Ask if a park or café exists near the place where you turn.', requiredSlots: ['vocab_chunk'], slotTruth: { vocab_chunk: 'turning point' }, acceptedResponses: ['Is there a park or café close to where I turn at the turning point?', 'Yes, is there a park or café close to where I turn at the turning point?'], hint: 'Pick the word for the turn.', scaffold: { template: 'Could you tell me if there’s a café near the {vocab_chunk}?', slots: [{ name: 'vocab_chunk', candidates: ['junction', 'turning point', 'crossroad'] }] } } }],
}

describe('canonical review prompt contract', () => {
  it('publishes the closed rubric enum, C1-C9 checks, language policy and anti-false-positive rules', () => {
    for (const code of RUBRIC_CODES) expect(REVIEW_CANONICAL_SYSTEM, code).toContain(code)
    for (let i = 1; i <= 9; i++) expect(REVIEW_CANONICAL_SYSTEM).toContain('C' + i + ' ')
    expect(REVIEW_CANONICAL_SYSTEM).toContain(CANONICAL_QUALITY_RUBRIC_VERSION)
    expect(REVIEW_CANONICAL_SYSTEM).toContain('Never ask for translations')
    expect(REVIEW_CANONICAL_SYSTEM).toContain('ANTI-FALSE-POSITIVE POLICY')
    expect(REVIEW_CANONICAL_SYSTEM).toContain('verbatim substring')
    expect(RUBRIC_RULES.map((rule) => rule.code)).toEqual([...RUBRIC_CODES])
    expect(BLOCKER_CODES.every((code) => RUBRIC_RULES.find((rule) => rule.code === code)?.severity === 'blocker')).toBe(true)
    expect(NONBLOCKER_CODES.every((code) => RUBRIC_RULES.find((rule) => rule.code === code)?.severity === 'minor')).toBe(true)
  })
  it('serializes a review-specific user message that keeps the bundle intact', () => {
    const user = buildCanonicalReviewUser(SUB5_LIKE)
    expect(user).toContain('C1-C9')
    expect(user).toContain('Can you explain it in easier {vocab_chunk}?')
  })
})

describe('rubric normalization and wire compatibility', () => {
  const valid = { path: 'questions[1].content.scaffold.slots[0].candidates[0]', code: 'SLOT_GRAMMAR_BREAK', severity: 'blocker', evidence: 'Can you explain it in easier simpler?', reason: 'Doubled comparative adjective.', fix: 'Replace the candidate with a noun.' }
  it('accepts a complete rubric issue and composes actionable legacy reason', () => {
    const normalized = normalizeRubricEntry(valid, 0)
    expect(normalized.reasonWire).toContain('Doubled comparative adjective.')
    expect(normalized.reasonWire).toContain('Evidence: Can you explain it in easier simpler?')
    expect(normalized.reasonWire).toContain('Fix: Replace the candidate with a noun.')
    expect(normalizeRubricIssues({ issues: [valid] })).toHaveLength(1)
  })
  it('rejects unknown codes, missing evidence/fix, non-bundle paths, wrong severity and oversized output', () => {
    expect(() => normalizeRubricEntry({ ...valid, code: 'VIBE_CHECK' }, 0)).toThrow(/closed rubric enum/)
    expect(() => normalizeRubricEntry({ ...valid, evidence: '   ' }, 0)).toThrow(/evidence/)
    expect(() => normalizeRubricEntry({ ...valid, fix: undefined }, 0)).toThrow(/fix/)
    expect(() => normalizeRubricEntry({ ...valid, path: 'foo.bar' }, 0)).toThrow(/must point into the supplied bundle/)
    expect(() => normalizeRubricEntry({ ...valid, severity: 'minor' }, 0)).toThrow(/severity for SLOT_GRAMMAR_BREAK/)
    expect(() => normalizeRubricEntry({ ...valid, code: 'MINOR_STYLE', severity: 'blocker' }, 0)).toThrow(/severity for MINOR_STYLE/)
    expect(() => normalizeRubricIssues({ issues: Array(13).fill(valid) })).toThrow(/too many issues/)
  })
  it('rejects a non-independent client before any model call', async () => {
    const nonIndependent: LlmClient = { model: 'glm-4-flash', reviewer: false, async complete() { return { issues: [] } } }
    await expect(reviewCanonicalWithClient(nonIndependent, SUB5_LIKE)).rejects.toThrow('REVIEW_CLIENT_NOT_MARKED_INDEPENDENT')
  })
})

describe('deterministic regression guards on observed defect patterns', () => {
  it('catches template substitution grammar breakdown with exact substituted sentences', () => {
    const findings = detectDeterministicRubricIssues(SUB5_LIKE)
    const grammar = findings.filter((f) => f.code === 'SLOT_GRAMMAR_BREAK')
    expect(grammar.map((f) => f.path)).toEqual([
      'questions[1].content.scaffold.slots[0].candidates[0]',
      'questions[1].content.scaffold.slots[0].candidates[1]',
    ])
    expect(grammar[0].evidence).toContain('Can you explain it in easier simpler?')
    expect(grammar[1].evidence).toContain('Can you explain it in easier easier?')
  })
  it('catches contextual gloss category error and circular gloss, without flagging a descriptive gloss', () => {
    const findings = detectDeterministicRubricIssues(SUB5_LIKE)
    expect(findings.find((f) => f.path === 'qaPairs[0].vocabulary[0].meaning')?.code).toBe('GLOSS_CONTEXT_ERROR')
    expect(findings.find((f) => f.path === 'qaPairs[0].vocabulary[1].meaning')?.code).toBe('GLOSS_CIRCULAR')
    expect(findings.some((f) => f.evidence.includes('old red barn'))).toBe(false)
  })
  it('catches distance/duration intent mismatch, ungrammatical accepted response and landmark contradiction', () => {
    const sub2 = detectDeterministicRubricIssues(SUB2_LIKE)
    expect(sub2.find((f) => f.path === 'questions[1].content.scaffold.template')?.code).toBe('COMM_FUNCTION_MISMATCH')
    expect(sub2.find((f) => f.path === 'questions[2].content.acceptedResponses[1]')?.code).toBe('RESPONSE_GRAMMAR')
    expect(sub2.some((f) => f.evidence.includes('I take the bus that goes straight'))).toBe(false)
    expect(detectDeterministicRubricIssues(SUB5_LIKE).find((f) => f.path === 'qaPairs[1].followUps[0].text')?.code).toBe('CONTEXT_CONTRADICTION')
  })
  it('catches incoherent yes+question answers and vague meta slot labels while avoiding clean paraphrases', () => {
    const sub3 = detectDeterministicRubricIssues(SUB3_LIKE)
    expect(sub3.find((f) => f.path === 'questions[0].content.acceptedResponses[1]')?.code).toBe('RESPONSE_GRAMMAR')
    expect(sub3).toHaveLength(1)
    expect(detectDeterministicRubricIssues(SUB5_LIKE).find((f) => f.path === 'questions[0].content.requiredSlots[0]')?.code).toBe('TEACHING_VALUE_DEFECT')
    expect(detectDeterministicRubricIssues(SUB5_LIKE).some((f) => f.evidence.includes('So I go left where the traffic light is red.'))).toBe(false)
  })
})


describe('lead review regressions: scope C5 and comparative precision', () => {
  it('does not demand a controlled blank target be printed in its context', () => {
    const controlled = { qaPairs: [], questions: [{ type: 'CONTROLLED_OUTPUT', content: { situation: 'You are choosing a seat for a train trip with a view outside.', intent: 'Ask for the seat beside the window.', requiredSlots: ['seat_type'], slotTruth: { seat_type: 'window seat' }, hint: 'Choose the kind of seat you prefer.', acceptedResponses: ['Could I have a window seat, please?'], scaffold: { template: 'Could I have a {seat_type}, please?', slots: [{ name: 'seat_type', candidates: ['window seat', 'aisle seat', 'middle seat'] }] } } }] }
    expect(detectDeterministicRubricIssues(controlled).filter((f) => f.code === 'STUDENT_INFO_DEFECT')).toEqual([])
  })
  it('still rejects a free-output truth only available in hidden alternatives or nowhere shown', () => {
    const free = { qaPairs: [{ triggerText: 'Please pay at the counter.', alternatives: [{ text: 'Can I pay by card?', level: 'basic' }] }], questions: [{ type: 'FREE_OUTPUT', content: { situation: 'The clerk asks how you would like to pay for your ticket.', intent: 'Tell the clerk you want to use your bank card.', requiredSlots: ['payment_method'], slotTruth: { payment_method: 'by card' }, acceptedResponses: ['Can I pay by card?'], hint: 'Say how you want to pay.' } }] }
    const findings = detectDeterministicRubricIssues(free).filter((f) => f.code === 'STUDENT_INFO_DEFECT')
    expect(findings.map((f) => f.path)).toEqual(['questions[0].content.slotTruth.payment_method'])
  })
  it('accepts grammatical more + manner adverb while rejecting genuine double comparatives', () => {
    const candidates = ['more slowly', 'more carefully', 'more clearly', 'more simpler', 'easier simpler']
    const data = { qaPairs: [], questions: [{ type: 'CONTROLLED_OUTPUT', content: { situation: 'You did not catch the directions and want the clerk to repeat them.', intent: 'Ask for a clearer, slower explanation.', requiredSlots: ['vocab_chunk'], slotTruth: { vocab_chunk: 'more slowly' }, hint: 'Choose the words that fit the blank.', acceptedResponses: ['Could you explain that more slowly?'], scaffold: { template: 'Could you explain that {vocab_chunk}?', slots: [{ name: 'vocab_chunk', candidates }] } } }] }
    const grammar = detectDeterministicRubricIssues(data).filter((f) => f.code === 'SLOT_GRAMMAR_BREAK')
    expect(grammar.map((f) => f.path)).toEqual(['questions[0].content.scaffold.slots[0].candidates[3]', 'questions[0].content.scaffold.slots[0].candidates[4]'])
    expect(grammar.map((f) => f.evidence).join(' | ')).toContain('Could you explain that more simpler?')
    expect(grammar.map((f) => f.evidence).join(' | ')).toContain('Could you explain that easier simpler?')
  })
})
describe('hybrid canonical review adapter', () => {
  it('still blocks confirmed defects when a weak reviewer rubber-stamps with empty issues', async () => {
    const { client, requests } = reviewer({ rubricVersion: CANONICAL_QUALITY_RUBRIC_VERSION, audit: [], issues: [] })
    const result = await reviewCanonicalDetailed(client, SUB5_LIKE)
    expect(requests).toHaveLength(1)
    expect(requests[0].system).toBe(REVIEW_CANONICAL_SYSTEM)
    expect(requests[0].temperature).toBe(0)
    expect(requests[0].maxTokens).toBe(3600)
    expect(result.findings.map((f) => f.code)).toContain('SLOT_GRAMMAR_BREAK')
    expect(result.findings.map((f) => f.code)).toContain('GLOSS_CONTEXT_ERROR')
    expect(result.issues.every((i) => i.blocker)).toBe(true)
    expect(result.issues[0].reason).toContain('Evidence:')
  })
  it('merges genuine reviewer findings without duplicating deterministic findings', async () => {
    const { client } = reviewer({ issues: [
      { path: 'questions[1].content.scaffold.slots[0].candidates[0]', code: 'SLOT_GRAMMAR_BREAK', severity: 'blocker', evidence: 'Can you explain it in easier simpler?', reason: 'Doubled modifier.', fix: 'Use a noun.' },
      { path: 'qaPairs[0].followUps[0].text', code: 'FOLLOWUP_OFF_TARGET', severity: 'blocker', evidence: 'Which part is confusing?', reason: 'Off-topic branch.', fix: 'Reply to the trigger.' },
      { path: 'qaPairs[0].usageNote', code: 'MINOR_STYLE', severity: 'minor', evidence: 'Using First signals...', reason: 'Optional polish.', fix: 'Shorten.' },
    ] })
    const result = await reviewCanonicalDetailed(client, SUB5_LIKE, { includeMinor: true })
    expect(result.findings.filter((f) => f.code === 'SLOT_GRAMMAR_BREAK').map((f) => f.path)).toEqual(['questions[1].content.scaffold.slots[0].candidates[0]', 'questions[1].content.scaffold.slots[0].candidates[1]'])
    expect(result.findings.map((f) => f.code)).toContain('FOLLOWUP_OFF_TARGET')
    expect(result.issues.some((i) => !i.blocker)).toBe(true)
    const blockersOnly = await reviewCanonicalWithClient(client, SUB5_LIKE)
    expect(blockersOnly.every((i) => i.blocker)).toBe(true)
  })
  it('returns an empty issue list on a clean bundle with no false positives', async () => {
    const clean = { qaPairs: [{ triggerText: 'Could you say that in simpler words?', vocabulary: [{ word: 'window seat', meaning: 'a seat beside the window' }], followUps: [{ text: 'Of course. Let me try again.' }] }], questions: [{ type: 'CONTROLLED_OUTPUT', content: { situation: 'You want a seat beside the window on the train.', intent: 'Ask for a seat beside the window.', requiredSlots: ['seat_type'], slotTruth: { seat_type: 'window seat' }, acceptedResponses: ['Could I have a window seat, please?'], hint: 'Name the kind of seat you prefer.', scaffold: { template: 'Could I have a {seat_type}, please?', slots: [{ name: 'seat_type', candidates: ['window seat', 'aisle seat', 'front seat'] }] } } }] }
    const { client } = reviewer({ issues: [] })
    const result = await reviewCanonicalDetailed(client, clean)
    expect(result.findings).toEqual([])
    expect(result.issues).toEqual([])
  })
})
