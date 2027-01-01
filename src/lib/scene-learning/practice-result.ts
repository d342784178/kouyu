/**
 * 跟读结果的呈现口径（L0）。
 *
 * 评分本身来自评估接口，这里只把「分数 + 逐词反馈」翻译成界面要用的
 * 结论、文案与需要再练的词。放在纯函数里，是为了让公共跟读面板与单测
 * 共用同一套阈值和文案，避免组件里再写一份 if / else。
 */

import type { PronunciationAssessmentResult, WordFeedback } from '@/types'

export const PRACTICE_PASS_THRESHOLD = 60
/** 逐词反馈里低于这个分数的词，才算「需要再练」。 */
export const WEAK_WORD_THRESHOLD = 60

export interface PracticeVerdict {
  /** 0–100 的整数分，已做边界收敛。 */
  score: number
  passed: boolean
  title: string
  comment: string
  /** 需要再练的词：分数从低到高，最多 6 个。 */
  weakWords: WordFeedback[]
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

function weakWordsOf(words: WordFeedback[] | undefined): WordFeedback[] {
  if (!Array.isArray(words) || words.length === 0) return []
  return words
    .filter((word) => word && typeof word.word === 'string' && word.word.trim().length > 0)
    .filter((word) => clampScore(word.accuracyScore) < WEAK_WORD_THRESHOLD)
    .sort((a, b) => clampScore(a.accuracyScore) - clampScore(b.accuracyScore))
    .slice(0, 6)
}

/**
 * 把一次评估结果翻译成结果页的结论。
 *
 * 通过线与「是否算完成」是同一个事实，只在这里判定一次；组件只消费 passed。
 */
export function buildPracticeVerdict(
  result: PronunciationAssessmentResult,
  threshold = PRACTICE_PASS_THRESHOLD
): PracticeVerdict {
  const score = clampScore(result.pronunciationScore)
  const passed = score >= threshold
  const weakWords = weakWordsOf(result.wordFeedback)

  if (passed) {
    return {
      score,
      passed,
      title: '说得不错',
      comment: score >= 85 ? '发音清楚，节奏也很稳，继续保持这个状态' : '已经顺利通过，再跟读一遍会更流利',
      weakWords,
    }
  }

  if (score >= 40) {
    return {
      score,
      passed,
      title: '差一点，再试一次',
      comment: '先听一遍示范，把标出来的词读清楚，再来一次',
      weakWords,
    }
  }

  return {
    score,
    passed,
    title: '慢一点，再读一遍',
    comment: '跟着示范的节奏，一个词一个词地说清楚',
    weakWords,
  }
}
