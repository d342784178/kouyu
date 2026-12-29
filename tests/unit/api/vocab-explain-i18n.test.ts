/**
 * Explain decision tests with injected dependencies + actual route handler
 * tests for final-locale error copy, precedence and cookie behavior.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import {
  createVocabExplainer, explainErrorMessage,
  type CanonicalExample, type ExplainLookup, type ExplainPromptMessage,
} from '@/lib/vocab/server/explain'
import type { LocalizedWordEntry } from '@/lib/vocab/types'
import { resetI18nMetrics, snapshotI18nMetrics } from '@/lib/i18n/observability'
import type { AppLocale, LocaleConfig } from '@/i18n/locales'

const mocks = vi.hoisted(() => ({
  callLLMForScene: vi.fn(),
  findWordForExplain: vi.fn(),
  saveAiWord: vi.fn(),
  getCurrentUser: vi.fn(),
  resolveDevice: vi.fn(),
}))

vi.mock('@/lib/llm', () => ({
  callLLMForScene: (...args: unknown[]) => mocks.callLLMForScene(...args),
}))
vi.mock('@/lib/vocab/server/repo', () => ({
  findWordForExplain: (...args: unknown[]) => mocks.findWordForExplain(...args),
  saveAiWord: (...args: unknown[]) => mocks.saveAiWord(...args),
}))
vi.mock('@/lib/vocab/server/identity', () => ({
  getCurrentUser: (...args: unknown[]) => mocks.getCurrentUser(...args),
}))
vi.mock('@/lib/vocab/server/device', () => ({
  resolveDevice: (...args: unknown[]) => mocks.resolveDevice(...args),
}))

import { POST } from '@/app/api/vocab/explain/route'

const canonicalEntry: LocalizedWordEntry = {
  id: 'commute',
  word: 'commute',
  type: 'word',
  phonetic: '/kəˈmjuːt/',
  phoneticUs: null,
  meaning: 'travel regularly between home and work',
  definition: 'travel regularly between home and work',
  examples: [
    { en: 'I commute by train.', translation: '', from: 'dict' },
    { en: 'She commutes by bus.', translation: '', from: 'ai' },
  ],
  frequency: 120,
  bnc: 0,
  tags: ['daily'],
  isIelts: false,
  collins: null,
  oxford: false,
  exchange: null,
  source: 'ecdict',
}

const canonicalExamples: CanonicalExample[] = [
  { id: 'canon-a', en: 'I commute by train.', from: 'dict' },
  { id: 'canon-b', en: 'She commutes by bus.', from: 'ai' },
]

function fallbackLookup(entry: LocalizedWordEntry = canonicalEntry): ExplainLookup {
  return { entry, meaningProvenance: 'canonical_definition', canonicalExamples }
}

function missingLookup(): ExplainLookup {
  return { entry: null, meaningProvenance: 'none', canonicalExamples: [] }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

describe('createVocabExplainer decisions with injected deps', () => {
  function makeDeps(lookupValue: ExplainLookup) {
    return {
      lookup: vi.fn(async (_key: string, _locale: string) => lookupValue),
      callLLM: vi.fn(async (_messages: ExplainPromptMessage[], _temperature: number, _maxTokens: number) => ({ content: '' })),
      save: vi.fn(async (_entry: LocalizedWordEntry, _locale: string) => {}),
      logError: vi.fn(),
    }
  }

  it('zh canonical-only fallback is NOT short-circuited: generates support zh from canonical definition/examples and saves zh overlay', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({
        word: 'model-tried-to-rewrite',
        phonetic: '/changed/',
        meaning: '通勤；上下班往返',
        definition: '模型试图改写英文定义',
        examples: [
          // Generated order differs from canonical, extra/unmatched item included, ids wrong.
          { id: 'wrong', en: 'An invented sentence.', translation: '不应写入。' },
          { id: 'wrong-id', en: '  i COMMUTE by train. ', translation: '我乘火车通勤。' },
        ],
      }),
    })
    const explain = createVocabExplainer(deps)
    const result = await explain({ word: 'commute', key: 'commute', context: 'I commute by train.', locale: 'zh' })

    expect(result.status).toBe(200)
    expect(deps.lookup).toHaveBeenCalledWith('commute', 'zh')
    expect(deps.callLLM).toHaveBeenCalledTimes(1)
    const [messages, temperature, maxTokens] = deps.callLLM.mock.calls[0]
    expect(temperature).toBe(0.3)
    expect(maxTokens).toBe(700)
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('Simplified Chinese')
    expect(messages[0].content).toContain('canonical English entry already exists')
    const prompt = messages.map((message) => message.content).join('\n')
    expect(prompt).toContain('Canonical English definition: travel regularly between home and work')
    expect(prompt).toContain('id: canon-a')
    expect(prompt).toContain('I commute by train.')
    expect(prompt).toContain('id: canon-b')
    expect(prompt).toContain('She commutes by bus.')
    expect(prompt).toContain('I commute by train.')

    expect(deps.save).toHaveBeenCalledTimes(1)
    const [saved, savedLocale] = deps.save.mock.calls[0]
    expect(savedLocale).toBe('zh')
    expect(saved.meaning).toBe('通勤；上下班往返')
    expect(saved.meaning).not.toBe(canonicalEntry.definition)
    // Canonical fields/ids/flags/source are preserved; only support meaning + matched glosses change.
    expect(saved).toMatchObject({
      id: 'commute',
      word: 'commute',
      phonetic: canonicalEntry.phonetic,
      definition: canonicalEntry.definition,
      frequency: 120,
      tags: ['daily'],
      isIelts: false,
      source: 'ecdict',
    })
    expect(saved.examples).toEqual([
      { en: 'I commute by train.', translation: '我乘火车通勤。', from: 'dict' },
      { en: 'She commutes by bus.', translation: '', from: 'ai' },
    ])
    expect(result.body).toEqual({ data: saved })
  })

  it('zh existing real overlay still short-circuits: no LLM call and no save', async () => {
    const overlaid: LocalizedWordEntry = {
      ...canonicalEntry,
      meaning: '通勤；上下班',
      examples: [
        { en: 'I commute by train.', translation: '我乘火车通勤。', from: 'dict' },
        { en: 'She commutes by bus.', translation: '', from: 'ai' },
      ],
    }
    const deps = makeDeps({ entry: overlaid, meaningProvenance: 'overlay', canonicalExamples })
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result).toEqual({ status: 200, body: { data: overlaid } })
    expect(deps.lookup).toHaveBeenCalledWith('commute', 'zh')
    expect(deps.callLLM).not.toHaveBeenCalled()
    expect(deps.save).not.toHaveBeenCalled()
  })

  it('en existing canonical reuses definition and examples with empty translation: no LLM call and no overlay save', async () => {
    const entryWithZhLeak: LocalizedWordEntry = {
      ...canonicalEntry,
      examples: canonicalEntry.examples.map((example) => ({ ...example, translation: 'should be cleared for en' })),
    }
    const deps = makeDeps({ entry: entryWithZhLeak, meaningProvenance: 'canonical_definition', canonicalExamples })
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'en' })
    expect(result.status).toBe(200)
    expect(result.body).toEqual({
      data: {
        ...canonicalEntry,
        meaning: canonicalEntry.definition,
        examples: canonicalEntry.examples.map((example) => ({ ...example, translation: '' })),
      },
    })
    expect(deps.callLLM).not.toHaveBeenCalled()
    expect(deps.save).not.toHaveBeenCalled()
  })

  it('en unknown word generates canonical English only and asks to save with locale en (no zh fields)', async () => {
    const deps = makeDeps(missingLookup())
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({
        word: 'serendipity',
        phonetic: '/ˌserənˈdɪpəti/',
        meaning: '意外发现美好事物的运气',
        definition: 'the occurrence of pleasant events by chance',
        examples: [{ en: 'Finding this cafe was pure serendipity.', translation: '模型多给的中文译文' }],
      }),
    })
    const result = await createVocabExplainer(deps)({ word: 'serendipity', key: 'serendipity', locale: 'en' })
    expect(result.status).toBe(200)
    expect(deps.callLLM.mock.calls[0][0][0].content).toContain('support explanations are in English')
    expect(deps.save).toHaveBeenCalledTimes(1)
    const [saved, locale] = deps.save.mock.calls[0]
    expect(locale).toBe('en')
    expect(saved.meaning).toBe('the occurrence of pleasant events by chance')
    expect(saved.definition).toBe('the occurrence of pleasant events by chance')
    expect(saved.examples).toEqual([{ en: 'Finding this cafe was pure serendipity.', translation: '', from: 'ai' }])
    expect(saved.source).toBe('ai')
    expect(result.body).toEqual({ data: saved })
  })

  it('zh unknown word still uses fresh generation and saves zh meaning/examples', async () => {
    const deps = makeDeps(missingLookup())
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({
        word: 'serendipity',
        phonetic: '/ˌserənˈdɪpəti/',
        meaning: '意外发现美好事物的运气',
        definition: 'the occurrence of pleasant events by chance',
        examples: [{ en: 'Finding this cafe was pure serendipity.', translation: '发现这家咖啡馆真是意外之喜。' }],
      }),
    })
    const result = await createVocabExplainer(deps)({ word: 'serendipity', key: 'serendipity', locale: 'zh' })
    expect(result.status).toBe(200)
    expect(deps.callLLM.mock.calls[0][0][0].content).toContain('support explanations are in Simplified Chinese')
    const [saved, locale] = deps.save.mock.calls[0]
    expect(locale).toBe('zh')
    expect(saved.meaning).toBe('意外发现美好事物的运气')
    expect(saved.definition).toBe('the occurrence of pleasant events by chance')
    expect(saved.examples).toEqual([{ en: 'Finding this cafe was pure serendipity.', translation: '发现这家咖啡馆真是意外之喜。', from: 'ai' }])
    expect(result.body).toEqual({ data: saved })
  })

  it('awaits save before returning the response', async () => {
    // Canonical-only zh entry goes through generation + save; the deferred save
    // must resolve before the explainer's promise settles.
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({ content: JSON.stringify({ meaning: '通勤', examples: [] }) })
    const gate = deferred<void>()
    deps.save.mockImplementation(() => gate.promise)
    let settled = false
    const pending = createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' }).then((value) => {
      settled = true
      return value
    })
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    gate.resolve()
    const result = await pending
    expect(settled).toBe(true)
    expect(result.status).toBe(200)
  })

  it.each(['en', 'zh'] as const)('malformed/missing generated fields returns localized 502 in %s without saving', async (locale) => {
    for (const content of ['not json at all', JSON.stringify({ meaning: '缺少英文定义', examples: [] })]) {
      const deps = makeDeps(missingLookup())
      deps.callLLM.mockResolvedValue({ content })
      const result = await createVocabExplainer(deps)({ word: 'newword', key: 'newword', locale })
      expect(result).toEqual({
        status: 502,
        body: { error: await explainErrorMessage('generation_failed', locale), code: 'EXPLAIN_FAILED' },
      })
      expect(deps.save).not.toHaveBeenCalled()
      expect(deps.logError).not.toHaveBeenCalled()
    }
  })

  it.each(['en', 'zh'] as const)('LLM/lookup failure returns localized 500 in %s and logs', async (locale) => {
    const deps = makeDeps(missingLookup())
    deps.callLLM.mockRejectedValue(new Error('provider down'))
    const result = await createVocabExplainer(deps)({ word: 'newword', key: 'newword', locale })
    expect(result).toEqual({
      status: 500,
      body: { error: await explainErrorMessage('service_unavailable', locale), code: 'EXPLAIN_FAILED' },
    })
    expect(deps.logError).toHaveBeenCalledWith('[vocab/explain] 释义失败:', expect.any(Error))
    expect(deps.save).not.toHaveBeenCalled()
  })

  it('save failure after successful generation still returns 200 data and logs write-back failure', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({ content: JSON.stringify({ meaning: '通勤', examples: [] }) })
    deps.save.mockRejectedValue(new Error('db write denied'))
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(200)
    expect(result.body).toHaveProperty('data.meaning', '通勤')
    expect(deps.logError).toHaveBeenCalledWith('[vocab/explain] 回写失败:', expect.any(Error))
  })
})


describe('runtime overlay observability and legacy zh compatibility boundaries', () => {
  function makeDeps(lookupValue: ExplainLookup) {
    return {
      lookup: vi.fn(async (_key: string, _locale: string) => lookupValue),
      callLLM: vi.fn(async (_messages: ExplainPromptMessage[], _temperature: number, _maxTokens: number) => ({ content: '' })),
      save: vi.fn(async (_entry: LocalizedWordEntry, _locale: string) => true),
      logError: vi.fn(),
    }
  }
  const arabic: LocaleConfig = {
    code: 'ar', bcp47: 'ar-SA', label: 'العربية', dir: 'rtl', promptName: 'Arabic', translatesTarget: true,
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    resetI18nMetrics()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    resetI18nMetrics()
  })

  function overlayCounters() {
    return Object.fromEntries(Object.entries(snapshotI18nMetrics()).filter(([key]) => key.startsWith('vocab.explain.')))
  }

  it('counts overlay_build only after the guarded write succeeds', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({ content: JSON.stringify({ meaning: '通勤', examples: [] }) })
    deps.save.mockResolvedValue(true)
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(200)
    expect(overlayCounters()).toEqual({
      'vocab.explain.overlay_attempt|zh|vocabulary|canonical_fallback': 1,
      'vocab.explain.overlay_build|zh|vocabulary|canonical_fallback': 1,
    })
  })

  it('reports a skipped guarded write as failed save_skipped, never as built', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({ content: JSON.stringify({ meaning: '通勤', examples: [] }) })
    deps.save.mockResolvedValue(false)
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(200)
    expect(overlayCounters()).toEqual({
      'vocab.explain.overlay_attempt|zh|vocabulary|canonical_fallback': 1,
      'vocab.explain.overlay_failed|zh|vocabulary|save_skipped': 1,
    })
  })

  it('reports a thrown save as save_failed, keeps the generated response usable and never counts it as built', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({ content: JSON.stringify({ meaning: '通勤', examples: [] }) })
    deps.save.mockRejectedValue(new Error('db write denied'))
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(200)
    expect(result.body).toHaveProperty('data.meaning', '通勤')
    expect(overlayCounters()).toEqual({
      'vocab.explain.overlay_attempt|zh|vocabulary|canonical_fallback': 1,
      'vocab.explain.overlay_failed|zh|vocabulary|save_failed': 1,
    })
  })

  it.each([
    ['LLM throw', () => Promise.reject(new Error('provider down')), 500, 'llm_error'],
    ['invalid model output', () => Promise.resolve({ content: 'not json' }), 502, 'invalid_output'],
  ])('%s records a failed attempt and no build', async (_label, outcome, status, reason) => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockImplementation(outcome)
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(status)
    expect(deps.save).not.toHaveBeenCalled()
    expect(overlayCounters()).toEqual({
      'vocab.explain.overlay_attempt|zh|vocabulary|canonical_fallback': 1,
      ['vocab.explain.overlay_failed|zh|vocabulary|' + reason]: 1,
    })
  })

  it('zh still accepts its old top-level translation sense and old example zh gloss', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.save.mockResolvedValue(true)
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({
        translation: '通勤；上下班往返', definition: 'travel regularly', examples: [{ en: 'I commute by train.', zh: '我乘火车通勤。' }],
      }),
    })
    const result = await createVocabExplainer(deps)({ word: 'commute', key: 'commute', locale: 'zh' })
    expect(result.status).toBe(200)
    const saved = deps.save.mock.calls[0][0]
    expect(saved.meaning).toBe('通勤；上下班往返')
    expect(saved.examples[0].translation).toBe('我乘火车通勤。')
  })

  it('a synthetic third locale refuses the old top-level translation alias as its meaning', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({ translation: '通勤', definition: 'travel regularly', examples: [] }),
    })
    const result = await createVocabExplainer(deps)({
      word: 'commute', key: 'commute', locale: 'ar' as AppLocale, localeConfig: arabic,
    })
    expect(result.status).toBe(502)
    expect(deps.save).not.toHaveBeenCalled()
    const prompt = deps.callLLM.mock.calls[0][0].map((message: ExplainPromptMessage) => message.content).join('\n')
    expect(prompt).toContain('support explanations are in Arabic')
  })

  it('a synthetic third locale saves neutral Arabic meaning but refuses the old zh-only example gloss', async () => {
    const deps = makeDeps(fallbackLookup())
    deps.save.mockResolvedValue(true)
    deps.callLLM.mockResolvedValue({
      content: JSON.stringify({
        meaning: 'يتنقل بانتظام', examples: [{ en: 'I commute by train.', zh: '我乘火车通勤。', translation: '' }],
      }),
    })
    const result = await createVocabExplainer(deps)({
      word: 'commute', key: 'commute', locale: 'ar' as AppLocale, localeConfig: arabic,
    })
    expect(result.status).toBe(200)
    const saved = deps.save.mock.calls[0][0]
    expect(saved.meaning).toBe('يتنقل بانتظام')
    expect(saved.examples).toEqual([
      { en: 'I commute by train.', translation: '', from: 'dict' },
      { en: 'She commutes by bus.', translation: '', from: 'ai' },
    ])
    expect(JSON.stringify(saved)).not.toContain('我乘火车通勤')
    expect(overlayCounters()).toEqual({
      'vocab.explain.overlay_attempt|ar|vocabulary|canonical_fallback': 1,
      'vocab.explain.overlay_build|ar|vocabulary|canonical_fallback': 1,
    })
  })
})

describe('POST /api/vocab/explain route integration (repo/LLM/identity/device mocked)', () => {
  let userCounter = 0
  let cookieToIssue: string | null = null

  beforeEach(() => {
    userCounter += 1
    mocks.callLLMForScene.mockReset()
    mocks.findWordForExplain.mockReset()
    mocks.saveAiWord.mockReset()
    mocks.getCurrentUser.mockReset()
    mocks.resolveDevice.mockReset()
    cookieToIssue = 'NEXT_LOCALE=zh; Path=/; HttpOnly; SameSite=Lax'
    mocks.getCurrentUser.mockImplementation(async () => ({ id: `explain-test-user-${userCounter}` }))
    mocks.resolveDevice.mockImplementation(() => ({ setCookie: cookieToIssue }))
    mocks.saveAiWord.mockResolvedValue(undefined)
  })

  function request(
    body: unknown,
    options: { query?: string; localeCookie?: string; acceptLanguage?: string; rawBody?: string } = {},
  ) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (options.localeCookie) headers.cookie = `NEXT_LOCALE=${options.localeCookie}`
    if (options.acceptLanguage) headers['accept-language'] = options.acceptLanguage
    return new NextRequest(`http://localhost/api/vocab/explain${options.query ?? ''}`, {
      method: 'POST',
      headers,
      body: options.rawBody ?? JSON.stringify(body),
    })
  }

  it('zh canonical-only through the real route calls LLM and saves generated zh overlay before responding', async () => {
    mocks.findWordForExplain.mockResolvedValue(fallbackLookup())
    mocks.callLLMForScene.mockResolvedValue({
      content: JSON.stringify({ meaning: '通勤；上下班往返', examples: [{ en: 'I commute by train.', translation: '我乘火车通勤。' }] }),
    })
    const response = await POST(request({ word: 'commute', locale: 'zh' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toBe(cookieToIssue)
    const json = await response.json()
    expect(json.data.meaning).toBe('通勤；上下班往返')
    expect(mocks.findWordForExplain).toHaveBeenCalledWith('commute', 'zh')
    expect(mocks.callLLMForScene).toHaveBeenCalledTimes(1)
    expect(mocks.callLLMForScene.mock.calls[0][0]).toBe('question-evaluation')
    expect(mocks.saveAiWord).toHaveBeenCalledTimes(1)
    const [saved, locale] = mocks.saveAiWord.mock.calls[0]
    expect(locale).toBe('zh')
    expect(saved.meaning).toBe('通勤；上下班往返')
    expect(saved.definition).toBe(canonicalEntry.definition)
    expect(saved.examples).toEqual([
      { en: 'I commute by train.', translation: '我乘火车通勤。', from: 'dict' },
      { en: 'She commutes by bus.', translation: '', from: 'ai' },
    ])
  })

  it('en existing through route reuses canonical definition and never calls LLM/save', async () => {
    mocks.findWordForExplain.mockResolvedValue({ entry: canonicalEntry, meaningProvenance: 'canonical_definition', canonicalExamples })
    const response = await POST(request({ word: 'commute', locale: 'en' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toBe(cookieToIssue)
    expect((await response.json()).data).toEqual(canonicalEntry)
    expect(mocks.findWordForExplain).toHaveBeenCalledWith('commute', 'en')
    expect(mocks.callLLMForScene).not.toHaveBeenCalled()
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it('zh existing overlay through route short-circuits and never calls LLM/save', async () => {
    const overlaid: LocalizedWordEntry = { ...canonicalEntry, meaning: '通勤', examples: [] }
    mocks.findWordForExplain.mockResolvedValue({ entry: overlaid, meaningProvenance: 'overlay', canonicalExamples })
    const response = await POST(request({ word: 'commute', locale: 'zh' }))
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual(overlaid)
    expect(mocks.callLLMForScene).not.toHaveBeenCalled()
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'query en beats cookie/accept zh', query: '?locale=en', localeCookie: 'zh', acceptLanguage: 'zh-CN', locale: 'en' as const },
    { label: 'cookie en beats accept zh', localeCookie: 'en', acceptLanguage: 'zh-CN,zh;q=0.9', locale: 'en' as const },
    { label: 'Accept-Language en when no query/cookie', acceptLanguage: 'en-US,en;q=0.9', locale: 'en' as const },
    { label: 'cookie zh beats accept en', localeCookie: 'zh', acceptLanguage: 'en-US,en;q=0.9', locale: 'zh' as const },
  ])('invalid JSON returns localized 400 by pre-body locale ($label), keeps code/status/cookie', async (options) => {
    const response = await POST(request({}, {
      query: options.query, localeCookie: options.localeCookie, acceptLanguage: options.acceptLanguage, rawBody: '{bad json',
    }))
    expect(response.status).toBe(400)
    expect(response.headers.get('set-cookie')).toBe(cookieToIssue)
    const json = await response.json()
    expect(json).toEqual({ code: 'INVALID_BODY', error: await explainErrorMessage('invalid_body', options.locale) })
    if (options.locale === 'en') expect(json.error).not.toMatch(/[\u4e00-\u9fff]/)
    expect(mocks.findWordForExplain).not.toHaveBeenCalled()
    expect(mocks.callLLMForScene).not.toHaveBeenCalled()
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it('invalid words uses final locale from body (overrides cookie), preserves 400/code/cookie', async () => {
    const enResponse = await POST(request({ word: '   ', locale: 'en' }, { localeCookie: 'zh' }))
    expect(enResponse.status).toBe(400)
    expect(enResponse.headers.get('set-cookie')).toBe(cookieToIssue)
    const enJson = await enResponse.json()
    expect(enJson).toEqual({ code: 'INVALID_WORDS', error: await explainErrorMessage('invalid_words', 'en') })
    expect(enJson.error).not.toMatch(/[\u4e00-\u9fff]/)

    const zhResponse = await POST(request({ word: '', locale: 'zh' }, { localeCookie: 'en' }))
    expect(zhResponse.status).toBe(400)
    expect(zhResponse.headers.get('set-cookie')).toBe(cookieToIssue)
    expect(await zhResponse.json()).toEqual({ code: 'INVALID_WORDS', error: await explainErrorMessage('invalid_words', 'zh') })
    expect(mocks.findWordForExplain).not.toHaveBeenCalled()
    expect(mocks.callLLMForScene).not.toHaveBeenCalled()
  })

  it.each(['en', 'zh'] as const)('generation failure returns localized 502 in %s with EXPLAIN_FAILED + cookie, no save', async (locale) => {
    mocks.findWordForExplain.mockResolvedValue(missingLookup())
    mocks.callLLMForScene.mockResolvedValue({ content: 'not json' })
    const response = await POST(request({ word: 'newword', locale }))
    expect(response.status).toBe(502)
    expect(response.headers.get('set-cookie')).toBe(cookieToIssue)
    const json = await response.json()
    expect(json).toEqual({ code: 'EXPLAIN_FAILED', error: await explainErrorMessage('generation_failed', locale) })
    if (locale === 'en') expect(json.error).not.toMatch(/[\u4e00-\u9fff]/)
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it.each(['en', 'zh'] as const)('service failure returns localized 500 in %s with EXPLAIN_FAILED + cookie, no save', async (locale) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      mocks.findWordForExplain.mockResolvedValue(missingLookup())
      mocks.callLLMForScene.mockRejectedValue(new Error('provider timeout'))
      const response = await POST(request({ word: 'newword', locale }))
      expect(response.status).toBe(500)
      expect(response.headers.get('set-cookie')).toBe(cookieToIssue)
      const json = await response.json()
      expect(json).toEqual({ code: 'EXPLAIN_FAILED', error: await explainErrorMessage('service_unavailable', locale) })
      if (locale === 'en') expect(json.error).not.toMatch(/[\u4e00-\u9fff]/)
      expect(mocks.saveAiWord).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it.each([
    { locale: 'en' as const, acceptLanguage: 'en-US,en;q=0.9' },
    { locale: 'zh' as const, localeCookie: 'zh' },
  ])('429 rate limit is localized from pre-body locale ($locale), keeps code/status/cookie and does not touch LLM/save', async (options) => {
    const overlayEntry: LocalizedWordEntry = { ...canonicalEntry, meaning: '通勤', examples: [] }
    mocks.findWordForExplain.mockImplementation(async (_key: string, locale: string) => (
      locale === 'zh'
        ? { entry: overlayEntry, meaningProvenance: 'overlay', canonicalExamples }
        : { entry: canonicalEntry, meaningProvenance: 'canonical_definition', canonicalExamples }
    ))
    for (let i = 0; i < 20; i += 1) {
      const allowed = await POST(request({ word: 'commute' }, {
        acceptLanguage: options.acceptLanguage, localeCookie: options.localeCookie,
      }))
      expect(allowed.status).toBe(200)
    }
    expect(mocks.findWordForExplain).toHaveBeenCalledTimes(20)
    // 21st request has an unparsable body whose body-locale could differ; rate limit precedes parsing.
    const limited = await POST(request({}, {
      acceptLanguage: options.acceptLanguage, localeCookie: options.localeCookie, rawBody: '{bad json',
    }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('set-cookie')).toBe(cookieToIssue)
    const json = await limited.json()
    expect(json).toEqual({ code: 'RATE_LIMITED', error: await explainErrorMessage('rate_limited', options.locale) })
    if (options.locale === 'en') expect(json.error).not.toMatch(/[\u4e00-\u9fff]/)
    expect(mocks.findWordForExplain).toHaveBeenCalledTimes(20)
    expect(mocks.callLLMForScene).not.toHaveBeenCalled()
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it('rejects explicit empty invalid locale from query or body using invalidExplicit !== undefined', async () => {
    const queryInvalid = await POST(request({ word: 'commute', locale: 'en' }, { query: '?locale=' }))
    expect(queryInvalid.status).toBe(400)
    expect((await queryInvalid.json()).code).toBe('UNSUPPORTED_LOCALE')
    expect(mocks.findWordForExplain).not.toHaveBeenCalled()

    mocks.findWordForExplain.mockResolvedValue({ entry: canonicalEntry, meaningProvenance: 'canonical_definition', canonicalExamples })
    const bodyInvalid = await POST(request({ word: 'commute', locale: '' }))
    expect(bodyInvalid.status).toBe(400)
    expect((await bodyInvalid.json()).code).toBe('UNSUPPORTED_LOCALE')
    expect(mocks.findWordForExplain).not.toHaveBeenCalled()
    expect(mocks.saveAiWord).not.toHaveBeenCalled()
  })

  it('keeps en/zh copy from the server catalog for every explain error kind', async () => {
    for (const kind of ['rate_limited', 'invalid_body', 'invalid_words', 'generation_failed', 'service_unavailable'] as const) {
      expect(await explainErrorMessage(kind, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
      expect(await explainErrorMessage(kind, 'zh')).toMatch(/[\u4e00-\u9fff]/)
    }
    expect(await explainErrorMessage('rate_limited', 'zh')).toBe('请求过于频繁')
    expect(await explainErrorMessage('generation_failed', 'zh')).toBe('释义生成失败')
    expect(await explainErrorMessage('service_unavailable', 'zh')).toBe('释义服务不可用')
    expect(await explainErrorMessage('invalid_body', 'en')).toBe('body is not json')
    // Unregistered locales fall back to the English catalog, never to zh copy.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(await explainErrorMessage('generation_failed', 'es' as AppLocale)).toBe('Explanation generation failed. Please try again.')
    } finally {
      warnSpy.mockRestore()
    }
  })
})
