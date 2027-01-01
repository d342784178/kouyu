import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import {
  buildAnalysisJsonShape,
  buildAnalysisSystemPrompt,
  buildAnalysisUserPrompt,
  buildUtteranceAnalysis,
} from '@/lib/scene-learning/utterance-analysis'
import type { AnalyzeUtterancePayload } from '@/lib/scene-learning/utterance-context'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'

/**
 * 自由 AI 练习 / 开放测试的单句即时分析。
 *
 * 与场景 AI 对话共用同一套表达分析规则（提示词与归一化都在
 * lib/scene-learning/utterance-analysis.ts），差异只在上下文来源：
 * 子场景有量规与功能点，自由练习只有身份、目的与对话历史。
 *
 * 上下文一律由客户端经 buildAnalyzePayload / buildPayloadForMessage 组装，
 * 服务端不再自行截断历史——服务端截断会与客户端看到的历史不一致，
 * 而且会静默丢掉开场白里的身份交代。
 */
export const POST = withAuth(async (request, _user) => {
  let locale = resolveRequestLocale(request).locale
  try {
    const body: AnalyzeUtterancePayload = await request.json()
    const resolvedLocale = resolveRequestLocale(request, (body as AnalyzeUtterancePayload & { locale?: unknown }).locale)
    if (resolvedLocale.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolvedLocale)
    locale = resolvedLocale.locale
    const t = await getServerT(locale, 'server')
    const {
      userText,
      sceneContext,
      aiMessage,
      aiResponse,
      conversationHistory = [],
      userRole,
      aiRole,
      dialogueGoal,
      difficultyLevel,
      pronunciation,
      pronunciationBasis,
      recordingUrl,
    } = body

    if (!userText || !userText.trim()) {
      return NextResponse.json({ error: t('api.utterance.userTextRequired') }, { status: 400 })
    }

    const context = { sceneContext, userRole, aiRole, dialogueGoal, difficultyLevel }
    const systemContent = [
      buildAnalysisSystemPrompt(context, locale),
      '',
      '返回结构：',
      buildAnalysisJsonShape(locale),
    ].join('\n')

    const userContent = buildAnalysisUserPrompt({
      ...context,
      userText,
      aiMessage,
      aiResponse,
      conversationHistory,
    }, locale)

    const llmResult = await callLLMForScene(
      'question-evaluation',
      [
        { role: 'system', content: systemContent },
        { role: 'user', content: userContent },
      ],
      // 推理模型的 max_tokens = reasoning + content：
      // 三层点评（语用 + 语法 + 表达）约需 800 content + 600 reasoning。
      0.3,
      1500
    )

    if (!llmResult?.content) {
      console.warn('[utterance-analysis] 模型返回为空，标记为未评估')
    }

    const analysis = buildUtteranceAnalysis({
      userText,
      raw: llmResult?.content ?? '',
      pronunciation,
      pronunciationBasis,
      recordingUrl,
    })

    return NextResponse.json(analysis)
  } catch (error) {
    console.error('[utterance-analysis] 失败:', error)
    const t = await getServerT(locale, 'server')
    return NextResponse.json({ error: t('api.utterance.analysisFailed') }, { status: 500 })
  }
})
