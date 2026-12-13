/**
 * src/lib/scene-learning/utterance-analysis-client.ts 单元测试
 * 覆盖：发音评估能力层的对齐基准、极短音频降级、底层请求映射、错误降级。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  assessPronunciationFromAudio,
  requestPronunciationAssessment,
  toPronunciationAssessment,
} from '@/lib/scene-learning/utterance-analysis-client'

const pcm = (kb: number) => new Blob([new ArrayBuffer(kb * 1024)], { type: 'audio/pcm' })
const assessmentJson = {
  success: true,
  accuracyScore: 88,
  fluencyScore: 90,
  prosodyScore: 85,
  completenessScore: 92,
  pronunciationScore: 89,
  wordFeedback: [{ word: 'hello', accuracyScore: 88, errorType: 'None' }],
  recognizedText: 'hello world',
}

describe('发音评估能力层', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
    vi.restoreAllMocks()
  })

  it('极短音频（<10KB）降级跳过，不发请求', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch
    const r = await assessPronunciationFromAudio({ pcmBlob: pcm(5), transcript: 'hi' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(r?.pronunciation).toBeUndefined()
    expect(r?.recordingUrl).toBeUndefined()
  })

  it('无 references 时用识别文本自对齐（basis=self）', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => assessmentJson })) as unknown as typeof fetch
    const r = await assessPronunciationFromAudio({
      pcmBlob: pcm(12), transcript: 'hello world', playableUrl: '/rec.webm',
    })
    expect(r?.pronunciationBasis).toBe('self')
    expect(r?.pronunciation?.pronunciationScore).toBe(89)
    expect(r?.recordingUrl).toBe('/rec.webm')
  })

  it('references 高度重合时用目标句对齐（basis=target）', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => assessmentJson })) as unknown as typeof fetch
    await assessPronunciationFromAudio({
      pcmBlob: pcm(12), transcript: 'I would like a coffee please',
      references: ['I would like a coffee please', 'what time is it'],
    })
    const body = (globalThis.fetch as any).mock.calls[0][1].body as FormData
    expect(body.get('referenceText')).toBe('I would like a coffee please')
  })

  it('requestPronunciationAssessment 返回 recognizedText 与强类型 assessment', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => assessmentJson })) as unknown as typeof fetch
    const r = await requestPronunciationAssessment(pcm(12), 'hello world', 16000)
    expect(r.success).toBe(true)
    expect(r.recognizedText).toBe('hello world')
    expect(r.assessment?.pronunciationScore).toBe(89)
    expect(r.assessment?.wordFeedback?.[0].word).toBe('hello')
  })

  it('requestPronunciationAssessment 失败时抛错并带 status（供 hook 降级）', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 422, json: async () => ({ error: '过短' }) })) as unknown as typeof fetch
    await expect(requestPronunciationAssessment(pcm(12), 'hi')).rejects.toMatchObject({ message: '过短', status: 422 })
  })

  it('toPronunciationAssessment 无分数返回 null', () => {
    expect(toPronunciationAssessment({ success: false })).toBeNull()
    expect(toPronunciationAssessment(null)).toBeNull()
  })

  it('评估接口失败时 assessPronunciationFromAudio 降级仅保留 recordingUrl', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch
    const r = await assessPronunciationFromAudio({ pcmBlob: pcm(12), transcript: 'hi', playableUrl: '/r.webm' })
    expect(r?.pronunciation).toBeUndefined()
    expect(r?.recordingUrl).toBe('/r.webm')
  })
})
