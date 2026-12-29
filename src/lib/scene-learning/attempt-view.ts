import { translatesTarget, type AppLocale } from '@/i18n/locales'
import type { TextTranslator } from '@/i18n/translator'
import { composeReasoning } from './practice-judge'
import { translatePracticeEnglish } from '@/lib/i18n/default-practice-translator'

export interface AttemptViewInput {
  questionType: string
  verdict: string
  rawAnswer: string | null
  questionContent: unknown
  /**
   * Explanation read from a validated overlay for the reader's support locale.
   * `questionContent.explanation` may be the English canonical fallback supplied
   * by localizePracticeContent, so it must not be used as non-English feedback.
   */
  feedbackExplanation?: string | null
  reasoning: string | null
  questionHash: string | null
  currentQuestionHash: string | null
  completed: boolean | null
  missingSlots: string[] | null
  evidence: Record<string, string> | null
  feedbackLocale: string
}

/**
 * 复盘视图是当前界面语言的投影，不是把历史自由文本原样回放。
 * 新记录用「当时的内容版本 + 结构化作答」重渲染；旧记录/过期记录只展示语言可信的部分。
 */
export function renderAttemptView(
  a: AttemptViewInput,
  locale: AppLocale,
  t: TextTranslator = translatePracticeEnglish,
) {
  let displayAnswer = a.rawAnswer ?? ''
  let reasoning: string | null = a.reasoning
  const current = Boolean(a.questionHash && a.currentQuestionHash && a.questionHash === a.currentQuestionHash)
  if (current && a.questionType === 'LISTENING') {
    // Only the still-current question version may turn an option id into display text.
    // For a changed question the same id can mean something else; keep the recorded raw id
    // rather than rewriting history with today's option label.
    const options = (a.questionContent as { intentOptions?: { id: string; text?: string }[] } | null)?.intentOptions
    displayAnswer = options?.find((o) => o.id === a.rawAnswer)?.text ?? displayAnswer
  }
  const canRerender = current && a.completed !== null && Array.isArray(a.missingSlots)
  if (a.verdict === 'skipped') {
    reasoning = ''
  } else if (canRerender && a.questionType === 'LISTENING') {
    const canonicalExplanation = (a.questionContent as { explanation?: string } | null)?.explanation
    // English may read canonical directly. Other support locales only accept an
    // explanation that came from a published, hash-matched overlay; a missing
    // translation falls back to deterministic localized wording, never English.
    const explanation = translatesTarget(locale) ? a.feedbackExplanation : canonicalExplanation
    const usableExplanation = typeof explanation === 'string' && explanation.trim() ? explanation : null
    reasoning = a.verdict === 'correct'
      ? t('judge.purposeCorrect')
      : (usableExplanation || t('judge.purposeIncorrect'))
  } else if (canRerender) {
    const content = a.questionContent as { requiredSlots?: string[] } | null
    reasoning = composeReasoning({
      completed: a.completed as boolean,
      requiredSlots: content?.requiredSlots ?? [],
      missingSlots: a.missingSlots ?? [],
      evidence: a.evidence ?? {},
      userAnswer: displayAnswer,
    }, t)
  } else if (a.feedbackLocale !== locale) {
    // 不能确认另一语言的自由文本与结构化事实逐条等价；旧值保留作审计，但不冒充当前语言。
    reasoning = null
  }
  return { displayAnswer, reasoning, reasoningStale: !current && a.reasoning != null }
}
