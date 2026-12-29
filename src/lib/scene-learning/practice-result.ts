/**
 * 跟读结果的呈现口径（L0）。
 *
 * 评分本身来自评估接口，这里只把「分数 + 逐词反馈」翻译成界面要用的
 * 结论、文案与需要再练的词。放在纯函数里，是为了让公共跟读面板与单测
 * 共用同一套阈值和文案，避免组件里再写一份 if / else。
 */

import type { PronunciationAssessmentResult, WordFeedback } from '@/types'
import type { TextTranslator } from '@/i18n/translator'
import { translatePracticeEnglish } from '@/lib/i18n/default-practice-translator'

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
  threshold = PRACTICE_PASS_THRESHOLD,
  t: TextTranslator = translatePracticeEnglish
): PracticeVerdict {
  const score = clampScore(result.pronunciationScore)
  const passed = score >= threshold
  const weakWords = weakWordsOf(result.wordFeedback)
  if (passed) {
    const high = score >= 85
    return {
      score,
      passed,
      title: t(high ? 'verdict.passedHighTitle' : 'verdict.passedTitle'),
      comment: t(high ? 'verdict.passedHighComment' : 'verdict.passedComment'),
      weakWords,
    }
  }

  if (score >= 40) {
    return {
      score,
      passed,
      title: t('verdict.almostTitle'),
      comment: t('verdict.almostComment'),
      weakWords,
    }
  }

  return {
    score,
    passed,
    title: t('verdict.retryTitle'),
    comment: t('verdict.retryComment'),
    weakWords,
  }
}
