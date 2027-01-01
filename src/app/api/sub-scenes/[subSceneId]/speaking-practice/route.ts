import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { normalizeEvaluationResult } from '@/lib/scene-learning/evaluation'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'

/**
 * POST /api/sub-scenes/[subSceneId]/speaking-practice
 *
 * 开口练习评估。第一性原理：不再用词匹配 0.6 冒充"发音正确"（那是虚假反馈），
 * 而是与对话、练习题共用同一套评估契约和唯一归一化函数。
 * 发音维度只有拿到真实音频才评估，此处纯文本只评语义与表达，
 * 因此返回里不带 pronunciation 维度，也不谎称发音正确。
 */
interface SpeakingPracticeRequest {
  userText: string
  targetText: string
  answerIndex?: number
  qaId?: string
}

export const POST = withAuth<{ params: { subSceneId: string } }>(async (request, _user, { params }) => {
  let locale = resolveRequestLocale(request).locale
  try {
    const { subSceneId } = params
    const body: SpeakingPracticeRequest = await request.json()
    const resolved = resolveRequestLocale(request, (body as { locale?: unknown }).locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { userText, targetText, qaId } = body

    if (!userText || !targetText) {
      return NextResponse.json({ error: t('api.practice.speakingMissingParams') }, { status: 400 })
    }

    const prompt = [
      feedbackLanguageInstruction(locale),
      'You are an English speaking evaluator. Judge whether the learner\'s English response achieves the communicative purpose.',
      'Reference expression (English target, not the only accepted answer): ' + targetText,
      'Learner response: ' + userText,
      'Criteria: meaning and social appropriateness; basic grammar need not be perfect; it need not match the reference verbatim.',
      'Return JSON only: {"isCorrect":true/false,"feedback":"<concise constructive feedback in the learner support language>"}',
    ].join('\n')

    const llmResponse = await callLLMForScene('question-evaluation', [
      { role: 'system' as const, content: 'You are an English speaking evaluator who gives fair, specific and constructive feedback.' },
      { role: 'user' as const, content: prompt },
    ], 0.7, 400)

    const parsed = extractJsonObject<{ isCorrect?: unknown; feedback?: unknown }>(llmResponse.content, 'isCorrect')
    const evaluation = normalizeEvaluationResult(parsed, {
      source: 'llm',
      fallbackPass: false,
      raw: llmResponse.content,
    })

    return NextResponse.json({
      ...evaluation,
      // 旧字段双写一代；passed 语义 = 是否达成交际目的，不再冒充发音判定
      passed: evaluation.passed,
      score: evaluation.score,
      feedback: evaluation.feedback.issue || (evaluation.passed
        ? t('api.practice.goodAnswer')
        : t('api.practice.tryAgain')),
      isEmptyImplementation: false,
      qaId,
    })
  } catch (error) {
    console.error('[Speaking Practice API] 错误:', error)
    const t = await getServerT(locale, 'server')
    return NextResponse.json({ error: t('api.common.internalError') }, { status: 500 })
  }
})
