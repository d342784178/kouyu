/**
 * src/lib/scene-learning/speech-player.ts 单元测试
 * 覆盖：文本→URL 缓存（同一句只合成一次）、播放互斥、同 key toggle、状态回调。
 * 环境 node：mock 全局 Audio 与 fetch。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  ensureSpeechUrl,
  getCachedSpeechUrl,
  isPlayingOwner,
  playAudioUrl,
  prefetchSpeechUrl,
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

  /**
   * 归属身份（owner）与播放实例身份（key）分离后的契约。
   *
   * 背景：一条 AI 回复被切句后是多段 mp3，每段要独立的 key 才能各播各的，
   * 但它们整体只归属同一条消息。界面判的是「哪条消息在播」，
   * 若让界面去对 key，多段播放期间就永远对不上——用户看到的是「点了没反应」。
   */
  describe('归属身份（owner）', () => {
    it('多段各有各的 key，但状态上报的是同一条消息', () => {
      const states: (string | null)[] = []
      playAudioUrl('/s1.mp3', { key: 'msg:1', owner: 'msg', onStateChange: k => states.push(k) })
      MockAudio.instances[0].onended?.()
      playAudioUrl('/s2.mp3', { key: 'msg:2', owner: 'msg', onStateChange: k => states.push(k) })
      // 第 1 段开始上报 msg，结束时清空，第 2 段开始再上报 msg。
      expect(states).toEqual(['msg', null, 'msg'])
    })

    it('同一归属正在播时再次播放视为暂停，即使 key 不同', () => {
      const states: (string | null)[] = []
      playAudioUrl('/s1.mp3', { key: 'msg:1', owner: 'msg', onStateChange: k => states.push(k) })
      // 用户再点同一条消息的按钮：要它停下来，而不是把整条从头再播一遍。
      expect(playAudioUrl('/s2.mp3', { key: 'msg:2', owner: 'msg', onStateChange: k => states.push(k) })).toBe(false)
      expect(MockAudio.instances).toHaveLength(1)
      expect(states).toEqual(['msg', null])
    })

    it('不同归属互不影响：播另一条会暂停上一条并接管状态', () => {
      const states: (string | null)[] = []
      playAudioUrl('/a.mp3', { key: 'a:1', owner: 'a', onStateChange: k => states.push(k) })
      playAudioUrl('/b.mp3', { key: 'b:1', owner: 'b', onStateChange: k => states.push(k) })
      expect(MockAudio.instances[0].pause).toHaveBeenCalled()
      expect(states).toEqual(['a', 'b'])
    })

    it('isPlayingOwner 只在当前归属真的在播时为真', () => {
      expect(isPlayingOwner('a')).toBe(false)
      playAudioUrl('/a.mp3', { key: 'a:1', owner: 'a' })
      expect(isPlayingOwner('a')).toBe(true)
      expect(isPlayingOwner('b')).toBe(false)
      MockAudio.instances[0].onended?.()
      expect(isPlayingOwner('a')).toBe(false)
    })

    it('不传 owner 时退回 key（单段播放两者本就相同）', () => {
      const states: (string | null)[] = []
      playAudioUrl('/a.mp3', { key: 'a', onStateChange: k => states.push(k) })
      expect(states).toEqual(['a'])
      expect(isPlayingOwner('a')).toBe(true)
    })
  })

  /**
   * 字节预取接入。
   *
   * 句间停顿的根因不是合成慢，而是「轮到播才开始下载」：合成就绪到真正播放
   * 之间空等数秒，这期间字节完全没动。所以预取必须发生在合成完成那一刻，
   * 播放侧只负责同步取用已就绪的 blob。
   */
  describe('字节预取接入', () => {
    const realWindow = (globalThis as any).window
    const realCreate = URL.createObjectURL
    const realRevoke = URL.revokeObjectURL
    let created: string[] = []

    beforeEach(() => {
      resetSpeechPlayerForTest()
      MockAudio.instances = []
      ;(globalThis as any).Audio = MockAudio as any
      ;(globalThis as any).window = { location: { href: 'http://localhost/' } }
      created = []
      let seq = 0
      URL.createObjectURL = vi.fn(() => {
        seq += 1
        const u = 'blob:seg-' + seq
        created.push(u)
        return u
      }) as any
      URL.revokeObjectURL = vi.fn() as any
    })

    afterEach(() => {
      ;(globalThis as any).window = realWindow
      URL.createObjectURL = realCreate
      URL.revokeObjectURL = realRevoke
    })

    it('合成完成即预取，播放时用本地 blob 而不是再下载', async () => {
      globalThis.fetch = vi.fn(async (input: any) => {
        const url = String(input)
        if (url.includes('/audio/')) {
          return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array(8)]) }
        }
        return { ok: true, status: 200, json: async () => ({ audioUrl: '/api/open-test/audio/11_1' }) }
      }) as any

      const url = await ensureSpeechUrl('Hello there')
      expect(url).toBe('/api/open-test/audio/11_1')
      // 预取是 fire-and-forget：让出两个微任务/宏任务周期
      await Promise.resolve()
      await new Promise(r => setTimeout(r, 0))

      expect(created).toEqual(['blob:seg-1'])
      playAudioUrl('/api/open-test/audio/11_1', { key: 'k1' })
      expect(MockAudio.instances[0].src).toBe('blob:seg-1')
    })

    it('prefetchSpeechUrl 预取已存在的音频，播放时命中 blob', async () => {
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array(8)]),
      })) as any

      prefetchSpeechUrl('/api/open-test/audio/13_1')
      await new Promise(r => setTimeout(r, 0))

      playAudioUrl('/api/open-test/audio/13_1', { key: 'k3' })
      expect(MockAudio.instances[0].src).toBe('blob:seg-1')
    })

    it('预取未就绪时退回原 URL，不在播放时补发下载', () => {
      globalThis.fetch = vi.fn() as any
      playAudioUrl('/api/open-test/audio/12_1', { key: 'k2' })
      expect(MockAudio.instances[0].src).toBe('/api/open-test/audio/12_1')
      expect(globalThis.fetch).not.toHaveBeenCalled()
    })
  })
})

