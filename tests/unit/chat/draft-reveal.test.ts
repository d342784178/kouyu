import { describe, expect, it } from 'vitest'
import { commonPrefixLen, composeDraft, DRAFT_TAIL_MAX, nextDraftFrame, splitDraftTail } from '@/lib/chat/draft-reveal'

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

describe('composeDraft', () => {
  it('已定稿句子 + 半句：定稿长度取已定稿句子，空格进尾词', () => {
    expect(composeDraft('Hello.', 'world')).toEqual({ text: 'Hello. world', confirmedChars: 6 })
    expect(splitDraftTail('Hello. world', 6)).toEqual(['Hello.', ' world'])
  })

  it('还没有定稿句子时整段未定稿', () => {
    expect(composeDraft('', ' abc ')).toEqual({ text: 'abc', confirmedChars: 0 })
  })

  it('半句为空时整段都是定稿', () => {
    expect(composeDraft(' Hello. ', '')).toEqual({ text: 'Hello.', confirmedChars: 6 })
  })
})

describe('splitDraftTail（有服务端定稿长度）', () => {
  it('定稿 0 且句末有标点：不能用标点启发式把整段标成稳定', () => {
    expect(splitDraftTail('I would like a coffee.', 0)).toEqual(['', 'I would like a coffee.'])
  })

  it('无标点长句：定稿边界就是切分点', () => {
    const text = 'one two three four five six seven eight nine ten'
    const [stable, tail] = splitDraftTail(text, 20)
    expect(stable).toBe(text.slice(0, 20))
    expect(tail).toBe(text.slice(20))
    // 不靠标点、也不受 18 字上限影响
    expect(tail.length).toBeGreaterThan(DRAFT_TAIL_MAX)
  })

  it('边界落在词中间时精确切，不向词首回退', () => {
    expect(splitDraftTail('hello world', 8)).toEqual(['hello wo', 'rld'])
  })

  it('边界落在代理对中间时整个 emoji 留给尾词', () => {
    expect(splitDraftTail('a😀b', 2)).toEqual(['a', '😀b'])
  })

  it('全部定稿时尾词为空', () => {
    const text = 'Good morning.'
    expect(splitDraftTail(text, text.length)).toEqual([text, ''])
  })

  it('超长 / 负数 / NaN 被夹到合法区间', () => {
    expect(splitDraftTail('abc', 999)).toEqual(['abc', ''])
    expect(splitDraftTail('abc', -5)).toEqual(['', 'abc'])
    expect(splitDraftTail('abc', Number.NaN)).toEqual(['', 'abc'])
  })

  it('中文未定稿整段标灰，不触发 8 字启发式', () => {
    expect(splitDraftTail('我想喝一杯咖啡', 0)).toEqual(['', '我想喝一杯咖啡'])
  })
})

describe('splitDraftTail（无服务端信号，原生引擎兜底）', () => {
  it('句末标点视为整段定稿', () => {
    expect(splitDraftTail('hello world.')).toEqual(['hello world.', ''])
  })

  it('未收尾时只把尾部标成未定稿，且不超过上限', () => {
    const text = 'a'.repeat(10) + ' ' + 'b'.repeat(30)
    const [stable, tail] = splitDraftTail(text)
    expect(stable.length).toBeGreaterThan(0)
    expect(tail.length).toBeLessThanOrEqual(DRAFT_TAIL_MAX + 1)
    expect(stable + tail).toBe(text)
  })

  it('空文本不产生尾词', () => {
    expect(splitDraftTail('', 0)).toEqual(['', ''])
  })
})
