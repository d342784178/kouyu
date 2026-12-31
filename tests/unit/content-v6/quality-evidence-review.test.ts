import { describe, expect, it } from 'vitest'
import {
  BLOCKER_CODES, RUBRIC_CODES, TARGETED_EVIDENCE_SYSTEM,
  buildCanonicalReviewUser, buildTargetedEvidenceChecklist, buildTargetedEvidenceUser,
  detectDeterministicRubricIssues, reviewCanonicalWithClient, reviewTargetedEvidenceWithClient,
  type TargetedEvidenceBundle,
} from '../../../prepare/scene-v6/quality-rubric'
import type { LlmClient } from '../../../prepare/scene-v6/llm'

function scriptedClient(reply: Record<string, unknown>): { client: LlmClient; requests: { system: string; user: string; maxTokens?: number; temperature?: number }[] } {
  const requests: { system: string; user: string; maxTokens?: number; temperature?: number }[] = []
  return {
    requests,
    client: { model: 'glm-4-flash', reviewer: true, async complete(request) { requests.push(request); return reply } },
  }
}

const CLEAN_BUNDLE: TargetedEvidenceBundle = {
  subSceneContext: { subSceneName: 'Asking for directions' },
  qaPairs: [{
    triggerText: 'Could you say that in simpler words?',
    learningGoal: 'Ask for simpler directions',
    alternatives: [{ text: 'Could you repeat that more slowly?', level: 'basic' }],
    vocabulary: [{ word: 'window seat', meaning: 'a seat beside the window' }],
    followUps: [{ text: 'Of course. Let me try again.' }],
  }],
  questions: [{
    type: 'CONTROLLED_OUTPUT',
    content: {
      situation: 'You want a seat beside the window on the train.',
      intent: 'Ask for a seat beside the window.',
      requiredSlots: ['seat_type'],
      slotTruth: { seat_type: 'window seat' },
      acceptedResponses: ['Could I have a window seat, please?'],
      hint: 'Name the kind of seat you prefer.',
      scaffold: { template: 'Could I have a {seat_type}, please?', slots: [{ name: 'seat_type', candidates: ['window seat', 'aisle seat', 'front seat'] }] },
    },
  }],
}

const DEFECTIVE_BUNDLE: TargetedEvidenceBundle = {
  subSceneContext: { subSceneName: 'Following directions' },
  qaPairs: [{
    triggerText: 'Walk two blocks north, then turn left at the red traffic light.',
    learningGoal: 'Confirm a walking route',
    alternatives: [{ text: 'So I walk two blocks north and turn left?', level: 'basic' }],
    vocabulary: [
      { word: '150 metres', meaning: 'a distance of one hundred and fifty metres' },
      { word: 'on the left', meaning: 'the side opposite your right hand when you face forward' },
    ],
    followUps: [{ text: 'Yes, about two minutes on foot.' }, { text: 'It’s roughly two minutes, depending on your pace.' }],
  }],
  questions: [{
    type: 'FREE_OUTPUT',
    content: {
      situation: 'You hear: Walk two blocks north, then turn left at the red traffic light. The museum is 150 metres from that corner.',
      speakerText: 'Walk two blocks north, then turn left at the red traffic light.',
      intent: 'Confirm the walking route and ask how far it is to the museum.',
      requiredSlots: ['route', 'distance'],
      slotTruth: { route: 'two blocks north', distance: '150 metres' },
      acceptedResponses: ['So I walk two blocks north and turn left — how long does that take?'],
      hint: 'Repeat the route and ask about the distance.',
    },
  }],
}

function passItem(id: string, quote: string) { return { id, result: 'pass', quote } }
function failItem(id: string, path: string, code: string, evidence: string, reason: string) {
  return { id, result: 'fail', path, code, severity: 'blocker', evidence, reason, fix: 'Rewrite the quoted field to match the intended speech act.' }
}

describe('targeted evidence checklist and prompt contract', () => {
  it('builds one bounded checklist item per QA and visible question with closed codes and exact paths', () => {
    const items = buildTargetedEvidenceChecklist(DEFECTIVE_BUNDLE)
    expect(items.map((item) => item.id)).toEqual(['qaPairs[0]', 'questions[0]'])
    expect(items.map((item) => item.path)).toEqual(['qaPairs[0]', 'questions[0]'])
    for (const item of items) {
      expect(item.codes.every((code) => RUBRIC_CODES.includes(code) && BLOCKER_CODES.includes(code))).toBe(true)
      expect(item.fields).toBeTruthy()
    }
    expect(items[0].codes).toEqual(expect.arrayContaining(['COMM_FUNCTION_MISMATCH', 'DISTRACTOR_DEFECT', 'GLOSS_CONTEXT_ERROR', 'GLOSS_CIRCULAR', 'STUDENT_INFO_DEFECT', 'TEACHING_VALUE_DEFECT']))
    expect(items[1].codes).toEqual(expect.arrayContaining(['COMM_FUNCTION_MISMATCH', 'DISTRACTOR_DEFECT', 'STUDENT_INFO_DEFECT', 'TEACHING_VALUE_DEFECT']))
    expect(buildTargetedEvidenceChecklist(DEFECTIVE_BUNDLE, 1).map((item) => item.id)).toEqual(['qaPairs[0]'])
  })
  it('requires per-item verbatim evidence and states the priority defect codes', () => {
    expect(TARGETED_EVIDENCE_SYSTEM).toContain('Never ask for translations')
    expect(TARGETED_EVIDENCE_SYSTEM).toContain('ANTI-FALSE-POSITIVE POLICY')
    expect(TARGETED_EVIDENCE_SYSTEM).toContain('Generic audit statements')
    expect(TARGETED_EVIDENCE_SYSTEM).toContain('verbatim substring')
    for (const code of RUBRIC_CODES) expect(TARGETED_EVIDENCE_SYSTEM).toContain(code)
    const user = buildTargetedEvidenceUser(DEFECTIVE_BUNDLE)
    expect(user).toContain('id=qaPairs[0]')
    expect(user).toContain('id=questions[0]')
    expect(user).toContain('COMM_FUNCTION_MISMATCH')
    expect(user).toContain('DISTRACTOR_DEFECT')
    expect(user).toContain('GLOSS_CONTEXT_ERROR/GLOSS_CIRCULAR')
    expect(user).toContain('STUDENT_INFO_DEFECT')
    expect(user).toContain('TEACHING_VALUE_DEFECT')
    expect(user).toContain('duration "how long" vs distance "how far"')
    expect(user).toContain('exact JSON path')
    expect(user).toContain('verbatim quote')
    expect(user).toContain('So I walk two blocks north and turn left — how long does that take?')
  })
})

describe('targeted evidence review with scripted independent client', () => {
  it('accepts structured targeted findings and merges deterministic blockers without duplicates', async () => {
    const { client, requests } = scriptedClient({ items: [
      passItem('qaPairs[0]', 'the side opposite your right hand when you face forward'),
      failItem('questions[0]', 'questions[0].content.acceptedResponses[0]', 'COMM_FUNCTION_MISMATCH',
        'So I walk two blocks north and turn left — how long does that take?',
        'The situation asks for distance, but the accepted response asks a duration question.'),
    ] })
    const issues = await reviewTargetedEvidenceWithClient(client, DEFECTIVE_BUNDLE)
    expect(requests).toHaveLength(1)
    expect(requests[0].system).toBe(TARGETED_EVIDENCE_SYSTEM)
    expect(requests[0].temperature).toBe(0)
    expect(requests[0].maxTokens).toBe(6000)
    expect(issues.map((issue) => issue.code)).toEqual(['GLOSS_CIRCULAR', 'COMM_FUNCTION_MISMATCH'])
    expect(issues[0].path).toBe('qaPairs[0].vocabulary[0].meaning')
    expect(issues[1].path).toBe('questions[0].content.acceptedResponses[0]')
    expect(issues.every((issue) => issue.blocker)).toBe(true)
    expect(issues[1].reason).toContain('Evidence: So I walk two blocks north and turn left')
    expect(issues[1].reason).toContain('Fix:')
  })
  it('returns no issues on a clean bundle when the reviewer quotes each checked item', async () => {
    const { client } = scriptedClient({ items: [
      passItem('qaPairs[0]', 'a seat beside the window'),
      passItem('questions[0]', 'Could I have a window seat, please?'),
    ] })
    expect(await reviewTargetedEvidenceWithClient(client, CLEAN_BUNDLE)).toEqual([])
  })
  it('rejects generic holistic stamps, missing quotes, non-verbatim evidence and out-of-scope codes', async () => {
    const auditOnly = { rubricVersion: 'canonical-quality-rubric-v2', audit: [{ check: 'C1', result: 'pass', quote: 'all sentences are grammatical' }], issues: [] }
    await expect(reviewTargetedEvidenceWithClient(scriptedClient(auditOnly).client, CLEAN_BUNDLE)).rejects.toThrow(/TARGETED_EVIDENCE_INVALID/)
    const allPassNoQuote = { items: [passItem('qaPairs[0]', 'a seat beside the window'), { id: 'questions[0]', result: 'pass' }] }
    await expect(reviewTargetedEvidenceWithClient(scriptedClient(allPassNoQuote).client, CLEAN_BUNDLE)).rejects.toThrow(/quote must be a verbatim substring/)
    const genericEvidence = { items: [
      passItem('qaPairs[0]', 'a seat beside the window'),
      failItem('questions[0]', 'questions[0].content.acceptedResponses[0]', 'COMM_FUNCTION_MISMATCH', 'all sentences are grammatical', 'Generic stamp.'),
    ] }
    await expect(reviewTargetedEvidenceWithClient(scriptedClient(genericEvidence).client, CLEAN_BUNDLE)).rejects.toThrow(/evidence must be a verbatim substring/)
    const inventedPath = { items: [
      passItem('qaPairs[0]', 'a seat beside the window'),
      failItem('questions[0]', 'questions[0].content.template', 'COMM_FUNCTION_MISMATCH', 'Could I have a window seat, please?', 'Wrong path.'),
    ] }
    await expect(reviewTargetedEvidenceWithClient(scriptedClient(inventedPath).client, CLEAN_BUNDLE)).rejects.toThrow(/not an exact bundle path/)
    const disallowedCode = { items: [
      passItem('qaPairs[0]', 'a seat beside the window'),
      failItem('questions[0]', 'questions[0].content.acceptedResponses[0]', 'GLOSS_CIRCULAR', 'Could I have a window seat, please?', 'Wrong code.'),
    ] }
    await expect(reviewTargetedEvidenceWithClient(scriptedClient(disallowedCode).client, CLEAN_BUNDLE)).rejects.toThrow(/not allowed for questions\[0\]/)
    const nonIndependent: LlmClient = { model: 'glm-4-flash', reviewer: false, async complete() { return { items: [] } } }
    await expect(reviewTargetedEvidenceWithClient(nonIndependent, CLEAN_BUNDLE)).rejects.toThrow('REVIEW_CLIENT_NOT_MARKED_INDEPENDENT')
  })
})

describe('conservative deterministic guards', () => {
  it('flags glosses that only restate headword content words plus function words, including spelled-out numbers', () => {
    const bundle: TargetedEvidenceBundle = { qaPairs: [{ vocabulary: [
      { word: '150 metres', meaning: 'a distance of one hundred and fifty metres' },
      { word: 'two blocks north', meaning: 'two blocks to the north' },
    ] }], questions: [] }
    const findings = detectDeterministicRubricIssues(bundle)
    expect(findings.map((finding) => [finding.path, finding.code])).toEqual([
      ['qaPairs[0].vocabulary[0].meaning', 'GLOSS_CIRCULAR'],
      ['qaPairs[0].vocabulary[1].meaning', 'GLOSS_CIRCULAR'],
    ])
  })
  it('does not flag paraphrases with new content words or direction/definition glosses', () => {
    const bundle: TargetedEvidenceBundle = { qaPairs: [{ vocabulary: [
      { word: 'a long walk', meaning: 'a walk that takes a long time' },
      { word: 'window seat', meaning: 'a seat beside the window' },
      { word: 'on the left', meaning: 'the side opposite your right hand when you face forward' },
      { word: 'old red barn', meaning: 'a barn that is old and painted red, used as a sign to find your way' },
    ] }], questions: [] }
    expect(detectDeterministicRubricIssues(bundle)).toEqual([])
  })
  it('flags near-duplicate followUps by normalized content-word overlap while keeping distinct branches', () => {
    const duplicate: TargetedEvidenceBundle = { qaPairs: [{ followUps: [
      { text: 'Yes, about two minutes on foot.' },
      { text: 'Yes, about two minutes on foot today.' },
    ] }], questions: [] }
    expect(detectDeterministicRubricIssues(duplicate).map((f) => [f.path, f.code])).toEqual([
      ['qaPairs[0].followUps[1].text', 'FOLLOWUP_OFF_TARGET'],
    ])
    expect(detectDeterministicRubricIssues(DEFECTIVE_BUNDLE).filter((f) => f.code === 'FOLLOWUP_OFF_TARGET')).toEqual([])
  })
})

describe('backward compatibility of existing public API', () => {
  it('keeps the holistic review wire contract unchanged', async () => {
    const { client } = scriptedClient({ issues: [{ path: 'questions[0].content.acceptedResponses[0]', code: 'COMM_FUNCTION_MISMATCH', severity: 'blocker', evidence: 'Could I have a window seat, please?', reason: 'Wrong function.', fix: 'Ask for the seat.' }] })
    const issues = await reviewCanonicalWithClient(client, CLEAN_BUNDLE)
    expect(issues.map((issue) => issue.code)).toEqual(['COMM_FUNCTION_MISMATCH'])
    expect(issues.every((issue) => issue.blocker)).toBe(true)
    expect(buildCanonicalReviewUser(CLEAN_BUNDLE)).toContain('C1-C9')
  })
})

describe('speaker-ownership deterministic guard', () => {
  it('flags a user_asks situation that quotes the learner own trigger as something heard from the counterpart', () => {
    const trigger = 'So I turn left at the post office, right?'
    const bundle = {
      qaPairs: [{ id: 's_qa_1', dialogueMode: 'user_asks', triggerText: trigger, followUps: [], vocabulary: [], alternatives: [] }],
      questions: [{ id: 's_CONTROLLED_OUTPUT_1', type: 'CONTROLLED_OUTPUT', qaId: 's_qa_1', content: {
        situation: "You just heard a route suggestion: '" + trigger + "' Check if it is correct.",
        intent: 'Confirm the turn.', hint: 'Choose the right direction.', requiredSlots: ['direction_phrase'],
        slotTruth: { direction_phrase: 'turn left' }, acceptedResponses: ['So I turn left at the post office, right?'],
        scaffold: { template: 'So I {direction_phrase} at the post office, right?', slots: [{ name: 'direction_phrase', candidates: ['turn left', 'turn right', 'go straight'] }] },
      } }],
    }
    const findings = detectDeterministicRubricIssues(bundle)
    expect(findings.some((f) => f.path === 'questions[0].content.situation' && f.code === 'CONTEXT_CONTRADICTION')).toBe(true)
    const clean = structuredClone(bundle)
    clean.questions[0].content.situation = 'You heard directions to turn left at the post office and want to check your understanding.'
    expect(detectDeterministicRubricIssues(clean).filter((f) => f.code === 'CONTEXT_CONTRADICTION')).toEqual([])
    const responded = structuredClone(bundle)
    responded.qaPairs[0].dialogueMode = 'user_responds'
    expect(detectDeterministicRubricIssues(responded).filter((f) => f.code === 'CONTEXT_CONTRADICTION')).toEqual([])
  })
})

describe('typed situationSource role contract', () => {
  it('uses the declared role tag instead of keyword guessing', () => {
    const trigger = 'So I turn left at the post office, right?'
    const base = {
      qaPairs: [{ id: 's_qa_1', dialogueMode: 'user_asks', triggerText: trigger, followUps: [], vocabulary: [], alternatives: [] }],
      questions: [{ id: 's_CONTROLLED_OUTPUT_1', type: 'CONTROLLED_OUTPUT', qaId: 's_qa_1', content: {
        situation: 'Context: ' + trigger + ' You confirm the turn.', intent: 'Confirm the turn.', hint: 'Choose the right direction.', requiredSlots: ['direction_phrase'],
        slotTruth: { direction_phrase: 'turn left' }, acceptedResponses: ['So I turn left at the post office, right?'],
        scaffold: { template: 'So I {direction_phrase} at the post office, right?', slots: [{ name: 'direction_phrase', candidates: ['turn left', 'turn right', 'go straight'] }] },
      } }],
    }
    const flagged = { ...base, subSceneContext: { roleContracts: [{ situationSource: 'counterpart', qaIndex: 1 }] } }
    expect(detectDeterministicRubricIssues(flagged).some((f) => f.path === 'questions[0].content.situation' && f.code === 'CONTEXT_CONTRADICTION')).toBe(true)
    const clean = { ...base, subSceneContext: { roleContracts: [{ situationSource: 'learner_goal', qaIndex: 1 }] } }
    expect(detectDeterministicRubricIssues(clean).filter((f) => f.code === 'CONTEXT_CONTRADICTION')).toEqual([])
  })
})

describe('evidence-shape repair retry', () => {
  it('retries once when the reviewer invents an escaped evidence quote instead of aborting the run', async () => {
    const bundle: TargetedEvidenceBundle = { qaPairs: [{ id: 's_qa_1', dialogueMode: 'user_asks', triggerText: 'How far is the station?', learningGoal: 'Ask distance.', alternatives: [], vocabulary: [], followUps: [] }], questions: [] }
    const checklist = buildTargetedEvidenceChecklist(bundle)
    const bad = { items: checklist.map((c) => ({ id: c.id, result: 'pass', quote: '"\\"invented\\""' })) }
    const good = { items: checklist.map((c) => ({ id: c.id, result: 'pass', quote: 'How far is the station?' })) }
    let index = 0; const requests: { user: string }[] = []
    const client: LlmClient = { model: 'editor', reviewer: true, async complete(req) { requests.push(req); return (index++ === 0 ? bad : good) as Record<string, unknown> } }
    const issues = await reviewTargetedEvidenceWithClient(client, bundle)
    expect(issues).toEqual([])
    expect(requests).toHaveLength(2)
    expect(requests[1].user).toContain('EVIDENCE SHAPE REPAIR')
  })
})
