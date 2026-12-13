import { describe, expect, it } from 'vitest'
import {
  decideFlush,
  frameHasSpeech,
  ENDPOINT_FLUSH_MS,
  IDLE_FLUSH_MS,
  MAX_BATCH_MS,
  SPEECH_FLUSH_MS,
  SPEECH_RMS,
} from './flush-policy'

/**
 * 这四个输入分支就是原实现 nextFlushDelay 的全部分支：
 * 语音段 / 等端点 / 空档 / 攒批超时。任一分支改错都会直接改变请求数或断句延迟。
 */
describe('decideFlush', () => {
  it('语音段：按 800ms 节奏，未到点不立刻发', () => {
    expect(decideFlush({ pendingMs: 0, pendingHasSpeech: true, heardSpeech: false }))
      .toEqual({ sendNow: false, nextDelayMs: SPEECH_FLUSH_MS })
    expect(decideFlush({ pendingMs: 384, pendingHasSpeech: true, heardSpeech: false }).nextDelayMs)
      .toBe(SPEECH_FLUSH_MS - 384)
  })

  it('说完话后的静音：按 300ms 的断句节奏抢时间', () => {
    expect(decideFlush({ pendingMs: 0, pendingHasSpeech: false, heardSpeech: true }))
      .toEqual({ sendNow: false, nextDelayMs: ENDPOINT_FLUSH_MS })
    expect(decideFlush({ pendingMs: 128, pendingHasSpeech: false, heardSpeech: true }).nextDelayMs)
      .toBe(ENDPOINT_FLUSH_MS - 128)
    expect(decideFlush({ pendingMs: 500, pendingHasSpeech: false, heardSpeech: true }).nextDelayMs)
      .toBe(0)
  })

  it('空档：开头/句间静音按 3000ms 攒批', () => {
    expect(decideFlush({ pendingMs: 0, pendingHasSpeech: false, heardSpeech: false }))
      .toEqual({ sendNow: false, nextDelayMs: IDLE_FLUSH_MS })
    expect(decideFlush({ pendingMs: 1000, pendingHasSpeech: false, heardSpeech: false }).nextDelayMs)
      .toBe(IDLE_FLUSH_MS - 1000)
  })

  it('开口第一帧：跳过攒批立即发送（首字延迟的主导项）', () => {
    // 开口那批迟早要发，压在本地 800ms 只会推后服务端出首个 interim 的时刻。
    expect(decideFlush({ pendingMs: 64, pendingHasSpeech: true, heardSpeech: false, speechStart: true }))
      .toEqual({ sendNow: true, nextDelayMs: 0 })
    // 未标记开口时，稳态语音仍按 800ms 节奏走——请求数不因这条规则上升。
    expect(decideFlush({ pendingMs: 64, pendingHasSpeech: true, heardSpeech: true }).sendNow)
      .toBe(false)
  })

  it('攒批上限：达到 3000ms 立即发送，迟到的输入也不为负', () => {
    expect(decideFlush({ pendingMs: MAX_BATCH_MS, pendingHasSpeech: false, heardSpeech: false }))
      .toEqual({ sendNow: true, nextDelayMs: 0 })
    expect(decideFlush({ pendingMs: MAX_BATCH_MS + 1000, pendingHasSpeech: true, heardSpeech: true }))
      .toEqual({ sendNow: true, nextDelayMs: 0 })
  })
})

describe('frameHasSpeech', () => {
  it('严格大于阈值才算语音，阈值本身不算', () => {
    expect(frameHasSpeech(SPEECH_RMS)).toBe(false)
    expect(frameHasSpeech(SPEECH_RMS - 0.001)).toBe(false)
    expect(frameHasSpeech(SPEECH_RMS + 0.0001)).toBe(true)
    expect(frameHasSpeech(0.21)).toBe(true)
  })
})
