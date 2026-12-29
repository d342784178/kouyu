import { NextRequest, NextResponse } from 'next/server'
import { sql as neonSql } from '@/lib/db'
import { getPracticeAttemptsWithQuestion } from '@/lib/db/sub-scenes'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { derivePracticeScore } from '@/lib/scene-learning/practice-score'
import { renderAttemptView } from '@/lib/scene-learning/attempt-view'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/sub-scenes/[subSceneId]/practice/attempts
 *
 * 复盘页的「练习表现」数据源：本子场景的每次作答（带题型/顺序）+ 题量与通过情况。
 * 通过口径与大纲页、练习页共用 derivePracticeScore——三处各写一遍就是三份真源，
 * 而且已经漂过：补练之后练习页的分母变成"已答"，复盘页仍是"总题"。
 *
 * 这里额外给出「一次答对」（attemptNo=1 且无提示）与用提示的题数，
 * 它们描述的是**过程**，不参与通过率。
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const locale = resolved.locale
  const [t, pt] = await Promise.all([getServerT(locale, 'server'), getServerT(locale, 'practice')])

  try {
    const user = await getCurrentUser()
    const [totalRows, attempts] = await Promise.all([
      neonSql`SELECT count(*)::int AS total FROM practice_questions WHERE sub_scene_id = ${subSceneId}`,
      getPracticeAttemptsWithQuestion(subSceneId, user.id, locale),
    ])

    const total = Number((totalRows?.[0] as { total?: number } | undefined)?.total ?? 0)
    const passedIds = new Set(attempts.filter((a) => a.verdict === 'correct').map((a) => a.questionId))
    const attemptedIds = new Set(attempts.map((a) => a.questionId))

    // 统计口径按「题」而不是按「次」：同一个题重试多次不能把一次答对刷成多次。
    // 一次答对 = 该题按时间排序的第一次作答就 correct，且未用提示。
    // 用过提示 = 该题任意一次作答动过提示。
    const firstAttemptOf = new Map<string, (typeof attempts)[number]>()
    const hintedQuestions = new Set<string>()
    for (const a of attempts) {
      if (!firstAttemptOf.has(a.questionId)) firstAttemptOf.set(a.questionId, a)
      if (a.hintLevel > 0) hintedQuestions.add(a.questionId)
    }
    const onePassCount = Array.from(firstAttemptOf.values()).filter(
      (a) => a.verdict === 'correct' && a.hintLevel === 0
    ).length

    // 复盘面向当前界面语言：答案与理由从结构化作答 + 当前题目文案重渲染。
    const withDisplay = attempts.map((a) => {
      const { feedbackExplanation, ...attempt } = a
      return { ...attempt, ...renderAttemptView({ ...attempt, feedbackExplanation }, locale, pt) }
    })

    const score = derivePracticeScore({
      total,
      attempted: attemptedIds.size,
      passed: passedIds.size,
    })

    return NextResponse.json(
      {
        total: score.total,
        attempted: score.attempted,
        passed: score.passed,
        passPercent: score.passPercent,
        onePassCount,
        hintedCount: hintedQuestions.size,
        attempts: withDisplay,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error(`[GET /api/sub-scenes/${subSceneId}/practice/attempts]`, error)
    return NextResponse.json({ error: t('api.scene.loadAttemptsFailed'), code: 'ATTEMPTS_LOAD_FAILED' }, { status: 503 })
  }
}
