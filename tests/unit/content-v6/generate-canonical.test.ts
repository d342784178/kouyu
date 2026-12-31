import { describe, expect, it } from 'vitest'
import { ContentQualityError, generateCanonicalBundle } from '../../../prepare/scene-v6/pipeline'
import { buildQaUser, PRACTICE_SYSTEM, QA_SYSTEM, RESOURCE_SYSTEM, REVIEW_CANONICAL_SYSTEM } from '../../../prepare/scene-v6/prompts'
import { CANONICAL_PROMPT_VERSION } from '../../../prepare/scene-v6/types'
import { HOTEL_CONTEXT, PRACTICE_PROPOSAL, QA_PROPOSAL, RESOURCE_PROPOSAL, scriptedClient } from './fixtures'

function responses(extra?: { generator?: Record<string, unknown>[]; semantic?: Record<string, unknown>[] }) {
  return [ ...(extra?.generator ?? [QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL]), ...(extra?.semantic ?? [{ issues: [] }]) ]
}
function deps(genRaw?: Record<string, unknown>[], reviewRaw?: Record<string, unknown>[], max = 3) {
  const generator = scriptedClient('writer-model', genRaw ?? responses({ semantic: [] }).slice(0, 3))
  const reviewer = scriptedClient('editor-model', reviewRaw ?? [{ issues: [] }], true)
  const events: Record<string, unknown>[] = []
  return { generator, reviewer, events, deps: { client: generator, reviewer, maxAttemptsPerStage: max, onEvent: (event: Record<string, unknown>) => events.push(event) } }
}

describe('canonical English sub-scene orchestrator', () => {
  it('runs QA -> resources -> practice -> independent review and materializes stable IDs', async () => {
    const run = deps()
    const original = structuredClone(QA_PROPOSAL)
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps)
    expect(result.model).toBe('writer-model')
    expect(result.reviewerModel).toBe('editor-model')
    expect(result.promptVersion).toBe(CANONICAL_PROMPT_VERSION)
    expect(result.bundle.subSceneId).toBe(HOTEL_CONTEXT.subSceneId)
    expect(result.bundle.qaPairs.map((q) => q.id)).toEqual(['travel.hotel.test_sub_1_qa_1', 'travel.hotel.test_sub_1_qa_2', 'travel.hotel.test_sub_1_qa_3'])
    expect(result.bundle.qaPairs[1].followUps.map((f) => f.text)).toEqual(['Great. Please tap your card on the machine.', 'Sorry, our card machine is not working. You need to pay in cash.'])
    expect(result.bundle.qaPairs[0].followUps.map((f) => f.id)).toEqual(['fu_1', 'fu_2'])
    expect(result.bundle.questions.map((q) => q.id)).toEqual(['travel.hotel.test_sub_1_CONTROLLED_OUTPUT_1', 'travel.hotel.test_sub_1_CONTROLLED_OUTPUT_2', 'travel.hotel.test_sub_1_LISTENING_1', 'travel.hotel.test_sub_1_FREE_OUTPUT_1'])
    expect(run.generator.requests.map((r) => r.system)).toEqual([QA_SYSTEM, RESOURCE_SYSTEM, PRACTICE_SYSTEM])
    expect(run.generator.requests.every((r) => !r.system.includes('CONTENT_LLM_API_KEY'))).toBe(true)
    expect(run.generator.requests[0].user).toBe(buildQaUser(HOTEL_CONTEXT, []))
    expect(run.generator.requests[0].user).toContain('Hotel check-in')
    expect(run.reviewer.requests).toHaveLength(1)
    expect(run.reviewer.requests[0].system).toBe(REVIEW_CANONICAL_SYSTEM)
    expect(run.reviewer.requests[0].user).toContain('travel.hotel.test_sub_1_qa_1')
    expect(run.reviewer.requests[0].user).toContain('CONTROLLED_OUTPUT')
    expect(QA_PROPOSAL).toEqual(original)
    expect(run.events.filter((e) => e.event === 'model_request')).toHaveLength(3)
    expect(run.events.filter((e) => e.event === 'stage_passed').map((e) => e.stage)).toEqual(['qa', 'resources', 'practice'])
    expect(run.events.map((e) => e.event)).toEqual(['model_request', 'stage_model_response', 'stage_passed', 'model_request', 'stage_model_response', 'stage_passed', 'model_request', 'stage_model_response', 'stage_passed', 'deterministic_gates_passed', 'review_request', 'semantic_review_passed'])
  })
  it('rejects incomplete context and non-independent reviewers before spending any model call', async () => {
    const run = deps()
    await expect(generateCanonicalBundle({ ...HOTEL_CONTEXT, subSceneDescription: '  ' }, run.deps)).rejects.toThrow('CANONICAL_CONTEXT_INCOMPLETE')
    expect(run.generator.requests).toHaveLength(0); expect(run.reviewer.requests).toHaveLength(0)
    const same = deps(); same.reviewer.model = 'writer-model'
    await expect(generateCanonicalBundle(HOTEL_CONTEXT, same.deps)).rejects.toThrow('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
    expect(same.generator.requests).toHaveLength(0)
    const forged = deps(); const notIndependent = { ...forged.reviewer, reviewer: false }
    await expect(generateCanonicalBundle(HOTEL_CONTEXT, { ...forged.deps, reviewer: notIndependent })).rejects.toThrow('REVIEWER_MUST_BE_INDEPENDENT_CLIENT')
    expect(forged.generator.requests).toHaveLength(0)
  })
  it('feeds deterministic QA errors back on retry and records attempts', async () => {
    const invalid = { qaPairs: [] }
    const run = deps([invalid, QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL])
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps)
    expect(result.bundle.qaPairs).toHaveLength(3)
    expect(run.generator.requests).toHaveLength(4)
    expect(run.generator.requests[0].user).toBe(buildQaUser(HOTEL_CONTEXT, []))
    expect(run.generator.requests[1].user).toContain('qaPairs must contain 3-5')
    expect(run.events.find((e) => e.event === 'deterministic_gate_rejected')).toMatchObject({ stage: 'qa', attempt: 1, totalErrors: 2 })
    expect(run.events.filter((e) => e.event === 'stage_passed' && e.stage === 'qa')[0]).toMatchObject({ attempt: 2 })
    expect(run.reviewer.requests).toHaveLength(1)
  })
  it('does not advance to resources until QA passes and never sends rejected fixture downstream', async () => {
    const invalid = { qaPairs: [structuredClone((QA_PROPOSAL as any).qaPairs[0])] }
    const run = deps([invalid, invalid, invalid])
    const error = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps).catch((e) => e)
    expect(error).toBeInstanceOf(ContentQualityError)
    expect(error.stage).toBe('qa')
    expect(error.message).toContain('CONTENT_QUALITY_FAILED [qa]')
    expect(error.message).toContain('qaPairs must contain 3-5')
    expect(run.generator.requests).toHaveLength(3)
    expect(run.generator.requests.every((r) => r.system === QA_SYSTEM)).toBe(true)
    expect(run.reviewer.requests).toHaveLength(0)
  })
  it('retries the resources stage with QA-grounded feedback and honors attempt limits', async () => {
    const missing = structuredClone(RESOURCE_PROPOSAL); (missing as any).resources.pop()
    const run = deps([QA_PROPOSAL, missing, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL])
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps)
    expect(result.bundle.qaPairs).toHaveLength(3)
    expect(run.generator.requests.map((r) => r.system)).toEqual([QA_SYSTEM, RESOURCE_SYSTEM, RESOURCE_SYSTEM, PRACTICE_SYSTEM])
    expect(run.generator.requests[2].user).toContain('missing qaIndex 3')
    const exhausted = deps([QA_PROPOSAL, missing, missing], [], 2)
    const error = await generateCanonicalBundle(HOTEL_CONTEXT, exhausted.deps).catch((e) => e)
    expect(error).toBeInstanceOf(ContentQualityError)
    expect(error.stage).toBe('resources')
    expect(error.message).toContain('missing qaIndex 3')
    expect(exhausted.generator.requests).toHaveLength(3)
    expect(exhausted.reviewer.requests).toHaveLength(0)
  })
  it('retries model practice proposals after deterministic failure and caps attempts', async () => {
    const short = structuredClone(PRACTICE_PROPOSAL); (short as any).questions.pop()
    const run = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, short, PRACTICE_PROPOSAL])
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps)
    expect(result.bundle.questions).toHaveLength(4)
    expect(run.generator.requests.map((r) => r.system)).toEqual([QA_SYSTEM, RESOURCE_SYSTEM, PRACTICE_SYSTEM, PRACTICE_SYSTEM])
    expect(run.generator.requests[3].user).toContain('exactly 4 items')
    const exhausted = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, short, short, short], [], 3)
    const error = await generateCanonicalBundle(HOTEL_CONTEXT, exhausted.deps).catch((e) => e)
    expect(error).toBeInstanceOf(ContentQualityError)
    expect(error.stage).toBe('practice')
    expect(error.message).toContain('exactly 4 items')
    expect(exhausted.generator.requests).toHaveLength(5)
    expect(exhausted.reviewer.requests).toHaveLength(0)
  })
  it('fails closed on semantic blockers without auto-repair or a second paid generation', async () => {
    const blocker = { path: 'qaPairs[1]', code: 'CONTEXT_CONTRADICTION', severity: 'blocker', evidence: 'The restaurant payment prompt', reason: 'The restaurant payment prompt contradicts the hotel check-in setting.', fix: 'Use the hotel check-in payment flow.' }
    const run = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: [blocker, { path: 'qaPairs[0]', code: 'MINOR_STYLE', severity: 'minor', evidence: 'Could be warmer.', reason: 'Could be warmer.', fix: 'Consider a warmer phrase.' }] }])
    const error = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps).catch((e) => e)
    expect(error).toBeInstanceOf(ContentQualityError)
    expect(error.stage).toBe('semantic-review')
    expect(error.message).toContain('CONTENT_REVIEW_BLOCKED')
    expect(error.message).toContain('CONTEXT_CONTRADICTION')
    expect(error.message).toContain('contradicts the hotel')
    expect(error.message).not.toContain('Could be warmer')
    expect(run.generator.requests).toHaveLength(3)
    expect(run.reviewer.requests).toHaveLength(1)
    expect(run.events.at(-1)).toMatchObject({ event: 'semantic_review_blocked', reviewer: 'editor-model' })
  })
  it('ignores non-blocking editorial notes and malformed review responses fail closed', async () => {
    const minorRun = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: [{ path: 'qaPairs[0]', code: 'MINOR_STYLE', severity: 'minor', evidence: 'Optional style suggestion.', reason: 'Optional style suggestion.', fix: 'Polite phrasing is already acceptable.' }] }])
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, minorRun.deps)
    expect(result.bundle.questions).toHaveLength(4)
    expect(minorRun.events.at(-1)).toMatchObject({ event: 'semantic_review_passed' })
    const malformed = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: 'pass' }])
    await expect(generateCanonicalBundle(HOTEL_CONTEXT, malformed.deps)).rejects.toThrow('REVIEW_RESPONSE_INVALID')
    const noReason = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: [{ severity: 'blocker', code: 'CONTEXT_CONTRADICTION', path: 'qaPairs[0]', evidence: 'The hotel setting', reason: '   ', fix: 'Keep the setting consistent.' }] }])
    await expect(generateCanonicalBundle(HOTEL_CONTEXT, noReason.deps)).rejects.toThrow('RUBRIC_RESPONSE_INVALID: issues[0].reason')
    expect(noReason.events.map((event: Mutable) => event.event)).not.toContain('semantic_review_passed')
    const uppercase = deps([QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: [{ severity: 'BLOCKER', code: 'CONTEXT_CONTRADICTION', path: 'qaPairs[0]', evidence: 'The hotel setting', reason: 'Contradicts the setting.', fix: 'Keep the setting consistent.' }] }])
    await expect(generateCanonicalBundle(HOTEL_CONTEXT, uppercase.deps)).rejects.toThrow('REVIEW_RESPONSE_INVALID: issues[0].severity')
    expect(uppercase.reviewer.requests).toHaveLength(1); expect(uppercase.events.map((event: Mutable) => event.event)).not.toContain('semantic_review_passed')
  })


  it('retries JSON/shape failures with a low-temperature shape-repair tier instead of aborting', async () => {
    const run = deps([new Error('MODEL_JSON_INVALID: bad ending'), QA_PROPOSAL, RESOURCE_PROPOSAL, PRACTICE_PROPOSAL], [{ issues: [] }], 3)
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, run.deps)
    expect(result.bundle.qaPairs).toHaveLength(3)
    expect(run.generator.requests).toHaveLength(4)
    expect(run.generator.requests[0].temperature).toBe(0.5)
    expect(run.generator.requests[1].temperature).toBe(0.1)
    expect(run.generator.requests[1].user).toContain('OUTPUT SHAPE REPAIR')
    expect(run.generator.requests[1].user).toContain('MODEL_RESPONSE_UNUSABLE')
    expect(run.events.filter((e) => e.event === 'model_request')[1].mode).toBe('shape-repair')
  })

  it('resumes accepted plan, QA and resources from a checkpoint without regenerating them', async () => {
    let checkpoint: any
    const first = deps()
    await generateCanonicalBundle(HOTEL_CONTEXT, { ...first.deps, onCheckpoint: (cp: any) => { checkpoint = cp } })
    expect(checkpoint?.pairs?.length).toBe(3); expect(Object.keys(checkpoint?.resources || {})).toHaveLength(3)
    const generator = scriptedClient('writer-model', [PRACTICE_PROPOSAL])
    const reviewer = scriptedClient('editor-model', [{ issues: [] }], true)
    const events: Record<string, unknown>[] = []
    const result = await generateCanonicalBundle(HOTEL_CONTEXT, { client: generator, reviewer, maxAttemptsPerStage: 3, checkpoint, onEvent: (e) => events.push(e) })
    expect(result.bundle.qaPairs).toHaveLength(3)
    expect(generator.requests).toHaveLength(1)
    expect(events.filter((e) => e.event === 'checkpoint_resumed').map((e) => e.stage)).toEqual(['qa', 'resources'])
  })
})
