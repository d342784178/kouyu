import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene, LLMMessage } from '@/lib/llm'
import { getPracticeQuestionById, getUsablePracticeExplanation, recordPracticeAttempt } from '@/lib/db/sub-scenes'
import { buildJudgeMessages, composeReasoning, parseJudgeOutput } from '@/lib/scene-learning/practice-judge'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import type { ListeningQuestion, ControlledOutputQuestion } from '@/types'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'
import { translatesTarget } from '@/i18n/locales'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

/** content 是 jsonb，题目类型在 type 列上，所以按 type 分支后再窄化 content */
type ListeningContent = Pick<ListeningQuestion, 'audioUrl' | 'intentOptions' | 'explanation' | 'speakerText'>
type OpenContent = Pick<
  ControlledOutputQuestion,
  'intent' | 'requiredSlots' | 'slotTruth' | 'acceptedResponses' | 'speakerText'
>

/**
 * 练习作答判定
 *
 * 判定归属（设计文档 4.10）：
 * - LISTENING 是封闭答案空间，选项索引硬判——这是程序能判的，也判得准。
 * - CONTROLLED_OUTPUT / FREE_OUTPUT 是开放答案空间，语义判定全部交给 LLM。
 *   程序在这里**不做任何字符串比对**（acceptedResponses 是正例 few-shot，不是答案表）。
 *
 * 每次作答都落 practice_attempts（含跳过），复盘要用真实作答序列重建，
 * 不能只存最后一次结果——那会把"试了三次才说对"抹成"一次就对"。
 *
 * 判定失败（evaluated:false）用 HTTP 200 表达，且**不落库**：
 * 这是「没判出来」，不是「判错」。落库一条 incorrect 会把复盘统计污染成假数据，
 * 而 5xx 会让浏览器与网关把它当成传输故障重试，语义都不对。
 */

const HINT_LEVEL_MAX = 2

/**
 * 判定节流：每次作答都会触发一次模型调用，公网无限制刷就是直接花钱。
 *
 * 键用 user.id 而不是 IP：IP 在移动网络下会整片共享，同一栋楼的人互相限流；
 * user 是一期唯一的身份真源，与 vocab/explain 的口径一致。
 * 容量上限与窗口参照 vocab/explain：模块级 Map 会随访问者增长，
 * 单实例可用，多实例部署时各算各的（需要换共享存储，届时两处一起换）。
 */
const RATE_LIMIT = 30
const WINDOW_MS = 60_000
const MAX_ENTRIES = 5000
const hits = new Map<string, { count: number; resetAt: number }>()

function prune(now: number) {
  if (hits.size <= MAX_ENTRIES) return
  for (const [key, value] of hits) {
    if (value.resetAt <= now) hits.delete(key)
  }
  while (hits.size > MAX_ENTRIES) {
    const oldest = hits.keys().next().value
    if (oldest === undefined) break
    hits.delete(oldest)
  }
}

function rateLimited(userId: string): boolean {
  const now = Date.now()
  const cur = hits.get(userId)
  if (!cur || cur.resetAt <= now) {
    prune(now)
    hits.set(userId, { count: 1, resetAt: now + WINDOW_MS })
    return false
  }
  cur.count += 1
  return cur.count > RATE_LIMIT
}

/** 提示级别归一：skip 分支原先内联了一遍同样的算式，两处写法必须一模一样 */
function normalizeHintLevel(value: unknown): number {
  const n = Math.floor(Number(value) || 0)
  return Math.min(HINT_LEVEL_MAX, Math.max(0, n))
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser()
    if (rateLimited(user.id)) {
      const rateLocale = resolveRequestLocale(request).locale
      const t = await getServerT(rateLocale, 'server')
      return NextResponse.json({ error: t('api.practice.rateLimited'), code: 'RATE_LIMITED' }, { status: 429 })
    }

    const body = await request.json()
    const resolved = resolveRequestLocale(request, body?.locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    const locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const pt = await getServerT(locale, 'practice')
    const { questionId, rawAnswer, hintLevel = 0, attemptNo, skip } = body as {
      questionId?: string
      rawAnswer?: string
      hintLevel?: number
      attemptNo?: number
      skip?: boolean
    }

    if (!questionId || (typeof rawAnswer !== 'string' && !skip)) {
      return NextResponse.json({ error: t('api.practice.invalidBody'), code: 'INVALID_BODY' }, { status: 400 })
    }

    const question = await getPracticeQuestionById(questionId)
    if (!question) {
      return NextResponse.json({ error: t('api.practice.questionNotFound'), code: 'QUESTION_NOT_FOUND' }, { status: 404 })
    }
    const answerText = typeof rawAnswer === 'string' ? rawAnswer : ''
    const safeHintLevel = normalizeHintLevel(hintLevel)
    const questionHash = computeContentSourceHash('practice_question', question as unknown as Record<string, any>)
    const resolvedAttemptNo =
      typeof attemptNo === 'number' && attemptNo > 0 ? Math.floor(attemptNo) : 1

    if (skip) {
      // 跳过也是真实作答的一种：复盘要知道"这题没做完"，而不是当作不存在
      await recordPracticeAttempt({
        id: crypto.randomUUID(),
        userId: user.id,
        questionId: question.id,
        subSceneId: question.subSceneId,
        rawAnswer: answerText,
        verdict: 'skipped',
        hintLevel: safeHintLevel,
        attemptNo: resolvedAttemptNo,
        reasoning: null,
        questionHash,
        completed: false,
        missingSlots: [],
        evidence: null,
        feedbackLocale: locale,
      })
      return NextResponse.json({ evaluated: true, verdict: 'skipped', completed: false, missingSlots: [], reasoning: '' })
    }

    let verdict: 'correct' | 'incorrect' = 'incorrect'
    let reasoning = ''
    let missingSlots: string[] = []
    let correctOptionId: string | undefined
    let evidence: Record<string, string> | null = null

    if (question.type === 'LISTENING') {
      // Option ids and truth always come from the canonical question. Only the learner-facing
      // explanation is localized, and English canonical must never leak into zh feedback.
      const content = question.content as ListeningContent
      const options = content.intentOptions ?? []
      const picked = options.find((o) => o.id === answerText.trim())
      correctOptionId = options.find((o) => o.isCorrect)?.id
      verdict = picked?.isCorrect ? 'correct' : 'incorrect'
      if (picked?.isCorrect) {
        reasoning = t('api.practice.listeningCorrect')
      } else if (translatesTarget(locale)) {
        const explanation = await getUsablePracticeExplanation(question, locale)
        reasoning = explanation || t('api.practice.listeningWrongFallback')
      } else {
        reasoning = content.explanation || t('api.practice.listeningWrongFallback')
      }
    } else {
      const content = question.content as OpenContent
      const messages: LLMMessage[] = buildJudgeMessages({
        purpose: content.intent || '',
        requiredSlots: content.requiredSlots ?? [],
        slotTruth: content.slotTruth ?? {},
        acceptedResponses: content.acceptedResponses ?? [],
        userAnswer: answerText,
        speakerText: content.speakerText,
      })

      // temperature=0：同一句话每次判出同一个结果，否则学习者会觉得"系统在乱判"
      const response = await callLLMForScene('question-evaluation', messages, 0, 500)
      const judged = parseJudgeOutput(response.content)

      if (!judged.evaluated) {
        // 没判到 ≠ 判错。既不写作答记录，也不给错误反馈。
        return NextResponse.json(
          { evaluated: false, message: t('api.practice.notEvaluated') },
          { status: 200 }
        )
      }

      verdict = judged.completed ? 'correct' : 'incorrect'
      // 理由由 evidence 机械拼装，不让模型写自由文本。
      // 原先让模型写「依据 + 怎么改」，而判定器手上只有槽位与真值、没有发音与流利度数据，
      // 于是它为了凑出「怎么改」虚构对比项，实测产出「使用了 near 而不是 ready」这类假话。
      // 现在模型只交证据（学习者原话的逐字子串），措辞由代码拼——结构上不可能编造。
      reasoning = composeReasoning({
        completed: judged.completed,
        requiredSlots: content.requiredSlots ?? [],
        missingSlots: judged.missingSlots,
        evidence: judged.evidence,
        userAnswer: answerText,
      }, pt)
      missingSlots = judged.missingSlots
      evidence = judged.evidence
    }

    await recordPracticeAttempt({
      id: crypto.randomUUID(),
      userId: user.id,
      questionId: question.id,
      subSceneId: question.subSceneId,
      rawAnswer: answerText,
      verdict,
      hintLevel: safeHintLevel,
      attemptNo: resolvedAttemptNo,
      reasoning: reasoning || null,
      questionHash,
      completed: verdict === 'correct',
      missingSlots,
      evidence,
      feedbackLocale: locale,
    })

    return NextResponse.json({
      evaluated: true,
      verdict,
      completed: verdict === 'correct',
      missingSlots,
      reasoning,
      correctOptionId,
    })
  } catch (error) {
    // 落库失败也走这里：不返回 200，界面才不会在没写进去的情况下说"已保存"
    console.error('[practice/attempt] 判定失败:', error)
    const errorLocale = resolveRequestLocale(request).locale
    const t = await getServerT(errorLocale, 'server')
    return NextResponse.json({ error: t('api.practice.judgeUnavailable'), code: 'JUDGE_UNAVAILABLE' }, { status: 503 })
  }
}
