/**
 * Locale search + explain provenance tests for the vocabulary fixes.
 *
 * These are not source-text assertions: scenes/listBook run through their real
 * merge/parse code with SQL + validated-overlay IO mocked; repo writes run
 * against a small in-memory fake that mimics the ON CONFLICT guards.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'
import {
  alignExampleTranslations, extractCanonicalExamples, localizedExamplesWithTranslations,
  normalizeExampleText,
} from '@/lib/vocab/server/explain'
import { buildBookSearchHaystack, parseTagList } from '@/lib/vocab/server/search'
import type { LocalizedWordEntry } from '@/lib/vocab/types'

const mocks = vi.hoisted(() => ({
  sqlMock: vi.fn(),
  overlayMock: vi.fn(),
}))

vi.mock('@/lib/db/index', () => ({
  sql: (...args: unknown[]) => mocks.sqlMock(...args),
  isDynamicServerUsage: () => false,
}))

vi.mock('next/cache', () => ({
  unstable_cache: <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => load(...args),
}))

vi.mock('@/lib/db/localizations', () => ({
  loadUsableOverlays: (...args: unknown[]) => mocks.overlayMock(...args),
}))

import { getScenesPage } from '@/lib/db/scenes'
import { findWord, findWordForExplain, listBook, saveAiWord } from '@/lib/vocab/server/repo'

const sceneFixture = [
  {
    id: 'sc-restaurant',
    name: 'Ordering at a Restaurant',
    description: 'Practice ordering a full meal with a server.',
    category: 'food',
    difficulty: 'A2',
    duration: 15,
    tags: '["dining","food ordering"]',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'sc-airport',
    name: 'Airport Check-in',
    description: 'Check in and drop off luggage.',
    category: 'travel',
    difficulty: 'A1',
    duration: 10,
    tags: ['travel', 'flight'],
    created_at: '2026-01-03T00:00:00.000Z',
    updated_at: '2026-01-04T00:00:00.000Z',
  },
  {
    id: 'sc-coffee',
    name: 'Coffee Shop Small Talk',
    description: 'Chat with a barista while ordering a drink.',
    category: 'food',
    difficulty: 'A2',
    duration: 10,
    tags: '["coffee","small talk"]',
    created_at: '2026-01-05T00:00:00.000Z',
    updated_at: '2026-01-06T00:00:00.000Z',
  },
]

const bookFixture = [
  {
    vocab_id: 'restaurant',
    sentence: 'We booked a table at the restaurant.',
    scene_id: 'sc-restaurant',
    created_at: '2026-03-03T08:00:00.000Z',
    status: 'learning',
    id: 'restaurant',
    word: 'restaurant',
    phonetic: '/ˈrestərɒnt/',
    definition: 'a place where people pay to sit and eat meals',
    examples: [
      { id: 'ex-a', en: 'We ate at a restaurant.', from: 'dict' },
      { id: 'ex-b', en: 'The restaurant was full.', from: 'ai' },
    ],
    is_ielts: false,
    scene_name: 'Ordering at a Restaurant',
    scene_description: 'Practice ordering a full meal with a server.',
    scene_tags: '["dining","food ordering"]',
  },
  {
    vocab_id: 'itinerary',
    sentence: 'Our itinerary changed after the delay.',
    scene_id: 'sc-airport',
    created_at: '2026-03-02T08:00:00.000Z',
    status: 'mastered',
    id: 'itinerary',
    word: 'itinerary',
    phonetic: '/aɪˈtɪnərəri/',
    definition: 'a detailed plan for a journey',
    examples: [{ id: 'ex-c', en: 'Our itinerary includes three cities.', from: 'ai' }],
    is_ielts: true,
    scene_name: 'Airport Check-in',
    scene_description: 'Check in and drop off luggage.',
    scene_tags: ['travel', 'flight'],
  },
  {
    vocab_id: 'serendipity',
    sentence: 'Finding this cafe was pure serendipity.',
    scene_id: null,
    created_at: '2026-03-01T08:00:00.000Z',
    status: 'learning',
    id: 'serendipity',
    word: 'serendipity',
    phonetic: null,
    definition: 'the occurrence of events by chance in a happy way',
    examples: [],
    is_ielts: false,
    scene_name: null,
    scene_description: null,
    scene_tags: null,
  },
]

const zhOverlayPayloads: Record<'vocabulary' | 'scene', Record<string, any>> = {
  vocabulary: {
    restaurant: {
      meaning: '餐馆；饭店\nn. 可用餐的地方',
      examples: [{ id: 'ex-a', translation: '我们在餐馆吃了饭。' }],
    },
    itinerary: {
      meaning: '行程；旅行计划',
      examples: [{ id: 'ex-c', translation: '我们的行程包括三座城市。' }],
    },
  },
  scene: {
    'sc-restaurant': {
      name: '餐厅点餐',
      description: '在餐厅向服务员点一份完整套餐',
      tags: ['餐饮', '点单'],
    },
    'sc-airport': {
      name: '机场值机',
      description: '办理登机并托运行李',
      tags: ['旅行', '航班'],
    },
  },
}

interface OverlayRow { source: string; payload: any; sourceHash: string }

let sceneRows: Record<string, any>[] = []
let bookRows: Record<string, any>[] = []
let statRows: Record<string, any>[] = []
let vocabStore = new Map<string, Record<string, any>>()
let fakeOverlays = new Map<string, OverlayRow>()
let canonicalInsertSql: string[] = []
let overlaySqlCalls: { text: string; values: unknown[] }[] = []
let overlayCalls: { entityType: string; ids: string[]; locale: string; canonical: Map<string, any> }[] = []

function installDefaults() {
  mocks.sqlMock.mockReset()
  mocks.overlayMock.mockReset()
  sceneRows = sceneFixture.map((row) => ({ ...row }))
  bookRows = bookFixture.map((row) => ({ ...row }))
  statRows = [{ total: 3, mastered: 1, scenes: 2, due_today: 1 }]
  vocabStore = new Map()
  fakeOverlays = new Map()
  canonicalInsertSql = []
  overlaySqlCalls = []
  overlayCalls = []

  mocks.overlayMock.mockImplementation(async (
    entityType: 'vocabulary' | 'scene',
    ids: string[],
    locale: string,
    canonical: Map<string, any>,
  ) => {
    overlayCalls.push({ entityType, ids: [...ids], locale, canonical })
    const out = new Map<string, any>()
    // Same boundary as the real loader: English never reads the zh overlay.
    if (locale === 'en') return out
    for (const id of ids) {
      const payload = zhOverlayPayloads[entityType][id]
      if (payload) out.set(id, payload)
    }
    return out
  })

  mocks.sqlMock.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?')
    if (text.includes('FROM scenes ORDER BY id')) return sceneRows
    if (text.includes('FROM user_vocab uv') && text.includes('JOIN vocabulary v')) return bookRows
    if (text.includes('count(*)::int AS total')) return statRows
    if (text.includes('FROM vocabulary WHERE id = ANY')) {
      const keys = values[0] as string[]
      return keys.flatMap((key) => vocabStore.has(key) ? [vocabStore.get(key)] : [])
    }
    if (text.includes('SELECT * FROM vocabulary WHERE id = ?')) {
      const row = vocabStore.get(String(values[0]))
      return row ? [row] : []
    }
    if (text.includes('INSERT INTO vocabulary')) {
      canonicalInsertSql.push(text)
      const id = String(values[0])
      const guarded = text.includes('ON CONFLICT (id) DO NOTHING')
      if (!vocabStore.has(id) || !guarded) {
        vocabStore.set(id, {
          id,
          word: values[1],
          type: values[2],
          phonetic: values[3],
          phonetic_us: values[4],
          meaning: null,
          definition: values[5],
          examples: JSON.parse(String(values[6])),
          frequency: values[7],
          bnc: values[8],
          collins: values[9],
          oxford: values[10],
          exchange: values[11],
          tags: JSON.parse(String(values[12])),
          is_ielts: values[13],
          source: values[14],
        })
      }
      return []
    }
    if (text.includes('INSERT INTO content_localizations')) {
      overlaySqlCalls.push({ text, values })
      const entityId = String(values[0])
      const locale = String(values[1])
      const payload = JSON.parse(String(values[2]))
      const sourceHash = String(values[3])
      const key = `${entityId}:${locale}`
      const existing = fakeOverlays.get(key)
      const runtimeOnly = text.includes("WHERE content_localizations.source = 'runtime'")
      let written = false
      if (!existing) {
        fakeOverlays.set(key, { source: 'runtime', payload, sourceHash })
        written = true
      } else if (existing.source === 'runtime' && runtimeOnly) {
        fakeOverlays.set(key, { source: 'runtime', payload, sourceHash })
        written = true
      }
      return written ? [{ id: key }] : []
    }
    throw new Error(`Unhandled SQL in fake: ${text}`)
  })
}

beforeEach(() => {
  installDefaults()
})

function makeEntry(overrides: Partial<LocalizedWordEntry> = {}): LocalizedWordEntry {
  return {
    id: 'restaurant',
    word: 'restaurant',
    type: 'word',
    phonetic: '/ˈrestərɒnt/',
    phoneticUs: null,
    meaning: '餐馆；饭店',
    definition: 'a place where people pay to sit and eat meals',
    examples: [
      { en: 'She booked a table.', translation: '她订了一张桌子。', from: 'dict' },
      { en: 'The bill was wrong.', translation: '账单错了。', from: 'ai' },
    ],
    frequency: 0,
    bnc: 0,
    tags: [],
    isIelts: false,
    collins: null,
    oxford: false,
    exchange: null,
    source: 'ai',
    ...overrides,
  }
}

describe('scenes.loadScenesPage search = canonical English UNION current locale view', () => {
  it.each([
    ['Restaurant', 'canonical name'],
    ['  SERVER  ', 'canonical description (trim + case-insensitive)'],
    ['food ordering', 'canonical raw tags stored as JSON string'],
    ['餐厅点餐', 'zh overlay name'],
    ['服务员', 'zh overlay description'],
    ['餐饮', 'zh overlay tags'],
  ])('zh learner can find a scene by %s (%s) and still sees localized fields', async (term) => {
    const result = await getScenesPage('zh', null, term, 1, 10)
    expect(result.data.map((scene) => scene.id)).toEqual(['sc-restaurant'])
    expect(result.data[0]).toMatchObject({
      name: '餐厅点餐',
      description: '在餐厅向服务员点一份完整套餐',
      tags: ['餐饮', '点单'],
      category: 'food',
    })
    expect(result.pagination).toMatchObject({ page: 1, pageSize: 10, totalCount: 1, totalPages: 1, hasMore: false })
  })

  it('reads canonical tags when raw.tags is already an array (zh overlay replaces only the displayed tags)', async () => {
    const result = await getScenesPage('zh', null, 'small talk', 1, 10)
    expect(result.data.map((scene) => scene.id)).toEqual(['sc-coffee'])
    expect(result.data[0].name).toBe('Coffee Shop Small Talk')
  })

  it('keeps category/filter/sort/pagination behavior while searching both languages', async () => {
    const travelFlight = await getScenesPage('zh', 'travel', 'flight', 1, 10)
    expect(travelFlight.data.map((scene) => scene.id)).toEqual(['sc-airport'])
    expect(travelFlight.data[0]).toMatchObject({
      name: '机场值机',
      description: '办理登机并托运行李',
      tags: ['旅行', '航班'],
    })

    const firstPage = await getScenesPage('zh', null, '', 1, 2)
    expect(firstPage.data).toHaveLength(2)
    expect(firstPage.pagination).toMatchObject({ totalCount: 3, totalPages: 2, hasMore: true })
    expect(firstPage.data.map((scene) => scene.id).sort()).toEqual(['sc-coffee', 'sc-restaurant'])
    expect(firstPage.data.find((scene) => scene.id === 'sc-restaurant')?.name).toBe('餐厅点餐')
    const secondPage = await getScenesPage('zh', null, '', 2, 2)
    expect(secondPage.data.map((scene) => scene.id)).toEqual(['sc-airport'])
    expect(secondPage.pagination).toMatchObject({ totalCount: 3, totalPages: 2, hasMore: false })
    expect(new Set([...firstPage.data, ...secondPage.data].map((scene) => scene.id)).size).toBe(3)
  })

  it('en searches canonical English, shows canonical fields and never adopts zh overlay text', async () => {
    const english = await getScenesPage('en', null, 'Restaurant', 1, 10)
    expect(english.data.map((scene) => scene.id)).toEqual(['sc-restaurant'])
    expect(english.data[0]).toMatchObject({
      name: 'Ordering at a Restaurant',
      description: 'Practice ordering a full meal with a server.',
      tags: ['dining', 'food ordering'],
    })
    const chineseQuery = await getScenesPage('en', null, '餐厅点餐', 1, 10)
    expect(chineseQuery.data).toEqual([])
    expect(chineseQuery.pagination.totalCount).toBe(0)
    const enOverlayCalls = overlayCalls.filter((call) => call.locale === 'en')
    expect(enOverlayCalls.length).toBeGreaterThan(0)
  })
})

describe('repo.listBook search = canonical English UNION validated current-locale overlay', () => {
  it.each([
    ['restaurant', 'english word'],
    ['pay to sit', 'canonical definition'],
    ['Airport Check-in', 'canonical raw scene name'],
    ['luggage', 'canonical raw scene description'],
    ['food ordering', 'canonical raw scene tags (JSON string)'],
    ['flight', 'canonical raw scene tags (array)'],
  ])('zh learner finds a book item by %s (%s)', async (term, _label) => {
    const result = await listBook('u1', { q: `  ${term}  ` }, 'zh')
    expect(result.items.length).toBeGreaterThan(0)
    if (term === 'flight') {
      expect(result.items.map((item) => item.sw)).toEqual(['itinerary'])
      expect(result.items[0]).toMatchObject({
        word: 'itinerary',
        meaning: '行程；旅行计划',
        sceneName: '机场值机',
      })
    } else if (term === 'Airport Check-in' || term === 'luggage') {
      expect(result.items.map((item) => item.sw)).toEqual(['itinerary'])
      expect(result.items[0].sceneName).toBe('机场值机')
      expect(result.items[0].meaning).toBe('行程；旅行计划')
    } else if (term === 'food ordering') {
      expect(result.items.map((item) => item.sw)).toEqual(['restaurant'])
      expect(result.items[0].sceneName).toBe('餐厅点餐')
    } else {
      expect(result.items.map((item) => item.sw)).toEqual(['restaurant'])
      expect(result.items[0]).toMatchObject({
        word: 'restaurant',
        meaning: '餐馆；饭店\nn. 可用餐的地方',
        sceneName: '餐厅点餐',
        sceneId: 'sc-restaurant',
        phonetic: '/ˈrestərɒnt/',
        isIelts: false,
      })
    }
    expect(result.stats).toEqual({ total: 3, dueToday: 1, mastered: 1, scenes: 2 })
  })

  it.each([
    ['餐馆', 'zh overlay meaning'],
    ['行程', 'zh overlay meaning of another word'],
    ['机场值机', 'zh overlay scene name'],
    ['托运行李', 'zh overlay scene description'],
    ['餐饮', 'zh overlay scene tags'],
  ])('zh learner finds a book item by %s (%s) without losing stats', async (term) => {
    const result = await listBook('u1', { q: term }, 'zh')
    expect(result.items.length).toBeGreaterThan(0)
    expect(result.stats).toEqual({ total: 3, dueToday: 1, mastered: 1, scenes: 2 })
    if (term === '行程' || term === '机场值机' || term === '托运行李') {
      expect(result.items.map((item) => item.sw)).toEqual(['itinerary'])
      expect(result.items[0].meaning).toBe('行程；旅行计划')
    } else {
      expect(result.items.map((item) => item.sw)).toEqual(['restaurant'])
      expect(result.items[0].sceneName).toBe('餐厅点餐')
    }
  })

  it('en searches/display canonical English only and does not read zh overlay', async () => {
    const english = await listBook('u1', { q: 'restaurant' }, 'en')
    expect(english.items.map((item) => item.sw)).toEqual(['restaurant'])
    expect(english.items[0]).toMatchObject({
      meaning: 'a place where people pay to sit and eat meals',
      sceneName: 'Ordering at a Restaurant',
      sceneId: 'sc-restaurant',
    })
    const chineseQuery = await listBook('u1', { q: '餐馆' }, 'en')
    expect(chineseQuery.items).toEqual([])
    expect(chineseQuery.stats).toEqual({ total: 3, dueToday: 1, mastered: 1, scenes: 2 })
    expect(overlayCalls.some((call) => call.locale === 'en' && call.entityType === 'vocabulary')).toBe(true)
    expect(overlayCalls.some((call) => call.locale === 'en' && call.entityType === 'scene')).toBe(true)
  })

  it('keeps personal IELTS filter, offset/limit paging, item shape and stats unchanged', async () => {
    const ielts = await listBook('u1', { filter: 'ielts', q: 'journey' }, 'zh')
    expect(ielts.items.map((item) => item.sw)).toEqual(['itinerary'])
    expect(ielts.items[0]).toEqual({
      sw: 'itinerary',
      word: 'itinerary',
      phonetic: '/aɪˈtɪnərəri/',
      meaning: '行程；旅行计划',
      isIelts: true,
      sceneId: 'sc-airport',
      sceneName: '机场值机',
      sentence: 'Our itinerary changed after the delay.',
      createdAt: '2026-03-02T08:00:00.000Z',
    })
    // Query value is still scoped to the user; the fake ignores it but records it.
    const firstSqlArgs = mocks.sqlMock.mock.calls[0]
    expect(firstSqlArgs[1]).toBe('u1')

    const paged = await listBook('u1', { limit: 1, offset: 1 }, 'zh')
    expect(paged.items.map((item) => item.sw)).toEqual(['itinerary'])
    expect(paged.stats).toEqual({ total: 3, dueToday: 1, mastered: 1, scenes: 2 })
    const statsSql = mocks.sqlMock.mock.calls.map((call) => (call[0] as TemplateStringsArray).join('?')).find((text) => text.includes('count(*)::int AS total'))
    expect(statsSql).toBeTruthy()
    // The stats query only receives userId, never search/q/filter/paging.
    const statsCall = mocks.sqlMock.mock.calls.find((call) => (call[0] as TemplateStringsArray).join('?').includes('count(*)::int AS total'))!
    expect(statsCall.slice(1)).toEqual(['u1'])
  })

  it('passes complete canonical projections to overlay hash validation', async () => {
    await listBook('u1', { q: '' }, 'zh')
    const vocabCall = overlayCalls.find((call) => call.entityType === 'vocabulary')!
    expect(vocabCall.ids).toEqual(['restaurant', 'itinerary', 'serendipity'])
    expect(vocabCall.canonical.get('restaurant')).toEqual({
      id: 'restaurant',
      word: 'restaurant',
      definition: 'a place where people pay to sit and eat meals',
      examples: bookFixture[0].examples,
    })
    const sceneCall = overlayCalls.find((call) => call.entityType === 'scene')!
    expect(sceneCall.ids).toEqual(['sc-restaurant', 'sc-airport'])
    expect(sceneCall.canonical.get('sc-restaurant')).toEqual({
      id: 'sc-restaurant',
      name: 'Ordering at a Restaurant',
      description: 'Practice ordering a full meal with a server.',
      tags: '["dining","food ordering"]',
    })
  })
})

describe('repo.findWordForExplain provenance (internal only)', () => {
  beforeEach(() => {
    vocabStore.set('commute', {
      id: 'commute',
      word: 'commute',
      type: 'word',
      phonetic: '/kəˈmjuːt/',
      phonetic_us: null,
      meaning: null,
      definition: 'travel regularly between home and work',
      examples: [
        { id: 'canon-a', en: 'I commute by train.', from: 'dict' },
        { id: 'canon-b', en: 'She commutes by bus.', from: 'ai' },
      ],
      frequency: 100,
      bnc: 200,
      collins: 3,
      oxford: true,
      exchange: null,
      tags: ['daily'],
      is_ielts: false,
      source: 'ecdict',
    })
  })

  it('distinguishes a canonical English fallback from a real zh overlay', async () => {
    const fallback = await findWordForExplain('commute', 'zh')
    expect(fallback.entry?.meaning).toBe('travel regularly between home and work')
    expect(fallback.meaningProvenance).toBe('canonical_definition')
    expect(fallback.canonicalExamples).toEqual([
      { id: 'canon-a', en: 'I commute by train.', from: 'dict' },
      { id: 'canon-b', en: 'She commutes by bus.', from: 'ai' },
    ])

    zhOverlayPayloads.vocabulary.commute = {
      meaning: '通勤；上下班往返',
      examples: [{ id: 'canon-a', translation: '我乘火车通勤。' }],
    }
    const overlaid = await findWordForExplain('commute', 'zh')
    expect(overlaid.meaningProvenance).toBe('overlay')
    expect(overlaid.entry?.meaning).toBe('通勤；上下班往返')
    expect(overlaid.entry?.examples).toEqual([
      { en: 'I commute by train.', translation: '我乘火车通勤。', from: 'dict' },
      { en: 'She commutes by bus.', translation: 'She commutes by bus.', from: 'ai' },
    ])
    const en = await findWordForExplain('commute', 'en')
    expect(en.meaningProvenance).toBe('canonical_definition')
    expect(en.entry?.meaning).toBe('travel regularly between home and work')
    expect(en.entry?.examples.every((example) => example.translation === '')).toBe(true)
    delete zhOverlayPayloads.vocabulary.commute
  })

  it('keeps the public lookup shape free of internal provenance metadata', async () => {
    const publicEntry = await findWord('commute', 'zh')
    expect(publicEntry?.meaning).toBe('travel regularly between home and work')
    expect(publicEntry).not.toBeNull()
    expect(Object.keys(publicEntry!)).not.toContain('meaningProvenance')
    expect(Object.keys(publicEntry!)).not.toContain('canonicalExamples')
    const internal = await findWordForExplain('commute', 'zh')
    expect(internal.entry).toEqual(publicEntry)
  })

  it('reports absent rows and rows with neither overlay nor canonical definition', async () => {
    await expect(findWordForExplain('missing', 'zh')).resolves.toEqual({
      entry: null, meaningProvenance: 'none', canonicalExamples: [],
    })
    vocabStore.set('empty-def', {
      ...vocabStore.get('commute')!, id: 'empty-def', word: 'empty-def', definition: null, examples: [],
    })
    const noMeaning = await findWordForExplain('empty-def', 'zh')
    expect(noMeaning.entry).not.toBeNull()
    expect(noMeaning.meaningProvenance).toBe('none')
  })
})

describe('pure example alignment / search helpers', () => {
  it('parses array or JSON-string tags and excludes non-string entries', () => {
    expect(parseTagList(['a', 1, 'b'])).toEqual(['a', 'b'])
    expect(parseTagList('["x","y"]')).toEqual(['x', 'y'])
    expect(parseTagList('not json')).toEqual([])
    expect(parseTagList(null)).toEqual([])
  })

  it('builds a lowercase canonical + localized haystack and tolerates missing fields', () => {
    const haystack = buildBookSearchHaystack({
      word: 'Itinerary',
      canonicalDefinition: 'A PLAN for a journey',
      canonicalSceneName: 'Airport Check-in',
      canonicalSceneDescription: 'Drop off luggage',
      canonicalSceneTags: '["travel","FLIGHT"]',
      localizedMeaning: '行程计划',
      localizedSceneName: '机场值机',
      localizedSceneTags: ['旅行', '航班'],
    })
    for (const part of ['itinerary', 'a plan for a journey', 'airport check-in', 'drop off luggage', 'travel', 'flight', '行程计划', '机场值机', '旅行', '航班']) {
      expect(haystack).toContain(part)
    }
    expect(buildBookSearchHaystack({ word: null, canonicalDefinition: undefined })).toBe('')
  })

  it('normalizes whitespace/quotes/case for matching only', () => {
    expect(normalizeExampleText('  She\u2019s   BOOKED\ta table.\u00A0')).toBe("she's booked a table.")
  })

  it('aligns glosses by canonical English -> canonical id, ignoring model order and model ids, dropping mismatches', () => {
    const canonical = [
      { id: 'canon-a', en: 'She booked a table.', from: 'dict' as const },
      { id: 'canon-b', en: 'The bill was wrong.', from: 'ai' as const },
      { id: 'canon-c', en: 'We left a tip.', from: 'dict' as const },
    ]
    const generated = [
      // Model supplied the WRONG id; English identifies canonical-b, so canonical-b wins.
      { id: 'canon-a', en: 'The bill was wrong.', translation: '账单错了。' },
      // Normalized whitespace/case still identifies canonical-a.
      { id: 'invented', en: '  she BOOKED a   table. ', translation: '她订了一张桌子。' },
      // Completely new sentence: must be dropped, never assigned by position.
      { en: 'A sentence that does not exist in canonical.', translation: '不应写入。' },
      // Punctuation/wording change: must not match canonical-c.
      { en: 'We left a big tip', translation: '我们留了很多小费。' },
      { en: '', translation: '空句子忽略。' },
      { en: 'Another stray sentence.', translation: '' },
    ]
    const aligned = alignExampleTranslations(canonical, generated, 'zh')
    expect(aligned).toEqual([
      { id: 'canon-a', translation: '她订了一张桌子。' },
      { id: 'canon-b', translation: '账单错了。' },
    ])
    expect(aligned.some((example) => example.id === 'invented' || example.id === 'canon-c')).toBe(false)
    expect(localizedExamplesWithTranslations(canonical, aligned)).toEqual([
      { en: 'She booked a table.', translation: '她订了一张桌子。', from: 'dict' },
      { en: 'The bill was wrong.', translation: '账单错了。', from: 'ai' },
      { en: 'We left a tip.', translation: '', from: 'dict' },
    ])
  })

  it('extracts canonical examples from jsonb arrays or JSON strings, keeping real ids', () => {
    const json = JSON.stringify([
      { id: 'ex_9', en: 'First.', from: 'dict' },
      { id: 7, en: 'Legacy without id.', from: 'weird' },
      { id: 'ex_empty', en: '', from: 'ai' },
    ])
    expect(extractCanonicalExamples(json)).toEqual([
      { id: 'ex_9', en: 'First.', from: 'dict' },
      { id: 'legacy_2', en: 'Legacy without id.', from: 'dict' },
    ])
    expect(extractCanonicalExamples('{bad json')).toEqual([])
  })
})

describe('repo.saveAiWord: read-back canonical alignment, immutable canonical, runtime-only overlay', () => {
  it('legacy canonical examples without ids: save and localized read use the same synthetic projection without writing ids back', async () => {
    const legacyRow = {
      id: 'legacyword',
      word: 'legacyword',
      type: 'word',
      definition: 'a canonical definition',
      examples: [
        { en: 'First legacy sentence.', from: 'dict' },
        { id: '', en: 'Second legacy sentence.', from: 'ai' },
      ],
      source: 'ecdict',
    }
    vocabStore.set('legacyword', { ...legacyRow, examples: legacyRow.examples.map((x) => ({ ...x })) })
    const before = JSON.stringify(vocabStore.get('legacyword'))

    const written = await saveAiWord(makeEntry({
      id: 'legacyword', word: 'legacyword', meaning: '旧词条的模型释义',
      examples: [
        { en: 'Second legacy sentence.', translation: '第二句旧例句译文。', from: 'ai' },
        { en: 'First legacy sentence.', translation: '第一句旧例句译文。', from: 'dict' },
      ],
    }), 'zh')

    expect(written).toBe(true)
    expect(JSON.stringify(vocabStore.get('legacyword'))).toBe(before)
    const payload = fakeOverlays.get('legacyword:zh')?.payload
    expect(payload).toEqual({
      meaning: '旧词条的模型释义',
      examples: [
        { id: 'legacy_1', translation: '第一句旧例句译文。' },
        { id: 'legacy_2', translation: '第二句旧例句译文。' },
      ],
    })
    zhOverlayPayloads.vocabulary.legacyword = payload
    try {
      const read = await findWordForExplain('legacyword', 'zh')
      expect(read.meaningProvenance).toBe('overlay')
      expect(read.canonicalExamples).toEqual([
        { id: 'legacy_1', en: 'First legacy sentence.', from: 'dict' },
        { id: 'legacy_2', en: 'Second legacy sentence.', from: 'ai' },
      ])
      expect(read.entry?.examples).toEqual([
        { en: 'First legacy sentence.', translation: '第一句旧例句译文。', from: 'dict' },
        { en: 'Second legacy sentence.', translation: '第二句旧例句译文。', from: 'ai' },
      ])
      const publicEntry = await findWord('legacyword', 'zh')
      expect(publicEntry?.examples).toEqual(read.entry?.examples)
    } finally {
      delete zhOverlayPayloads.vocabulary.legacyword
    }
  })

  it('existing canonical: aligns generated zh glosses to real canonical ids in canonical order and never overwrites canonical', async () => {
    const canonicalRow = {
      id: 'restaurant',
      word: 'restaurant',
      type: 'word',
      phonetic: '/old/',
      phonetic_us: null,
      meaning: null,
      definition: 'OLD canonical definition that must not change',
      examples: [
        { id: 'canon-7', en: 'She booked a table.', from: 'dict' },
        { id: 'canon-42', en: 'The bill was wrong.', from: 'ai' },
      ],
      frequency: 0,
      bnc: 0,
      collins: null,
      oxford: false,
      exchange: null,
      tags: [],
      is_ielts: false,
      source: 'ecdict',
    }
    vocabStore.set('restaurant', { ...canonicalRow, examples: canonicalRow.examples.map((e) => ({ ...e })) })

    const generated = makeEntry({
      word: 'different model headword',
      definition: 'NEW definition that must not overwrite canonical',
      meaning: '餐馆；饭店',
      // Count/order/English differ from canonical; one generated id is deliberately wrong.
      examples: [
        { en: 'The bill was wrong.', translation: '账单错了。', from: 'ai' },
        { en: '  she BOOKED a  table. ', translation: '她订了一张桌子。', from: 'ai' },
        { en: 'Unrelated example the model invented.', translation: '绝不写入。', from: 'ai' },
        { en: 'She booked a table tonight.', translation: '换句同义也不匹配。', from: 'ai' },
      ],
    })
    await saveAiWord(generated, 'zh')

    expect(canonicalInsertSql).toHaveLength(1)
    expect(canonicalInsertSql[0]).toContain('ON CONFLICT (id) DO NOTHING')
    // Canonical stays byte-for-byte the stored old row.
    expect(vocabStore.get('restaurant')).toEqual(canonicalRow)

    expect(overlaySqlCalls).toHaveLength(1)
    const stored = fakeOverlays.get('restaurant:zh')!
    expect(stored.source).toBe('runtime')
    expect(stored.payload).toEqual({
      meaning: '餐馆；饭店',
      examples: [
        { id: 'canon-7', translation: '她订了一张桌子。' },
        { id: 'canon-42', translation: '账单错了。' },
      ],
    })
    expect(stored.payload.examples).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: 'ex_1' })]))
    expect(stored.payload.examples.some((example: any) => example.translation === '绝不写入。' || example.translation === '换句同义也不匹配。')).toBe(false)
    expect(stored.sourceHash).toBe(computeContentSourceHash('vocabulary', canonicalRow))
    expect(overlaySqlCalls[0].text).toContain("WHERE content_localizations.source = 'runtime'")
  })

  it('existing canonical with zero matching generated examples writes meaning but no fabricated example mapping', async () => {
    const canonicalRow = {
      id: 'restaurant',
      word: 'restaurant',
      type: 'word',
      definition: 'canonical definition',
      examples: [{ id: 'canon-7', en: 'She booked a table.', from: 'dict' }],
      source: 'ecdict',
    }
    vocabStore.set('restaurant', { ...canonicalRow })
    await saveAiWord(makeEntry({
      meaning: '餐馆',
      examples: [
        { en: 'Model rewrote the sentence completely.', translation: '模型改写后的译文。', from: 'ai' },
        { en: 'Another invented sentence.', translation: '另一句。', from: 'ai' },
      ],
    }), 'zh')
    expect(fakeOverlays.get('restaurant:zh')?.payload).toEqual({ meaning: '餐馆', examples: [] })
  })

  it('fresh word: canonical gets generated stable ids and English-only examples; overlay uses those read-back ids', async () => {
    const fresh = makeEntry({
      id: 'commute',
      word: 'commute',
      meaning: '通勤；上下班往返',
      definition: 'travel regularly between home and work',
      examples: [
        { en: 'I commute by train.', translation: '我乘火车通勤。', from: 'ai' },
        { en: 'She commutes by bus.', translation: '', from: 'ai' },
      ],
      source: 'ai',
    })
    await saveAiWord(fresh, 'zh')
    expect(canonicalInsertSql).toHaveLength(1)
    expect(vocabStore.get('commute')?.examples).toEqual([
      { id: 'ex_1', en: 'I commute by train.', from: 'ai' },
      { id: 'ex_2', en: 'She commutes by bus.', from: 'ai' },
    ])
    const stored = fakeOverlays.get('commute:zh')!
    expect(stored.payload).toEqual({
      meaning: '通勤；上下班往返',
      examples: [{ id: 'ex_1', translation: '我乘火车通勤。' }],
    })
    expect(stored.payload.examples.some((example: any) => example.id === 'ex_2')).toBe(false)
    expect(stored.sourceHash).toBe(computeContentSourceHash('vocabulary', vocabStore.get('commute')!))
  })

  it('en writes canonical for a new word but never writes any overlay', async () => {
    await saveAiWord(makeEntry({
      id: 'serendipity',
      word: 'serendipity',
      meaning: 'the occurrence of events by chance in a happy way',
      examples: [{ en: 'Finding this cafe was pure serendipity.', translation: '', from: 'ai' }],
    }), 'en')
    expect(vocabStore.has('serendipity')).toBe(true)
    expect(overlaySqlCalls).toHaveLength(0)
    expect(fakeOverlays.size).toBe(0)
  })

  it('a manual/non-runtime overlay is never overwritten by runtime save (only canonical insert is attempted)', async () => {
    const canonicalRow = {
      id: 'restaurant',
      word: 'restaurant',
      type: 'word',
      definition: 'canonical definition',
      examples: [{ id: 'canon-7', en: 'She booked a table.', from: 'dict' }],
      source: 'ecdict',
    }
    vocabStore.set('restaurant', { ...canonicalRow })
    const manualPayload = { meaning: '人工审定的释义', examples: [{ id: 'canon-7', translation: '人工审定的例句译文' }] }
    fakeOverlays.set('restaurant:zh', { source: 'manual', payload: manualPayload, sourceHash: 'manual-hash' })

    const written = await saveAiWord(makeEntry({ meaning: '模型生成的释义' }), 'zh')

    expect(written).toBe(false)
    expect(fakeOverlays.get('restaurant:zh')).toEqual({
      source: 'manual', payload: manualPayload, sourceHash: 'manual-hash',
    })
    expect(overlaySqlCalls).toHaveLength(1)
    expect(overlaySqlCalls[0].text).toContain("WHERE content_localizations.source = 'runtime'")
    expect(overlaySqlCalls[0].values[0]).toBe('restaurant')
    expect(vocabStore.get('restaurant')).toEqual(canonicalRow)
  })

  it('an existing runtime overlay can be refreshed with newly aligned canonical ids', async () => {
    const canonicalRow = {
      id: 'restaurant',
      word: 'restaurant',
      type: 'word',
      definition: 'canonical definition',
      examples: [{ id: 'canon-7', en: 'She booked a table.', from: 'dict' }],
      source: 'ecdict',
    }
    vocabStore.set('restaurant', { ...canonicalRow })
    fakeOverlays.set('restaurant:zh', {
      source: 'runtime',
      payload: { meaning: '旧 runtime 释义', examples: [] },
      sourceHash: 'old-hash',
    })
    await saveAiWord(makeEntry({ meaning: '新 runtime 释义', examples: [{ en: 'She booked a table.', translation: '新例句译文', from: 'ai' }] }), 'zh')
    const stored = fakeOverlays.get('restaurant:zh')!
    expect(stored.source).toBe('runtime')
    expect(stored.payload).toEqual({
      meaning: '新 runtime 释义',
      examples: [{ id: 'canon-7', translation: '新例句译文' }],
    })
    expect(stored.sourceHash).toBe(computeContentSourceHash('vocabulary', canonicalRow))
  })
})
