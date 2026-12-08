/**
 * src/lib/scene-learning/speech-player.ts 单元测试
 * 覆盖：文本→URL 缓存（同一句只合成一次）、播放互斥、同 key toggle、状态回调。
 * 环境 node：mock 全局 Audio 与 fetch。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  ensureSpeechUrl,
  getCachedSpeechUrl,
  playAudioUrl,
  stopSpeech,
  resetSpeechPlayerForTest,
} from '@/lib/scene-learning/speech-player'

class MockAudio {
  static instances: MockAudio[] = []
  src: string
  playbackRate = 1
  paused = false
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(() => { this.paused = false; return Promise.resolve() })
  pause = vi.fn(() => { this.paused = true })
  constructor(src: string) {
    this.src = src
    MockAudio.instances.push(this)
  }
}

function mockFetchJson(payload: unknown, ok = true, status = 200) {
  return vi.fn(async () => ({
    ok,
    status,
    json: async () => payload,
  })) as unknown as typeof fetch
}

describe('speech-player 能力层', () => {
  const RealAudio = (globalThis as any).Audio
  const realFetch = globalThis.fetch

  beforeEach(() => {
    resetSpeechPlayerForTest()
    MockAudio.instances = []
    ;(globalThis as any).Audio = MockAudio as any
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    ;(globalThis as any).Audio = RealAudio
  })

  it('ensureSpeechUrl 同一文本只合成一次（模块级缓存）', async () => {
    globalThis.fetch = mockFetchJson({ audioUrl: '/api/audio/1.mp3' })
    const a = await ensureSpeechUrl('Hello there')
    const b = await ensureSpeechUrl('Hello there')
    expect(a).toBe('/api/audio/1.mp3')
    expect(b).toBe('/api/audio/1.mp3')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(getCachedSpeechUrl('Hello there')).toBe('/api/audio/1.mp3')
  })

  it('不同 voice 是不同缓存键', async () => {
    globalThis.fetch = mockFetchJson({ audioUrl: '/api/audio/x.mp3' })
    await ensureSpeechUrl('Hi', { voice: 'en-US-AriaNeural' })
    await ensureSpeechUrl('Hi', { voice: 'en-US-GuyNeural' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('不同难度是不同缓存键（切难度不能命中旧语速音频）', async () => {
    globalThis.fetch = mockFetchJson({ audioUrl: '/api/audio/x.mp3' })
    await ensureSpeechUrl('Hi', { difficultyLevel: 'easy' })
    await ensureSpeechUrl('Hi', { difficultyLevel: 'hard' })
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
  })

  it('请求体带上难度，同一难度重复调用命中缓存', async () => {
    globalThis.fetch = mockFetchJson({ audioUrl: '/api/audio/x.mp3' })
    const voice = 'en-US-AriaNeural'
    const difficultyLevel = 'hard' as const
    await ensureSpeechUrl('Hi', { voice, difficultyLevel })
    await ensureSpeechUrl('Hi', { voice, difficultyLevel })
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const body = JSON.parse((globalThis.fetch as any).mock.calls[0][1].body)
    expect(body).toEqual({ text: 'Hi', voice, difficultyLevel })
  })

  it('空文本返回 null 且不发请求', async () => {
    globalThis.fetch = mockFetchJson({ audioUrl: '/x.mp3' })
    expect(await ensureSpeechUrl('   ')).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('playAudioUrl 播放新 key 时暂停上一段（互斥）', () => {
    const states: (string | null)[] = []
    playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })
    playAudioUrl('/b.mp3', { key: 'b', onStateChange: k => states.push(k) })
    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(states).toEqual(['a', 'b'])
  })

  it('同一 key 再次播放视为 toggle 暂停', () => {
    const states: (string | null)[] = []
    expect(playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })).toBe(true)
    expect(playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })).toBe(false)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(states).toEqual(['a', null])
  })

  it('onended 后清空活动状态，可重新播放', () => {
    const states: (string | null)[] = []
    playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })
    MockAudio.instances[0].onended?.()
    expect(states).toEqual(['a', null])
    expect(playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })).toBe(true)
  })

  it('stopSpeech 暂停当前播放并清状态', () => {
    playAudioUrl('/a.mp3', { key: 'a' })
    stopSpeech()
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
  })

})
