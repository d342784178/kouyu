import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { PcmPreRoll } from './pre-roll'

function historyOf(frames: Int16Array[]): Int16Array {
  const total = frames.reduce((n, f) => n + f.length, 0)
  const out = new Int16Array(total)
  let at = 0
  for (const f of frames) {
    out.set(f, at)
    at += f.length
  }
  return out
}

function seq(len: number, seed = 0): Int16Array {
  const out = new Int16Array(len)
  for (let i = 0; i < len; i++) out[i] = (seed + i) % 30000
  return out
}

describe('PcmPreRoll', () => {
  it('tail 跨帧边界返回连续的最近样本', () => {
    const pre = new PcmPreRoll(16000, 2000)
    const frames = [seq(1024, 0), seq(1024, 7), seq(1024, 13)]
    for (const f of frames) pre.append(f)
    expect(pre.sizeMs).toBeCloseTo(192, 6)

    const history = historyOf(frames)
    const tail = pre.tail(100)
    expect(tail).toHaveLength(1600)
    expect(Array.from(tail)).toEqual(Array.from(history.slice(history.length - 1600)))

    expect(Array.from(pre.tail(64))).toEqual(Array.from(frames[2]))
  })

  it('容量固定，长时间写入只保留最新 2s', () => {
    const pre = new PcmPreRoll(16000, 2000)
    const frames: Int16Array[] = []
    for (let i = 0; i < 40; i++) {
      const f = seq(1024, i * 31)
      frames.push(f)
      pre.append(f)
    }
    expect(pre.sizeMs).toBe(2000)
    const history = historyOf(frames)
    const tail = pre.tail(2000)
    expect(tail).toHaveLength(32000)
    expect(Array.from(tail)).toEqual(Array.from(history.slice(history.length - 32000)))
  })

  it('tail 长度钳制：请求超过容量返回全部，请求非正数返回空', () => {
    const pre = new PcmPreRoll(16000, 2000)
    pre.append(seq(1024))
    expect(pre.tail(2000)).toHaveLength(1024)
    expect(pre.tail(0)).toHaveLength(0)
    expect(pre.tail(-5)).toHaveLength(0)
    expect(pre.tail(10)).toHaveLength(160)
  })

  it('单帧超过容量时只保留该帧最新的部分', () => {
    const pre = new PcmPreRoll(16000, 1000)
    const big = seq(20000, 5)
    pre.append(big)
    expect(pre.sizeMs).toBe(1000)
    expect(Array.from(pre.tail(1000))).toEqual(Array.from(big.slice(big.length - 16000)))
  })

  it('clear 清空内容但保留容量可继续使用', () => {
    const pre = new PcmPreRoll(16000, 2000)
    pre.append(seq(4000))
    pre.clear()
    expect(pre.sizeMs).toBe(0)
    expect(pre.tail(100)).toHaveLength(0)
    pre.append(seq(1000, 9))
    expect(pre.tail(1000)).toHaveLength(1000)
  })

  it('随机帧长与随机请求下 tail 始终等于历史尾部切片', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 1500 }), { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 1, max: 3000 }),
        (lengths, ms) => {
          const pre = new PcmPreRoll(16000, 2000)
          const frames: Int16Array[] = []
          let seed = 0
          for (const len of lengths) {
            const f = seq(len, seed)
            seed += len
            frames.push(f)
            pre.append(f)
          }
          const history = historyOf(frames)
          const want = Math.min(32000, Math.round((16000 * ms) / 1000), history.length)
          const tail = pre.tail(ms)
          expect(tail).toHaveLength(want)
          expect(Array.from(tail)).toEqual(Array.from(history.slice(history.length - want)))
        },
      ),
      { numRuns: 40 },
    )
  })
})
