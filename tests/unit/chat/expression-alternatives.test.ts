import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildExpressionAlternativesBody,
  __clearExpressionAlternativesCacheForTests,
  loadExpressionAlternatives,
} from '@/lib/chat/expression-alternatives'

const input = { text: 'I very like it', goal: '表达喜好', sceneContext: '咖啡店', difficultyLevel: 'B1' }

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => payload } as Response
}

describe('loadExpressionAlternatives', () => {
  beforeEach(() => {
    __clearExpressionAlternativesCacheForTests()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('同一请求体只发一次，两个调用方拿到同一 promise 结果', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ alternatives: [{ text: 'I like it a lot' }] }))
    vi.stubGlobal('fetch', fetchMock)
    const [a, b] = await Promise.all([
      loadExpressionAlternatives(input),
      loadExpressionAlternatives({ ...input }),
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(a).toEqual(b)
    expect(a).toHaveLength(1)
    // 请求体就是缓存键：字段名与顺序变了，同一句会被当成不同请求，服务端也会静默丢字段
    const body = fetchMock.mock.calls[0][1]?.body as string
    // 字段名与顺序就是缓存键契约：改名/调序会让同一句变成新请求，服务端也会静默丢字段
    expect(body).toBe(
      JSON.stringify({ text: input.text, goal: input.goal, sceneContext: input.sceneContext, difficultyLevel: input.difficultyLevel, locale: 'en' }),
    )
  })

  it('已完成的请求命中缓存，重开弹层不再打模型', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ alternatives: [{ text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)
    await loadExpressionAlternatives(input)
    const again = await loadExpressionAlternatives({ ...input })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(again).toHaveLength(1)
  })

  it('请求体不同（难度相同、支持语言不同）各自发请求', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ alternatives: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await loadExpressionAlternatives({ ...input, locale: 'zh' })
    await loadExpressionAlternatives({ ...input, locale: 'en' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('请求体不同（难度不同）各自发请求', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ alternatives: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await loadExpressionAlternatives(input)
    await loadExpressionAlternatives({ ...input, difficultyLevel: 'C1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('失败即删缓存：重试会重新发请求并可以成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ alternatives: [] }, false, 500))
      .mockResolvedValueOnce(jsonResponse({ alternatives: [{ text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadExpressionAlternatives(input)).rejects.toThrow('status 500')
    const retry = await loadExpressionAlternatives(input)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(retry).toHaveLength(1)
  })

  it('响应缺少 alternatives 数组视为失败，且不缓存失败结果', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ oops: true }))
      .mockResolvedValueOnce(jsonResponse({ alternatives: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadExpressionAlternatives(input)).rejects.toThrow('malformed alternatives')
    await loadExpressionAlternatives(input)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('请求体省略未提供的可选字段', () => {
    const body = buildExpressionAlternativesBody({ text: 'hi' })
    // 线上发的是 JSON.stringify(body)，省略与否必须以它为准（toEqual 会忽略 undefined 值属性）
    expect(JSON.stringify(body)).toBe('{"text":"hi","locale":"en"}')
  })
})
