import { describe, expect, it } from 'vitest'
import { isDeepStrictEqual } from 'node:util'
import { createOverlayRepository, type StoredOverlay } from '../../../prepare/scene-v6/overlay'
import { materializeQaPairs, mergeResources } from '../../../prepare/scene-v6/validate'
import { validateQaProposal, validateResourceProposal } from '../../../prepare/scene-v6/validate'
import { computeContentSourceHash } from '../../../src/lib/i18n/content-hash'
import { OVERLAY_PROMPT_VERSION, type CanonicalQaPair, type OverlayGenerationResult } from '../../../prepare/scene-v6/types'
import { HOTEL_CONTEXT, QA_PROPOSAL, QA_ZH, RESOURCE_PROPOSAL } from './fixtures'

type Mutable = any
type StoredRow = StoredOverlay & { reviewed_at: string | null }
function mutate<T>(source: T, change: (draft: Mutable) => void): T { const draft = structuredClone(source) as Mutable; change(draft); return draft as T }
function rawQaRow(qa: CanonicalQaPair): Record<string, unknown> { return { id: qa.id, sub_scene_id: qa.subSceneId, dialogue_mode: qa.dialogueMode, trigger_text: qa.triggerText, trigger_speaker_role: qa.triggerSpeakerRole, scenario_hint: qa.scenarioHint, usage_note: qa.usageNote, learning_goal: qa.learningGoal, follow_ups: qa.followUps, vocabulary: qa.vocabulary, alternatives: qa.alternatives, audio_url: null, order: qa.order } }
const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources
const materializedQa = materializeQaPairs(HOTEL_CONTEXT, mergeResources(pairs, resources))
const QA_ROW = rawQaRow(materializedQa[0])
const QA_ID = String(QA_ROW.id)
const HASH = computeContentSourceHash('qa_pair', QA_ROW, 'v1')
const VALID_RESULT: OverlayGenerationResult = { entityType: 'qa_pair', canonicalId: QA_ID, locale: 'zh', payload: QA_ZH, sourceHash: HASH, model: 'translator-model', promptVersion: OVERLAY_PROMPT_VERSION }
const keyOf = (type: string, id: string, locale: string) => type + '|' + id + '|' + locale

function overlayHarness(seedRows: Record<string, unknown>[] = [QA_ROW]) {
  const canonical = new Map(seedRows.map((row) => [String(row.id), row]))
  const store = new Map<string, StoredRow>()
  const calls: { text: string; params: unknown[] }[] = []
  const options: { insertReturnsEmpty?: boolean; updateReturnsEmpty?: boolean; beforeUpdate?: () => void } = {}
  const query = async (text: string, params: unknown[] = []): Promise<unknown[]> => {
    calls.push({ text, params })
    if (text.startsWith('SELECT row_to_json(t) AS row FROM qa_pairs t WHERE t.id = $1')) {
      const row = canonical.get(String(params[0])); return row ? [{ row: JSON.stringify(row) }] : []
    }
    if (text.startsWith('SELECT entity_type, entity_id, locale, payload, status, source_hash, hash_version, source, model, prompt_version FROM content_localizations')) {
      const found = store.get(keyOf(String(params[0]), String(params[1]), String(params[2])))
      return found ? [{ entity_type: found.entityType, entity_id: found.entityId, locale: found.locale, payload: JSON.stringify(found.payload), status: found.status, source_hash: found.sourceHash, hash_version: found.hashVersion, source: found.source, model: found.model, prompt_version: found.promptVersion }] : []
    }
    if (text.startsWith('INSERT INTO content_localizations')) {
      if (options.insertReturnsEmpty) return []
      const [entityType, entityId, locale, payload, sourceHash, model, promptVersion] = params as string[]
      if (!text.includes("VALUES ($1,$2,$3,$4::jsonb,'draft',$5,'v1','llm',$6,$7,NULL)")) throw new Error('TEST_UNEXPECTED_INSERT_VALUES')
      if (!text.includes('WHERE content_localizations.status = \'draft\' AND content_localizations.source = \'llm\' RETURNING entity_id')) throw new Error('TEST_MISSING_UPSERT_GUARD')
      const key = keyOf(entityType, entityId, locale); const existing = store.get(key)
      if (existing && !(existing.status === 'draft' && existing.source === 'llm')) return []
      store.set(key, { entityType: entityType as StoredOverlay['entityType'], entityId, locale, payload: JSON.parse(payload), status: 'draft', sourceHash, hashVersion: 'v1', source: 'llm', model, promptVersion, reviewed_at: null })
      return [{ entity_id: entityId }]
    }
    if (text.startsWith("WITH canonical_guard AS (SELECT c.id FROM qa_pairs c WHERE c.id = $2 AND to_jsonb(c) = $6::jsonb FOR UPDATE) UPDATE content_localizations SET status = 'published'")) {
      // Runs after repository validation but before the fake statement sees its snapshot, simulating a concurrent canonical edit.
      options.beforeUpdate?.()
      if (options.updateReturnsEmpty) return []
      const [entityType, entityId, locale, expectedHash, expectedPayload, expectedCanonical] = params as string[]
      if (!text.includes("AND status = 'draft' AND source = 'llm' AND source_hash = $4 AND hash_version = 'v1' AND payload = $5::jsonb AND EXISTS (SELECT 1 FROM canonical_guard) RETURNING entity_id")) throw new Error('TEST_MISSING_PUBLISH_GUARD')
      const canonicalRow = canonical.get(String(entityId))
      if (!canonicalRow || !isDeepStrictEqual(canonicalRow, JSON.parse(expectedCanonical))) return []
      const key = keyOf(entityType, entityId, locale); const existing = store.get(key)
      if (!existing || existing.status !== 'draft' || existing.source !== 'llm' || existing.sourceHash !== expectedHash || existing.hashVersion !== 'v1' || !isDeepStrictEqual(existing.payload, JSON.parse(expectedPayload))) return []
      store.set(key, { ...existing, status: 'published', reviewed_at: '2026-12-29T22:00:00.000Z' })
      return [{ entity_id: entityId }]
    }
    throw new Error('TEST_UNEXPECTED_QUERY: ' + text.slice(0, 90))
  }
  function seedOverlay(state: StoredOverlay) { store.set(keyOf(state.entityType, state.entityId, state.locale), { ...state, reviewed_at: null }) }
  return { canonical, store, calls, options, query, repo: createOverlayRepository('', query), seedOverlay }
}
const inserts = (h: ReturnType<typeof overlayHarness>) => h.calls.filter((c) => c.text.startsWith('INSERT INTO content_localizations'))
const updates = (h: ReturnType<typeof overlayHarness>) => h.calls.filter((c) => c.text.startsWith('WITH canonical_guard AS (') && c.text.includes("UPDATE content_localizations SET status = 'published'"))

describe('overlay repository draft boundary', () => {
  it('saves only a validated normalized payload as an llm draft with tamper-resistant provenance', async () => {
    const h = overlayHarness()
    const padded = mutate(QA_ZH, (d) => { d.triggerTranslation = '  你好，我想办理入住。  '; d.vocabulary[1].meaning = ' 护照；出国旅行时用来证明身份的证件。 ' })
    const saved = await h.repo.saveDraft({ ...VALID_RESULT, payload: padded, model: '  translator-model  ', promptVersion: '  overlay-v6.1  ' })
    expect(saved).toMatchObject({ entityType: 'qa_pair', entityId: QA_ID, locale: 'zh', status: 'draft', source: 'llm', sourceHash: HASH, hashVersion: 'v1', model: 'translator-model', promptVersion: 'overlay-v6.1' })
    expect(saved.payload.triggerTranslation).toBe('你好，我想办理入住。')
    expect((saved.payload.vocabulary as Mutable)[1].meaning).toBe('护照；出国旅行时用来证明身份的证件。')
    const write = inserts(h); expect(write).toHaveLength(1); expect(h.calls).toHaveLength(4)
    expect(write[0].params).toEqual(['qa_pair', QA_ID, 'zh', JSON.stringify(saved.payload), HASH, 'translator-model', 'overlay-v6.1'])
    expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.reviewed_at).toBeNull()
  })
  it('allows the pipeline to refresh its own llm draft while keeping it unpublished and unreviewed', async () => {
    const h = overlayHarness(); const first = await h.repo.saveDraft(VALID_RESULT)
    const revised = mutate(QA_ZH, (d) => { d.triggerTranslation = '您好，我想办理入住。' })
    const second = await h.repo.saveDraft({ ...VALID_RESULT, payload: revised, model: 'second-model', promptVersion: 'overlay-v6.2' })
    expect(second.payload).toEqual(revised); expect(second.status).toBe('draft'); expect(second.model).toBe('second-model'); expect(second.promptVersion).toBe('overlay-v6.2')
    expect(second).not.toEqual(first); expect(inserts(h)).toHaveLength(2)
    expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.reviewed_at).toBeNull()
  })
  it('refuses to overwrite published or non-llm rows before issuing any write', async () => {
    for (const [status, source] of [['published', 'llm'], ['draft', 'legacy_zh'], ['draft', 'manual'], ['draft', 'runtime'], ['published', 'manual'], ['stale', 'llm']]) {
      const h = overlayHarness()
      h.seedOverlay({ entityType: 'qa_pair', entityId: QA_ID, locale: 'zh', payload: { legacy: 'protected' }, status, sourceHash: HASH, hashVersion: 'v1', source, model: 'other', promptVersion: 'v0' })
      await expect(h.repo.saveDraft(VALID_RESULT), status + '/' + source).rejects.toThrow('OVERLAY_WRITE_PROTECTED')
      expect(inserts(h), status + '/' + source).toHaveLength(0)
      expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))).toMatchObject({ status, source, payload: { legacy: 'protected' } })
    }
  })
  it('fails closed when the guarded upsert reports that a concurrent row won the race', async () => {
    const h = overlayHarness(); h.options.insertReturnsEmpty = true
    await expect(h.repo.saveDraft(VALID_RESULT)).rejects.toThrow('OVERLAY_DRAFT_WRITE_REJECTED')
    expect(inserts(h)).toHaveLength(1); expect(h.store.size).toBe(0)
  })
  it('recomputes canonical hash and the publication contract at the repository boundary before writing', async () => {
    const stale = overlayHarness()
    await expect(stale.repo.saveDraft({ ...VALID_RESULT, sourceHash: '0'.repeat(64) })).rejects.toThrow('OVERLAY_DRAFT_STALE_BEFORE_SAVE')
    expect(stale.calls).toHaveLength(1); expect(inserts(stale)).toHaveLength(0)
    const moved = overlayHarness(); const oldHash = computeContentSourceHash('qa_pair', moved.canonical.get(QA_ID), 'v1'); moved.canonical.set(QA_ID, mutate(QA_ROW, (d) => { d.trigger_text = 'May I check in now?' }))
    await expect(moved.repo.saveDraft({ ...VALID_RESULT, sourceHash: oldHash })).rejects.toThrow('OVERLAY_DRAFT_STALE_BEFORE_SAVE'); expect(inserts(moved)).toHaveLength(0)
    const bad = overlayHarness(); const invalid = mutate(QA_ZH, (d) => { d.triggerTranslation = 'Hello, I would like to check in.' })
    await expect(bad.repo.saveDraft({ ...VALID_RESULT, payload: invalid })).rejects.toThrow(/OVERLAY_DRAFT_INVALID: .*triggerTranslation must contain natural Simplified Chinese/)
    expect(bad.calls).toHaveLength(1); expect(inserts(bad)).toHaveLength(0)
    const leaked = overlayHarness(); const withAnswer = mutate(QA_ZH, (d) => { d.acceptedResponses = ['Can I check in now?'] })
    await expect(leaked.repo.saveDraft({ ...VALID_RESULT, payload: withAnswer })).rejects.toThrow('OVERLAY_DRAFT_INVALID'); expect(inserts(leaked)).toHaveLength(0)
    const skewed = overlayHarness(); const missing = mutate(QA_ZH, (d) => { d.alternatives.pop() })
    await expect(skewed.repo.saveDraft({ ...VALID_RESULT, payload: missing })).rejects.toThrow('OVERLAY_DRAFT_INVALID'); expect(inserts(skewed)).toHaveLength(0)
  })
  it('rejects missing provenance, ids, target locales, unsupported domains and missing canonical rows', async () => {
    for (const [label, change, message] of [
      ['blank model', (d: Mutable) => { d.model = '  ' }, 'OVERLAY_DRAFT_PROVENANCE_MISSING'], ['blank prompt', (d: Mutable) => { d.promptVersion = '' }, 'OVERLAY_DRAFT_PROVENANCE_MISSING'], ['blank id', (d: Mutable) => { d.canonicalId = '   ' }, 'OVERLAY_CANONICAL_ID_MISSING'], ['target language', (d: Mutable) => { d.locale = 'en' }, 'OVERLAY_LOCALE_IS_CANONICAL_TARGET'], ['unknown language', (d: Mutable) => { d.locale = 'fr' }, 'OVERLAY_LOCALE_UNSUPPORTED'], ['foreign domain', (d: Mutable) => { d.entityType = 'phrase' }, 'OVERLAY_UNSUPPORTED_ENTITY_TYPE'],
    ] as [string, (d: Mutable) => void, string][]) {
      const h = overlayHarness(); await expect(h.repo.saveDraft(mutate(VALID_RESULT, change)), label).rejects.toThrow(message); expect(h.calls, label).toHaveLength(0)
    }
    const missing = overlayHarness([]); await expect(missing.repo.saveDraft(VALID_RESULT)).rejects.toThrow('OVERLAY_CANONICAL_ROW_NOT_FOUND'); expect(missing.calls).toHaveLength(1); expect(inserts(missing)).toHaveLength(0)
    expect(() => createOverlayRepository('   ')).toThrow('MISSING_DATABASE_URL')
  })
})

describe('overlay repository publish boundary', () => {
  it('publishes a reviewed llm draft only after re-reading canonical and re-validating the exact payload', async () => {
    const h = overlayHarness(); const padded = mutate(QA_ZH, (d) => { d.triggerTranslation = '  你好，我想办理入住。  ' })
    const saved = await h.repo.saveDraft({ ...VALID_RESULT, payload: padded, model: '  translator-model  ' })
    expect(saved.payload.triggerTranslation).toBe('你好，我想办理入住。')
    const published = await h.repo.publishDraft('qa_pair', QA_ID, 'zh')
    expect(published).toEqual({ entityType: 'qa_pair', canonicalId: QA_ID, locale: 'zh', payload: QA_ZH, sourceHash: HASH, model: 'translator-model', promptVersion: 'overlay-v6.1' })
    expect(published).not.toHaveProperty('status')
    expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))).toMatchObject({ status: 'published', source: 'llm', model: 'translator-model' })
    expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.reviewed_at).toBe('2026-12-29T22:00:00.000Z')
    expect(updates(h)).toHaveLength(1)
    expect(updates(h)[0].params).toEqual(['qa_pair', QA_ID, 'zh', HASH, JSON.stringify(QA_ZH), JSON.stringify(QA_ROW)])
  })
  it('never publishes an absent row or a row that is not an llm draft', async () => {
    const absent = overlayHarness(); await expect(absent.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_DRAFT_NOT_FOUND'); expect(updates(absent)).toHaveLength(0)
    for (const [status, source] of [['published', 'llm'], ['draft', 'legacy_zh'], ['draft', 'manual'], ['draft', 'runtime'], ['published', 'manual'], ['stale', 'llm']]) {
      const h = overlayHarness()
      h.seedOverlay({ entityType: 'qa_pair', entityId: QA_ID, locale: 'zh', payload: QA_ZH, status, sourceHash: HASH, hashVersion: 'v1', source, model: 'legacy', promptVersion: 'v0' })
      await expect(h.repo.publishDraft('qa_pair', QA_ID, 'zh'), status + '/' + source).rejects.toThrow('OVERLAY_PUBLISH_REQUIRES_LLM_DRAFT')
      expect(updates(h), status + '/' + source).toHaveLength(0); expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.status).toBe(status)
    }
  })
  it('refuses stale drafts when canonical meaning or the hash version changed since generation', async () => {
    const moved = overlayHarness(); await moved.repo.saveDraft(VALID_RESULT); moved.canonical.set(QA_ID, mutate(QA_ROW, (d) => { d.scenario_hint = d.scenario_hint + ' ' }))
    await expect(moved.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_DRAFT_STALE'); expect(updates(moved)).toHaveLength(0)
    expect(moved.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.status).toBe('draft')
    const key = keyOf('qa_pair', QA_ID, 'zh')
    const versioned = overlayHarness(); await versioned.repo.saveDraft(VALID_RESULT); versioned.store.get(key)!.hashVersion = 'v0'
    await expect(versioned.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_DRAFT_STALE'); expect(updates(versioned)).toHaveLength(0)
    const badSource = overlayHarness(); await badSource.repo.saveDraft(VALID_RESULT); badSource.store.get(key)!.sourceHash = 'f'.repeat(64)
    await expect(badSource.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_DRAFT_STALE'); expect(updates(badSource)).toHaveLength(0)
  })
  it('revalidates stored draft content at publish time and rejects direct tampering', async () => {
    const missing = overlayHarness(); await missing.repo.saveDraft(VALID_RESULT); const mkey = keyOf('qa_pair', QA_ID, 'zh'); delete (missing.store.get(mkey)!.payload as Mutable).scenarioHint
    await expect(missing.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow(/OVERLAY_DRAFT_INVALID: .*scenarioHint/); expect(updates(missing)).toHaveLength(0); expect(missing.store.get(mkey)?.status).toBe('draft')
    const copied = overlayHarness(); await copied.repo.saveDraft(VALID_RESULT); const ckey = keyOf('qa_pair', QA_ID, 'zh'); (copied.store.get(ckey)!.payload as Mutable).triggerTranslation = 'Hello, I would like to check in.'
    await expect(copied.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow(/OVERLAY_DRAFT_INVALID: .*triggerTranslation must contain natural Simplified Chinese/); expect(updates(copied)).toHaveLength(0)
    const leaked = overlayHarness(); await leaked.repo.saveDraft(VALID_RESULT); const lkey = keyOf('qa_pair', QA_ID, 'zh'); (leaked.store.get(lkey)!.payload as Mutable).acceptedResponses = ['Can I check in now?']
    await expect(leaked.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_DRAFT_INVALID'); expect(updates(leaked)).toHaveLength(0); expect(leaked.store.get(lkey)?.status).toBe('draft')
  })
  it('rejects publication when canonical meaning changes after validation but before the guarded UPDATE locks it', async () => {
    const h = overlayHarness(); await h.repo.saveDraft(VALID_RESULT); const key = keyOf('qa_pair', QA_ID, 'zh')
    h.options.beforeUpdate = () => { h.canonical.set(QA_ID, mutate(QA_ROW, (d) => { d.usage_note = String(d.usage_note) + ' Edited concurrently.' })) }
    await expect(h.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_PUBLISH_STATE_CHANGED')
    const writes = updates(h); expect(writes).toHaveLength(1); expect(writes[0].params).toHaveLength(6)
    expect(writes[0].text).toContain('SELECT c.id FROM qa_pairs c WHERE c.id = $2 AND to_jsonb(c) = $6::jsonb FOR UPDATE')
    expect(writes[0].text).toContain('AND EXISTS (SELECT 1 FROM canonical_guard) RETURNING entity_id')
    expect(writes[0].params[5]).toBe(JSON.stringify(QA_ROW)); expect(JSON.parse(String(writes[0].params[5])).usage_note).not.toContain('Edited concurrently.')
    expect(h.store.get(key)).toMatchObject({ status: 'draft', reviewed_at: null }); expect(h.canonical.get(QA_ID)).toMatchObject({ usage_note: expect.stringContaining('Edited concurrently.') })
  })
  it('fails closed if the guarded UPDATE matches no unchanged draft row', async () => {
    const h = overlayHarness(); await h.repo.saveDraft(VALID_RESULT); h.options.updateReturnsEmpty = true
    await expect(h.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_PUBLISH_STATE_CHANGED')
    expect(updates(h)).toHaveLength(1); expect(h.store.get(keyOf('qa_pair', QA_ID, 'zh'))?.status).toBe('draft')
  })
  it('rejects invalid publish requests and missing canonical rows before any update', async () => {
    for (const [label, type, locale, message] of [['unsupported domain', 'phrase', 'zh', 'OVERLAY_UNSUPPORTED_ENTITY_TYPE'], ['target language', 'qa_pair', 'en', 'OVERLAY_LOCALE_IS_CANONICAL_TARGET'], ['unknown locale', 'qa_pair', 'fr', 'OVERLAY_LOCALE_UNSUPPORTED']] as const) {
      const h = overlayHarness(); await expect(h.repo.publishDraft(type as Mutable, QA_ID, locale), label).rejects.toThrow(message); expect(h.calls, label).toHaveLength(0)
    }
    const missing = overlayHarness([]); await expect(missing.repo.publishDraft('qa_pair', QA_ID, 'zh')).rejects.toThrow('OVERLAY_CANONICAL_ROW_NOT_FOUND'); expect(updates(missing)).toHaveLength(0); expect(missing.calls).toHaveLength(1)
    const absent = overlayHarness(); await expect(absent.repo.publishDraft('qa_pair', 'travel.hotel.missing', 'zh')).rejects.toThrow('OVERLAY_CANONICAL_ROW_NOT_FOUND'); expect(absent.calls).toHaveLength(1); expect(updates(absent)).toHaveLength(0)
  })
})
