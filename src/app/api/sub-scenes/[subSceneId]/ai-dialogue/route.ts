import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { getSubSceneById, getQAPairsBySubSceneId } from '@/lib/db/sub-scenes'
import { callLLMForScene, callLLMStreamForScene } from '@/lib/llm'
import { createSSEResponse } from '@/lib/scene-learning/sse-server'
import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { normalizeEvaluationResult } from '@/lib/scene-learning/evaluation'
import { DEFAULT_MAX_TURNS, acceptCoverage, buildRubric, isGoalAchieved, isTurnsExhausted, nextUncovered } from '@/lib/scene-learning/dialogue'
import type { AIDialogueRequest, AIDialogueResponse, FollowUp } from '@/types'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * POST /api/sub-scenes/[subSceneId]/ai-dialogue （目标驱动多回合）
 *
 * 第一性原理：学生不是逐句背脚本，而是围绕场景目标自由表达。
 * QA_Pair 在此降级为"要覆盖的功能点量规"，一次回应可覆盖 0~N 个点，
 * 顺序不限、措辞不限。LLM 只负责判断"这句话覆盖了哪些功能点 + 表达质量"。
 */
export const POST = withAuth<{ params: { subSceneId: string } }>(async (request, _user, { params }) => {
  const { subSceneId } = params
  let locale = resolveRequestLocale(request).locale

  try {
    const body: AIDialogueRequest = await request.json()
    const resolved = resolveRequestLocale(request, (body as { locale?: unknown }).locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const {
      userMessage,
      conversationHistory = [],
      sceneGoal,
      rubric,
      coveredQaIds = [],
      turnCount = 0,
      maxTurns = DEFAULT_MAX_TURNS,
    } = body

    // 轮次上限由服务端说了算：它决定"何时停止追问、可以提交评测"，
    // 属于完成判定的一部分。客户端传多大的数都不能改判，
    // 所以这里直接钳到服务端常量，客户端参数只在小于常量时生效（允许更短的练习）。
    const effectiveMaxTurns = Math.min(
      Math.max(1, Number.isFinite(maxTurns) ? Math.floor(maxTurns) : DEFAULT_MAX_TURNS),
      DEFAULT_MAX_TURNS
    )

    const subScene = await getSubSceneById(subSceneId, locale)
    if (!subScene) {
      return NextResponse.json({ error: t('api.scene.subSceneNotFound') }, { status: 404 })
    }

    // 量规必须从服务端 QA 数据构建，不信任客户端传来的 rubric（防篡改）
    const qaPairs = await getQAPairsBySubSceneId(subSceneId, locale)
    const serverRubric = buildRubric(qaPairs)
    const qaMap = new Map(qaPairs.map((qa) => [qa.id, qa]))
    const validIds = new Set(serverRubric.map((r) => r.id))
    const covered = new Set(coveredQaIds.filter((id) => validIds.has(id)))

    const goal = sceneGoal || subScene.name
    const recentHistory = conversationHistory.slice(-6)
    const historyText = recentHistory
      .map((m) => (m.role === 'ai' ? 'AI' : '学习者') + ': ' + m.text)
      .join('\n')

    // 量规只给"交际目的"，不给参考表达：一旦给出参考句，模型就会拿学生原话去对句子，
    // 判定从"是否达成交际目的"退化成"像不像参考答案"。
    const rubricText = serverRubric
      .map((item, i) => {
        const state = covered.has(item.id) ? 'covered' : 'not covered'
        const lines = [(i + 1) + '. [id=' + item.id + '] [' + state + '] Communicative goal: ' + item.goal]
        if (item.dialogueMode === 'user_responds' && item.aiPrompt) {
          lines.push('    The other speaker (AI) has just said / will say: ' + item.aiPrompt)
        } else {
          lines.push('   In this step the learner speaks first')
        }
        // 要素清单只用来提示"这个功能点必须说全哪些信息"，不是要学生照抄的句子。
        if (item.expectedExpressions.length > 0) {
          lines.push('   Information elements to convey (example wording from the scenario; the learner may use their own real information): ' + item.expectedExpressions.join(' / '))
        }
        return lines.join('\n')
      })
      .join('\n')

    const uncovered = serverRubric.filter((item) => !covered.has(item.id))
    const focusHint = uncovered.length > 0
      ? uncovered.map((i) => i.goal).join('; ')
      : 'All communicative goals have been covered'

    // 判定与生成拆成两次独立、并行的调用：
    // - 判定：低温、只做"覆盖 + 表达质量"，不负责接话，避免模型为了把对话推进下去而凑覆盖；
    // - 生成：只负责说好 AI 这一句台词，不碰评分细则，避免把评分逻辑带进对话。
    const judgeSystemText = [
      '这是一场英语口语角色对话：学习者扮演其中一方，你（AI）扮演对话的另一方。场景目标：' + goal + '。',
      // 只判「覆盖了哪些功能点」+「是否达成交际目的」。语法/用词/更地道说法不在这里判：
      // 那属于单句分析（/api/utterance-analysis，由 useTurnAnalysis 在气泡上给结论）。
      // 一处判断两处产出，界面就会出现「同一条发言两套点评」并且各自漂移。
      '你的唯一任务是：判断学习者本轮这句话覆盖了哪些功能点、是否达成本轮的交际目的。不要接话、不要写台词，也不要点评这句英文的语法或用词。',
      '判断覆盖时，只看"学习者本轮说出的这句话"是否说出了该功能点所需的信息；AI 自己说过的话不能当作学习者的覆盖依据。',
      '清单里的姓名、房型、时间、金额、航班号等具体值只是原对话的示例；学习者用自己的真实信息达成同样的交际目的，同样算覆盖。',
      '规则：',
      '1) 一句话可同时覆盖多个功能点；顺序不限、措辞不限；',
      '2) 纯应答/寒暄（ok / thank you / sure / got it / yes / no / sounds good 等）不覆盖任何功能点；',
      '3) 宁可少报不可多报：拿不准就不算覆盖；',
      '4) 判断覆盖要看"信息要素是否说全"：该功能点的每个关键要素（姓名/房型/时间/金额等，取值可不同）都要在学习者原话里出现，缺任何一个都不算覆盖；只说了一部分只能算部分达成，不要报。例如要素是[姓名+房型+晚数]，学生只说了"姓名和今晚"→不算覆盖；',
      '5) 每个判定为覆盖的功能点必须给出 evidence：从学习者本轮原话里原样摘录的英文连续片段（必须能在原话中逐字找到，并包含上述关键要素）；摘不出证据就说明没达成，不要报；',
      feedbackLanguageInstruction(locale),
      '6) evaluation.reason: explain concisely (about 20 words/characters or fewer) whether this turn achieved its communicative purpose, in the learner support language. Do not include English grammar/vocabulary coaching here;',
      '返回 JSON（下面只是结构示意，所有字段值都要按本轮真实内容填写，禁止照抄示例文字）：',
      '{"covered":[{"qaId":"功能点id","evidence":"学习者本轮原话中的英文连续片段"}],"evaluation":{"pass":true,"reason":"判断理由"}}',
      '只返回 JSON。',
    ].join('\n')

    const judgeUserText = [
      'Conversation history:\n' + (historyText || '(Just started)'),
      'Communicative goals:\n' + rubricText,
      'Still to cover: ' + focusHint,
      'Turn: ' + (turnCount + 1) + '/' + effectiveMaxTurns,
      'Learner said this turn: ' + userMessage,
    ].join('\n\n')

    const generateSystemText = [
      '你在一场英语口语角色扮演里扮演对话中 AI 这一方。场景：' + goal + '。',
      '你只能说 AI 这一方的话，绝不说出学习者该说的话，不评价、不解释、不暴露评分逻辑。',
      '只回一句到两句自然的英文，口语化，不超过 25 个词。',
      '只能使用对话历史里学习者真正提供过的信息，不要编造房型、天数、航班号、姓名等细节；需要这些信息就用问句向学习者索取。',
      '学习者刚提供过的信息不要重复索要；顺着他的话往下推进，必要时问下一个还没聊到的点。',
      '直接输出 AI 的下一句英文台词，不要 JSON、不要引号、不要任何解释或前后缀。',
    ].join('\n')

    const generateUserText = [
      'Conversation history:\n' + (historyText || '(Just started)'),
      'Learner said this turn: ' + userMessage,
      'Possible next goals (use only to decide what to ask next; do not recite the list): ' + focusHint,
    ].join('\n\n')

    const t0 = Date.now()

    // 判定一次性、生成流式，两者并行；生成的每个 token 实时推给客户端打字机，
    // 判定结果先算好，等生成流结束后一起发结构化 done 事件。
    // request.signal 经 createSSEResponse 透传：客户端断开时中止两路上游 LLM（P-06/P-18）。
    return createSSEResponse(async (write, signal) => {
      const judgePromise = callLLMForScene('question-evaluation', [
        { role: 'system' as const, content: judgeSystemText },
        { role: 'user' as const, content: judgeUserText },
      ], 0, 500, signal).then((r) => {
        console.log('[ai-dialogue] 判定耗时 ' + (Date.now() - t0) + 'ms')
        return r
      }).catch((err) => {
        if (!signal.aborted) console.warn('[ai-dialogue] 判定失败，按未评估处理:', err)
        return null
      })

      let generatedText = ''
      const generatePromise = callLLMStreamForScene('dialogue-generation', [
        { role: 'system' as const, content: generateSystemText },
        { role: 'user' as const, content: generateUserText },
      ], (chunk) => {
        generatedText += chunk
        write.sendText('delta', chunk)
      }, 0.7, 200, signal).then(() => {
        console.log('[ai-dialogue] 生成耗时 ' + (Date.now() - t0) + 'ms')
      }).catch((err) => {
        if (!signal.aborted) console.error('[ai-dialogue] 生成流失败:', err)
      })

      const [judgeResult] = await Promise.all([judgePromise, generatePromise])
      if (signal.aborted) return

      const parsed = extractJsonObject<{
        covered?: unknown
        evaluation?: unknown
      }>(judgeResult?.content ?? '', 'covered')

      // evaluation 只承载「是否达成交际目的」这一个结论（pass / reason）；
    // 语法与措辞由 /api/utterance-analysis 单独产出，两条链路互不代答。
    // 覆盖只在"证据能在学习者原话里逐字找到"时才成立：
    // 模型申报 → 服务端核对 → 才允许计入。纯应答句一律不计。
    const coverageResult = acceptCoverage({
      existingIds: covered,
      candidates: parsed?.covered,
      userMessage,
      validIds,
      turn: turnCount + 1,
    })
    if (coverageResult.rejected > 0) {
      console.warn('[ai-dialogue] 丢弃未通过核实的覆盖申报 ' + coverageResult.rejected + ' 条:', userMessage)
    }
    const newlyCovered = coverageResult.added.map((c) => c.qaId)
    const allCovered = coverageResult.allCoveredIds

    // 只有真的解析出 evaluation 对象才算"已评估"；空响应/解析失败要如实标记，
    // 绝不能让下游把缺省分数当成"评估为差"。
    const rawEvaluation = parsed?.evaluation
    const hasEvaluation = Boolean(parsed && rawEvaluation && typeof rawEvaluation === 'object')
    const evaluation = normalizeEvaluationResult(hasEvaluation ? rawEvaluation : null, {
      source: 'llm',
      evaluated: hasEvaluation,
      fallbackPass: newlyCovered.length > 0,
      raw: judgeResult?.content ?? '',
    })

    const goalAchieved = isGoalAchieved(allCovered, serverRubric)
    const exhausted = isTurnsExhausted(turnCount + 1, effectiveMaxTurns)
    const isComplete = goalAchieved || exhausted
    // achieved 优先于 exhausted；只有真的完成才给终结原因。
    const finishReason = goalAchieved ? 'achieved' as const : exhausted ? 'exhausted' as const : undefined

    const next = nextUncovered(allCovered, serverRubric)
    const cleanedGenerated = generatedText.trim().replace(/^["']|["']$/g, '')
    const aiMessage = cleanedGenerated
      ? cleanedGenerated
      : !hasEvaluation
        ? "Sorry, I didn't quite catch that. Could you say it again?"
        : goalAchieved
          ? 'Great job! You covered everything we planned. 🎉'
          : 'Good, keep going. Please tell me more.'

    const response: AIDialogueResponse = {
      coveredQaIds: allCovered,
      newCoverage: coverageResult.added,
      goalAchieved,
      exhausted,
      ...(isComplete ? { finishReason } : {}),
      nextFocus: next ? { id: next.id, hint: next.goal } : null,
      aiMessage,
      isComplete,
      evaluation,
    }
    write.send('done', response)
    }, { signal: request.signal })
  } catch (error) {
    console.error('[POST /api/sub-scenes/' + subSceneId + '/ai-dialogue] 处理失败:', error)
    const t = await getServerT(locale, 'server')
    return NextResponse.json({ error: t('api.common.internalError') }, { status: 500 })
  }
})
