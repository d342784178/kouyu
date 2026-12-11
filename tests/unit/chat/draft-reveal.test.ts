import { describe, expect, it } from 'vitest'
import {
  advanceDraft,
  commonPrefixLen,
  composeDraft,
  splitDraftTail,
  utf16ToCodePoints,
} from '@/lib/chat/draft-reveal'

const TAU = 350

function pace(extra: Record<string, unknown> = {}) {
  return { maxLatencyMs: TAU, maxStepPerFrame: 6, ...extra }
}

describe('advanceDraft', () => {
  it('按剩余量比例出字：30 个剩余、32ms 一帧要约 3 个码点', () => {
    const shown = 'a'
    const target = 'a' + 'bcdefghijklmnopqrstuvwxyz0123'
    const frame = advanceDraft(shown, target, 32, pace())
    expect(frame.text.length).toBeGreaterThan(shown.length)
    expect(frame.text.length).toBeLessThanOrEqual(4)
    expect(frame.text.startsWith(shown)).toBe(true)
    expect(frame.done).toBe(false)
  })

  it('小增量事件不会被抬成整字：carry 把零头带到下一帧', () => {
    const target = 'abcdefgh'
    // remaining=3、dt=32 → raw≈0.27，不够 1 个字
    const first = advanceDraft('abcde', target, 32, pace())
    expect(first.text).toBe('abcde')
    expect(first.carry).toBeCloseTo((3 * 32) / TAU, 3)
    // 连续几帧后零头攒够一个码点
    let shown = first.text
    let carry = first.carry
    let advanced = false
    for (let i = 0; i < 4; i++) {
      const f = advanceDraft(shown, target, 32, pace({ carry }))
      shown = f.text
      carry = f.carry
      if (shown.length > 'abcde'.length) {
        advanced = true
        break
      }
    }
    expect(advanced).toBe(true)
  })

  it('收尾：零头攒够后落到最后一个码点并 done', () => {
    const target = 'Good morning. I would like a coffee please.'
    let shown = 'Good morning. I would like a coffee please'
    let carry = 0
    for (let i = 0; i < 20; i++) {
      const frame = advanceDraft(shown, target, 32, pace({ carry }))
      shown = frame.text
      carry = frame.carry
      if (frame.done) break
    }
    expect(shown).toBe(target)
    expect(carry).toBe(0)
  })

  it('每帧上限：极端积压也不会一口气闪出整段', () => {
    const target = 'x'.repeat(200)
    const f = advanceDraft('', target, 250, pace())
    expect(f.text.length).toBeLessThanOrEqual(6)
  })

  it('dt <= 0 不推进，carry 原样保留', () => {
    const f = advanceDraft('ab', 'abcdef', 0, pace({ carry: 0.4 }))
    expect(f.text).toBe('ab')
    expect(f.done).toBe(false)
    expect(f.carry).toBe(0.4)
  })

  it('dt 过大按 250ms 截断', () => {
    const f = advanceDraft('', 'x'.repeat(200), 5000, pace())
    expect(f.text.length).toBeLessThanOrEqual(6)
  })

  it('修正型差异原子落屏，不退回去重打', () => {
    const f = advanceDraft('i would liked', 'I would like', 32, pace())
    expect(f.text).toBe('I would like')
    expect(f.done).toBe(true)
  })

  it('大小写修正一帧内落到目标，不把大写字母当新字重打', () => {
    const f = advanceDraft('i would like', 'I would like', 32, pace())
    expect(f.text).toBe('I would like')
    expect(f.done).toBe(true)
  })

  it('已定稿前缀直接落屏，余额才逐字推进', () => {
    const target = 'Hello there my friend'
    const f = advanceDraft('Hello', target, 32, pace({ settled: 11 }))
    expect(f.text.startsWith('Hello there')).toBe(true)
  })

  it('代理对不会被切半', () => {
    const target = 'hi 😀😀😀'
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    let shown = 'hi '
    let carry = 0
    for (let i = 0; i < 60; i++) {
      const f = advanceDraft(shown, target, 32, pace({ carry }))
      shown = f.text
      carry = f.carry
      expect(lone.test(shown)).toBe(false)
    }
    expect(shown).toBe(target)
  })

  it('追加分支长度单调不减', () => {
    const target = 'one two three four five six seven'
    let shown = ''
    let carry = 0
    let last = 0
    for (let i = 0; i < 80; i++) {
      const f = advanceDraft(shown, target, 32, pace({ carry }))
      shown = f.text
      carry = f.carry
      expect(shown.length).toBeGreaterThanOrEqual(last)
      last = shown.length
    }
    expect(shown).toBe(target)
  })

  it('空目标 / 目标短于已显示按修正处理', () => {
    expect(advanceDraft('', '', 32, pace())).toEqual({ text: '', done: true, carry: 0 })
    const f = advanceDraft('abcdef', 'abc', 32, pace())
    expect(f.text).toBe('abc')
    expect(f.done).toBe(true)
  })

  it('参数非法时回到默认值，不出现 NaN 或死循环', () => {
    const f = advanceDraft('a', 'abcdef', 32, { maxLatencyMs: Number.NaN, maxStepPerFrame: 0, carry: Number.NaN })
    expect(f.text).toBe('a')
    expect(Number.isFinite(f.carry)).toBe(true)
    expect(f.carry).toBeGreaterThan(0)
    let shown = 'a'
    let carry = 0
    for (let i = 0; i < 60; i++) {
      const zero = advanceDraft(shown, 'abcdef', 32, { maxLatencyMs: 0, maxStepPerFrame: -3, carry })
      shown = zero.text
      carry = zero.carry
      if (zero.done) break
    }
    expect(shown).toBe('abcdef')
  })
})

describe('commonPrefixLen / utf16ToCodePoints', () => {
  it('忽略大小写，并按码点计数', () => {
    expect(commonPrefixLen('i would', 'I would like')).toBe(7)
    expect(commonPrefixLen('😀😀a', '😀😀b')).toBe(2)
  })

  it('UTF-16 边界落进代理对时整个 emoji 归尾词', () => {
    expect(utf16ToCodePoints('a😀b', 2)).toBe(1)
    expect(utf16ToCodePoints('a😀b', 3)).toBe(2)
  })
})

describe('composeDraft / splitDraftTail', () => {
  it('已定稿句与草稿拼成一段，定稿长度落在前缀里', () => {
    expect(composeDraft('Hello.', 'I would')).toEqual({ text: 'Hello. I would', confirmedChars: 6 })
    expect(composeDraft('', 'I would')).toEqual({ text: 'I would', confirmedChars: 0 })
    expect(composeDraft('Hello.', '')).toEqual({ text: 'Hello.', confirmedChars: 6 })
  })

  it('有定稿事实就精确切，0 是有效值', () => {
    expect(splitDraftTail('Hello. I would', 6)).toEqual(['Hello.', ' I would'])
    expect(splitDraftTail('Hello. I would', 0)).toEqual(['', 'Hello. I would'])
  })

  it('无定稿信号时回退启发式：句末标点整段稳定', () => {
    expect(splitDraftTail('Hello there.')).toEqual(['Hello there.', ''])
  })
})
