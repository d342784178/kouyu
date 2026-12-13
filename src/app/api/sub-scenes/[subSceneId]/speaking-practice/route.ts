import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { normalizeEvaluationResult } from '@/lib/scene-learning/evaluation'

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

export async function POST(
  request: NextRequest,
  { params }: { params: { subSceneId: string } }
) {
  try {
    const { subSceneId } = params
    const body: SpeakingPracticeRequest = await request.json()
    const { userText, targetText, qaId } = body

    if (!userText || !targetText) {
      return NextResponse.json({ error: '缺少必要参数' }, { status: 400 })
    }

    const prompt = [
      '你是英语口语评测专家。评测学习者的回应是否达成交际目的。',
      '参考表达：' + targetText,
      '学习者的回答：' + userText,
      '评测标准：语义是否正确、表达是否恰当；不要求逐字一致，意思对、语法基本正确即可。',
      '返回 JSON：{"isCorrect":true/false,"feedback":"中文反馈（30字以内）"}',
      '只返回 JSON。',
    ].join('\n')

    const llmResponse = await callLLMForScene('question-evaluation', [
      { role: 'system' as const, content: '你是英语口语评测专家。' },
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
      feedback: evaluation.feedback.issue || (evaluation.passed ? '表达正确' : '再试一次'),
      isEmptyImplementation: false,
      qaId,
    })
  } catch (error) {
    console.error('[Speaking Practice API] 错误:', error)
    return NextResponse.json({ error: '服务器错误' }, { status: 500 })
  }
}
