/**
 * src/lib/vocab/speech.ts 单元测试
 *
 * 只钉两件在浏览器里已经出过问题的事：
 *  1. owner 必须能按「要播的这一条」区分——固定 owner 会让第二个词被当成
 *     「同一条 toggle」直接返回 false，表现是点了不响。
 *  2. onDone 必须透传到 playAudioUrl，否则调用方的高亮永远不复位。
 * 环境 node：mock 全局 Audio 与 fetch（沿用 speech-player 测试的写法）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

/** 每次合成给一个不重样的 URL，避免不同词共用缓存键掩盖问题 */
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

  it('不同词用不同 owner 时不会互相 toggle（第二个词必须真的响）', async () => {
    expect(await playWord('party', 'us', 'scene-learn:party')).toBe(true)
    expect(await playWord('waiting', 'us', 'scene-learn:waiting')).toBe(true)
    expect(MockAudio.instances).toHaveLength(2)
    // 第一段被暂停（互斥），第二段在播
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(MockAudio.instances[1].paused).toBe(false)
  })

  it('同一个词同一个 owner 再点一次是停止（toggle）', async () => {
    expect(await playWord('party', 'us', 'scene-learn:party')).toBe(true)
    expect(await playWord('party', 'us', 'scene-learn:party')).toBe(false)
    expect(MockAudio.instances).toHaveLength(1)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
  })

  it('合成失败返回 false 且不创建音频实例', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch
    expect(await playWord('party', 'us', 'scene-learn:party')).toBe(false)
    expect(MockAudio.instances).toHaveLength(0)
  })

  it('onDone 在播放结束时被调用（调用方据此复位高亮）', async () => {
    const done = vi.fn()
    await playWord('party', 'us', 'scene-learn:party', done)
    expect(done).not.toHaveBeenCalled()
    MockAudio.instances[0].onended?.()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('句型走 playSentence，同样透传 owner 与 onDone', async () => {
    const done = vi.fn()
    expect(await playSentence('Yes, under Smith.', 'scene-learn:Yes, under Smith.', done)).toBe(true)
    MockAudio.instances[0].onended?.()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('词与句共用同一播放槽：先播词再播句，词被停', async () => {
    await playWord('party', 'us', 'scene-learn:party')
    await playSentence('Yes, under Smith.', 'scene-learn:Yes, under Smith.')
    expect(MockAudio.instances).toHaveLength(2)
    expect(MockAudio.instances[0].pause).toHaveBeenCalled()
    expect(MockAudio.instances[1].paused).toBe(false)
  })

  it('playWord 的语种进缓存键：英美各合成一次', async () => {
    await playWord('party', 'uk', 'a')
    await playWord('party', 'us', 'b')
    const bodies = (globalThis.fetch as any).mock.calls.map((c: any[]) => JSON.parse(c[1].body))
    expect(bodies).toHaveLength(2)
    expect(bodies[0].voice).not.toBe(bodies[1].voice)
  })
})
