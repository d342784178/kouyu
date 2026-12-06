import { NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject, normalizeExpression } from '@/lib/scene-learning/utterance'
import type { UtteranceAnalysis, ExpressionAnalysis, PronunciationAssessmentResult } from '@/types'

export const dynamic = 'force-dynamic'

interface AnalysisRequest {
  userText: string
  sceneContext?: string
  aiMessage?: string
  conversationHistory?: { role: string; content: string }[]
  pronunciation?: PronunciationAssessmentResult
  pronunciationBasis?: 'self' | 'target'
  recordingUrl?: string
}

/**
 * 自由 AI 练习的单句即时分析。
 * 与场景 AI 对话复用同一套表达分析规则（normalizeExpression / extractJsonObject），
 * 语义判定基于 AI 上一轮发言与场景上下文，不依赖固定的 QA Pair。
 */
export async function POST(request: Request) {
  try {
    const body: AnalysisRequest = await request.json()
    const { userText, sceneContext, aiMessage, conversationHistory = [], pronunciation, pronunciationBasis, recordingUrl } = body

    if (!userText || !userText.trim()) {
      return NextResponse.json({ error: 'userText is required' }, { status: 400 })
    }

    const recentHistory = conversationHistory.slice(-4)
      .map((msg) => (msg.role === 'assistant' || msg.role === 'ai' ? 'AI' : '用户') + ': ' + msg.content)
      .join('\n')

    const systemContent = [
      '你是英语口语教练。请对学习者这一轮发言做语义与表达分析，返回一个 JSON 对象：',
      '{',
      '  "pass": true/false,',
      '  "reason": "简短判断理由（中文，20字以内）",',
      '  "hint": "pass为false时给出如何改进的具体提示（中文，30字以内）",',
      '  "expression": {',
      '    "correct": true/false,',
      '    "natural": true/false,',
      '    "issue": "语法或用词问题（中文，20字以内；无问题填空字符串）",',
      '    "betterExpression": "最推荐的一句更地道英文说法（原句已经很好就重复原句）",',
      '    "explanation": "为什么这么改（中文，30字以内）",',
      '    "alternatives": [',
      '      { "expression": "地道表达1", "scenario": "适用场景说明（中文）" },',
      '      { "expression": "地道表达2", "scenario": "适用场景说明（中文）" },',
      '      { "expression": "地道表达3", "scenario": "适用场景说明（中文）" }',
      '    ]',
      '  }',
      '}',
      '要求：',
      '1) pass 判断这一轮是否贴合场景并回应了 AI 的提问，答非所问则为 false；',
      '2) alternatives 给 2-3 个与当前场景相关、语义相近但更地道的说法，每个写清适用场景；',
      '3) reason、issue、betterExpression、explanation 必须互相一致；',
      '4) 只返回 JSON，不要有其他内容。',
    ].join('\n')

    const userContent = [
      sceneContext ? '场景：' + sceneContext : '',
      aiMessage ? 'AI 上一轮说：' + aiMessage : '',
      recentHistory ? '最近对话：\n' + recentHistory : '',
      '学习者这一轮说：' + userText,
    ].filter(Boolean).join('\n\n')

    const llmResult = await callLLMForScene(
      'question-evaluation',
      [
        { role: 'system', content: systemContent },
        { role: 'user', content: userContent },
      ],
      // 推理模型的 max_tokens = reasoning + content，3 条地道表达约需 650 content + 500 reasoning
      0.3,
      1200
    )

    let semanticPass = true
    let reason: string | undefined
    let hint: string | undefined
    let expression: ExpressionAnalysis = { correct: true, natural: true, alternatives: [] }

    const parsed = extractJsonObject<{
      pass?: boolean
      reason?: string
      hint?: string
      expression?: unknown
    }>(llmResult.content, 'pass')
    if (parsed) {
      semanticPass = Boolean(parsed.pass)
      reason = parsed.reason
      hint = parsed.hint
      if (parsed.expression) expression = normalizeExpression(parsed.expression)
    } else {
      console.warn('[utterance-analysis] LLM 解析失败，使用兜底分析:', llmResult.content)
    }

    const analysis: UtteranceAnalysis = {
      id: 'utt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      userText,
      semanticPass,
      reason,
      hint,
      expression,
      pronunciation,
      pronunciationBasis,
      recordingUrl,
      status: semanticPass ? 'pass' : 'warn',
    }

    return NextResponse.json(analysis)
  } catch (error) {
    console.error('[utterance-analysis] 失败:', error)
    return NextResponse.json({ error: '分析失败' }, { status: 500 })
  }
}
