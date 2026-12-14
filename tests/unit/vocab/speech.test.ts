/**
 * src/lib/vocab/speech.ts 单元测试
 *
 * 钉三件事：
 *  1. playWord 拼有道 URL（收口在 lib/audioUrl.ts）：英式 type=1、美式 type=2，
 *     词组按 URL 规则编码，不经 fetch 合成（有道是现成音频，直接给 <audio> 播）。
 *  2. owner 必须按「要播的这一条」区分——固定 owner 会让第二个词被当成
 *     同一条 toggle 直接返回 false，表现是点了不响。
 *  3. onDone 必须透传到 playAudioUrl，否则调用方的高亮永远不复位；
 *     例句 playSentence 仍走服务器 TTS（有道不接受整句）。
 * 环境 node：mock 全局 Audio 与 fetch（沿用 speech-player 测试的写法）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import { playSentence, playWord } from '@/lib/vocab/speech'
import { resetSpeechPlayerForTest, stopSpeech } from '@/lib/scene-learning/speech-player'

class MockAudio {
  static instances: MockAudio[] = []
  src: string
  playbackRate = 1
  paused = false
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(() => { this.paused = false; return Promise.resolve() })
  pause = vi.fn(() => { this.paused = true })
  addEventListener = vi.fn()
  constructor(src: string) {
    this.src = src
    MockAudio.instances.push(this)
  }
}

/** 例句合成给一个不重样的 URL，避免不同句共用缓存键掩盖问题 */
let seq = 0
function mockFetchJson() {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ audioUrl: '/api/open-test/audio/' + ++seq }),
  })) as unknown as typeof fetch
}

describe('vocab/speech 发音链路', () => {
  const RealAudio = (globalThis as any).Audio
  const realFetch = globalThis.fetch

  beforeEach(() => {
    resetSpeechPlayerForTest()
    MockAudio.instances = []
    seq = 0
    ;(globalThis as any).Audio = MockAudio as any
    globalThis.fetch = mockFetchJson()
  })

  afterEach(() => {
    stopSpeech()
    globalThis.fetch = realFetch
    ;(globalThis as any).Audio = RealAudio
  })

  it('buildYoudaoAudioUrl 英式 type=1、美式 type=2，词组按 URL 编码', () => {
    expect(buildYoudaoAudioUrl('water', 'uk'))
      .toBe('https://dict.youdao.com/dictvoice?audio=water&type=1')
    expect(buildYoudaoAudioUrl('water', 'us'))
      .toBe('https://dict.youdao.com/dictvoice?audio=water&type=2')
    expect(buildYoudaoAudioUrl('New York', 'us'))
      .toBe('https://dict.youdao.com/dictvoice?audio=New%20York&type=2')
  })

  it('playWord 直接播有道音频地址，不触发 TTS 合成 fetch', () => {
    expect(playWord('party', 'us', 'scene-learn:party')).toBe(true)
    expect(MockAudio.instances).toHaveLength(1)
    expect(MockAudio.instances[0].src)
      .toBe('https://dict.youdao.com/dictvoice?audio=party&type=2')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('不同词用不同 owner 时不会互相 toggle（第二个词必须真的响）', () => {
    expect(playWord('party', 'us', 'scene-learn:party')).toBe(true)
    expect(playWord('waiting', 'us', 'scene-learn:waiting')).toBe(true)
    expect(MockAudio.instances).toHaveLength(2)
    // 第一段被暂停（互斥），第二段在播
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(MockAudio.instances[1].paused).toBe(false)
  })

  it('同一个词同一个 owner 再点一次是停止（toggle）', () => {
    expect(playWord('party', 'us', 'scene-learn:party')).toBe(true)
    expect(playWord('party', 'us', 'scene-learn:party')).toBe(false)
    expect(MockAudio.instances).toHaveLength(1)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
  })

  it('onDone 在播放结束时被调用（调用方据此复位高亮）', () => {
    const done = vi.fn()
    playWord('party', 'us', 'scene-learn:party', done)
    expect(done).not.toHaveBeenCalled()
    MockAudio.instances[0].onended?.()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('句型走 playSentence（仍走服务器 TTS），透传 owner 与 onDone', async () => {
    const done = vi.fn()
    expect(await playSentence('Yes, under Smith.', 'scene-learn:Yes, under Smith.', done)).toBe(true)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(MockAudio.instances[0].src).toBe('/api/open-test/audio/1')
    MockAudio.instances[0].onended?.()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('词与句共用同一播放槽：先播词再播句，词被停', async () => {
    playWord('party', 'us', 'scene-learn:party')
    await playSentence('Yes, under Smith.', 'scene-learn:Yes, under Smith.')
    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(MockAudio.instances[1].paused).toBe(false)
  })
})
