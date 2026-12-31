import { describe, expect, it } from 'vitest'
import { materializePractice, materializeQaPairs, mergeResources } from '../../../prepare/scene-v6/validate'
import { validateQaProposal, validateResourceProposal } from '../../../prepare/scene-v6/validate'
import { REVIEW_OVERLAY_SYSTEM } from '../../../prepare/scene-v6/prompts'
import { checkOverlayDraft, generateOverlay, OverlayQualityError } from '../../../prepare/scene-v6/overlay'
import { buildOverlayUser, overlaySystem } from '../../../prepare/scene-v6/prompts'
import { computeContentSourceHash, projectCanonicalForHash } from '../../../src/lib/i18n/content-hash'
import { getLocaleConfig } from '../../../src/i18n/locales'
import { OVERLAY_PROMPT_VERSION, type CanonicalQaPair, type CanonicalSubSceneBundle } from '../../../prepare/scene-v6/types'
import { HOTEL_CONTEXT, PRACTICE_PROPOSAL, QA_PROPOSAL, QA_ZH, RESOURCE_PROPOSAL, scriptedClient } from './fixtures'

type Mutable = any
function mutate<T>(source: T, change: (draft: Mutable) => void): T { const draft = structuredClone(source) as Mutable; change(draft); return draft as T }
function rawQaRow(qa: CanonicalQaPair): Record<string, unknown> {
  return { id: qa.id, sub_scene_id: qa.subSceneId, dialogue_mode: qa.dialogueMode, trigger_text: qa.triggerText, trigger_speaker_role: qa.triggerSpeakerRole, scenario_hint: qa.scenarioHint, usage_note: qa.usageNote, learning_goal: qa.learningGoal, follow_ups: qa.followUps, vocabulary: qa.vocabulary, alternatives: qa.alternatives, audio_url: null, order: qa.order }
}
function materialized(): CanonicalSubSceneBundle {
  const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
  const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources
  const finalPairs = mergeResources(pairs, resources)
  const qaPairs = materializeQaPairs(HOTEL_CONTEXT, finalPairs)
  return { subSceneId: HOTEL_CONTEXT.subSceneId, qaPairs, questions: materializePractice(HOTEL_CONTEXT, qaPairs, PRACTICE_PROPOSAL.questions) }
}
const bundle = materialized()
const qaRow = rawQaRow(bundle.qaPairs[0])
const semanticQa = projectCanonicalForHash('qa_pair', qaRow)
const ZH = getLocaleConfig('zh')
const SCENE_ROW = { id: 'travel.hotel.test', name: 'Hotels & Accommodation', description: 'Ask for help with rooms, reservations and payment.', tags: ['hotel', 'payment'], category: 'travel', topic_id: 'travel.hotel', order: 1 }
const SCENE_ZH = { name: '酒店与住宿', description: '寻求有关房间、预订和付款的帮助。', tags: ['酒店', '付款'] }
const CO_ZH = { situation: '你带着预订来到酒店。前台现在有空，你想马上入住。', hint: '既然已经到达酒店，说明你现在想做什么。', intent: '告诉前台你已经到达，并请他们办理入住。' }
const listeningRow = (() => { const q = bundle.questions[2]; return { id: q.id, sub_scene_id: q.subSceneId, type: q.type, qa_id: q.qaId, order: q.order, level: q.level, content: q.content } })()
const LISTENING_TEXT_ZH: Record<string, string> = {
  'The speaker offers a way to pay.': '说话人提出了一种付款方式。',
  'The speaker asks you to leave.': '说话人请你离开。',
  'The speaker asks for your card.': '说话人要你交出银行卡。',
  'The speaker wants you to wait.': '说话人想让你稍等。',
}
const LISTENING_ZH = (() => { const c: Mutable = listeningRow.content; return { explanation: '服务员问你是否愿意刷卡付款，这是在提供一种付款方式，并不是让你离开、交出银行卡或等待。', intentOptions: c.intentOptions.map((o: Mutable) => ({ id: o.id, text: LISTENING_TEXT_ZH[o.text] })) } })()
const ZH_CLIENT = scriptedClient('translator-model', [QA_ZH])
const EDITOR = scriptedClient('zh-editor-model', [{ issues: [] }], true)

describe('overlay deterministic publication-contract gate', () => {
  it('accepts exact qa_pair support text with matching canonical IDs and trims only the payload', () => {
    const checked = checkOverlayDraft('qa_pair', semanticQa, QA_ZH, ZH)
    expect(checked.errors).toEqual([])
    expect(checked.payload).toEqual(QA_ZH)
    expect(semanticQa.triggerText).toBe('Can I check in now?')
    const padded = mutate(QA_ZH, (d) => { d.triggerTranslation = '  你好，我想办理入住。  '; d.vocabulary[1].meaning = ' 护照；出国旅行时用来证明身份的证件。 ' })
    const normalized = checkOverlayDraft('qa_pair', semanticQa, padded, ZH)
    expect(normalized.errors).toEqual([])
    expect(normalized.payload.triggerTranslation).toBe('你好，我想办理入住。')
    expect((normalized.payload.vocabulary as Mutable)[1].meaning).toBe('护照；出国旅行时用来证明身份的证件。')
  })
  it('accepts legacy QA without learningGoal only when the payload omits that optional field', () => {
    const legacyRow = mutate(qaRow, (d) => { d.learning_goal = null })
    const semantic = projectCanonicalForHash('qa_pair', legacyRow)
    const legacyPayload = mutate(QA_ZH, (d) => { delete d.learningGoal })
    expect(checkOverlayDraft('qa_pair', semantic, legacyPayload, ZH).errors).toEqual([])
    expect(checkOverlayDraft('qa_pair', semantic, QA_ZH, ZH).errors.join('\n')).toContain('top-level fields must be exactly')
  })
  it('rejects missing or extra top-level fields and never returns a partial payload', () => {
    const missing = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { delete d.usageNote }), ZH)
    expect(missing.payload).toBeNull()
    expect(missing.errors.join('\n')).toContain('top-level fields must be exactly: alternatives, followUps, learningGoal, scenarioHint, triggerTranslation, usageNote, vocabulary')
    expect(missing.errors.join('\n')).toContain('usageNote [missing_field]')
    const extra = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.acceptedResponses = ['Can I check in now?'] }), ZH)
    expect(extra.payload).toBeNull()
    expect(extra.errors.join('\n')).toContain('top-level fields must be exactly')
  })
  it('requires real Chinese support prose in every translatable field rather than copied English', () => {
    const top = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.learningGoal = 'Ask the receptionist to check you in.' }), ZH)
    expect(top.payload).toBeNull()
    expect(top.errors).toContain('/learningGoal must contain natural Simplified Chinese prose, not only Latin text or codes')
    const note = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.usageNote = 'Use check in when you arrive.' }), ZH)
    expect(note.payload).toBeNull(); expect(note.errors.join('\n')).toContain('/usageNote must contain natural')
    const nested = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.vocabulary[0].meaning = 'check in' }), ZH)
    expect(nested.payload).toBeNull(); expect(nested.errors.join('\n')).toContain('/vocabulary/0/meaning must contain natural')
    expect(checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.triggerTranslation = '你好，please check in。' }), ZH).errors).toEqual([])
  })
  it('rejects broken nested IDs, missing entries and leaked protected grading fields', () => {
    const wrongId = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.alternatives[0].id = 'alt_99' }), ZH)
    expect(wrongId.payload).toBeNull(); expect(wrongId.errors.length).toBeGreaterThan(0)
    expect(wrongId.errors.join('\n')).toContain('alternatives[0].id [unknown_id]')
    const missingAlt = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.alternatives.pop() }), ZH)
    expect(missingAlt.payload).toBeNull(); expect(missingAlt.errors.length).toBeGreaterThan(0)
    const leaked = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { d.vocabulary[0].isCorrect = true }), ZH)
    expect(leaked.payload).toBeNull(); expect(leaked.errors.length).toBeGreaterThan(0)
    const missingMeaning = checkOverlayDraft('qa_pair', semanticQa, mutate(QA_ZH, (d) => { delete d.followUps[0].translation }), ZH)
    expect(missingMeaning.payload).toBeNull(); expect(missingMeaning.errors.join('\n')).toContain('followUps[0].translation [missing_field]')
    for (const bad of [null, [], 'hello', 42]) expect(checkOverlayDraft('qa_pair', semanticQa, bad, ZH)).toEqual({ errors: ['payload must be a JSON object'], payload: null })
  })
  it('enforces the same complete contract for scene tags and translated protected-free practice rows', () => {
    const semanticScene = projectCanonicalForHash('scene', SCENE_ROW)
    expect(checkOverlayDraft('scene', semanticScene, SCENE_ZH, ZH).errors).toEqual([])
    expect(checkOverlayDraft('scene', semanticScene, mutate(SCENE_ZH, (d) => { d.tags.pop() }), ZH).errors.length).toBeGreaterThan(0)
    expect(checkOverlayDraft('scene', semanticScene, mutate(SCENE_ZH, (d) => { d.tags[1] = 'payment' }), ZH).errors).toContain('/tags/1 must contain natural Simplified Chinese prose, not only Latin text or codes')
    const semanticCo = projectCanonicalForHash('practice_question', bundle.questions[0])
    expect(checkOverlayDraft('practice_question', semanticCo, CO_ZH, ZH).errors).toEqual([])
    expect(checkOverlayDraft('practice_question', semanticCo, { situation: CO_ZH.situation }, ZH).errors.join('\n')).toContain('top-level fields must be exactly: hint, intent, situation')
    expect(checkOverlayDraft('practice_question', semanticCo, mutate(CO_ZH, (d) => { d.acceptedResponses = ['I would like to check in, please.'] }), ZH).payload).toBeNull()
    const semanticListening = projectCanonicalForHash('practice_question', listeningRow)
    expect(checkOverlayDraft('practice_question', semanticListening, LISTENING_ZH, ZH).errors).toEqual([])
    expect(checkOverlayDraft('practice_question', semanticListening, mutate(LISTENING_ZH, (d) => { d.intentOptions[0].isCorrect = true }), ZH).payload).toBeNull()
    expect(checkOverlayDraft('practice_question', semanticListening, mutate(LISTENING_ZH, (d) => { d.intentOptions.pop() }), ZH).payload).toBeNull()
    expect(checkOverlayDraft('practice_question', semanticListening, mutate(LISTENING_ZH, (d) => { d.intentOptions[0].text = 'A way to pay.' }), ZH).errors.length).toBeGreaterThan(0)
  })
  it('refuses an unsupported target language when asked to gate directly', () => {
    expect(() => checkOverlayDraft('qa_pair', semanticQa, QA_ZH, getLocaleConfig('en'))).toThrow('OVERLAY_LANGUAGE_GATE_UNSUPPORTED')
  })
})

describe('overlay English canonical -> support translation orchestrator', () => {
  it('translates one canonical qa_pair from projected English and returns a draft tied to its source hash', async () => {
    const client = scriptedClient('translator-model', [QA_ZH])
    const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const result = await generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer })
    expect(result).toMatchObject({ entityType: 'qa_pair', canonicalId: qaRow.id, locale: 'zh', payload: QA_ZH, model: 'translator-model', promptVersion: OVERLAY_PROMPT_VERSION })
    expect(result.sourceHash).toBe(computeContentSourceHash('qa_pair', qaRow, 'v1'))
    expect(result.sourceHash).toMatch(/^[a-f0-9]{64}$/)
    expect(checkOverlayDraft('qa_pair', semanticQa, result.payload, ZH).errors).toEqual([])
    expect(client.requests).toHaveLength(1); expect(reviewer.requests).toHaveLength(1)
    expect(client.requests[0].system).toBe(overlaySystem('qa_pair', ZH))
    expect(client.requests[0].system).toContain('Simplified Chinese')
    expect(client.requests[0].user).toBe(buildOverlayUser('qa_pair', semanticQa, ZH, []))
    expect(client.requests[0].user).toContain('Can I check in now?')
    expect(client.requests[0].user).not.toContain('你好，我想办理入住。')
    expect(reviewer.requests[0].system).toBe(REVIEW_OVERLAY_SYSTEM)
    expect(reviewer.requests[0].user).toContain('你刚到酒店前台')
    expect(result).not.toHaveProperty('status')
  })
  it('binds sourceHash to the canonical meaning and not to translation text', async () => {
    const run = async (row: Record<string, unknown>) => generateOverlay('qa_pair', row, 'zh', { client: scriptedClient('translator-model', [QA_ZH]), reviewer: scriptedClient('zh-editor-model', [{ issues: [] }], true) })
    const one = await run(qaRow); const two = await run(qaRow)
    expect(one.sourceHash).toBe(two.sourceHash)
    const changed = await run(mutate(qaRow, (d) => { d.trigger_text = 'May I check in now?' }))
    expect(changed.sourceHash).not.toBe(one.sourceHash)
    expect(changed.payload).toEqual(QA_ZH)
  })
  it('supports a legacy canonical QA without learningGoal by expecting its smaller overlay field set', async () => {
    const legacyRow = mutate(qaRow, (d) => { d.learning_goal = null })
    const legacyPayload = mutate(QA_ZH, (d) => { delete d.learningGoal })
    const client = scriptedClient('translator-model', [legacyPayload]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const result = await generateOverlay('qa_pair', legacyRow, 'zh', { client, reviewer })
    expect(result.payload).toEqual(legacyPayload)
    expect(result.payload).not.toHaveProperty('learningGoal')
    expect(client.requests[0].user).toContain('"learningGoal": null')
    expect(result.sourceHash).toBe(computeContentSourceHash('qa_pair', legacyRow, 'v1'))
  })
  it('handles controlled-output and listening practice rows without translating protected answers', async () => {
    const coClient = scriptedClient('translator-model', [CO_ZH]); const coReviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const co = await generateOverlay('practice_question', bundle.questions[0], 'zh', { client: coClient, reviewer: coReviewer })
    expect(co.payload).toEqual(CO_ZH); expect(co.payload).not.toHaveProperty('acceptedResponses'); expect(co.payload).not.toHaveProperty('scaffold')
    expect(co.sourceHash).toBe(computeContentSourceHash('practice_question', bundle.questions[0], 'v1'))
    expect(coClient.requests[0].user).toContain('CONTROLLED_OUTPUT'); expect(coClient.requests[0].system).toContain('protected')
    const liClient = scriptedClient('translator-model', [LISTENING_ZH]); const liReviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const li = await generateOverlay('practice_question', listeningRow, 'zh', { client: liClient, reviewer: liReviewer })
    expect(li.payload).toEqual(LISTENING_ZH)
    expect((li.payload.intentOptions as Mutable[]).every((o) => o.id && typeof o.text === 'string' && !('isCorrect' in o))).toBe(true)
    expect((li.payload.intentOptions as Mutable[]).map((o) => o.id)).toEqual((listeningRow.content as Mutable).intentOptions.map((o: Mutable) => o.id))
    expect(liClient.requests[0].user).toContain('The speaker offers a way to pay.')
    expect(liClient.requests[0].system).toContain('no isCorrect')
  })
  it('localizes display-only scene tags in canonical order and count', async () => {
    const client = scriptedClient('translator-model', [SCENE_ZH]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const result = await generateOverlay('scene', SCENE_ROW, 'zh', { client, reviewer })
    expect(result.payload).toEqual(SCENE_ZH)
    expect(result.sourceHash).toBe(computeContentSourceHash('scene', SCENE_ROW, 'v1'))
    expect(result.entityType).toBe('scene')
  })
  it('rejects unsupported locale/entity and non-independent reviewers before any translation call', async () => {
    const cases: [string, string, Mutable, string][] = [['unknown locale', 'qa_pair', qaRow, 'fr'], ['English needs no overlay', 'qa_pair', qaRow, 'en'], ['unsupported domain', 'phrase', qaRow, 'zh'], ['missing canonical id', 'qa_pair', mutate(qaRow, (d) => { d.id = '  ' }), 'zh']]
    for (const [label, type, row, locale] of cases) {
      const client = scriptedClient('translator-model', [QA_ZH]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
      await expect(generateOverlay(type as Mutable, row, locale, { client, reviewer }), label).rejects.toThrow()
      expect(client.requests, label).toHaveLength(0); expect(reviewer.requests, label).toHaveLength(0)
    }
    await expect(generateOverlay('qa_pair', qaRow, 'zh', { client: { ...ZH_CLIENT, reviewer: true }, reviewer: { ...EDITOR, model: 'translator-model' } })).rejects.toThrow('REVIEWER_MUST_DIFFER_FROM_GENERATOR')
    const client = scriptedClient('translator-model', [QA_ZH]); const notIndependent = scriptedClient('zh-editor-model', [{ issues: [] }], false)
    await expect(generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer: notIndependent })).rejects.toThrow('REVIEWER_MUST_BE_INDEPENDENT_CLIENT')
    expect(client.requests).toHaveLength(0); expect(notIndependent.requests).toHaveLength(0)
  })
  it('retries a draft that copies English into Chinese, feeds back the failed field, and reviews only the passing draft', async () => {
    const bad = mutate(QA_ZH, (d) => { d.triggerTranslation = 'Hello, I would like to check in.' })
    const client = scriptedClient('translator-model', [bad, QA_ZH]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true); const events: Mutable[] = []
    const result = await generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer, onEvent: (e) => events.push(e) })
    expect(result.payload).toEqual(QA_ZH)
    expect(client.requests).toHaveLength(2); expect(reviewer.requests).toHaveLength(1)
    expect(client.requests[1].user).toContain('/triggerTranslation must contain natural Simplified Chinese prose')
    expect(events.map((e) => e.event)).toEqual(['overlay_model_request', 'overlay_gate_rejected', 'overlay_model_request', 'overlay_review_request', 'overlay_review_passed'])
    expect(events[1]).toMatchObject({ attempt: 1, totalErrors: 1 })
  })
  it('exhausting deterministic attempts throws a structured failure without calling the reviewer or returning a draft', async () => {
    const bad = mutate(QA_ZH, (d) => { delete d.scenarioHint })
    const client = scriptedClient('translator-model', [bad, bad]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [] }], true)
    const error = await generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer, maxAttempts: 2 }).catch((e) => e)
    expect(error).toBeInstanceOf(OverlayQualityError)
    expect(error.stage).toBe('deterministic'); expect(error.details.length).toBeGreaterThan(0)
    expect(error.message).toContain('OVERLAY_QUALITY_FAILED [deterministic]')
    expect(error.message).toContain('top-level fields must be exactly')
    expect(client.requests).toHaveLength(2); expect(reviewer.requests).toHaveLength(0)
  })
  it('retries semantic blockers with review feedback and only returns when the independent editor passes', async () => {
    const revised = mutate(QA_ZH, (d) => { d.triggerTranslation = '您好，我想办理入住。' })
    const blocker = { path: '/usageNote', code: 'TONE_SHIFT', severity: 'blocker', reason: 'The usage note sounds too commanding for a polite learner request.' }
    const client = scriptedClient('translator-model', [QA_ZH, revised]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [blocker, { severity: 'minor', code: 'STYLE', path: '/triggerTranslation', reason: 'Could be friendlier.' }] }, { issues: [] }], true)
    const events: Mutable[] = []
    const result = await generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer, onEvent: (e) => events.push(e) })
    expect(result.payload).toEqual(revised)
    expect(client.requests).toHaveLength(2); expect(reviewer.requests).toHaveLength(2)
    expect(client.requests[1].user).toContain('/usageNote [TONE_SHIFT] The usage note sounds too commanding')
    expect(client.requests[1].user).not.toContain('Could be friendlier')
    expect(reviewer.requests[1].user).toContain('您好，我想办理入住。')
    expect(events.map((e) => e.event)).toEqual(['overlay_model_request', 'overlay_review_request', 'overlay_semantic_review_rejected', 'overlay_model_request', 'overlay_review_request', 'overlay_review_passed'])
  })
  it('fails closed when semantic blockers persist and never accepts an invalid review envelope', async () => {
    const blocker = { path: '/vocabulary/0/meaning', code: 'WRONG_MEANING', severity: 'blocker', reason: 'This means checking out, not checking in.' }
    const client = scriptedClient('translator-model', [QA_ZH, QA_ZH]); const reviewer = scriptedClient('zh-editor-model', [{ issues: [blocker] }, { issues: [blocker] }], true)
    const error = await generateOverlay('qa_pair', qaRow, 'zh', { client, reviewer, maxAttempts: 2 }).catch((e) => e)
    expect(error).toBeInstanceOf(OverlayQualityError)
    expect(error.stage).toBe('semantic-review'); expect(error.message).toContain('OVERLAY_QUALITY_FAILED [semantic-review]')
    expect(error.message).toContain('WRONG_MEANING'); expect(error.message).toContain('means checking out')
    expect(client.requests).toHaveLength(2); expect(reviewer.requests).toHaveLength(2)
    for (const response of [
      { issues: null },
      { issues: [{ path: '/usageNote', code: 'TONE_SHIFT', severity: 'BLOCKER', reason: 'This shifts the tone.' }] },
      { issues: [{ path: '/usageNote', code: 'TONE_SHIFT', severity: 'blocker', reason: '   ' }] },
      { issues: [{ path: '/usageNote', reason: 'Tone is wrong but severity was omitted.' }] },
      { issues: [{ path: '/usageNote', code: 'TONE_SHIFT', severity: 'minor', reason: '' }] },
    ]) {
      const malformed = scriptedClient('zh-editor-model', [response], true); const once = scriptedClient('translator-model', [QA_ZH])
      await expect(generateOverlay('qa_pair', qaRow, 'zh', { client: once, reviewer: malformed }), JSON.stringify(response)).rejects.toThrow('REVIEW_RESPONSE_INVALID')
      expect(once.requests).toHaveLength(1); expect(malformed.requests).toHaveLength(1)
    }
  })
})
