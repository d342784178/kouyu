import { describe, expect, it } from 'vitest'
import { generateAtomicResources } from '../../../prepare/scene-v6/resources'
import { validateQaProposal } from '../../../prepare/scene-v6/validate'
import { HOTEL_CONTEXT, QA_PROPOSAL, RESOURCE_PROPOSAL, scriptedClient } from './fixtures'

const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
const resources = RESOURCE_PROPOSAL.resources

describe('atomic per-QA learning resources', () => {
  it('keeps valid siblings, retries only the failed QA, and sends one-QA evidence to the model', async () => {
    const invalidSecond = structuredClone(resources[1]); delete invalidSecond.followUps
    const client = scriptedClient('writer', [new Error('MODEL_JSON_INVALID'), resources[0], invalidSecond, resources[1], resources[2]])
    const events: Record<string, unknown>[] = []
    const result = await generateAtomicResources({ context: HOTEL_CONTEXT, pairs, client, maxAttempts: 3, emit: (event) => events.push(event) })
    expect(result.size).toBe(3)
    expect(result.get(1).vocabulary).toEqual(resources[0].vocabulary)
    expect(result.get(2).followUps).toEqual(resources[1].followUps)
    expect(client.requests).toHaveLength(5)
    expect(client.requests[0].system).toContain('OUTPUT SHAPE (authoritative)')
    expect(client.requests[0].system).toContain('alternatives: exact 1-2')
    expect(client.requests[0].system).not.toContain('"qaIndex":2')
    expect(client.requests[0].system).not.toContain('one resource object for each requested')
    expect(client.requests[0].user).toContain('Produce resources only for qaIndex 1')
    expect(client.requests[0].user).toContain('Can I check in now?')
    expect(client.requests[0].user).not.toContain('Would you like to pay by card?')
    expect(client.requests[0].user).not.toContain('Could we have the bill')
    const q2Prompt = client.requests[2].user
    expect(q2Prompt).toContain('Would you like to pay by card?')
    expect(q2Prompt).not.toContain('Can I check in now?')
    expect(q2Prompt).not.toContain('Could we have the bill')
    expect(client.requests[1].user).toContain('MODEL_RESPONSE_UNUSABLE')
    expect(client.requests[2].user).toContain('Produce resources only for qaIndex 2')
    expect(client.requests[2].user).toContain('REQUIRED: include followUps')
    expect(events.filter((e) => e.event === 'atomic_resource_passed').map((e) => e.qaIndex)).toEqual([1, 2, 3])
    expect(events.filter((e) => e.event === 'deterministic_gate_rejected').map((e) => e.stage)).toEqual(['resources:Q1', 'resources:Q2'])
  })
  it('identifies the exhausted QA and never reports a partial result as accepted', async () => {
    const invalidSecond = structuredClone(resources[1]); invalidSecond.followUps = []
    const client = scriptedClient('writer', [resources[0], invalidSecond, invalidSecond])
    const result = generateAtomicResources({ context: HOTEL_CONTEXT, pairs, client, maxAttempts: 2, emit: () => {} })
    await expect(result).rejects.toThrow('ATOMIC_RESOURCE_ITEM_FAILED [Q2]')
    expect(client.requests).toHaveLength(3)
  })
  it('states required field names and accepts single-object resources wrapper without lowering validation', async () => {
    const wrapped = { resources: resources[0] }
    const unusable = { resources: { ...resources[0], vocabulary: resources[0].vocabulary.map(({ level, ...rest }) => rest) } }
    const client = scriptedClient('writer', [unusable, wrapped, resources[1], resources[2]])
    const result = await generateAtomicResources({ context: HOTEL_CONTEXT, pairs, client, maxAttempts: 2, emit: () => {} })
    expect(client.requests[0].system).toContain('OUTPUT SHAPE (authoritative)')
    expect(client.requests[0].system).toContain('Give word, accurate contextual English meaning, and level')
    expect(client.requests[0].system).toContain('vocabulary: 0-3 genuinely teachable')
    expect(client.requests[0].system).toContain('No extra keys, no sibling indexes')
    expect(client.requests[1].user).toContain('level must be basic, natural, or polite')
    expect(result.size).toBe(3)
    expect(result.get(1).qaIndex).toBe(1)
  })

})

describe('plan-first resource isolation', () => {
  it('skips an exhausted QA and keeps accepted siblings when skipInvalid is enabled', async () => {
    const bad = structuredClone(resources[1]); bad.followUps = []
    const client = scriptedClient('writer', [resources[0], bad, bad, resources[2]])
    const events: Record<string, unknown>[] = []
    const result = await generateAtomicResources({ context: HOTEL_CONTEXT, pairs, client, maxAttempts: 2, skipInvalid: true, emit: (event) => events.push(event) })
    expect(result.size).toBe(2)
    expect(result.has(1)).toBe(true); expect(result.has(2)).toBe(false); expect(result.has(3)).toBe(true)
    expect(events.filter((e) => e.event === 'conditional_item_skipped').map((e) => e.qaIndex)).toEqual([2])
  })
})
