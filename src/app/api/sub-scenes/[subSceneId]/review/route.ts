import { NextRequest, NextResponse } from 'next/server'
import { getSubSceneById, getQAPairsBySubSceneId } from '@/lib/db/sub-scenes'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import type { ReviewRequest, ReviewResponse, ReviewHighlight, FollowUp } from '@/types'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** 复盘 LLM 并发上限：避免长对话一次扇出 N 个 60s 请求打满上游（P-06/P-18） */
const REVIEW_CONCURRENCY = 3

/**
 * POST /api/sub-scenes/[subSceneId]/review
 *
 * 第一性原理：复盘的职责是让每个学习者都知道下一句怎么说得更好，
 * 而不是按分数决定谁配得到建议。因此本接口对全部对话条目生成建议：
 * - 未通过的条目：kind=issue，指出问题并给更地道的说法
 * - 已通过的条目：kind=polish，给出更自然、更得体的替代表达
 * 单条 LLM 失败时降级跳过，但全量失败必须返回可识别错误，不伪装成「没有建议」（P-18）。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params
  const signal = request.signal

  try {
    const body: ReviewRequest = await request.json()
    const { dialogueHistory, sceneGoal } = body

    const subScene = await getSubSceneById(subSceneId)
    if (!subScene) {
      return NextResponse.json({ error: 'Sub-scene not found', code: 'REVIEW_SUBSCENE_NOT_FOUND' }, { status: 404 })
    }

    const entries = Array.isArray(dialogueHistory) ? dialogueHistory : []
    if (entries.length === 0) {
      return NextResponse.json({ highlights: [] } as ReviewResponse, { status: 200 })
    }

    const qaPairs = await getQAPairsBySubSceneId(subSceneId)
    const qaPairMap = new Map(qaPairs.map((qa) => [qa.id, qa]))
    const validEntries = entries.filter((entry) => qaPairMap.has(entry.qaId))

    const analyzeEntry = async (entry: (typeof entries)[number]): Promise<ReviewHighlight | null> => {
      const qa = qaPairMap.get(entry.qaId)
      if (!qa || signal.aborted) return null

      const followUps: FollowUp[] = Array.isArray(qa.followUps) ? (qa.followUps as FollowUp[]) : []
      const alternatives = Array.isArray(qa.alternatives) ? qa.alternatives : []
      const alternativeTexts = alternatives.map((a) => a.text).filter((t): t is string => !!t)
      const followUpTexts = followUps.map((r) => r.text).filter((t): t is string => !!t)
      // 学生该说的话：user_asks 是 triggerText（学生主动）；user_responds 优先全部 alternatives，
      // 旧数据 alternatives 为空时回退 followUps（兼容迁移前的复盘）。
      const userAsks = qa.dialogueMode === 'user_asks'
      const referenceText = userAsks
        ? (qa.triggerText || alternativeTexts.join(' / ') || followUpTexts.join(' / '))
        : (alternativeTexts.join(' / ') || followUpTexts.join(' / '))
      const roleHint = userAsks
        ? '学生（本场景主动方）说：' + qa.triggerText + (followUps.length ? '；对方回应如：' + followUps.map((r) => r.text).join(' / ') : '')
        : '对方说：' + qa.triggerText + '；学生（回应方）说，如：' + referenceText
      const kind = entry.passed ? 'polish' : 'issue'

      try {
        const systemText = [
          '你是英语口语教练。场景总目标：' + (sceneGoal || subScene.name) + '。',
          '请分析学习者这句话，并给出一条可操作的改进建议。',
          '- 若这句话未达成交际目的：指出最主要的问题，并给出更地道的说法（kind=issue）。',
          '- 若这句话已经达成目的：不要挑毛病，给出在此场景下更自然、更得体的说法（kind=polish）。',
          '返回 JSON：{"issue":"中文建议（20字以内）","betterExpression":"更地道的英文表达"}',
          'issue 字段在 polish 类型下写正向提示，不要写批评。只返回 JSON。',
        ].join('\n')

        const userText = [
          '场景角色：' + roleHint,
          '学生（学习者）该说的话参考：' + referenceText,
          '学生实际说：' + (entry.userText || '（未作答）'),
          '这句话本轮' + (entry.passed ? '已达成目的' : '未达成目的') + '。请给出建议。',
        ].join('\n')

        const messages = [
          { role: 'system' as const, content: systemText },
          { role: 'user' as const, content: userText },
        ]

        const llmResult = await callLLMForScene('question-evaluation', messages, 0.5, 220, signal)
        const parsed = extractJsonObject<{ issue?: string; betterExpression?: string }>(llmResult.content, 'betterExpression')
        if (!parsed?.betterExpression) return null

        return {
          qaId: entry.qaId,
          userText: entry.userText,
          issue: parsed.issue || (kind === 'polish' ? '可以更地道' : '表达需要改进'),
          betterExpression: parsed.betterExpression,
          kind,
          passed: entry.passed,
        }
      } catch (err) {
        if (!signal.aborted) console.warn('[review] qaId=' + entry.qaId + ' LLM 分析失败，跳过:', err)
        return null
      }
    }

    // 固定大小 worker 池，按序消费 validEntries；结果写回固定槽位，保持对话顺序稳定。
    const slots: (ReviewHighlight | null)[] = new Array(validEntries.length).fill(null)
    let cursor = 0
    const workers = Array.from(
      { length: Math.min(REVIEW_CONCURRENCY, validEntries.length) },
      async () => {
        while (cursor < validEntries.length && !signal.aborted) {
          const index = cursor++
          slots[index] = await analyzeEntry(validEntries[index])
        }
      }
    )
    await Promise.all(workers)
    const highlights = slots.filter((h): h is ReviewHighlight => h !== null)

    if (validEntries.length > 0 && highlights.length === 0 && !signal.aborted) {
      return NextResponse.json(
        { error: '复盘分析失败，请重试', code: 'REVIEW_LOAD_FAILED' },
        { status: 503 }
      )
    }

    return NextResponse.json({ highlights } as ReviewResponse, { status: 200 })
  } catch (error) {
    console.error('[POST /api/sub-scenes/' + subSceneId + '/review] 处理失败:', error)
    return NextResponse.json(
      { error: '复盘分析失败，请重试', code: 'REVIEW_LOAD_FAILED' },
      { status: 503 }
    )
  }
}
