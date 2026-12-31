import { describe, expect, it } from 'vitest'
import { repairTargetedIssues } from '../../../prepare/scene-v6/resources'
import { validateQaProposal, validateResourceProposal } from '../../../prepare/scene-v6/validate'
import { materializePractice, materializeQaPairs, mergeResources } from '../../../prepare/scene-v6/validate'
import { HOTEL_CONTEXT, QA_PROPOSAL, RESOURCE_PROPOSAL, scriptedClient } from './fixtures'
const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources
const finalized = mergeResources(pairs, resources)
const plan: any = { version: 'dialogue-plan.1', sceneFacts: ['the hotel', 'check in'], exchanges: [
  { qaIndex: 1, dialogueMode: 'user_asks', goal: 'make_request', visibleFacts: ['the hotel'], branchOutcomes: ['room ready', 'need passport'], learningFocus: 'Ask to check in.' },
  { qaIndex: 2, dialogueMode: 'user_responds', goal: 'acknowledge_or_decide', visibleFacts: ['pay by card'], branchOutcomes: ['accept card', 'choose cash'], learningFocus: 'Accept card payment.' },
  { qaIndex: 3, dialogueMode: 'user_asks', goal: 'make_request', visibleFacts: ['the bill'], branchOutcomes: ['bill brought', 'split request'], learningFocus: 'Ask for the bill.' },
] }
const rawQuestions: Record<string, any>[] = [
  { type: 'FREE_OUTPUT', qaIndex: 2, targets: ['Q2V1', 'Q2A1'], content: { situation: 'You finished your meal and the server offers card payment.', intent: 'Accept paying by card.', taskKind: 'functional_realization', requiredSlots: ['payment_method'], slotTruth: { payment_method: 'pay by card' }, acceptedResponses: ['Yes, I would like to pay by card.', 'Sure, I will pay by card.'] } },
]
const issues: any[] = [{ path: 'qaPairs[1].alternatives[0].text', code: 'CONTEXT_CONTRADICTION', blocker: true, reason: 'The alternative changes the landmark relation from at to after.' }]

describe('bounded targeted repair', () => {
  it('repairs only the flagged QA and dependent accepted responses, preserving unrelated resources', async () => {
    const fixedAlts = [{ text: 'Yes, I would like to pay by card, please.', level: 'natural' }, { text: 'Yes, I would like to pay by card today.', level: 'basic' }]
    const fixedUps = [{ text: 'Certainly. Please tap your card here.' }, { text: 'Sorry, our card machine is not working. You need to pay in cash.' }]
    const client = scriptedClient('writer', [{ qaIndex: 2, alternatives: fixedAlts, followUps: fixedUps, questionFixes: [{ questionIndex: 0, acceptedResponses: ['Yes, I would like to pay by card, please.', 'Certainly. I would like to pay by card.'] }] }])
    const events: Record<string, unknown>[] = []
    const result = await repairTargetedIssues({ context: HOTEL_CONTEXT, client, pairs, finalized, rawQuestions, plan, issues, emit: (e) => events.push(e) })
    expect(result.repairedQaIndexes).toEqual([2])
    expect(result.finalized[1].alternatives.map((a: any) => a.text)).toEqual(fixedAlts.map((a) => a.text))
    expect(result.finalized[1].followUps.map((f: any) => f.text)).toEqual(fixedUps.map((f) => f.text))
    expect(result.finalized[0]).toEqual(finalized[0])
    expect(result.finalized[2]).toEqual(finalized[2])
    expect(result.rawQuestions[0].content.acceptedResponses).toEqual(['Yes, I would like to pay by card, please.', 'Certainly. I would like to pay by card.'])
    expect(events.filter((e) => e.event === 'conditional_repair_applied').map((e) => e.qaIndex)).toEqual([2])
    expect(client.requests[0].user).toContain('CONTEXT_CONTRADICTION')
    expect(client.requests[0].user).toContain('sceneFacts')
    const qaPairs = materializeQaPairs(HOTEL_CONTEXT, result.finalized)
    const questions = materializePractice(HOTEL_CONTEXT, qaPairs, result.rawQuestions)
    expect(questions[0].content.acceptedResponses[0]).toContain('pay by card')
  })
  it('fails closed when a repair violates structural or plan contracts', async () => {
    const client = scriptedClient('writer', [{ qaIndex: 2, alternatives: [{ text: 'No.', level: 'basic' }], questionFixes: [] }])
    await expect(repairTargetedIssues({ context: HOTEL_CONTEXT, client, pairs, finalized, rawQuestions, plan, issues, emit: () => {} })).rejects.toThrow(/REPAIR_RESOURCE_INVALID/)
  })

  it('repairs a flagged question situation without changing the QA', async () => {
    const flagged = [{ path: 'questions[0].content.situation', code: 'CONTEXT_CONTRADICTION', blocker: true, reason: 'Situation quotes learner trigger as heard.' }]
    const client = scriptedClient('writer', [{ qaIndex: 2, alternatives: finalized[1].alternatives.map((a: any) => ({ ...a })), followUps: finalized[1].followUps.map((f: any) => ({ text: f.text })), questionFixes: [{ questionIndex: 0, situation: 'You finished your meal and the server offers to take a card payment. Accept the offer and say you want to pay by card.', acceptedResponses: ['Yes, I would like to pay by card, please.', 'Certainly. I would like to pay by card.'] }] }])
    const result = await repairTargetedIssues({ context: HOTEL_CONTEXT, client, pairs, finalized, rawQuestions, plan, issues: flagged as any, emit: () => {} })
    expect(result.repairedQaIndexes).toEqual([2])
    expect(result.rawQuestions[0].content.situation).toContain('server offers')
    expect(result.finalized[1].alternatives).toEqual(finalized[1].alternatives)
  })
})
