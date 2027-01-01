import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

const state = vi.hoisted(() => ({
  phrases: [] as Record<string, unknown>[],
  examples: [] as Record<string, unknown>[],
  overlays: [] as Record<string, any>[],
}))

vi.mock('@/lib/db/index', () => ({
  sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join('?')
    if (statement.includes('FROM phrase_examples')) {
      return state.examples.filter((row) => row.phrase_id === values[0])
    }
    if (statement.includes('FROM phrases')) return state.phrases
    throw new Error(`Unexpected query in phrase test: ${statement}`)
  },
}))

vi.mock('@/lib/db/cache', () => ({
  cachedCatalog: (_keyParts: string[], load: (...args: unknown[]) => Promise<unknown>) => load,
}))

// Mirror the real loader's publication + source-hash checks. The canonical map handed to it
// by getPhraseDetail is therefore exercised exactly as production hashes it.
vi.mock('@/lib/db/localizations', async () => {
  const { computeContentSourceHash } = await import('@/lib/i18n/content-hash')
  return {
    loadUsableOverlays: async (
      entityType: 'phrase' | 'phrase_example',
      ids: string[],
      locale: string,
      canonicalById: Map<string, Record<string, any>>,
    ) => {
      const result = new Map<string, Record<string, any>>()
      if (locale === 'en') return result
      for (const overlay of state.overlays) {
        if (overlay.entityType !== entityType || overlay.locale !== locale || !ids.includes(overlay.entityId)) continue
        if (overlay.status !== 'published' || overlay.hashVersion !== 'v1') continue
        const canonical = canonicalById.get(overlay.entityId)
        if (!canonical) continue
        if (computeContentSourceHash(entityType, canonical) === overlay.sourceHash) {
          result.set(overlay.entityId, overlay.payload)
        }
      }
      return result
    },
  }
})

import { getPhraseDetail } from '@/lib/db/phrases'

function publishedOverlay(entityType: 'phrase' | 'phrase_example', entityId: string, canonical: Record<string, any>, payload: Record<string, any>) {
  return {
    entityType,
    entityId,
    locale: 'zh',
    payload,
    status: 'published',
    hashVersion: 'v1',
    sourceHash: computeContentSourceHash(entityType, canonical),
    source: 'llm',
  }
}

describe('短语详情 overlay 运行时合同', () => {
  beforeEach(() => {
    state.phrases = [{
      id: 'phrase_001', english: 'not at all', part_of_speech: 'phrase', scene: 'daily',
      difficulty: 'basic', pronunciation_tips: '连读', audio_url: null,
    }]
    state.examples = [{
      id: 101, phrase_id: 'phrase_001', title: '回答感谢', desc: '别人说 thank you 时的回应',
      english: 'Thank you. — Not at all.', usage: '礼貌回应', audio_url: null,
    }]
    state.overlays = [
      publishedOverlay('phrase', 'phrase_001', state.phrases[0], {
        translation: '一点也不；不客气', pronunciationTips: '注意连读',
      }),
      // Stored hash is computed from the canonical DB row, which contains phrase_id.
      publishedOverlay('phrase_example', '101', state.examples[0], {
        translation: '谢谢你。——不客气。', title: '回答感谢', desc: '回应他人的感谢', usage: '日常礼貌回应',
      }),
    ]
  })

  it('中文详情把数据库 canonical 行交给哈希校验，并应用例句覆盖层', async () => {
    const detail = await getPhraseDetail('phrase_001', 'zh')
    expect(detail?.translation).toBe('一点也不；不客气')
    expect(detail?.phraseExamples[0]).toMatchObject({
      id: 101,
      title: '回答感谢',
      desc: '回应他人的感谢',
      usage: '日常礼貌回应',
      translation: '谢谢你。——不客气。',
      english: 'Thank you. — Not at all.',
    })
  })

  it('英文详情忽略中文覆盖层，仍返回 canonical 英文', async () => {
    const detail = await getPhraseDetail('phrase_001', 'en')
    expect(detail?.translation).toBeUndefined()
    expect(detail?.pronunciationTips).toBe('连读')
    expect(detail?.phraseExamples[0].title).toBe('回答感谢')
    expect(detail?.phraseExamples[0].desc).toBe('别人说 thank you 时的回应')
    expect(detail?.phraseExamples[0].usage).toBe('礼貌回应')
    expect(detail?.phraseExamples[0].translation).toBeUndefined()
  })

  it('canonical 例句文本变化后哈希不匹配，旧覆盖层不会被错误使用', async () => {
    state.examples[0] = { ...state.examples[0], english: 'Thanks a lot. — Not at all.' }
    const detail = await getPhraseDetail('phrase_001', 'zh')
    expect(detail?.phraseExamples[0].translation).toBe('Thanks a lot. — Not at all.')
    expect(detail?.phraseExamples[0].desc).toBe('别人说 thank you 时的回应')
  })
})
