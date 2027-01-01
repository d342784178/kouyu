import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene, LLMMessage } from '@/lib/llm'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'

// 情景再现评测 API
export const POST = withAuth(async (request, _user) => {
  try {
    const body: any = await request.json()
    const resolved = resolveRequestLocale(request, body?.locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    const locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { dialogueGoal, userAnswer, keywords, evaluationDimensions } = body

    console.log('[情景再现评测] 开始处理:', new Date().toISOString())
    console.log('[情景再现评测] 对话目标:', dialogueGoal)
    console.log('[情景再现评测] 用户答案:', userAnswer)

    // 验证必要参数
    if (!dialogueGoal || !userAnswer) {
      return NextResponse.json(
        {
          error: t('api.evaluation.missingParams'),
          details: t('api.evaluation.roleplayMissingParamsDetails')
        },
        { status: 400 }
      )
    }

    // 构建评测维度文本
    const dimensionsText = evaluationDimensions && evaluationDimensions.length > 0
      ? evaluationDimensions.join(', ')
      : 'communicative intent, naturalness, vocabulary use'

    // 构建关键词提示文本
    const keywordsText = keywords && keywords.length > 0
      ? `Useful keywords: ${keywords.join(', ')}`
      : ''

    // 构建系统提示词
    const systemPrompt = `You are an English speaking coach evaluating a student's role-play response.

Evaluation dimensions: ${dimensionsText}
${keywordsText}

Evaluate the student's answer based on the dialogue goal. If the answer is completely unrelated to the goal, intentScore should be ≤ 20.

${feedbackLanguageInstruction(locale)}
Output ONLY valid JSON, no other text:
{
  "intentScore": <number 0-100>,
  "naturalness": "<evaluation in the support language>",
  "vocabularyFeedback": "<evaluation in the support language>",
  "suggestions": ["<tip 1>", "<tip 2>", "<tip 3>"],
  "referenceExpression": "<English reference expression>"
}`.trim()

    // 构建用户消息
    const userContent = `Dialogue goal: ${dialogueGoal}\n\nStudent's answer: ${userAnswer}`

    // 构建消息历史
    const messages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ]

    // 调用 LLM 进行评测
    const response = await callLLMForScene('question-evaluation', messages, 0.7, 600)
    const content = response.content

    // 默认评测结果（解析失败时使用）
    let evaluationResult = {
      intentScore: 50,
      naturalness: t('api.evaluation.naturalnessFallback'),
      vocabularyFeedback: t('api.evaluation.vocabularyFeedbackFallback'),
      suggestions: [t('api.evaluation.suggestionTopicWords'), t('api.evaluation.suggestionNaturalFlow')],
      referenceExpression: ''
    }

    try {
      // 解析 JSON 格式的评测结果
      if (content) {
        const trimmedContent = content.trim()
        const jsonMatch = trimmedContent.match(/\{[\s\S]*\}/)
        if (jsonMatch) {
          const parsedResult = JSON.parse(jsonMatch[0])
          // 验证必要字段
          if (typeof parsedResult.intentScore === 'number') {
            evaluationResult = {
              intentScore: Math.max(0, Math.min(100, parsedResult.intentScore)),
              naturalness: parsedResult.naturalness || evaluationResult.naturalness,
              vocabularyFeedback: parsedResult.vocabularyFeedback || evaluationResult.vocabularyFeedback,
              suggestions: Array.isArray(parsedResult.suggestions) ? parsedResult.suggestions : evaluationResult.suggestions,
              referenceExpression: parsedResult.referenceExpression || ''
            }
          }
        }
      }
    } catch (error) {
      console.error('[情景再现评测] 解析评测结果失败:', error)
    }

    return NextResponse.json(evaluationResult)
  } catch (error) {
    const t = await getServerT(resolveRequestLocale(request).locale, 'server')
    const errorMessage = error instanceof Error ? error.message : t('api.common.internalError')
    console.error('[情景再现评测] 处理错误:', errorMessage)
    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    )
  }
})
