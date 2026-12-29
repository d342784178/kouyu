import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isOverlayIdAlignmentFailure,
  validateOverlayForPublish,
  validateOverlayPayload,
} from '@/lib/i18n/overlay-contracts'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'
import { resetI18nMetrics, snapshotI18nMetrics } from '@/lib/i18n/observability'

const dbState = vi.hoisted(() => ({ rows: [] as Record<string, any>[] }))
vi.mock('@/lib/db', () => ({
  db: { select: () => ({ from: () => ({ where: async () => dbState.rows }) }) },
}))

import { isUsableOverlay, loadUsableOverlays } from '@/lib/db/localizations'

const topic = { id: 't1', name: 'Ordering coffee', description: 'At a cafe' }
const qa = {
  id: 'qa1',
  triggerText: 'Can I get a large latte?',
  scenarioHint: 'Ordering at a cafe',
  usageNote: 'Polite request',
  learningGoal: 'Order a drink',
  follow_ups: [{ id: 'fu_1', text: 'Sure.' }, { id: 'fu_2', text: 'Anything else?' }],
  alternatives: [{ id: 'alt_1', text: 'A large latte, please.', level: 1 }],
  vocabulary: [{ id: 'v_1', word: 'latte', meaning: 'Coffee and milk', level: 1 }],
}
const qaFull = {
  triggerTranslation: '可以给我一杯大杯拿铁吗？',
  scenarioHint: '在咖啡馆点单',
  usageNote: '礼貌请求',
  followUps: [{ id: 'fu_2', translation: '还要别的吗？' }, { id: 'fu_1', translation: '好的。' }],
  alternatives: [{ id: 'alt_1', translation: '请给我一杯大杯拿铁。' }],
  vocabulary: [{ id: 'v_1', meaning: '拿铁' }],
}

const issuesOf = (result: ReturnType<typeof validateOverlayPayload>) =>
  result.ok ? [] : result.issues.map((issue) => `${issue.code}@${issue.path}`)

describe('overlay contracts: render compatibility vs publish completeness', () => {
  it('legacy partial topic is renderable yet cannot be newly published', () => {
    const partial = { name: '点咖啡' }
    expect(validateOverlayPayload('topic', topic, partial).ok).toBe(true)
    expect(issuesOf(validateOverlayForPublish('topic', topic, partial))).toContain('missing_field@description')
    expect(validateOverlayForPublish('topic', topic, { name: '点咖啡', description: '在咖啡馆' }).ok).toBe(true)
  })

  it('rejects wrong JSON types, blanks, unknown/protected keys and empty published rows', () => {
    expect(issuesOf(validateOverlayPayload('topic', topic, []))).toContain('not_object@$')
    expect(issuesOf(validateOverlayPayload('topic', topic, {}))).toContain('empty_payload@$')
    expect(issuesOf(validateOverlayPayload('topic', topic, { name: 123, description: null }))).toEqual(
      expect.arrayContaining(['invalid_type@name', 'invalid_type@description']),
    )
    expect(issuesOf(validateOverlayPayload('topic', topic, { name: '   ' }))).toContain('empty_string@name')
    // Canonical and judging fields are not overlay keys.
    expect(issuesOf(validateOverlayPayload('topic', topic, { name: '点咖啡', id: 'other', description: 'x' }))).toEqual(
      expect.arrayContaining(['unknown_field@id']),
    )
    expect(issuesOf(validateOverlayPayload('sub_scene', { id: 's', name: 'A', description: 'B' }, { name: '甲', description: '乙', isCorrect: true }))).toContain('unknown_field@isCorrect')
  })

  it('scene tags must be non-blank strings and a publication needs one per canonical tag', () => {
    const canonical = { ...topic, tags: ['cafe', 'drink'] }
    expect(validateOverlayForPublish('scene', canonical, { name: '点咖啡', description: '在咖啡馆', tags: ['咖啡馆', '饮品'] }).ok).toBe(true)
    expect(issuesOf(validateOverlayPayload('scene', canonical, { tags: 'cafe' }))).toContain('invalid_type@tags')
    expect(issuesOf(validateOverlayPayload('scene', canonical, { tags: ['咖啡馆', 3] }))).toContain('invalid_type@tags[1]')
    expect(issuesOf(validateOverlayPayload('scene', canonical, { tags: ['咖啡馆', ' '] }))).toContain('empty_string@tags[1]')
    expect(issuesOf(validateOverlayPayload('scene', canonical, { tags: [] }))).toContain('empty_array@tags')
    expect(issuesOf(validateOverlayForPublish('scene', canonical, { name: 'A', description: 'B', tags: ['only-one'] }))).toContain('invalid_length@tags')
    expect(validateOverlayForPublish('scene', { ...topic, tags: [] }, { name: 'A', description: 'B', tags: [] }).ok).toBe(true)
  })

  it('phrase / phrase_example / dictionary / sub_scene publish required fields and optional fields', () => {
    const phrase = { id: 'p', english: 'Could I get a receipt?', pronunciationTips: 'linking' }
    expect(validateOverlayPayload('phrase', phrase, { translation: '可以给我收据吗？' }).ok).toBe(true)
    expect(issuesOf(validateOverlayForPublish('phrase', phrase, { translation: '可以给我收据吗？' }))).toContain('missing_field@pronunciationTips')
    expect(validateOverlayForPublish('phrase', phrase, { translation: '可以给我收据吗？', pronunciationTips: '连读' }).ok).toBe(true)
    expect(issuesOf(validateOverlayPayload('phrase', phrase, { translation: '可以', phonetic: '/old/' }))).toContain('unknown_field@phonetic')

    const example = { id: 'pe1', phraseId: 'p', english: 'A receipt, please.', title: 'T', desc: 'D', usage: 'U' }
    expect(validateOverlayForPublish('phrase_example', example, { translation: '请给我收据。', title: '标题', desc: '说明' }).ok).toBe(true)
    expect(validateOverlayPayload('phrase_example', example, { translation: '请给我收据。' }).ok).toBe(true)
    expect(issuesOf(validateOverlayPayload('phrase_example', example, { translation: '请给我收据。', usage: null }))).toContain('invalid_type@usage')

    expect(validateOverlayForPublish('dictionary', { type: 'word', key: 'latte', label: 'latte' }, { label: '拿铁' }).ok).toBe(true)
    expect(issuesOf(validateOverlayForPublish('dictionary', { type: 'word', key: 'latte', label: 'latte' }, { meaning: '拿铁' }))).toEqual(
      expect.arrayContaining(['missing_field@label']),
    )
    expect(validateOverlayForPublish('sub_scene', { id: 's', name: 'A', description: 'B' }, { name: '甲', description: '乙' }).ok).toBe(true)
  })
})

describe('overlay contracts: QA canonical ID alignment', () => {
  it('accepts reordered complete QA arrays and optional learningGoal', () => {
    expect(validateOverlayForPublish('qa_pair', qa, qaFull).ok).toBe(true)
    expect(validateOverlayPayload('qa_pair', qa, { triggerTranslation: '只剩触发问句也可以逐字段回退', followUps: [{ id: 'fu_1', translation: '好的。' }] }).ok).toBe(true)
  })

  it('rejects wrong nested shape and protected judging fields', () => {
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, followUps: 'fu_1' }))).toContain('invalid_type@followUps')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, triggerTranslation: 42 }))).toContain('invalid_type@triggerTranslation')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, followUps: [{ id: 'fu_1', translation: '好的。', text: 'Sure.' }] }))).toContain('unknown_field@followUps[0].text')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, alternatives: [{ id: 'alt_1', translation: '好。', isCorrect: true }] }))).toContain('unknown_field@alternatives[0].isCorrect')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, vocabulary: [{ id: 'v_1', meaning: '拿铁', translation: 'latte' }] }))).toContain('unknown_field@vocabulary[0].translation')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, followUps: [{ id: 'fu_1', translation: 3 }] }))).toContain('invalid_type@followUps[0].translation')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, followUps: [{ id: 'fu_1', translation: '好的。' }, null] }))).toContain('invalid_item@followUps[1]')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, level: 2 }))).toContain('unknown_field@level')
  })

  it('separates unknown/duplicate/missing IDs from payload format issues', () => {
    const unknown = validateOverlayPayload('qa_pair', qa, { ...qaFull, vocabulary: [{ id: 'invented', meaning: '拿铁' }] })
    expect(issuesOf(unknown)).toContain('unknown_id@vocabulary[0].id')
    expect(!unknown.ok && isOverlayIdAlignmentFailure(unknown.issues)).toBe(true)

    const duplicate = validateOverlayPayload('qa_pair', qa, { ...qaFull, alternatives: [{ id: 'alt_1', translation: '一' }, { id: 'alt_1', translation: '二' }] })
    expect(issuesOf(duplicate)).toContain('duplicate_id@alternatives[1].id')
    expect(!duplicate.ok && isOverlayIdAlignmentFailure(duplicate.issues)).toBe(true)

    expect(issuesOf(validateOverlayForPublish('qa_pair', qa, { ...qaFull, alternatives: [] }))).toEqual(
      expect.arrayContaining(['missing_id@alternatives']),
    )
    expect(issuesOf(validateOverlayForPublish('qa_pair', qa, { ...qaFull, followUps: [{ id: 'fu_1', translation: '好的。' }] }))).toContain('missing_id@followUps')
    expect(issuesOf(validateOverlayPayload('qa_pair', qa, { ...qaFull, followUps: [] }))).toContain('empty_array@followUps')

    const mixed = validateOverlayPayload('qa_pair', qa, { ...qaFull, triggerTranslation: null, vocabulary: [{ id: 'invented', meaning: '拿铁' }] })
    expect(!mixed.ok && isOverlayIdAlignmentFailure(mixed.issues)).toBe(false)
    expect(!mixed.ok && issuesOf(mixed)).toEqual(expect.arrayContaining(['invalid_type@triggerTranslation', 'unknown_id@vocabulary[0].id']))
  })
})

describe('overlay contracts: practice question type decides allowed fields', () => {
  const listening = { id: 'q3', type: 'LISTENING', content: { explanation: 'Pick the request.', intentOptions: [{ id: 'opt_1', text: 'A refund.', isCorrect: true }, { id: 'opt_2', text: 'A receipt.', isCorrect: false }] } }
  const controlled = { id: 'q1', type: 'CONTROLLED_OUTPUT', content: { situation: 'At a hotel', hint: 'Ask politely.', intent: 'Request a room', requiredSlots: ['room'] } }
  const free = { id: 'q2', type: 'FREE_OUTPUT', content: { situation: 'At a shop', intent: 'Ask for help' } }

  it('CONTROLLED_OUTPUT requires situation/hint/intent on publish and keeps explanation optional', () => {
    expect(validateOverlayForPublish('practice_question', controlled, { situation: '在酒店', hint: '礼貌询问', intent: '要求一间房' }).ok).toBe(true)
    expect(validateOverlayForPublish('practice_question', controlled, { situation: '在酒店', hint: '礼貌询问', intent: '要求一间房', explanation: '意图说明' }).ok).toBe(true)
    expect(issuesOf(validateOverlayForPublish('practice_question', controlled, { situation: '在酒店', intent: '要求一间房' }))).toContain('missing_field@hint')
    expect(issuesOf(validateOverlayPayload('practice_question', controlled, { situation: '在酒店', requiredSlots: ['room'], isCorrect: true }))).toEqual(
      expect.arrayContaining(['unknown_field@requiredSlots', 'unknown_field@isCorrect']),
    )
  })

  it('FREE_OUTPUT requires situation/intent; hint and explanation are optional additions', () => {
    expect(validateOverlayForPublish('practice_question', free, { situation: '在商店', intent: '请求帮助' }).ok).toBe(true)
    expect(validateOverlayForPublish('practice_question', free, { situation: '在商店', intent: '请求帮助', hint: '提示', explanation: '说明' }).ok).toBe(true)
    expect(issuesOf(validateOverlayForPublish('practice_question', free, { situation: '在商店' }))).toContain('missing_field@intent')
    expect(issuesOf(validateOverlayPayload('practice_question', free, { intentOptions: [{ id: 'opt_1', text: '问路' }] }))).toContain('unknown_field@intentOptions')
  })

  it('LISTENING aligns intentOptions by canonical ID and rejects copied judging flags or invented options', () => {
    const payload = { explanation: '选择请求退款的选项', intentOptions: [{ id: 'opt_2', text: '收据' }, { id: 'opt_1', text: '退款' }] }
    expect(validateOverlayForPublish('practice_question', listening, payload).ok).toBe(true)
    expect(issuesOf(validateOverlayPayload('practice_question', listening, { explanation: 'x', intentOptions: [{ id: 'opt_1', text: '退款', isCorrect: true }] }))).toContain('unknown_field@intentOptions[0].isCorrect')
    expect(issuesOf(validateOverlayPayload('practice_question', listening, { explanation: 'x', intentOptions: [{ id: 'opt_9', text: '编造选项' }] }))).toContain('unknown_id@intentOptions[0].id')
    expect(issuesOf(validateOverlayForPublish('practice_question', listening, { explanation: 'x', intentOptions: [{ id: 'opt_1', text: '退款' }] }))).toEqual(
      expect.arrayContaining(['missing_id@intentOptions']),
    )
    expect(issuesOf(validateOverlayForPublish('practice_question', listening, { intentOptions: payload.intentOptions }))).toContain('missing_field@explanation')
    expect(validateOverlayPayload('practice_question', listening, { explanation: '只翻译解释，选项仍显示英文' }).ok).toBe(true)
  })

  it('refuses unknown question types and listening canonicals without option IDs', () => {
    expect(issuesOf(validateOverlayPayload('practice_question', { ...controlled, type: 'UNKNOWN' }, { situation: 'x' }))).toContain('invalid_canonical@type')
    expect(issuesOf(validateOverlayPayload('practice_question', { ...listening, content: { explanation: 'x' } }, { explanation: '说明' }))).toContain('invalid_canonical@intentOptions')
  })
})

describe('overlay contracts: vocabulary examples stay optional and preserve synthetic legacy IDs', () => {
  const canonical = { id: 'w1', word: 'receipt', definition: 'a bill', examples: [{ id: 'ex_1', en: 'A receipt, please.', from: 'dict' }, { id: 'ex_2', en: 'Keep the receipt.', from: 'ai' }] }

  it('accepts meaning-only, aligned subset and explicitly empty example lists', () => {
    expect(validateOverlayForPublish('vocabulary', canonical, { meaning: '收据' }).ok).toBe(true)
    expect(validateOverlayForPublish('vocabulary', canonical, { meaning: '收据', examples: [{ id: 'ex_2', translation: '保留收据。' }] }).ok).toBe(true)
    expect(validateOverlayForPublish('vocabulary', canonical, { meaning: '收据', examples: [] }).ok).toBe(true)
    expect(validateOverlayPayload('vocabulary', canonical, { meaning: '收据', examples: [] }).ok).toBe(true)
  })

  it('rejects invented or duplicate example IDs and malformed meaning', () => {
    expect(issuesOf(validateOverlayPayload('vocabulary', canonical, { meaning: '收据', examples: [{ id: 'ex_9', translation: '编造。' }] }))).toContain('unknown_id@examples[0].id')
    expect(issuesOf(validateOverlayPayload('vocabulary', canonical, { meaning: '收据', examples: [{ id: 'ex_1', translation: 'A' }, { id: 'ex_1', translation: 'B' }] }))).toContain('duplicate_id@examples[1].id')
    expect(issuesOf(validateOverlayPayload('vocabulary', canonical, { meaning: '收据', examples: [{ id: 'ex_1', translation: '', zh: '收据' }] }))).toEqual(
      expect.arrayContaining(['empty_string@examples[0].translation', 'unknown_field@examples[0].zh']),
    )
    expect(issuesOf(validateOverlayForPublish('vocabulary', canonical, { meaning: '   ' }))).toContain('empty_string@meaning')
  })

  it('mirrors read-only legacy_N alignment, including JSON-string jsonb and entries without English', () => {
    const legacy = { ...canonical, examples: [{ en: 'First legacy sentence.' }, { id: '', en: 'Second legacy sentence.' }, { id: 'skip', en: '' }] }
    const payload = { meaning: '旧词条', examples: [{ id: 'legacy_2', translation: '第二句' }, { id: 'legacy_1', translation: '第一句' }] }
    expect(validateOverlayForPublish('vocabulary', legacy, payload).ok).toBe(true)
    expect(validateOverlayForPublish('vocabulary', { ...legacy, examples: JSON.stringify(legacy.examples) }, payload).ok).toBe(true)
    expect(issuesOf(validateOverlayPayload('vocabulary', legacy, { meaning: '旧词条', examples: [{ id: 'skip', translation: '不可对齐' }] }))).toContain('unknown_id@examples[0].id')
  })
})

describe('runtime overlay reader: all failures fall back independently with low-cardinality metrics', () => {
  beforeEach(() => {
    dbState.rows = []
    resetI18nMetrics()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  const row = (entityId: string, entityType: string, payload: unknown, sourceHash: string) => ({
    entityType, entityId, locale: 'zh', payload, status: 'published', sourceHash, hashVersion: 'v1', source: 'manual',
  })

  it('accepts partial valid rows and partitions hash/shape/ID/missing rejections without leaking IDs', async () => {
    const h2 = { ...topic, id: 't2' }
    const h3 = { ...topic, id: 't3' }
    const h4 = { ...topic, id: 't4' }
    const hash = (c: Record<string, any>) => computeContentSourceHash('topic', c)
    dbState.rows = [
      row('t1', 'topic', { name: '点咖啡', description: '在咖啡馆' }, hash(topic)),
      row('t2', 'topic', { name: 123 }, hash(h2)),
      row('t3', 'topic', { name: '点咖啡', id: 'protected' }, hash(h3)),
      row('t4', 'topic', { name: '变化前的译文' }, 'stale-hash'),
    ]
    const canonical = new Map([topic, h2, h3, h4].map((c) => [c.id, c]))
    const overlays = await loadUsableOverlays('topic', ['t1', 't2', 't3', 't4', 't5'], 'zh', canonical)
    expect([...overlays.keys()]).toEqual(['t1'])
    expect(overlays.get('t1')).toEqual({ name: '点咖啡', description: '在咖啡馆' })
    expect(snapshotI18nMetrics()).toEqual({
      'overlay.unusable|zh|topic|missing': 1,
      'overlay.unusable|zh|topic|invalid_payload': 2,
      'overlay.unusable|zh|topic|hash_mismatch': 1,
    })
    expect(JSON.stringify(snapshotI18nMetrics())).not.toMatch(/t[1-5]|123|点咖啡/)
  })

  it('classifies wrong canonical IDs as id_mismatch and mixed shape+ID as invalid_payload', async () => {
    const hash = computeContentSourceHash('qa_pair', qa)
    dbState.rows = [
      row('qa1', 'qa_pair', { ...qaFull, followUps: [{ id: 'invented', translation: '好的。' }] }, hash),
    ]
    const first = await loadUsableOverlays('qa_pair', ['qa1'], 'zh', new Map([['qa1', qa]]))
    expect(first.size).toBe(0)
    expect(snapshotI18nMetrics()).toEqual({ 'overlay.unusable|zh|qa_pair|id_mismatch': 1 })

    resetI18nMetrics()
    dbState.rows = [
      row('qa1', 'qa_pair', { ...qaFull, triggerTranslation: 7, vocabulary: [{ id: 'invented', meaning: '拿铁' }] }, hash),
    ]
    const mixed = await loadUsableOverlays('qa_pair', ['qa1'], 'zh', new Map([['qa1', qa]]))
    expect(mixed.size).toBe(0)
    expect(snapshotI18nMetrics()).toEqual({ 'overlay.unusable|zh|qa_pair|invalid_payload': 1 })
  })

  it('keeps runtime vocabulary rows with no matched examples and accepts legacy synthetic IDs', async () => {
    const canonical = {
      id: 'legacyword', word: 'legacyword', definition: 'a definition',
      examples: [{ id: 'ex_1', en: 'A sentence.', from: 'dict' }, { en: 'B sentence.', from: 'ai' }],
    }
    const hash = computeContentSourceHash('vocabulary', canonical)
    dbState.rows = [
      row('legacyword', 'vocabulary', { meaning: '旧词条释义', examples: [] }, hash),
    ]
    const result = await loadUsableOverlays('vocabulary', ['legacyword'], 'zh', new Map([['legacyword', canonical]]))
    expect(result.get('legacyword')).toEqual({ meaning: '旧词条释义', examples: [] })
    expect(isUsableOverlay(dbState.rows[0] as any, 'vocabulary', canonical)).toBe(true)
    expect(snapshotI18nMetrics()).toEqual({})
  })
})
