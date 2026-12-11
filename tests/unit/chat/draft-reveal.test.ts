import { describe, expect, it } from 'vitest'
import { commonPrefixLen, nextDraftFrame } from '@/lib/chat/draft-reveal'

const OPTS = { maxStep: 8, catchupTicks: 6 }

describe('nextDraftFrame', () => {
  it('目标未变时直接结束', () => {
    expect(nextDraftFrame('ab', 'ab', OPTS)).toEqual({ text: 'ab', done: true })
  })

  it('追加时按积压量放大步长，但不超过 maxStep', () => {
    // 积压 5 字、catchupTicks=6 → 每帧 1 字，6 帧内追上
    expect(nextDraftFrame('abc', 'abcdefgh', OPTS).text).toBe('abcd')
    expect(nextDraftFrame('', 'x'.repeat(100), OPTS).text).toBe('x'.repeat(8))
  })

  it('积压很小也至少推进一个字', () => {
    expect(nextDraftFrame('abc', 'abcd', OPTS).text).toBe('abcd')
  })

  it('到达目标后 done=true', () => {
    const first = nextDraftFrame('abc', 'abcdef', { maxStep: 3, catchupTicks: 2 })
    expect(first).toEqual({ text: 'abcde', done: false })
    expect(nextDraftFrame(first.text, 'abcdef', { maxStep: 3, catchupTicks: 2 })).toEqual({ text: 'abcdef', done: true })
  })

  it('回改只替换尾部，且一帧内顶回原长度（不重打已显示的字）', () => {
    const frame = nextDraftFrame('I would like a coffee', 'I would like a tea', OPTS)
    // 目标比已显示的短：一帧落到完整目标，绝不出现空帧或逐字重打
    expect(frame).toEqual({ text: 'I would like a tea', done: true })
  })

  it('插入型修正（补冠词）直接落屏，不丢已显示的词', () => {
    const shown = 'I would like a coffee'
    const target = 'I would like a large coffee'
    expect(nextDraftFrame(shown, target, OPTS)).toEqual({ text: target, done: true })
  })

  it('插入型修正（补标点）不产生单帧缺字', () => {
    const shown = 'hello world'
    const target = 'hello, world'
    const frame = nextDraftFrame(shown, target, OPTS)
    expect(frame.text).toBe(target)
    expect(frame.done).toBe(true)
  })

  it('中文无空格插入：一次性替换，不出现半句', () => {
    expect(nextDraftFrame('我想喝咖啡', '我想喝一杯咖啡', OPTS)).toEqual({ text: '我想喝一杯咖啡', done: true })
  })

  it('大小写差异不算回改', () => {
    expect(commonPrefixLen('i would', 'I would')).toBe(7)
    const first = nextDraftFrame('i would', 'I would like', OPTS)
    expect(first.text).toBe('I would ')
    let text = first.text
    for (let i = 0; i < 10 && text !== 'I would like'; i++) text = nextDraftFrame(text, 'I would like', OPTS).text
    expect(text).toBe('I would like')
  })

  it('完全改写时一次性替换，不先清空', () => {
    expect(nextDraftFrame('hello', 'goodbye', OPTS)).toEqual({ text: 'goodbye', done: true })
  })

  it('空目标直接清空', () => {
    expect(nextDraftFrame('abc', '', OPTS)).toEqual({ text: '', done: true })
  })
})
