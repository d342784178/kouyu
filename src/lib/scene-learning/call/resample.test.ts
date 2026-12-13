import { describe, expect, it } from 'vitest'
import { StreamingResampler, resampleChunk } from './resample'

function sine(freq: number, rate: number, seconds: number, amp = 0.8): Float32Array {
  const n = Math.round(rate * seconds)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate)
  return out
}

function rms(data: Float32Array, skip = 0): number {
  let sum = 0
  let count = 0
  for (let i = skip; i < data.length; i++) {
    sum += data[i] * data[i]
    count++
  }
  return count === 0 ? 0 : Math.sqrt(sum / count)
}

describe('StreamingResampler', () => {
  it('48k -> 16k 保留 1kHz 通带能量', () => {
    const out = resampleChunk(sine(1000, 48000, 1), 48000, 16000)
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(2)
    expect(rms(out, 4000)).toBeGreaterThan(0.5)
  })

  it('48k -> 16k 对 10kHz 做抗混叠，折叠到 6kHz 的能量显著衰减', () => {
    const pass = resampleChunk(sine(1000, 48000, 1), 48000, 16000)
    const alias = resampleChunk(sine(10000, 48000, 1), 48000, 16000)
    const passRms = rms(pass, 4000)
    const aliasRms = rms(alias, 4000)
    expect(aliasRms).toBeLessThan(0.2)
    expect(aliasRms).toBeLessThan(passRms * 0.4)
  })

  it('48k -> 16k 对 12kHz 的衰减强于 10kHz', () => {
    const r10 = rms(resampleChunk(sine(10000, 48000, 1), 48000, 16000), 4000)
    const r12 = rms(resampleChunk(sine(12000, 48000, 1), 48000, 16000), 4000)
    expect(r12).toBeLessThan(r10)
  })

  it('44.1k -> 16k 输出样本数符合比例，且跨块状态连续', () => {
    const input = sine(440, 44100, 1)
    const oneShot = resampleChunk(input, 44100, 16000)
    expect(Math.abs(oneShot.length - 16000)).toBeLessThanOrEqual(4)

    const streaming = new StreamingResampler(44100, 16000)
    const parts: Float32Array[] = []
    for (let at = 0; at < input.length; at += 1000) {
      parts.push(streaming.process(input.subarray(at, Math.min(at + 1000, input.length))))
    }
    const chunkedLen = parts.reduce((n, p) => n + p.length, 0)
    expect(Math.abs(chunkedLen - oneShot.length)).toBeLessThanOrEqual(4)
    const chunked = new Float32Array(chunkedLen)
    let o = 0
    for (const p of parts) { chunked.set(p, o); o += p.length }
    expect(rms(chunked, 4000)).toBeCloseTo(rms(oneShot, 4000), 1)
  })

  it('8k -> 16k 升采样保留 1kHz 能量', () => {
    const out = resampleChunk(sine(1000, 8000, 1), 8000, 16000)
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(3)
    expect(rms(out, 4000)).toBeGreaterThan(0.5)
  })
})
