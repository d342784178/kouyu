import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { normalizeEvaluationResult } from '@/lib/scene-learning/evaluation'

/**
 * POST /api/sub-scenes/evaluate-speaking
 *
 * 练习题阶段的口语评测。第一性原理：它与 AI 对话、跟读阶段的评估
 * 回答的是同一个问题，因此共用 normalizeEvaluationResult 唯一契约。
 * 返回统一 EvaluationResult，同时双写旧字段（isCorrect/feedback）一代，
 * 保证尚未迁移的调用方不断链。
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { userAnswer, expectedAnswer, context } = body

    if (!userAnswer || !expectedAnswer) {
      return NextResponse.json({ error: '缺少必要参数' }, { status: 400 })
    }

    const prompt = [
      '你是英语口语评测专家。评测学习者的英语回应是否达成交际目的。',
      '对方说：' + (context?.triggerText || expectedAnswer),
      '对方说（中文）：' + (context?.triggerTextCn || ''),
      '参考表达：' + expectedAnswer,
      '学习者的回答：' + userAnswer,
      '评测标准：语义是否正确、语法是否基本正确、用词是否恰当；不要求与参考表达完全一致，意思对、语法基本正确即可。',
      '返回 JSON：{"isCorrect":true/false,"feedback":"中文反馈（30字以内）"}',
      '只返回 JSON。',
    ].join('\n')

    const llmResponse = await callLLMForScene('question-evaluation', [
      { role: 'system' as const, content: '你是英语口语评测专家，擅长评估学习者的表达是否正确、恰当。' },
      { role: 'user' as const, content: prompt },
    ], 0.7, 500)

    const parsed = extractJsonObject<{ isCorrect?: unknown; feedback?: unknown }>(llmResponse.content, 'isCorrect')
    const evaluation = normalizeEvaluationResult(parsed, {
      source: 'llm',
      fallbackPass: false,
      fallbackIssue: '评测完成',
      raw: llmResponse.content,
    })

    // 统一契约 + 旧字段双写（一代兼容）
    return NextResponse.json({
      ...evaluation,
      isCorrect: evaluation.passed,
      feedback: evaluation.feedback.issue || (evaluation.passed ? '表达正确' : '需要改进'),
    })
  } catch (error) {
    console.error('[评测API] 评测失败:', error)
    return NextResponse.json({ error: '评测失败，请重试', details: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}
