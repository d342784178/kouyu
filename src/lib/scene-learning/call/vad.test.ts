import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { AdaptiveVad } from './vad'
import type { AudioFrame, VadDecision } from './ports'

function frame(rms: number, tMs: number, samples = 1024): AudioFrame {
  return { pcm: new Int16Array(samples), rms, tMs }
}

function collect(vad: AdaptiveVad): VadDecision[] {
  const out: VadDecision[] = []
  vad.onDecision((d) => out.push(d))
  return out
}

function starts(ds: VadDecision[]): VadDecision[] {
  return ds.filter((d) => d.kind === 'start')
}

describe('AdaptiveVad', () => {
  it('连续有声达到 120ms 才触发 start，且只触发一次', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    for (let i = 0; i < 3; i++) vad.push(frame(0.002, i * 64))
    vad.push(frame(0.1, 192))
    expect(starts(ds)).toHaveLength(0)
    vad.push(frame(0.1, 256))
    expect(starts(ds)).toHaveLength(1)
    expect(starts(ds)[0].tMs).toBe(256)

    for (let i = 0; i < 30; i++) vad.push(frame(0.1, 320 + i * 64))
    expect(starts(ds)).toHaveLength(1)
  })

  it('数字静音与低于绝对门限的抖动永不触发 start（静音不产生用户语音）', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    // 20s 全零：fake device 的静音段完全无声。
    for (let i = 0; i < 312; i++) vad.push(frame(0, i * 64))
    // 20s 低电平抖动（远低于 absStartRms 0.01）：不得被自适应比值放大成人声。
    for (let i = 0; i < 312; i++) vad.push(frame(0.004, (312 + i) * 64))

    expect(starts(ds)).toHaveLength(0)
    expect(ds.some((d) => d.kind === 'level')).toBe(true)
  })

  it('hangover 内的短停顿不会重复 start，超过 hangover 后重新武装', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    for (let i = 0; i < 10; i++) vad.push(frame(0.1, i * 64))
    expect(starts(ds)).toHaveLength(1)

    for (let i = 0; i < 5; i++) vad.push(frame(0.001, 640 + i * 64))
    vad.push(frame(0.1, 960))
    vad.push(frame(0.1, 1024))
    expect(starts(ds)).toHaveLength(1)

    for (let i = 0; i < 7; i++) vad.push(frame(0.001, 1088 + i * 64))
    vad.push(frame(0.1, 1600))
    vad.push(frame(0.1, 1664))
    expect(starts(ds)).toHaveLength(2)
  })

  it('底噪自适应后，原先会触发的电平不再触发', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    for (let i = 0; i < 50; i++) vad.push(frame(0.008, i * 64))
    expect(vad.noiseFloor).toBeGreaterThan(0.007)
    expect(starts(ds)).toHaveLength(0)

    for (let i = 0; i < 5; i++) vad.push(frame(0.02, 3200 + i * 64))
    expect(starts(ds)).toHaveLength(0)

    vad.push(frame(0.06, 3520))
    vad.push(frame(0.06, 3584))
    expect(starts(ds)).toHaveLength(1)
  })

  it('level 事件按约 50ms 节流，静音期也持续输出', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    for (let i = 0; i < 5; i++) vad.push(frame(0.001, i * 64))
    const levels = ds.filter((d) => d.kind === 'level')
    expect(levels).toHaveLength(5)
    expect(levels.every((d) => d.rms === 0.001)).toBe(true)
  })

  it('reset 清空语音段与计时状态', () => {
    const vad = new AdaptiveVad()
    const ds = collect(vad)
    vad.push(frame(0.1, 0))
    vad.push(frame(0.1, 64))
    expect(starts(ds)).toHaveLength(1)
    vad.reset()
    expect(vad.active).toBe(false)
    vad.push(frame(0.1, 128))
    expect(starts(ds)).toHaveLength(1)
    vad.push(frame(0.1, 192))
    expect(starts(ds)).toHaveLength(2)
  })

  it('任意帧长下，累计有声 >= 120ms 且只产生一个 start', () => {
    const lengths = fc.array(fc.integer({ min: 1, max: 1024 }), {
      minLength: 3,
      maxLength: 80,
    })
    fc.assert(
      fc.property(lengths, (ls) => {
        const vad = new AdaptiveVad()
        const ds = collect(vad)
        let t = 0
        for (const len of ls) {
          vad.push(frame(0.1, t, len))
          t += (len / 16000) * 1000
        }
        const totalMs = t
        const s = starts(ds)
        if (totalMs < 120 - 1e-6) return s.length === 0
        return s.length === 1
      }),
      { numRuns: 60 },
    )
  })
})
