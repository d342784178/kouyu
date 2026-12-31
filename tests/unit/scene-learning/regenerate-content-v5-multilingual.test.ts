import { describe, expect, it, vi } from 'vitest'
import { generateMetadata, validateCanonicalArtifact, validateMetadata, REGEN_SCHEMA, METADATA_PROMPT_VERSION, type CanonicalArtifact } from '../../../prepare/scene-v6/pipeline'
import { generateOverlayFromDatabase, isV5OverlayType } from '../../../prepare/scene-v6/overlay'
import { generationClientFromV5Env, reviewClientFromV5Env } from '../../../prepare/scene-v6/cli'

const SUB: any = { id: 'travel.airport.1_sub_1', sceneId: 'travel.airport.1', name: '旧中文名 / Old label', description: '用英文办理值机。', order: 1 }
const SCENE: any = { id: 'travel.airport.1', name: '旧中文场景', description: '旧描述', category: '旅行' }

const qa = (n: number): any => ({
  id: 'travel.airport.1_sub_1_qa_' + n, subSceneId: SUB.id, dialogueMode: n === 1 ? 'user_asks' : 'user_responds', triggerText: 'May I see your passport, please?', triggerSpeakerRole: 'staff',
  scenarioHint: 'At the check-in counter.', usageNote: 'A polite request from the agent.', learningGoal: 'Respond politely and show your passport.',
  followUps: [{ id: 'travel.airport.1_sub_1_qa_' + n + '_fu_1', text: 'Here it is.', audio_url: null }],
  vocabulary: [{ id: 'travel.airport.1_sub_1_qa_' + n + '_vocab_1', word: 'passport', meaning: 'An official document for international travel.', level: 'basic' }],
  alternatives: [{ id: 'travel.airport.1_sub_1_qa_' + n + '_alt_1', text: 'Of course. Here is my passport.', level: 'polite' }], audioUrl: null, order: n,
})
const validArtifact = (): CanonicalArtifact => ({
  schemaVersion: REGEN_SCHEMA, sceneId: SUB.sceneId, subSceneId: SUB.id, generatedAt: '2026-12-30T00:00:00.000Z', model: 'generator-model', reviewerModel: 'reviewer-model', metadataPromptVersion: METADATA_PROMPT_VERSION, promptVersion: 'content-v6.1',
  subScene: { ...SUB, name: 'Check in at the counter', description: 'Show your passport and confirm your flight at the check-in counter.', estimatedMinutes: 5, qaPairs: [1, 2, 3].map(qa), questions: [1, 2, 1, 1].map((n, i) => ({ id: SUB.id + '_' + ['CONTROLLED_OUTPUT', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT', 'LISTENING'][i] + '_' + n, subSceneId: SUB.id, qaId: SUB.id + '_qa_' + [1, 2, 3, 2][i], order: i + 1, type: ['CONTROLLED_OUTPUT', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT', 'LISTENING'][i], level: 'basic', content: { situation: 'At the airport.', intent: 'Respond.' } })) },
})

describe('V5 canonical metadata stage', () => {
  it('canonical metadata must be authored in English, not copied Chinese labels', () => {
    expect(validateMetadata({ name: '在值机柜台出示证件', description: '向工作人员出示护照，确认航班信息并办理值机手续。' }).ok).toBe(false)
    expect(validateMetadata({ name: 'Check in at the counter', description: '你好，我想办理值机。' }).ok).toBe(false)
    expect(validateMetadata({ name: 'Check in at the counter', description: 'Show your passport and confirm your flight at the check-in counter.' })).toEqual({ ok: true, value: { name: 'Check in at the counter', description: 'Show your passport and confirm your flight at the check-in counter.' } })
  })
  it('rejects extra keys and sends feedback on a retry, then returns normalized metadata', async () => {
    const complete = vi.fn().mockResolvedValueOnce({ name: '值机', description: '请出示护照并确认航班信息，完成值机手续。' }).mockResolvedValueOnce({ name: ' Check in at the counter ', description: ' Show your passport and confirm your flight at the check-in counter. ' })
    const events: any[] = []
    const out = await generateMetadata(SCENE, SUB, { model: 'm', reviewer: false, complete }, 3, (e) => events.push(e))
    expect(out.name).toBe('Check in at the counter')
    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1][0].user).toContain('Previous attempt was rejected')
    expect(events.map((e) => e.event)).toEqual(['metadata_request', 'metadata_response', 'metadata_gate_rejected', 'metadata_request', 'metadata_response'])
  })
  it('does not silently fall back when every metadata attempt fails the gate', async () => {
    const complete = vi.fn().mockResolvedValue({ name: '中文名', description: '中文描述。' })
    await expect(generateMetadata(SCENE, SUB, { model: 'm', reviewer: false, complete }, 2)).rejects.toThrow('METADATA_QUALITY_FAILED')
    expect(complete).toHaveBeenCalledTimes(2)
  })
})

describe('V5 canonical artifact contract', () => {
  it('accepts canonical English shape with stable nested ids', () => expect(validateCanonicalArtifact(validArtifact())).toEqual([]))
  it('rejects old localized fields, same model reviewer, and unknown QA references', () => {
    const legacy: any = validArtifact(); legacy.subScene.qaPairs[0].triggerTextCn = '旧中文'
    expect(validateCanonicalArtifact(legacy).join(' ')).toMatch(/localized copy/)
    const same = validArtifact(); same.reviewerModel = same.model
    expect(validateCanonicalArtifact(same).join(' ')).toMatch(/distinct/)
    const ref = validArtifact(); ref.subScene.questions[0].qaId = 'missing_qa'
    expect(validateCanonicalArtifact(ref).join(' ')).toMatch(/unknown qa/)
    const missingId = validArtifact() as any; delete missingId.subScene.qaPairs[0].vocabulary[0].id
    expect(validateCanonicalArtifact(missingId).join(' ')).toMatch(/unique stable ids/)
  })
})

describe('V5 overlay stage is DB-key addressed', () => {
  it('only supports sub_scene and qa_pair for this script', () => { expect(isV5OverlayType('sub_scene')).toBe(true); expect(isV5OverlayType('qa_pair')).toBe(true); expect(isV5OverlayType('practice_question')).toBe(false) })
  it('rejects canonical target locale en before any database read or model call', async () => {
    const loadCanonical = vi.fn(); const complete = vi.fn()
    await expect(generateOverlayFromDatabase({ loadCanonical }, 'qa_pair', 'id', 'en', { client: { model: 'a', reviewer: false, complete }, reviewer: { model: 'b', reviewer: true, complete } as any })).rejects.toThrow('OVERLAY_LOCALE_UNSUPPORTED')
    expect(loadCanonical).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled()
  })
  it('loads exactly the supplied canonical DB identity and stops when absent', async () => {
    const loadCanonical = vi.fn().mockResolvedValue(null)
    await expect(generateOverlayFromDatabase({ loadCanonical }, 'qa_pair', 'travel.airport.1_sub_1_qa_1', 'zh', { client: { model: 'a', reviewer: false, complete: vi.fn() }, reviewer: { model: 'b', reviewer: true, complete: vi.fn() } as any })).rejects.toThrow('OVERLAY_CANONICAL_ROW_NOT_FOUND')
    expect(loadCanonical).toHaveBeenCalledWith('qa_pair', 'travel.airport.1_sub_1_qa_1')
  })
})

describe('V5 model clients', () => {
  it('maps legacy V5 generator and independent reviewer configs without hard-coded secrets', () => {
    const g = generationClientFromV5Env({ V5_API_TOKEN: 'generation-test', V5_MODEL: 'gen-model' }); const r = reviewClientFromV5Env({ GLM_API_KEY: 'review-test' })
    expect(g.model).toBe('gen-model'); expect(g.reviewer).toBe(false); expect(r.model).toBe('glm-4-flash'); expect(r.reviewer).toBe(true)
  })
  it('missing credentials fail closed instead of silently using a mock or skipping review', () => {
    expect(() => generationClientFromV5Env({})).toThrow('MISSING_MODEL_API_KEY')
    expect(() => reviewClientFromV5Env({})).toThrow('MISSING_MODEL_API_KEY')
    expect(() => generationClientFromV5Env({ V5_PROVIDER: 'unknown', V5_API_TOKEN: 'x' })).toThrow('INVALID_MODEL_PROVIDER')
  })
})
