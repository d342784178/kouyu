import { NextRequest, NextResponse } from 'next/server'
import { getSubSceneById, getQAPairsBySubSceneId } from '@/lib/db/sub-scenes'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject, normalizeExpression } from '@/lib/scene-learning/utterance'
import type {
  AIDialogueRequest,
  AIDialogueResponse,
  ExpressionAnalysis,
  FollowUp,
  DialogueMode,
} from '@/types'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * POST /api/sub-scenes/[subSceneId]/ai-dialogue
 * 一次 LLM 调用同时产出：语义 pass / 判断理由 / 表达分析（含"学习更多地道表达"）
 * 支持两种对话模式：
 * - user_responds: AI 先说 triggerText，用户回应需匹配 followUps
 * - user_asks: 用户提问需匹配 triggerText，AI 回复 followUps 中的回答
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params

  try {
    const body: AIDialogueRequest = await request.json()
    const { userMessage, currentQaIndex, conversationHistory, dialogueMode } = body

    const subScene = await getSubSceneById(subSceneId)
    if (!subScene) {
      return NextResponse.json({ error: 'Sub-scene not found' }, { status: 404 })
    }

    const qaPairs = await getQAPairsBySubSceneId(subSceneId)
    if (qaPairs.length === 0) {
      return NextResponse.json({ error: 'No QA pairs found' }, { status: 404 })
    }

    if (currentQaIndex < 0 || currentQaIndex >= qaPairs.length) {
      return NextResponse.json({ error: 'Invalid QA index' }, { status: 400 })
    }

    const currentQa = qaPairs[currentQaIndex]
    const currentDialogueMode: DialogueMode = dialogueMode || (currentQa.dialogueMode as DialogueMode) || 'user_responds'

    const followUps: FollowUp[] = Array.isArray(currentQa.followUps)
      ? (currentQa.followUps as FollowUp[])
      : []

    const recentHistory = conversationHistory.slice(-5)
    const historyText = recentHistory
      .map((msg) => `${msg.role === 'ai' ? 'AI' : '用户'}: ${msg.text}`)
      .join('\n')

    // 系统提示词：语义判定 + 表达分析合并为一次推理，保证理由与修订句自洽
    const systemContent = `你是英语口语场景练习助手，同时是耐心的语法与表达教练。当前场景：${subScene.name}。
请判断用户的${currentDialogueMode === 'user_responds' ? '回应' : '提问'}是否符合当前场景的语义要求，并顺便做一次简短的语法/地道度分析。
你需要返回一个 JSON 对象，格式如下：
{
  "pass": true/false,
  "reason": "简短说明判断理由（中文，20字以内）",
  "hint": "当pass为false时，给出具体提示（中文，告诉用户应该如何${currentDialogueMode === 'user_responds' ? '回应' : '提问'}，30字以内）",
  "expression": {
    "correct": true/false,
    "natural": true/false,
    "issue": "语法或用词问题（中文，20字以内；无问题填空字符串）",
    "betterExpression": "最推荐的一句更地道英文说法（无论pass与否都给；若原句已经很好，重复原句即可）",
    "explanation": "为什么这么改（中文，30字以内）",
    "alternatives": [
      { "expression": "地道替代表达1", "scenario": "适用场景说明（中文）" },
      { "expression": "地道替代表达2", "scenario": "适用场景说明（中文）" },
      { "expression": "地道替代表达3", "scenario": "适用场景说明（中文）" }
    ]
  }
}
要求：
1) alternatives 给 2-3 个与当前场景相关、语义相近但更地道的说法，每个都写清适用场景；
2) reason、issue、betterExpression、explanation 必须互相一致，不要自相矛盾；
3) 只返回 JSON，不要有其他内容。`

    let userContent: string

    if (currentDialogueMode === 'user_responds') {
      const responseOptions = followUps
        .map((r, i) => `${i + 1}. ${r.text}（${r.text_cn}）`)
        .join('\n')

      userContent = `场景对话历史：
${historyText || '（对话刚开始）'}

当前对方说的话：${currentQa.triggerText}（${currentQa.triggerTextCn}）

参考回应（以下任意一种语义均视为通过）：
${responseOptions}

用户实际回应：${userMessage}

请判断语义匹配，并对用户回应做语法/地道度分析，给出更地道的替代表达。`
    } else {
      userContent = `场景对话历史：
${historyText || '（对话刚开始）'}

用户应该问的问题：${currentQa.triggerText}（${currentQa.triggerTextCn}）

用户实际提问：${userMessage}

请判断语义匹配，并对用户提问做语法/地道度分析，给出更地道的替代表达。`
    }

    const messages = [
      { role: 'system' as const, content: systemContent },
      { role: 'user' as const, content: userContent },
    ]

    // 一次调用包含表达分析，适当放大 maxTokens
    const llmResult = await callLLMForScene('question-evaluation', messages, 0.3, 800)

    let pass = false
    let hint: string | undefined
    let reason: string | undefined
    let expression: ExpressionAnalysis | undefined
    const parsed = extractJsonObject<{
      pass?: boolean
      hint?: string
      reason?: string
      expression?: unknown
    }>(llmResult.content)
    if (parsed) {
      pass = Boolean(parsed.pass)
      hint = parsed.hint
      reason = parsed.reason
      if (parsed.expression) expression = normalizeExpression(parsed.expression)
    } else {
      console.warn('[ai-dialogue] LLM 返回内容解析失败，默认 pass=false:', llmResult.content)
    }

    const nextQaIndex = pass ? currentQaIndex + 1 : currentQaIndex
    const isComplete = pass && nextQaIndex >= qaPairs.length

    let aiMessage: string | undefined
    if (!pass) {
      if (currentDialogueMode === 'user_responds') {
        aiMessage = "Hmm, that doesn't quite fit. Try again — what would you say here?"
      } else {
        aiMessage = "That's not quite the question I expected. Try asking something different."
      }
    } else if (pass && !isComplete && nextQaIndex < qaPairs.length) {
      const nextQa = qaPairs[nextQaIndex]
      if (nextQa.dialogueMode === 'user_asks') {
        const randomFollowUp = followUps[Math.floor(Math.random() * followUps.length)]
        aiMessage = randomFollowUp?.text || nextQa.triggerText
      } else {
        aiMessage = nextQa.triggerText
      }
    } else if (isComplete) {
      aiMessage = "Great job! You've completed this scene. 🎉"
    }

    const response: AIDialogueResponse = {
      pass,
      nextQaIndex,
      aiMessage,
      isComplete,
      hint: !pass ? hint : undefined,
      reason: !pass ? reason : undefined,
      expression,
    }

    return NextResponse.json(response, { status: 200 })
  } catch (error) {
    console.error(`[POST /api/sub-scenes/${subSceneId}/ai-dialogue] 处理失败:`, error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
