import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { normalizeEvaluationResult } from '@/lib/scene-learning/evaluation'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'

/**
 * POST /api/sub-scenes/evaluate-speaking
 *
 * 练习题阶段的口语评测。第一性原理：它与 AI 对话、跟读阶段的评估
 * 回答的是同一个问题，因此共用 normalizeEvaluationResult 唯一契约。
 * 返回统一 EvaluationResult，同时双写旧字段（isCorrect/feedback）一代，
 * 保证尚未迁移的调用方不断链。
 */
export const POST = withAuth(async (request, _user) => {
  try {
    const body = await request.json()
    const resolved = resolveRequestLocale(request, body?.locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    const locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { userAnswer, expectedAnswer, context } = body

    if (!userAnswer || !expectedAnswer) {
      return NextResponse.json({ error: t('api.practice.evaluateSpeakingInvalidBody'), code: 'INVALID_BODY' }, { status: 400 })
    }

    const prompt = [
      feedbackLanguageInstruction(locale),
      'You are an English speaking evaluator. Judge whether the learner\'s English response achieves the communicative purpose.',
      'Other speaker: ' + (context?.triggerText || expectedAnswer),
      // Support-language context must never be re-injected as a legacy Chinese field.
      'Reference expression (English target, not the only accepted answer): ' + expectedAnswer,
      'Learner response: ' + userAnswer,
      'Criteria: is the meaning appropriate and does it achieve the purpose; is the grammar basically correct; is the word choice appropriate? It need not match the reference verbatim.',
      'Return ONLY JSON: {"isCorrect":true/false,"feedback":"<concise, constructive feedback in the support language>"}',
    ].join('\n')

    const llmResponse = await callLLMForScene('question-evaluation', [
      { role: 'system' as const, content: 'You are an English speaking evaluator who gives fair, specific and constructive feedback.' },
      { role: 'user' as const, content: prompt },
    ], 0.7, 500)

    const parsed = extractJsonObject<{ isCorrect?: unknown; feedback?: unknown }>(llmResponse.content, 'isCorrect')
    const evaluation = normalizeEvaluationResult(parsed, {
      source: 'llm',
      fallbackPass: false,
      fallbackIssue: t('api.practice.evaluationComplete'),
      raw: llmResponse.content,
    })

    // 统一契约 + 旧字段双写（一代兼容）
    return NextResponse.json({
      ...evaluation,
      isCorrect: evaluation.passed,
      feedback: evaluation.feedback.issue || (evaluation.passed
        ? t('api.practice.goodAnswer')
        : t('api.practice.needsImprovement')),
    })
  } catch (error) {
    console.error('[评测API] 评测失败:', error)
    const t = await getServerT(resolveRequestLocale(request).locale, 'server')
    return NextResponse.json({ error: t('api.practice.evaluationFailed'), code: 'EVALUATION_FAILED' }, { status: 500 })
  }
})
