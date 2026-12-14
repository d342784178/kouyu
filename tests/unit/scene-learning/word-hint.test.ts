import { describe, expect, it } from 'vitest'
import { findVocabularyHints } from '@/lib/scene-learning/word-hint'

const vocabulary = [
  { word: 'reservation', meaning: '预订' },
  { word: 'window seat', meaning: '靠窗座位' },
  { word: 'party', meaning: '一行人' },
]

describe('findVocabularyHints', () => {
  it('命中题面里的单词并按词表顺序返回', () => {
    const hits = findVocabularyHints(['Do you have a reservation for a party of four?'], vocabulary)
    expect(hits.map((h) => h.word)).toEqual(['reservation', 'party'])
  })

  it('单词按词边界匹配，不把 parties 当成 party', () => {
    expect(findVocabularyHints(['The parties are loud.'], vocabulary)).toEqual([])
  })

  it('短语用包含匹配', () => {
    const hits = findVocabularyHints(['Would you prefer a window seat?'], vocabulary)
    expect(hits.map((h) => h.word)).toEqual(['window seat'])
  })

  it('没有文本或空词表时返回空', () => {
    expect(findVocabularyHints([null, undefined, ''], vocabulary)).toEqual([])
    expect(findVocabularyHints(['reservation'], [])).toEqual([])
  })
})
