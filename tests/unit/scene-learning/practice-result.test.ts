import { describe, it, expect } from 'vitest'
import type { PronunciationAssessmentResult, WordFeedback } from '@/types'
import {
  PRACTICE_PASS_THRESHOLD,
  buildPracticeVerdict,
} from '@/lib/scene-learning/practice-result'
import { practiceT } from '../../helpers/catalog-translator'

function result(score: number, words: WordFeedback[] = []): PronunciationAssessmentResult {
  return {
    accuracyScore: score,
    fluencyScore: score,
    prosodyScore: score,
    completenessScore: score,
    pronunciationScore: score,
    wordFeedback: words,
  }
}

const zhVerdict = (r: PronunciationAssessmentResult) => buildPracticeVerdict(r, PRACTICE_PASS_THRESHOLD, practiceT.zh)

describe('buildPracticeVerdict', () => {
  it('达到 60 分即通过，并给出通过文案', () => {
    const verdict = zhVerdict(result(PRACTICE_PASS_THRESHOLD))
    expect(verdict.passed).toBe(true)
    expect(verdict.score).toBe(60)
    expect(verdict.title).toBe('说得不错')
    expect(verdict.comment).toContain('通过')
  })

  it('85 分以上换成更肯定的评语', () => {
    const verdict = zhVerdict(result(88))
    expect(verdict.passed).toBe(true)
    expect(verdict.comment).toContain('发音清楚')
  })

  it('未通过时按分数给两种再试文案', () => {
    expect(zhVerdict(result(59)).title).toBe('差一点，再试一次')
    expect(zhVerdict(result(39)).title).toBe('慢一点，再读一遍')
    expect(zhVerdict(result(39)).passed).toBe(false)
  })

  it('不注入翻译器时使用英文规范目录，不返回中文', () => {
    const verdict = buildPracticeVerdict(result(88), PRACTICE_PASS_THRESHOLD)
    expect(verdict.title).toBe('Nicely done')
    expect(`${verdict.title} ${verdict.comment}`).not.toMatch(/[\u3400-\u9fff]/)
  })

  it('分数越界或非数字时收敛到 0–100', () => {
    expect(zhVerdict(result(140)).score).toBe(100)
    expect(zhVerdict(result(-12)).score).toBe(0)
    expect(zhVerdict(result(Number.NaN)).score).toBe(0)
  })

  it('只挑低于 60 的词，按分数从低到高，最多 6 个', () => {
    const words: WordFeedback[] = [
      { word: 'passport', accuracyScore: 42 },
      { word: 'morning', accuracyScore: 91 },
      { word: 'please', accuracyScore: 58 },
      { word: 'can', accuracyScore: 12 },
      { word: 'see', accuracyScore: 35 },
      { word: 'your', accuracyScore: 50 },
      { word: 'here', accuracyScore: 55 },
      { word: 'is', accuracyScore: 30 },
    ]
    const verdict = zhVerdict(result(55, words))
    expect(verdict.weakWords.map((word) => word.word)).toEqual([
      'can',
      'is',
      'see',
      'passport',
      'your',
      'here',
    ])
    expect(verdict.weakWords.some((word) => word.word === 'morning')).toBe(false)
  })

  it('空词表与非法词项不会抛错', () => {
    expect(zhVerdict(result(80, [])).weakWords).toEqual([])
    expect(zhVerdict(result(80, [{ word: '  ', accuracyScore: 10 }])).weakWords).toEqual([])
  })
})
