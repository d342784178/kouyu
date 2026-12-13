import { describe, expect, it } from 'vitest'
import { isLookupable, normalizeKey, tokenize } from '@/lib/vocab/tokenize'

/** 五条不变量：任何输入都必须成立，不是抽样检查 */
const INVARIANT_INPUTS = [
  '',
  ' ',
  '...',
  'Hello, world!',
  'Do you have a reservation?',
  "I'd like a table for two.",
  "I don't know.",
  'a well-known check-in counter',
  "That's Rosie's bag.",
  'It costs 3.14 dollars, or 1,000 yen.',
  'Mr. Smith arrived at 9 a.m.',
  'e.g. this one',
  '我要 book a table',
  'Nice 😀 to meet you',
  'Full width，punctuation。',
  'line one\nline two',
  '   leading and trailing   ',
  'What\u2019s the matter?',
]

describe('tokenize 不变量', () => {
  it('无损：tokens 的 raw 拼回去等于原句', () => {
    for (const s of INVARIANT_INPUTS) {
      expect(tokenize(s).map((t) => t.raw).join('')).toBe(s)
    }
  })

  it('偏移：raw 等于原句按 start/end 切片', () => {
    for (const s of INVARIANT_INPUTS) {
      for (const t of tokenize(s)) {
        expect(t.raw).toBe(s.slice(t.start, t.end))
      }
    }
  })

  it('幂等：同一输入两次结果深相等', () => {
    for (const s of INVARIANT_INPUTS) {
      expect(tokenize(s)).toEqual(tokenize(s))
    }
  })

  it('不可查 token 不产生 key', () => {
    for (const s of INVARIANT_INPUTS) {
      for (const t of tokenize(s)) {
        if (t.type === 'punctuation' || t.type === 'space' || t.type === 'number') {
          expect(t.lookupKey).toBeNull()
          expect(t.fallbackKeys).toEqual([])
          expect(isLookupable(t)).toBe(false)
        }
      }
    }
  })

  it('可查 token 一定有 key', () => {
    for (const s of INVARIANT_INPUTS) {
      for (const t of tokenize(s)) {
        if (t.type === 'word' || t.type === 'contraction' || t.type === 'hyphenated') {
          expect(t.lookupKey).not.toBeNull()
          expect(isLookupable(t)).toBe(true)
        }
      }
    }
  })
})

describe('tokenize 用例集', () => {
  it('空串返回空数组', () => {
    expect(tokenize('')).toEqual([])
  })

  it('纯标点逐个成 token', () => {
    const ts = tokenize('...')
    expect(ts).toHaveLength(3)
    expect(ts.every((t) => t.type === 'punctuation')).toBe(true)
  })

  it('连续空格合成一个 space token', () => {
    const ts = tokenize('a   b')
    expect(ts.map((t) => t.type)).toEqual(['word', 'space', 'word'])
    expect(ts[1].raw).toBe('   ')
  })

  it('换行保留为 space token', () => {
    const ts = tokenize('a\nb')
    expect(ts[1].type).toBe('space')
    expect(ts[1].raw).toBe('\n')
  })

  it("don't 主键是 dont，回退到 do / not", () => {
    const [t] = tokenize("don't")
    expect(t.type).toBe('contraction')
    expect(t.lookupKey).toBe('dont')
    expect(t.fallbackKeys).toContain('do')
    expect(t.fallbackKeys).toContain('not')
  })

  it("I'd 主键是 id，回退到 i / would", () => {
    const [t] = tokenize("I'd")
    expect(t.lookupKey).toBe('id')
    expect(t.fallbackKeys).toEqual(['i', 'would'])
  })

  it("can't 主键是 cant", () => {
    expect(tokenize("can't")[0].lookupKey).toBe('cant')
  })

  it('弯撇号（U+2019）与 ASCII 撇号等价', () => {
    const curly = tokenize('What\u2019s up?')[0]
    const ascii = tokenize("What's up?")[0]
    expect(curly.type).toBe('contraction')
    expect(curly.lookupKey).toBe(ascii.lookupKey)
    expect(curly.fallbackKeys).toEqual(ascii.fallbackKeys)
  })

  it('well-known 是 hyphenated，回退拆成两个词', () => {
    const [t] = tokenize('well-known')
    expect(t.type).toBe('hyphenated')
    expect(t.lookupKey).toBe('wellknown')
    expect(t.fallbackKeys).toEqual(['well', 'known'])
  })

  it('check-in 同样按连字符处理', () => {
    const [t] = tokenize('check-in')
    expect(t.type).toBe('hyphenated')
    expect(t.fallbackKeys).toEqual(['check', 'in'])
  })

  it("Rosie's 是 contraction，词面保留大小写", () => {
    const [t] = tokenize("Rosie's")
    expect(t.type).toBe('contraction')
    expect(t.surface).toBe("Rosie's")
    expect(t.lookupKey).toBe('rosies')
  })

  it('小数与千分位留在同一个 number token', () => {
    const ts = tokenize('3.14')
    expect(ts).toHaveLength(1)
    expect(ts[0].type).toBe('number')
    expect(ts[0].raw).toBe('3.14')
    expect(tokenize('1,000')[0].raw).toBe('1,000')
  })

  it('句末句号不被吞进数字', () => {
    const ts = tokenize('It is 5.')
    expect(ts.at(-2)!.raw).toBe('5')
    expect(ts.at(-1)!.raw).toBe('.')
  })

  it('Mr. 与 e.g. 的句点各自成 token，不粘连成词', () => {
    const ts = tokenize('Mr. Smith')
    expect(ts.map((t) => t.raw)).toEqual(['Mr', '.', ' ', 'Smith'])
    const eg = tokenize('e.g.')
    expect(eg.map((t) => t.type)).toEqual(['word', 'punctuation', 'word', 'punctuation'])
  })

  it('中英混排：英文成词，中文逐字成 punctuation', () => {
    const ts = tokenize('我要 book a table')
    expect(ts.filter((t) => t.type === 'word').map((t) => t.raw)).toEqual(['book', 'a', 'table'])
  })

  it('emoji 逐字成 punctuation，不破坏前后词', () => {
    const ts = tokenize('Nice 😀 to')
    expect(ts.filter((t) => t.type === 'word').map((t) => t.raw)).toEqual(['Nice', 'to'])
  })

  it('开引号不粘进词里', () => {
    const ts = tokenize("'hood")
    expect(ts[0].type).toBe('punctuation')
    expect(ts[1].raw).toBe('hood')
  })
})

describe('normalizeKey', () => {
  it('去非字母数字并转小写', () => {
    expect(normalizeKey("Don't")).toBe('dont')
    expect(normalizeKey('well-known')).toBe('wellknown')
    expect(normalizeKey('  A.B.C  ')).toBe('abc')
  })

  it('空输入返回空串', () => {
    expect(normalizeKey('')).toBe('')
    expect(normalizeKey('---')).toBe('')
  })
})
