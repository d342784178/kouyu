import { describe, expect, it } from 'vitest'
import { buildDialoguePlanUser, buildPlanContextForStage, DIALOGUE_PLAN_SYSTEM, validateDialoguePlan, qaPlanConformanceErrors, finalPlanConformanceErrors, checkPlanConsistency, dropExchangeFromPlan, factsVisibleIn, answerMatchesFactType } from '../../../prepare/scene-v6/dialogue-plan'
import { validateResourceProposal, validateQaProposal } from '../../../prepare/scene-v6/validate'
import { mergeResources, materializeQaPairs, materializePractice, assertMaterializedBundle } from '../../../prepare/scene-v6/validate'
import { buildAtomicPracticeSystem, buildAtomicPracticeUser } from '../../../prepare/scene-v6/practice'
import { HOTEL_CONTEXT, QA_PROPOSAL, RESOURCE_PROPOSAL } from './fixtures'
import { detectDeterministicRubricIssues } from '../../../prepare/scene-v6/quality-rubric'

const RAW_PLAN = {
  sceneFacts: ['the station', 'ten minutes', 'turn left at the post office'],
  exchanges: [
    { qaIndex: 1, dialogueMode: 'user_asks', goal: 'ask_fact', factType: 'distance', visibleFacts: ['to the station'], branchOutcomes: ['short distance answer', 'long distance answer'], learningFocus: 'Ask how far the station is.' },
    { qaIndex: 2, dialogueMode: 'user_asks', goal: 'confirm_detail', visibleFacts: ['turn left at the post office'], branchOutcomes: ['route confirmed', 'turn direction corrected'], learningFocus: 'Check a heard direction.' },
    { qaIndex: 3, dialogueMode: 'user_responds', goal: 'acknowledge_or_decide', visibleFacts: ['the walk takes ten minutes'], branchOutcomes: ['thanks and accepts time', 'asks about pace'], learningFocus: 'Acknowledge walking time.' },
  ],
}
const qa = [
  { dialogueMode: 'user_asks', triggerText: 'How far is it to the station?', scenarioHint: 'You are asking about the station.', followUps: [{ text: 'About two hundred metres from here.' }] },
  { dialogueMode: 'user_asks', triggerText: 'So I turn left at the post office — is that right?', scenarioHint: 'You are checking a direction.', followUps: [{ text: 'Yes, that is right.' }] },
  { dialogueMode: 'user_responds', triggerText: 'It takes about ten minutes to walk there.', scenarioHint: 'Your host gives you the walk time.', followUps: [{ text: 'Okay, ten minutes. Thanks.' }] },
]

describe('plan-first dialogue authoring', () => {
  it('requires a closed communicative goal and separates distance from duration during planning', () => {
    const ok = validateDialoguePlan(RAW_PLAN); expect(ok.errors).toEqual([]); expect(ok.plan?.exchanges[0].factType).toBe('distance')
    const mixed = structuredClone(RAW_PLAN) as any; mixed.exchanges[0].goal = 'acknowledge_or_decide'
    expect(validateDialoguePlan(mixed).errors.join(' ')).toContain('factType is only allowed when goal is ask_fact')
    const meta = structuredClone(RAW_PLAN) as any; meta.exchanges[1].learningFocus = 'practice speaking'
    expect(validateDialoguePlan(meta).errors.join(' ')).toContain('observable communicative outcome')
    expect(DIALOGUE_PLAN_SYSTEM).toContain('Never mix them')
    expect(buildDialoguePlanUser(HOTEL_CONTEXT, ['bad goal'])).toContain('bad goal')
    expect(DIALOGUE_PLAN_SYSTEM).toContain('sceneFacts')
    expect(DIALOGUE_PLAN_SYSTEM).toContain('branchOutcomes')
    const noFacts = structuredClone(RAW_PLAN) as any; delete noFacts.sceneFacts
    expect(validateDialoguePlan(noFacts).errors.join(' ')).toContain('sceneFacts must contain 1-5')
    const noBranches = structuredClone(RAW_PLAN) as any; delete noBranches.exchanges[0].branchOutcomes
    expect(validateDialoguePlan(noBranches).errors.join(' ')).toContain('branchOutcomes must contain 2-3')
  })
  it('checks QA against plan: fact frame, answer units and literal visible evidence', () => {
    const plan = validateDialoguePlan(RAW_PLAN).plan!
    expect(qaPlanConformanceErrors(HOTEL_CONTEXT, qa, plan)).toEqual([])
    expect(answerMatchesFactType('About ten minutes.', 'distance')).toBe(false)
    expect(answerMatchesFactType('About two hundred metres.', 'distance')).toBe(true)
    expect(factsVisibleIn('It takes ten minutes to walk there.', ['the walk takes ten minutes'])).toBe(true)
    expect(factsVisibleIn('You heard some directions.', ['turn left at the post office'])).toBe(false)
    const wrongFrame = structuredClone(qa); wrongFrame[0].triggerText = 'How long does it take to get to the station?'; wrongFrame[0].followUps = [{ text: 'About ten minutes from here.' }]
    const errors = qaPlanConformanceErrors(HOTEL_CONTEXT, wrongFrame, plan)
    expect(errors.join(' ')).toContain('targets distance')
    expect(errors.join(' ')).toContain('followUps[0] must answer')
    const hidden = structuredClone(qa); hidden[1].scenarioHint = 'Check your route.'; hidden[1].triggerText = 'Is that right?'; hidden[1].followUps = [{ text: 'Yes.' }]
    // visibleFacts are internal annotations, not learner-visible copy; no literal annotation wording gate.
    expect(qaPlanConformanceErrors(HOTEL_CONTEXT, hidden, plan)).toEqual([])
  })
  it('blocks resources that switch how-far alternatives into how-long questions', () => {
    const plan = validateDialoguePlan(RAW_PLAN).plan!
    const finalized = [
      { dialogueMode: 'user_asks', triggerText: qa[0].triggerText, alternatives: [{ text: 'Excuse me, how far is the station from here?' }], vocabulary: [], followUps: [{ text: 'About two hundred metres from here.' }] },
      { dialogueMode: 'user_asks', triggerText: qa[1].triggerText, alternatives: [{ text: 'Did I hear you say turn left at the post office?' }], vocabulary: [], followUps: [{ text: 'Yes, that is right.' }] },
      { dialogueMode: 'user_responds', triggerText: qa[2].triggerText, alternatives: [{ text: 'Okay, thanks for telling me.' }], vocabulary: [], followUps: [{ text: 'You are welcome.' }] },
    ]
    expect(finalPlanConformanceErrors(finalized, plan)).toEqual([])
    finalized[0].alternatives[0].text = 'How long does it take to walk to the station?'
    expect(finalPlanConformanceErrors(finalized, plan).join(' ')).toContain('mixes inquiry facts')
  })
  it('makes vocabulary optional but still requires rewritten counterpart followups in conditional mode', () => {
    const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
    const sparse = structuredClone(RESOURCE_PROPOSAL) as any
    for (const resource of sparse.resources) { resource.vocabulary = [] }
    const respondResource = sparse.resources.find((r: any) => pairs[r.qaIndex - 1].dialogueMode === 'user_responds'); if (!respondResource) throw new Error('fixture needs user_responds')
    respondResource.followUps = respondResource.followUps.slice(0, 1)
    const strict = validateResourceProposal(pairs, sparse, sparse.resources.map((r: any) => r.qaIndex))
    expect(strict.errors.join(' ')).toContain('vocabulary must contain 2-3')
    const optional = validateResourceProposal(pairs, sparse, sparse.resources.map((r: any) => r.qaIndex), { conditional: true })
    expect(optional.errors).toEqual([])
    const merged = mergeResources(pairs, optional.resources)
    expect(merged.every((q) => q.vocabulary.length === 0)).toBe(true)
    const respondIndex = merged.findIndex((q) => q.dialogueMode === 'user_responds'); expect(respondIndex).toBeGreaterThanOrEqual(0)
    expect(merged[respondIndex].followUps.map((u) => u.text)).toEqual([respondResource.followUps[0].text])
    const zero = structuredClone(sparse); zero.resources.find((r: any) => r.qaIndex === respondIndex + 1).followUps = []
    expect(validateResourceProposal(pairs, zero, sparse.resources.map((r: any) => r.qaIndex), { conditional: true }).errors.join(' ')).toContain('at least one rewritten counterpart reply is required')
  })
  it('drops numeric quantity and circular gloss entries instead of forcing vocabulary filler', () => {
    const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
    const sparse = structuredClone(RESOURCE_PROPOSAL) as any
    sparse.resources[0].vocabulary = [
      { word: 'two hundred metres', meaning: 'a distance of two hundred metres', level: 'basic' },
      { word: 'turn left', meaning: 'go to the left side', level: 'basic' },
    ]
    const checked = validateResourceProposal(pairs, sparse, sparse.resources.map((r: any) => r.qaIndex), { conditional: true })
    expect(checked.errors.join(' ')).not.toContain('vocabulary must contain 2-3')
    const first = checked.resources.get(1)!; expect(first.vocabulary.map((v) => v.word)).not.toContain('two hundred metres')
  })
  it('materializes fewer accepted questions and preserves the functional marker without padding', () => {
    const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs; const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources
    const finalized = mergeResources(pairs, resources); const materialized = materializeQaPairs(HOTEL_CONTEXT, finalized)
    const raw = [{ type: 'FREE_OUTPUT', qaIndex: 1, targets: ['Q1V1'], content: { situation: 'Ask the receptionist for your key.', intent: 'Request your room key.', taskKind: 'functional_realization', requiredSlots: ['opening'], slotTruth: { opening: 'Hello' }, acceptedResponses: ['Hello, could I get my room key?', 'Hi, may I have my room key, please?'] } }]
    const questions = materializePractice(HOTEL_CONTEXT, materialized, raw as any)
    expect(questions[0].content.taskKind).toBe('functional_realization')
    expect(() => assertMaterializedBundle({ subSceneId: HOTEL_CONTEXT.subSceneId, qaPairs: materialized, questions })).not.toThrow()
  })
  it('does not call a real block definition circular merely because block appears as blocks', () => {
    const bundle = { qaPairs: [{ vocabulary: [{ word: 'block', meaning: 'one part of a street between two corners; short walks are measured in blocks' }], followUps: [] }], questions: [] }
    expect(detectDeterministicRubricIssues(bundle).filter((f) => f.code === 'GLOSS_CIRCULAR')).toEqual([])
    const circular = { qaPairs: [{ vocabulary: [{ word: '150 metres', meaning: 'a distance of one hundred and fifty metres' }], followUps: [] }], questions: [] }
    expect(detectDeterministicRubricIssues(circular).some((f) => f.code === 'GLOSS_CIRCULAR')).toBe(true)
  })
  it('keeps plan-first practice requests single-item and functional rather than reviving a four-item batch', () => {
    const system = buildAtomicPracticeSystem(); expect(system).toContain('SINGLE-ITEM MODE'); expect(system).toContain('FUNCTIONAL REHEARSAL'); expect(system).not.toContain('Across all four'); expect(system).not.toMatch(/Return exactly four|Output exactly four/i)
    const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs; const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources; const finalized = mergeResources(pairs, resources)
    const user = buildAtomicPracticeUser(HOTEL_CONTEXT, finalized, 1)
    expect(user).toContain('REQUESTED ITEM ONLY: qaIndex=1'); expect(user).not.toContain('"qaIndex": 2')
  })
})

describe('scene-level consistency across split prompts', () => {
  it('injects the same scene ledger and planned branch outcomes into each stage context', () => {
    const plan = validateDialoguePlan(RAW_PLAN).plan!
    const ctx = buildPlanContextForStage(plan, 2)
    expect(ctx.sceneFacts).toEqual(RAW_PLAN.sceneFacts)
    expect((ctx.plannedExchange as any).branchOutcomes).toEqual(RAW_PLAN.exchanges[1].branchOutcomes)
    expect((ctx.plannedExchange as any).goal).toBe('confirm_detail')
  })
  it('flags insufficient branch outcomes without blocking on internal ledger wording', () => {
    const plan = validateDialoguePlan(RAW_PLAN).plan!
    const pairs = [
      { triggerText: 'How far is it to the station?', scenarioHint: 'Ask about the station.', followUps: [{ text: 'About two hundred metres.' }, { text: 'It is far.' }] },
      { triggerText: 'So I turn left at the post office — is that right?', scenarioHint: 'Check the route.', followUps: [{ text: 'Yes, that is right.' }, { text: 'Actually, turn right at the post office.' }] },
      { triggerText: 'It takes ten minutes to walk to the station.', scenarioHint: 'Walking time.', followUps: [{ text: 'Thanks, ten minutes is fine.' }, { text: 'Is the walk flat?' }] },
    ]
    expect(checkPlanConsistency(pairs, plan)).toEqual([])
    const fewer = structuredClone(pairs); fewer[1].followUps = []
    expect(checkPlanConsistency(fewer, plan).join(' ')).toContain('at least one counterpart/learner branch')
    const droppedLedger = structuredClone(pairs); droppedLedger[0].triggerText = 'How far is the library?'; droppedLedger[0].scenarioHint = 'Ask about the library.'
    expect(checkPlanConsistency(droppedLedger, plan)).toEqual([])
  })
  it('reindexes planned exchanges when a failed QA is dropped', () => {
    const plan = validateDialoguePlan(RAW_PLAN).plan!
    const reduced = dropExchangeFromPlan(plan, 1)
    expect(reduced.exchanges.map((e) => e.qaIndex)).toEqual([1, 2])
    expect(reduced.exchanges[0].goal).toBe('confirm_detail')
    expect(reduced.exchanges[1].goal).toBe('acknowledge_or_decide')
  })
})
