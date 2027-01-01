import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest } from 'next/server'
import { callLLMStreamForScene, LLMMessage } from '@/lib/llm'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { createSSEResponse } from '@/lib/scene-learning/sse-server'
import { generateContinuePrompt } from '@/lib/prompts/role-play-prompts'
import { getServerT } from '@/i18n/messages'

/**
 * HTTP 入参形状：请求体里的「一句对话」。
 *
 * 为什么不叫 ConversationMessage：那个名字属于自主练习的会话真源
 * （src/lib/scene-learning/conversation/conversation-store.ts），带 audioUrls、
 * 发音评估等界面字段。这里是边界另一侧——服务端只认 role/content，
 * 多出来的字段既不会被读也不会被校验，写进类型只会诱使人以为它们有效。
 * 名字分开，两边的字段演化就互不牵连。
 */
interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

/** Canonical English defaults for LLM role-play setup prompts (never UI display copy). */
const PROMPT_DEFAULT_SCENE = 'Everyday conversation'
const PROMPT_DEFAULT_AI_ROLE = 'conversation partner'
const PROMPT_DEFAULT_USER_ROLE = 'learner'
const PROMPT_DEFAULT_GOAL = 'Have a natural conversation'

/**
 * POST /api/open-test/continue — 流式角色扮演对话。
 *
 * 第一性原理：LLM 生成是逐 token 的，客户端应尽早拿到文字上屏并启动 TTS。
 * 本路由只做一件事：把 LLM token 流原样转成 SSE delta 事件；
 * 分句、合成、播放由客户端流水线负责（职责分离）。
 */
export const POST = withAuth(async (request, _user) => {
  let locale = resolveRequestLocale(request).locale
  try {
    const body: any = await request.json()
    const resolved = resolveRequestLocale(request, body?.locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { conversation, difficultyLevel, scene, aiRole, userRole, dialogueGoal, round, maxRounds } = body

    if (!difficultyLevel || !conversation || !Array.isArray(conversation) || conversation.length === 0) {
      return Response.json({ error: t('api.common.missingParams') }, { status: 400 })
    }

    const systemPrompt = generateContinuePrompt(
      scene || PROMPT_DEFAULT_SCENE,
      aiRole || PROMPT_DEFAULT_AI_ROLE,
      userRole || PROMPT_DEFAULT_USER_ROLE,
      dialogueGoal || PROMPT_DEFAULT_GOAL,
      difficultyLevel
    )
    const messages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
      ...conversation.map((msg: ConversationTurn) => ({ role: msg.role, content: msg.content })),
    ]

    console.log('[对话生成流式] 开始:', { round, maxRounds, aiRole })

    return createSSEResponse(async (write, signal) => {
      let fullText = ''
      // request.signal 由 createSSEResponse 透传：客户端断开时中止上游 LLM，
      // 避免没人消费的生成继续计费。
      await callLLMStreamForScene('dialogue-generation', messages, (chunk) => {
        fullText += chunk
        write.sendText('delta', chunk)
      }, 0.7, 500, signal)
      if (signal.aborted) return

      const content = fullText.trim()
      if (!content) {
        write.send('error', { message: t('api.dialogue.noReply') })
        return
      }

      // 解析 isComplete（保留原有 JSON 输出约定：模型可能包一层 JSON）
      let isComplete = false
      let assistantMessage = content
      const jsonMatch = content.match(/\{[\s\S]*\}/)
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0])
          if (typeof parsed.isComplete === 'boolean' && parsed.message) {
            isComplete = parsed.isComplete
            assistantMessage = parsed.message
          }
        } catch { /* 原始内容兜底 */ }
      }
      const isMaxRoundsReached = Number(round) >= Number(maxRounds)
      write.send('done', {
        message: assistantMessage,
        isEnd: isComplete || isMaxRoundsReached,
        isComplete,
        round: Number(round) + 1,
      })
    }, { signal: request.signal })
  } catch (error) {
    const errorMessage = error instanceof Error
      ? error.message
      : (await getServerT(locale, 'server'))('api.dialogue.generateFailed')
    console.error('[对话生成流式] 处理错误:', errorMessage)
    return Response.json({ error: errorMessage }, { status: 500 })
  }
})
