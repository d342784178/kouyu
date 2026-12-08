import { callLLMStreamForScene, Message } from '@/lib/llm'
import { createSSEResponse } from '@/lib/scene-learning/sse-server'
import { generateContinuePrompt } from '@/lib/prompts/role-play-prompts'

interface ConversationMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * POST /api/open-test/continue — 流式角色扮演对话。
 *
 * 第一性原理：LLM 生成是逐 token 的，客户端应尽早拿到文字上屏并启动 TTS。
 * 本路由只做一件事：把 LLM token 流原样转成 SSE delta 事件；
 * 分句、合成、播放由客户端流水线负责（职责分离）。
 */
export async function POST(request: Request) {
  try {
    const body: any = await request.json()
    const { conversation, difficultyLevel, scene, aiRole, userRole, dialogueGoal, round, maxRounds } = body

    if (!difficultyLevel || !conversation || !Array.isArray(conversation) || conversation.length === 0) {
      return Response.json({ error: '缺少必要的参数' }, { status: 400 })
    }

    const systemPrompt = generateContinuePrompt(
      scene || '餐厅',
      aiRole || '服务员',
      userRole || '顾客',
      dialogueGoal || '顾客与服务员对话',
      difficultyLevel
    )
    const messages: Message[] = [
      { role: 'system', content: systemPrompt },
      ...conversation.map((msg: ConversationMessage) => ({ role: msg.role, content: msg.content })),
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
        write.send('error', { message: '未成功提取到回复' })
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
    const errorMessage = error instanceof Error ? error.message : '对话生成API错误'
    console.error('[对话生成流式] 处理错误:', errorMessage)
    return Response.json({ error: errorMessage }, { status: 500 })
  }
}
