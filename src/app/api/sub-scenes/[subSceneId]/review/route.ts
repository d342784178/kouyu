import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { getSubSceneById, getQAPairsBySubSceneId } from '@/lib/db/sub-scenes'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import type { ReviewRequest, ReviewResponse, ReviewHighlight, FollowUp } from '@/types'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'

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
export const POST = withAuth<{ params: { subSceneId: string } }>(async (request, _user, { params }) => {
  const { subSceneId } = params
  const signal = request.signal
  let locale = resolveRequestLocale(request).locale

  try {
    const body: ReviewRequest = await request.json()
    const resolved = resolveRequestLocale(request, (body as { locale?: unknown }).locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { dialogueHistory, sceneGoal } = body

    const subScene = await getSubSceneById(subSceneId, locale)
    if (!subScene) {
      return NextResponse.json({ error: t('api.scene.subSceneNotFound'), code: 'REVIEW_SUBSCENE_NOT_FOUND' }, { status: 404 })
    }

    const entries = Array.isArray(dialogueHistory) ? dialogueHistory : []
    if (entries.length === 0) {
      return NextResponse.json({ highlights: [] } as ReviewResponse, { status: 200 })
    }

    const qaPairs = await getQAPairsBySubSceneId(subSceneId, locale)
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
        ? 'Learner (initiator in this scenario) says: ' + qa.triggerText + (followUps.length ? '; other speaker may reply: ' + followUps.map((r) => r.text).join(' / ') : '')
        : 'Other speaker says: ' + qa.triggerText + '; learner (responder) could say: ' + referenceText
      const kind = entry.passed ? 'polish' : 'issue'

      try {
        const systemText = [
          feedbackLanguageInstruction(locale),
          'You are an English speaking coach. Scenario goal: ' + (sceneGoal || subScene.name) + '.',
          'Analyse what the learner said and give one actionable improvement.',
          '- If the utterance did not achieve its communicative purpose: identify the main issue and give a more natural English expression (issue).',
          '- If it achieved the purpose: do not invent faults; give a more natural or appropriate English expression for this scenario (polish).',
          'Return JSON only: {"issue":"<concise issue or positive note in the learner support language>","betterExpression":"<more natural English target expression>"}',
          'For polish, issue must be an encouraging note, not criticism. Never translate or alter the English betterExpression to match the support language.',
        ].join('\n')

        const userText = [
          'Roles: ' + roleHint,
          'Reference for what the learner could say: ' + referenceText,
          'Learner actually said: ' + (entry.userText || '(no answer)'),
          'Outcome: ' + (entry.passed ? 'communicative purpose achieved' : 'communicative purpose not achieved') + '. Give feedback.',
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
          issue: parsed.issue || (kind === 'polish'
            ? t('api.review.polishFallback')
            : t('api.review.issueFallback')),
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
        { error: t('api.review.loadFailed'), code: 'REVIEW_LOAD_FAILED' },
        { status: 503 }
      )
    }

    return NextResponse.json({ highlights } as ReviewResponse, { status: 200 })
  } catch (error) {
    console.error('[POST /api/sub-scenes/' + subSceneId + '/review] 处理失败:', error)
    return NextResponse.json(
      { error: (await getServerT(locale, 'server'))('api.review.loadFailed'), code: 'REVIEW_LOAD_FAILED' },
      { status: 503 }
    )
  }
})
