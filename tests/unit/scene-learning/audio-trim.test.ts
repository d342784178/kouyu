/**
 * src/lib/scene-learning/audio-trim.ts 单元测试
 * 覆盖：有声区间定位、余量、全静音/极短/空输入的回退。
 */
import { describe, it, expect } from 'vitest'
import { detectSilenceBounds } from '@/lib/scene-learning/audio-trim'

const SR = 16000

function build(leadSec: number, toneSec: number, tailSec: number): Float32Array {
  const n = Math.round((leadSec + toneSec + tailSec) * SR)
  const out = new Float32Array(n)
  const from = Math.round(leadSec * SR)
  const to = Math.round((leadSec + toneSec) * SR)
  for (let i = from; i < to; i += 1) out[i] = Math.sin((2 * Math.PI * 440 * i) / SR) * 0.5
  return out
}

describe('detectSilenceBounds', () => {
  it('定位首尾静音之间的有声区间', () => {
    const trim = detectSilenceBounds(build(0.2, 1, 1), SR)
    // 默认保留句首 0.15s、句尾 0.45s：两段拼接约 0.60s 换气（真人量级）。
    expect(trim.start).toBeCloseTo(0.05, 2)
    expect(trim.end).toBeCloseTo(1.65, 2)
  })

  it('余量可配置', () => {
    const trim = detectSilenceBounds(build(0.2, 1, 1), SR, { leadPadding: 0, tailPadding: 0 })
    expect(trim.start).toBeCloseTo(0.2, 2)
    expect(trim.end).toBeCloseTo(1.2, 2)
  })

  it('全静音退回整段不裁', () => {
    const trim = detectSilenceBounds(new Float32Array(SR * 2), SR)
    expect(trim).toEqual({ start: 0, end: 2 })
  })

  it('有声区间过短（<0.1s）退回整段', () => {
    const trim = detectSilenceBounds(build(0.5, 0.05, 0.5), SR)
    expect(trim.start).toBe(0)
    expect(trim.end).toBeCloseTo(1.05, 2)
  })

  it('空输入与非法采样率退回整段', () => {
    expect(detectSilenceBounds(new Float32Array(0), SR)).toEqual({ start: 0, end: 0 })
    expect(detectSilenceBounds(build(0, 1, 0), 0)).toEqual({ start: 0, end: 0 })
  })

  it('阈值可调：高阈值把低音量当作静音', () => {
    const trim = detectSilenceBounds(build(0.2, 1, 1), SR, { threshold: 0.9 })
    expect(trim.start).toBe(0)
    expect(trim.end).toBeCloseTo(2.2, 2)
  })
})
