import { NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'
import { getPracticeAttemptsWithQuestion } from '@/lib/db/sub-scenes'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { derivePracticeScore } from '@/lib/scene-learning/practice-score'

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
  _request: Request,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params

  try {
    const user = await getCurrentUser()
    const neonSql = neon(process.env.DATABASE_URL || '')
    const [totalRows, attempts] = await Promise.all([
      neonSql`SELECT count(*)::int AS total FROM practice_questions WHERE sub_scene_id = ${subSceneId}`,
      getPracticeAttemptsWithQuestion(subSceneId, user.id),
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

    // 听力题落库的是选项 id（opt_1），复盘要展示人话：用题目 content 里的选项文案还原
    const withDisplay = attempts.map((a) => {
      let displayAnswer = a.rawAnswer
      if (a.questionType === 'LISTENING') {
        const options = (a.questionContent as { intentOptions?: { id: string; intentCn: string }[] } | null)?.intentOptions
        displayAnswer = options?.find((o) => o.id === a.rawAnswer)?.intentCn ?? a.rawAnswer
      }
      return { ...a, displayAnswer }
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
    return NextResponse.json({ error: '作答记录加载失败，请重试', code: 'ATTEMPTS_LOAD_FAILED' }, { status: 503 })
  }
}
