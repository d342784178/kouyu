/**
 * sentence-segmenter.ts 单元测试
 * 覆盖：中英文标点、缩写不产生单字母碎片、跨 chunk、超长强切、flush。
 */
import { describe, it, expect, vi } from 'vitest'
import { takeSentences, createSentenceSegmenter, splitFirstClause } from '@/lib/scene-learning/sentence-segmenter'

describe('takeSentences 纯函数', () => {
  it('按中英文句末标点切分完整句', () => {
    const r = takeSentences('Hello there. How are you? 我很好！再见。')
    expect(r.sentences).toEqual(['Hello there.', 'How are you?', '我很好！', '再见。'])
    expect(r.rest).toBe('')
  })

  it('未成句部分留在 rest', () => {
    const r = takeSentences('This is not finished yet')
    expect(r.sentences).toEqual([])
    expect(r.rest).toBe('This is not finished yet')
  })

  it('连续标点视为一个边界', () => {
    expect(takeSentences('Really... yes!').sentences).toEqual(['Really...', 'yes!'])
  })

  it('Dr. 标题缩写不单独成句', () => {
    expect(takeSentences('Dr. Smith is here today.').sentences).toEqual(['Dr. Smith is here today.'])
  })

  it('p.m. 首字母链尾点切句、中间点不切', () => {
    expect(takeSentences('We left at 5 p.m. OK?').sentences).toEqual(['We left at 5 p.m.', 'OK?'])
  })

  it('U.S. 缩写不产生 U. / S. 单字母碎片', () => {
    const r = takeSentences('He works at U.S. Corp.')
    expect(r.sentences[0]).toBe('He works at U.S.')
    expect(r.sentences.every(s => s.length > 2)).toBe(true)
  })

  it('超长无标点按词边界强切', () => {
    const words = Array.from({ length: 60 }, (_, i) => 'word' + i).join(' ')
    const r = takeSentences(words, { maxLength: 100 })
    expect(r.sentences.length).toBeGreaterThanOrEqual(1)
    for (const s of r.sentences) expect(s.length).toBeLessThanOrEqual(110)
  })

  it('maxLength<=0 关闭强切', () => {
    const long = 'a'.repeat(300)
    const r = takeSentences(long, { maxLength: 0 })
    expect(r.sentences).toEqual([])
    expect(r.rest).toBe(long)
  })
})

describe('createSentenceSegmenter 有状态流', () => {
  it('逐 chunk 送入，凑够一句才回调', () => {
    const on = vi.fn()
    const seg = createSentenceSegmenter(on)
    seg.push('Hello '); seg.push('there.')
    expect(on).toHaveBeenCalledTimes(1)
    expect(on).toHaveBeenCalledWith('Hello there.')
    seg.push('How are '); expect(on).toHaveBeenCalledTimes(1)
    seg.push('you?')
    expect(on).toHaveBeenCalledTimes(2)
    expect(on).toHaveBeenLastCalledWith('How are you?')
  })

  it('flush 吐出尾句并清空缓冲', () => {
    const on = vi.fn()
    const seg = createSentenceSegmenter(on)
    seg.push('One sentence here. trailing words')
    expect(on).toHaveBeenCalledTimes(1)
    seg.flush()
    expect(on).toHaveBeenCalledTimes(2)
    expect(on).toHaveBeenLastCalledWith('trailing words')
    expect(seg.getRest()).toBe('')
  })

  it('flush 空缓冲不回调', () => {
    const on = vi.fn()
    createSentenceSegmenter(on).flush()
    expect(on).not.toHaveBeenCalled()
  })

  it('缩写点跨 chunk 也能正确合并', () => {
    const on = vi.fn()
    const seg = createSentenceSegmenter(on)
    seg.push('Dr.')
    expect(on).not.toHaveBeenCalled()
    seg.push(' Smith is here today.')
    expect(on).toHaveBeenCalledTimes(1)
    expect(on).toHaveBeenCalledWith('Dr. Smith is here today.')
  })
})
describe('splitFirstClause 首句提前截断', () => {
  it('在第一个逗号处切开，head 含逗号、rest 去掉前导空格', () => {
    const r = splitFirstClause('Of course, I can help with that.')
    expect(r).toEqual({ head: 'Of course,', rest: 'I can help with that.' })
  })

  it('句首逗号在 maxChars 之外时不切（避免把整句切碎）', () => {
    const r = splitFirstClause('This sentence has a comma quite late, after twelve chars.')
    expect(r).toBeNull()
  })

  it('没有逗号时不硬切，保持整句', () => {
    expect(splitFirstClause('This sentence has no comma at all and is long')).toBeNull()
  })

  it('短句不需要切分', () => {
    expect(splitFirstClause('Sure.')).toBeNull()
  })

  it('中文顿号同样作为提前断开点', () => {
    const r = splitFirstClause('好的、我马上帮你查一下这张桌子的预订情况')
    expect(r).toEqual({ head: '好的、', rest: '我马上帮你查一下这张桌子的预订情况' })
  })

  it('整句短于阈值时不切（切了反而碎）', () => {
    expect(splitFirstClause('好的、')).toBeNull()
  })
})
