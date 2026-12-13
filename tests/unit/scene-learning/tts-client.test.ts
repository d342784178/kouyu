/**
 * TTS 失败可观测性的单元测试。
 *
 * 要钉住的两条契约：
 *  1. 朗读失败不抛错（朗读是增强能力，缺它对话照常继续），仍然返回 null；
 *  2. 失败必须留下可检索的原因（服务端稳定 code / HTTP 状态 / 网络错误），
 *     并且日志密度是"首句必报、之后每 10 次一条"，不逐句刷屏。
 *
 * 这两条合起来才区分得开「整段朗读不可用」与「这句话本来没有音频」——
 * 它们的返回值都是 null，静默的话用户与开发者都无从判断。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateSpeech,
  getSpeechFailure,
  resetSpeechFailureForTest,
} from '@/lib/scene-learning/tts-client'
import { createNarration } from '@/lib/scene-learning/streaming-narration'

/** 构造一个返回指定状态码与错误体的 fetch。 */
function mockFetch(body: unknown, ok: boolean, status: number) {
  return vi.fn(async () => ({ ok, status, json: async () => body })) as unknown as typeof fetch
}

describe('tts-client 失败账本', () => {
  const realFetch = globalThis.fetch
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    resetSpeechFailureForTest()
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    warnSpy.mockRestore()
  })

  it('成功后记账本为空', async () => {
    globalThis.fetch = mockFetch({ audioUrl: '/api/open-test/audio/1' }, true, 200)
    expect(await generateSpeech('Hello')).toBe('/api/open-test/audio/1')
    expect(getSpeechFailure()).toBeNull()
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('服务端 400 带 code 时记录该 code，返回 null 且不抛错', async () => {
    globalThis.fetch = mockFetch({ error: 'Invalid difficultyLevel: beginner', code: 'INVALID_DIFFICULTY' }, false, 400)
    expect(await generateSpeech('Hello')).toBeNull()
    expect(getSpeechFailure()).toMatchObject({ reason: 'INVALID_DIFFICULTY', count: 1 })
  })

  it('错误体没有 code 时退回 HTTP 状态码，不把线索丢成 null', async () => {
    globalThis.fetch = mockFetch({ error: 'boom' }, false, 500)
    expect(await generateSpeech('Hello')).toBeNull()
    expect(getSpeechFailure()?.reason).toBe('HTTP_500')
  })

  it('错误体不可解析（非 JSON）时仍然记到 HTTP 状态码', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => { throw new Error('not json') },
    })) as unknown as typeof fetch
    expect(await generateSpeech('Hello')).toBeNull()
    expect(getSpeechFailure()?.reason).toBe('HTTP_502')
  })

  it('200 但缺 audioUrl 视为失败（MISSING_AUDIO_URL），不能当成静音成功', async () => {
    globalThis.fetch = mockFetch({ text: 'Hello' }, true, 200)
    expect(await generateSpeech('Hello')).toBeNull()
    expect(getSpeechFailure()?.reason).toBe('MISSING_AUDIO_URL')
  })

  it('网络异常记成 NETWORK_ 前缀，仍然返回 null', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await generateSpeech('Hello')).toBeNull()
    expect(getSpeechFailure()?.reason).toContain('NETWORK_offline')
  })

  it('日志密度：首句报一次，第 2–9 次不报，第 10 次补一条进度', async () => {
    globalThis.fetch = mockFetch({ code: 'INVALID_DIFFICULTY' }, false, 400)
    for (let i = 0; i < 10; i += 1) await generateSpeech('Sentence ' + i)
    expect(warnSpy).toHaveBeenCalledTimes(2)
    expect(getSpeechFailure()?.count).toBe(10)
  })

  it('失败文本被截断，便于对照是谁在合成', async () => {
    globalThis.fetch = mockFetch({ code: 'INVALID_DIFFICULTY' }, false, 400)
    await generateSpeech('x'.repeat(200))
    expect(getSpeechFailure()?.text).toHaveLength(60)
  })
})

describe('合成失败时朗读链路继续推进', () => {
  const realFetch = globalThis.fetch
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    resetSpeechFailureForTest()
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    globalThis.fetch = mockFetch({ code: 'INVALID_DIFFICULTY' }, false, 400)
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    warnSpy.mockRestore()
  })

  /**
   * 这条钉的是那次真实故障的形态：整段合成全部失败时，
   * narration 不能卡住（finish 必须返回、后续句子照常尝试），
   * 同时每次失败都要有一个原因可查。
   */
  it('整段合成失败：finish 正常返回，无音频入队，但失败原因可查', async () => {
    const played: string[] = []
    const segments: string[] = []
    const n = createNarration({
      synthesize: async (sentence) => {
        const url = await generateSpeech(sentence)
        if (url) segments.push(url)
        return url
      },
      play: (url) => { played.push(url); return true },
      clear: () => {},
    })
    n.push('First sentence here. Second sentence here.')
    await n.finish()
    expect(played).toEqual([])
    expect(segments).toEqual([])
    // 两句都试过：账本累计 2 次，且原因是稳定 code 而不是自然语言。
    expect(getSpeechFailure()).toMatchObject({ reason: 'INVALID_DIFFICULTY', count: 2 })
  })
})
