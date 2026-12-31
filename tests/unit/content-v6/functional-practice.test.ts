import { describe, expect, it } from 'vitest'
import { HOTEL_CONTEXT, QA_PROPOSAL, RESOURCE_PROPOSAL } from './fixtures'
import { mergeResources, materializePractice, materializeQaPairs } from '../../../prepare/scene-v6/validate'
import { validatePracticeProposal, validateQaProposal, validateResourceProposal } from '../../../prepare/scene-v6/validate'
import { projectCanonicalForHash } from '../../../src/lib/i18n/content-hash'
import { detectDeterministicRubricIssues } from '../../../prepare/scene-v6/quality-rubric'

const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
const finalized = mergeResources(pairs, validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources)
const clone = <T,>(value: T): T => structuredClone(value)
const ask = { type: 'FREE_OUTPUT', qaIndex: 1, targets: ['Q1V1', 'Q1V2'], content: {
  taskKind: 'functional_realization', situation: 'You arrive at a hotel reception with your travel documents and need help with your room.', intent: 'Start the check-in conversation and offer the document the receptionist may need.', requiredSlots: ['arrival_action', 'travel_document'], slotTruth: { arrival_action: 'check in', travel_document: 'passport' }, acceptedResponses: ['Excuse me, can I check in here, and do you need my passport?', 'Hello, I would like to check in. Do I need to show my passport?', 'Hi, could I check in now, please? Is my passport enough?'] } }
const respond = { type: 'FREE_OUTPUT', qaIndex: 2, targets: ['Q2A1', 'Q2V1'], content: {
  taskKind: 'functional_realization', situation: 'You have finished your meal. The server offers a way to pay.', intent: 'Accept the offer and choose how you will pay.', requiredSlots: ['acceptance', 'payment_choice'], slotTruth: { acceptance: 'would like to', payment_choice: 'pay by card' }, acceptedResponses: ['Yes, I would like to pay by card.', 'Sure, I can pay by card.', 'That sounds good. Let us pay by card.'] } }
const check = (item: unknown) => { const result = validatePracticeProposal(finalized, { questions: [item] }); return { ...result, errors: result.errors.filter((error) => error.startsWith('questions[0]')) } }
const expectError = (errors: readonly string[], fragment: string) => expect(errors.join('\n').toLowerCase()).toContain(fragment.toLowerCase())

describe('functional rehearsal: judge-only target expressions in FREE_OUTPUT', () => {
  it('accepts both a learner question and a learner response whose targets are not stated in the situation', () => {
    expect(check(ask).errors).toEqual([])
    expect(check(respond).errors).toEqual([])
    const findings = detectDeterministicRubricIssues({ qaPairs: finalized, questions: [clone(ask), clone(respond)] })
    expect(findings.filter((issue) => issue.code === 'STUDENT_INFO_DEFECT')).toEqual([])
  })
  it('still rejects deliberately hidden truths in factual free recall', () => {
    const factual = clone(respond)
    delete (factual.content as any).taskKind
    const errors = check(factual).errors
    expectError(errors, "is not stated in the material visible to the learner")
    const findings = detectDeterministicRubricIssues({ qaPairs: finalized, questions: [factual] })
    expect(findings.some((issue) => issue.code === 'STUDENT_INFO_DEFECT')).toBe(true)
  })
  it('restricts taskKind to FREE_OUTPUT and rejects an unknown kind', () => {
    expectError(check({ ...clone(ask), type: 'CONTROLLED_OUTPUT' }).errors, 'functional_realization is only valid on a FREE_OUTPUT question')
    const unknown = clone(ask); (unknown.content as any).taskKind = 'roleplay'
    expectError(check(unknown).errors, 'content.taskKind is unsupported')
  })
  it('requires a target expression from the QA resources and a cited vocabulary target', () => {
    const invented = clone(ask); invented.content.slotTruth.travel_document = 'passport number'
    expectError(check(invented).errors, "is not an expression available in this qa's canonical resources")
    const noVocab = clone(ask); noVocab.targets = ['Q1A1']
    expectError(check(noVocab).errors, 'must cite at least one vocabulary expression from its own qa')
  })
  it('requires every accepted response to realize a cited target and learner questions to ask something', () => {
    const offTarget = clone(ask); offTarget.content.acceptedResponses[0] = 'Hello, is the room ready yet?'
    expectError(check(offTarget).errors, 'neither uses a cited target nor conveys all required meaning components')
    const statement = clone(ask); statement.content.acceptedResponses[0] = 'Excuse me, can I check in here and do I need my passport.'
    expectError(check(statement).errors, 'must be a question or confirmation question ending in ?')
  })
  it('rejects a situation that scripts an accepted answer and a set that only copies source sentences', () => {
    const leak = clone(ask); leak.content.situation += ' ' + ask.content.acceptedResponses[0]
    expectError(check(leak).errors, 'functional situation gives away an accepted response verbatim')
    const copies = clone(ask); copies.content.acceptedResponses = [finalized[0].triggerText, finalized[0].alternatives[0].text, finalized[0].alternatives[1].text]
    expectError(check(copies).errors, 'must offer at least one original wording')
  })
  it('materializes the internal marker for both directions and only changes marked hash projections', () => {
    const accepted = [ask, respond]
    for (const item of accepted) expect(check(item).errors).toEqual([])
    const rawQuestions = accepted
    const canonicalPairs = materializeQaPairs(HOTEL_CONTEXT, finalized)
    const persisted = materializePractice(HOTEL_CONTEXT, canonicalPairs as any, rawQuestions)
    expect(persisted.map((q: any) => q.content.taskKind)).toEqual(['functional_realization', 'functional_realization'])
    expect(persisted.some((q: any) => Object.keys(q.content).some((key) => key === 'slotProposals'))).toBe(false)
    expect(projectCanonicalForHash('practice_question', persisted[1])).toMatchObject({ taskKind: 'functional_realization' })
    const historical = clone(persisted[0]) as any; delete historical.content.taskKind; delete historical.taskKind
    expect(projectCanonicalForHash('practice_question', historical)).not.toHaveProperty('taskKind')
  })
})
