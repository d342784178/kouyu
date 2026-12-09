/**
 * speech-queue.ts 单元测试
 * 覆盖：按序播放、播完自动接续、清空中止、播放失败跳过、竞态防护。
 */
import { describe, it, expect, vi } from 'vitest'
import { createSpeechQueue } from '@/lib/scene-learning/speech-queue'

describe('createSpeechQueue', () => {
  it('空闲时入队立即播放', () => {
    const play = vi.fn((_url: string, _done: () => void) => true)
    const q = createSpeechQueue({ play, clearCurrent: vi.fn() })
    q.enqueue('/a.mp3')
    expect(play).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledWith('/a.mp3', expect.any(Function))
    expect(q.isPlaying()).toBe(true)
  })

  it('多条按序入队，不重叠播放', () => {
    const play = vi.fn((_url: string, _done: () => void) => true)
    const q = createSpeechQueue({ play, clearCurrent: vi.fn() })
    q.enqueue('/a.mp3'); q.enqueue('/b.mp3'); q.enqueue('/c.mp3')
    expect(play).toHaveBeenCalledTimes(1)
    expect(q.size()).toBe(2)
  })

  it('播完自动接续下一条', () => {
    const dones: (() => void)[] = []
    const play = vi.fn((_url: string, done: () => void) => { dones.push(done); return true })
    const q = createSpeechQueue({ play, clearCurrent: vi.fn() })
    q.enqueue('/a.mp3'); q.enqueue('/b.mp3')
    expect(play).toHaveBeenCalledTimes(1)
    dones[0]() // 模拟 a 播完
    expect(play).toHaveBeenCalledTimes(2)
    expect(play).toHaveBeenLastCalledWith('/b.mp3', expect.any(Function))
    expect(q.isPlaying()).toBe(true)
  })

  it('clear 清空待播并停止当前', () => {
    const clearCurrent = vi.fn()
    const q = createSpeechQueue({ play: () => true, clearCurrent })
    q.enqueue('/a.mp3'); q.enqueue('/b.mp3')
    q.clear()
    expect(q.size()).toBe(0)
    expect(q.isPlaying()).toBe(false)
    expect(clearCurrent).toHaveBeenCalledTimes(1)
  })

  it('clear 后旧的播完回调不会误推进队列', () => {
    const dones: (() => void)[] = []
    const play = vi.fn((_url: string, done: () => void) => { dones.push(done); return true })
    const q = createSpeechQueue({ play, clearCurrent: vi.fn() })
    q.enqueue('/a.mp3')
    q.clear()
    q.enqueue('/b.mp3')
    expect(play).toHaveBeenCalledTimes(2)
    dones[0]() // 旧回调
    expect(play).toHaveBeenCalledTimes(2) // 不应触发第三次
  })

  it('播放失败时跳过该条继续下一条', () => {
    const play = vi.fn((url: string, _done: () => void) => url !== '/bad.mp3')
    const q = createSpeechQueue({ play, clearCurrent: vi.fn() })
    q.enqueue('/bad.mp3'); q.enqueue('/good.mp3')
    expect(play).toHaveBeenCalledTimes(2)
    expect(play).toHaveBeenLastCalledWith('/good.mp3', expect.any(Function))
  })

  /**
   * onDrained：整条队列播完的唯一终点。
   *
   * 逐段的 onDone 只说得出「这一段完了」，说不出「这条消息播完了」。
   * 上层要维持「这条在播」这一个状态跨越所有分段，就必须有这个整体终点；
   * 否则图标要么永不熄灭，要么在段间闪断。
   */
  describe('整体播完回调（onDrained）', () => {
    it('最后一段播完时回调一次', () => {
      const dones: (() => void)[] = []
      const onDrained = vi.fn()
      const play = vi.fn((_url: string, done: () => void) => { dones.push(done); return true })
      const q = createSpeechQueue({ play, clearCurrent: vi.fn(), onDrained })
      q.enqueue('/a.mp3'); q.enqueue('/b.mp3')
      dones[0]()
      expect(onDrained).not.toHaveBeenCalled() // 还有一段待播
      dones[1]()
      expect(onDrained).toHaveBeenCalledTimes(1)
    })

    it('单段播完也回调（不能只在多段时收尾）', () => {
      const dones: (() => void)[] = []
      const onDrained = vi.fn()
      const play = vi.fn((_url: string, done: () => void) => { dones.push(done); return true })
      const q = createSpeechQueue({ play, clearCurrent: vi.fn(), onDrained })
      q.enqueue('/a.mp3')
      dones[0]()
      expect(onDrained).toHaveBeenCalledTimes(1)
    })

    it('clear 中止的队列不回调 onDrained（那是「停下」，不是「播完」）', () => {
      const onDrained = vi.fn()
      const q = createSpeechQueue({ play: () => true, clearCurrent: vi.fn(), onDrained })
      q.enqueue('/a.mp3'); q.enqueue('/b.mp3')
      q.clear()
      expect(onDrained).not.toHaveBeenCalled()
    })
  })
})
