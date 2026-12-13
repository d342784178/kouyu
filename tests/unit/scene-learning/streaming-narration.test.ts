/**
 * streaming-narration.ts 单元测试
 * 覆盖：逐句合成播放、按序、打字机全文、flush 尾句、abort 中止、合成失败跳过。
 */
import { describe, it, expect, vi } from 'vitest'
import { createNarration } from '@/lib/scene-learning/streaming-narration'

const tick = () => new Promise(r => setTimeout(r, 0))

describe('createNarration', () => {
  it('逐 chunk 打字机上屏累积全文', () => {
    const onText = vi.fn()
    const n = createNarration({
      synthesize: async () => '/a.mp3',
      play: () => true,
      clear: () => {},
      onText,
    })
    n.push('Hello ')
    n.push('there.')
    expect(onText).toHaveBeenLastCalledWith('Hello there.')
  })

  it('句子按序合成并按序播放', async () => {
    const synthesized: string[] = []
    const played: string[] = []
    const dones: (() => void)[] = []
    const n = createNarration({
      synthesize: async (s) => { synthesized.push(s); return '/u' + synthesized.length + '.mp3' },
      play: (url, done) => { played.push(url); dones.push(done); return true },
      clear: () => {},
    })
    n.push('First sentence here. ')
    n.push('Second sentence here.')
    await n.finish()
    expect(synthesized).toEqual(['First sentence here.', 'Second sentence here.'])
    expect(played).toEqual(['/u1.mp3']) // 第一句在播，第二句排队
    dones[0]() // 第一句播完
    expect(played).toEqual(['/u1.mp3', '/u2.mp3'])
  })

  it('finish flush 尾句', async () => {
    const synthesized: string[] = []
    const n = createNarration({
      synthesize: async (s) => { synthesized.push(s); return '/x.mp3' },
      play: () => true,
      clear: () => {},
    })
    n.push('Only trailing text without punctuation')
    expect(synthesized).toEqual([])
    await n.finish()
    expect(synthesized).toEqual(['Only trailing text without punctuation'])
  })

  it('合成失败跳过该句，不影响后续', async () => {
    const played: string[] = []
    const n = createNarration({
      synthesize: async (s) => s.startsWith('Bad') ? null : '/ok.mp3',
      play: (url) => { played.push(url); return true },
      clear: () => {},
    })
    n.push('Bad sentence. Good sentence here.')
    await n.finish()
    expect(played).toEqual(['/ok.mp3'])
  })

  it('abort 后不再合成新句且清空队列', async () => {
    let synthCount = 0
    const clear = vi.fn()
    const n = createNarration({
      synthesize: async () => { synthCount++; await tick(); return '/a.mp3' },
      play: () => true,
      clear,
    })
    n.push('First sentence here.')
    n.abort()
    n.push('Second sentence here.')
    await n.finish()
    expect(clear).toHaveBeenCalled()
    expect(n.isAborted()).toBe(true)
    expect(synthCount).toBe(0) // 合成任务被 abort 拦截（tick 前检查）
  })
})
describe('createNarration 并发合成 + 顺序入队', () => {
  it('并发合成：后一句先合成完也必须等前一句，播放顺序不变', async () => {
    const played: string[] = []
    const dones: (() => void)[] = []
    let resolveFirst: ((v: string) => void) | null = null
    const n = createNarration({
      synthesize: (s) => {
        if (s.startsWith('First')) return new Promise<string>((res) => { resolveFirst = res })
        return Promise.resolve('/fast.mp3')
      },
      play: (url, done) => { played.push(url); dones.push(done); return true },
      clear: () => {},
    })
    n.push('First sentence here. Second sentence here.')
    await tick()
    // 第二句已合成完，但第一句还没好 → 一句都不能播
    expect(played).toEqual([])
    resolveFirst?.('/slow.mp3')
    await tick()
    expect(played).toEqual(['/slow.mp3'])
    dones[0]()
    expect(played).toEqual(['/slow.mp3', '/fast.mp3'])
  })

  it('并发合成会同时发起多个请求（而不是串行排队）', async () => {
    let concurrent = 0
    let peak = 0
    const n = createNarration({
      synthesize: async () => {
        concurrent += 1
        peak = Math.max(peak, concurrent)
        await tick()
        concurrent -= 1
        return '/x.mp3'
      },
      play: () => true,
      clear: () => {},
    })
    n.push('One sentence here. Two sentence here. Three sentence here.')
    await n.finish()
    expect(peak).toBeGreaterThan(1)
  })

  it('句子边界不被额外切碎：一句只合成一次', async () => {
    const synthesized: string[] = []
    const n = createNarration({
      synthesize: async (s) => { synthesized.push(s); return '/' + synthesized.length + '.mp3' },
      play: () => true,
      clear: () => {},
    })
    n.push('Of course, I can help you with that.')
    await n.finish()
    expect(synthesized).toEqual(['Of course, I can help you with that.'])
  })
})
