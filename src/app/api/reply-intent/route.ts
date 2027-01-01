import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import {
  buildReplyIntentJsonShape,
  buildReplyIntentSystemPrompt,
  buildReplyIntentUserPrompt,
  parseReplyIntent,
} from '@/lib/chat/reply-intent'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * POST /api/reply-intent —— 分析 AI 回复的意图并给多角度回复建议。
 *
 * 第一性原理：翻译回答"对方说了什么"，这里回答"对方想要什么、我怎么接"。
 * 与 /api/utterance-analysis 的分工不是按页面划的，是按问题划的：
 * 那个分析学习者说的一句，这个分析 AI 说的一条。
 *
 * 历史已在客户端 L0（buildReplyIntentRequest）截好送来，服务端不再截——
 * 两边各截一次会让模型看到的上下文与页面看到的悄悄不一致
 * （utterance-analysis/route.ts:20-23 同口径）。
 *
 * 响应必须能区分两种"没有内容"：
 *   - 模型这次没给出足够角度 → 502（前端记失败态，可重试）
 *   - 请求本身不合法 → 400
 * 绝不 200 空壳：那会让面板显示"他什么都没等"，把失败伪装成结论。
 */
export const POST = withAuth(async (request, _user) => {
  try {
    const body = await request.json()
    const resolvedLocale = resolveRequestLocale(request, body?.locale)
    if (resolvedLocale.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolvedLocale)
    const locale = resolvedLocale.locale
    const [t, rt] = await Promise.all([getServerT(locale, 'server'), getServerT(locale, 'replyIntent')])
    const aiText = typeof body?.aiText === 'string' ? body.aiText.trim() : ''
    const history = Array.isArray(body?.history) ? body.history : []
    const sceneContext = typeof body?.sceneContext === 'string' ? body.sceneContext.trim() : ''
    const userRole = typeof body?.userRole === 'string' ? body.userRole.trim() : ''
    const aiRole = typeof body?.aiRole === 'string' ? body.aiRole.trim() : ''
    const dialogueGoal = typeof body?.dialogueGoal === 'string' ? body.dialogueGoal.trim() : ''
    const difficultyLevel = typeof body?.difficultyLevel === 'string' ? body.difficultyLevel.trim() : ''

    if (!aiText) {
      return NextResponse.json({ error: t('api.replyIntent.aiTextRequired'), code: 'EMPTY_AI_TEXT' }, { status: 400 })
    }

    // 客户端 L0 已把历史截到 9 条（recent=8 + 开场白 1），这里的上限不是窗口策略，
    // 是公开端点的止损线：直接 POST 一万条 / 单条 1MB 会拼成巨型 prompt，既烧 token
    // 又把请求拖到超时。超限时两端保留（同 selectHistoryWindow 口径：开场白交代身份、
    // 末尾交代聊到哪），而不是简单砍掉开头。
    const MAX_HISTORY = 20
    const MAX_CONTENT = 2000
    const cleanHistory = history
      .filter((m: { role?: unknown; content?: unknown }) => m && typeof m.role === 'string' && typeof m.content === 'string')
      .map((m: { role: string; content: string }) => ({ role: m.role, content: m.content.slice(0, MAX_CONTENT) }))
      .filter((m: { content: string }) => m.content.trim().length > 0)
    const windowedHistory =
      cleanHistory.length > MAX_HISTORY
        ? [cleanHistory[0], ...cleanHistory.slice(-(MAX_HISTORY - 1))]
        : cleanHistory

    const messages = [
      {
        role: 'system' as const,
        content: [
          buildReplyIntentSystemPrompt({
            sceneContext: sceneContext || undefined,
            userRole: userRole || undefined,
            aiRole: aiRole || undefined,
            dialogueGoal: dialogueGoal || undefined,
            difficultyLevel: difficultyLevel || undefined,
          }, locale),
          '返回结构：',
          buildReplyIntentJsonShape(locale),
        ].join('\n'),
      },
      {
        role: 'user' as const,
        content: buildReplyIntentUserPrompt({
          aiText,
          history: windowedHistory,
          sceneContext: sceneContext || undefined,
          userRole: userRole || undefined,
          aiRole: aiRole || undefined,
          dialogueGoal: dialogueGoal || undefined,
          difficultyLevel: difficultyLevel || undefined,
        }),
      },
    ]

    // 0.4：这是"从固定策略里选"的收敛任务，不是发散创作；0.7 会让角度互相串味。
    // 1400：GLM 非推理模型，maxTokens 全是 content 预算。双语之后每句多一个中文
    // translation（约 3 组 × 2-3 句 × 20 字），实测 600-900 token——900 会在
    // 中段截断，表现是「最后一组缺 examples」而不是报错，很难看出是预算不够。
    const result = await callLLMForScene('dialogue-generation', messages, 0.4, 1400)
    const parsed = parseReplyIntent(result.content, rt)

    if (!parsed) {
      return NextResponse.json(
        { error: t('api.common.unparsableModelOutput'), code: 'UNPARSABLE_MODEL_OUTPUT' },
        { status: 502 },
      )
    }

    // 不带 id：消息 id 由客户端在 store 里回填（RawReplyIntent → ReplyIntent）。
    return NextResponse.json(parsed)
  } catch (error) {
    // 同目录既有口径（expression-alternatives/route.ts:97-99）：先落日志再回 500。
    // 不记的话，LLM 超时、上游 429、result.content 为 undefined 在线上长得一模一样，
    // 只能靠猜。
    console.error('[POST /api/reply-intent] 分析失败:', error)
    const t = await getServerT(resolveRequestLocale(request).locale, 'server')
    return NextResponse.json({ error: t('api.replyIntent.internalError'), code: 'INTERNAL_ERROR' }, { status: 500 })
  }
})
