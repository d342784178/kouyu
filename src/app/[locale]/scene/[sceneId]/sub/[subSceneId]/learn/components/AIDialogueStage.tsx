'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion } from 'framer-motion'
import { useTranslations } from 'next-intl'
import CoverageMenu from './CoverageMenu'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { useVoiceTurn } from '@/lib/chat/useVoiceTurn'
import { buildRubric, DEFAULT_MAX_TURNS } from '@/lib/scene-learning/dialogue'
import { useDialogueFlow } from '@/lib/chat/useDialogueFlow'
import {
  useGoalDialogueTurn,
  type GoalTurnBeginInfo,
  type GoalTurnSubmitOutcome,
} from '@/lib/chat/useGoalDialogueTurn'
import { coverageFlowPlugin, selectCoverage } from '@/lib/chat/flow/plugins/coverage'
import {
  GOAL_GUIDANCE_PLUGIN_ID,
  createGoalGuidancePlugin,
  selectGoalGuidance,
} from '@/lib/chat/flow/plugins/goal-guidance'
import { diagnoseFlowAlignment } from '@/lib/chat/flow/runtime'
import { diagnoseCoverageLedger } from '@/lib/chat/coverage-ledger'
import type { GoalFlowSlices, GoalTurnData } from '@/lib/chat/flow/goal-turn-data'
import type { MessageAnnotationPatch } from '@/lib/chat/flow/types'
import { hasUsableAnalysis, useTurnAnalysis, withAssistantText } from '@/lib/chat/useTurnAnalysis'
import { useMessageReplay } from '@/lib/chat/useMessageReplay'
import { useMessageActions } from '@/lib/chat/useMessageActions'
import { useUndoLastTurn } from '@/lib/chat/useUndoLastTurn'
import { useUndoToast } from '@/lib/chat/useUndoToast'
import {
  buildTurnIndex,
  resolveUndoAvailability,
  splitAtTurn,
  type InputPrefill,
  type UndoSnapshot,
} from '@/lib/chat/undo-turn'
import UndoLastTurnControl from '@/components/chat/UndoLastTurnControl'
import MessagePanels from '@/app/_shared/chat/MessagePanels'
import type { UiMessage } from '@/lib/chat/types'
import { ConversationStage, InputDock, MessageList } from '@/components/chat/stage'
import { ClickableText } from '@/components/vocab/ClickableText'
import type { QAPairResult, LearningOutcome, QAPairResultStatus } from '@/lib/scene-learning/outcome'
import type { QAPair, SceneHeaderInfo, UtteranceAnalysis } from '@/types'
import GoalGuidanceLiveRegion, {
  buildGoalGuidanceAnnouncement,
} from './GoalGuidanceLiveRegion'
import { goalGuidanceContributions } from './GoalGuidanceContribution'
import { StudyFlowHeader } from './StudyFlowBar'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import BottomToast from '@/components/ui/BottomToast'
import TurnDots from '@/components/ui/TurnDots'
import { useBackGuard } from '@/hooks/useBackGuard'
import { useHistoryBack } from '@/hooks/useHistoryBack'

/**
 * AI 对话阶段（L4 编排 + L3 装配）。
 *
 * 第一性原理：这一屏真正独有的只有三件事——功能点覆盖怎么记、轮次上限怎么收、
 * 完成报告怎么出。其余全是两条对话链路共用的机制，不应该在本文件里再实现一遍：
 *   · 读流 / 打字机 / 分段朗读 → useChatStreamTurn + goalDialogueTransport（协议差异只存在于适配器）
 *   · 滚动到底 → ChatSurface 内部的 useAutoScroll（滚动宿主只有消息区知道）
 *   · 单句分析 → useTurnAnalysis + /api/utterance-analysis（与自主练习同一份判定）
 *   · 重听 → useMessageReplay；翻译 / 💡 / 分析 / 录音播放 → useMessageActions（L0 store 承担时序）
 *   · 气泡与布局 → AiMessage / UserMessage / ChatSurface / InputDock / ConversationStage
 *
 * 这一版把「消息」收敛成 UiMessage 单一真源：改造前既有一份 useState 消息数组、
 * 又有一份 conversationHistoryRef 手工同步，两条流一旦有一条漏写，
 * 历史就与屏幕不一致——表现是模型像没听见上一句。
 */

interface AIDialogueStageProps {
  subSceneId: string
  sceneName: string
  /** 来源场景 id，收藏单词时存下（复习册按场景筛选用） */
  sceneId?: string
  qaPairs: QAPair[]
  /** 场景大纲同源页头信息（眉标 + 标题） */
  sceneHeader: SceneHeaderInfo
  onProceed: (outcome: LearningOutcome, dialogueHistory: { qaId: string; userText: string; passed: boolean }[], utteranceAnalyses: UtteranceAnalysis[], sceneGoal: string) => void
  /** 已废弃：页头不再展示场景序号；保留可选仅为兼容旧调用方 */
  subSceneIndex?: number
  totalSubScenes?: number
  /** 当前 AI 对话视图是否可见（对话 / 复盘视图互斥，只有活动视图装后退守卫） */
  active?: boolean
}

/** 对话结束总结卡：表现分 + 一次通过率 + 提示后通过率（P0-2） */
function DialogueSummary({ summaryText, coverage, onProceed, undoAvailability, undoTargetTurn, onUndo }: { summaryText: { performanceScore: number; onePassRate: number; promptedRate: number; failedRate: number }; coverage: string; onProceed: () => void; undoAvailability?: import('@/lib/chat/undo-turn').UndoAvailability; /** 摘要卡上只能撤最后一轮：这里没有「点哪条气泡」的信号。 */ undoTargetTurn?: number; onUndo?: (targetTurn?: number) => void }) {
  const t = useTranslations('learn.dialogue')
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mx-4 my-4 bg-[var(--card)] rounded-card shadow-card border border-gray-100 overflow-hidden">
      <div className="bg-gradient-to-r from-[var(--ember)] to-[var(--ember)] px-5 py-5 text-center">
        <p className="text-white/85 text-sm mb-1">{t('summary.title')}</p>
        <div className="text-5xl font-bold text-white mb-1">{summaryText.performanceScore}</div>
        <p className="text-white/70 text-xs">{t('summary.scoreOutOf', { max: 100 })}</p>
      </div>
      <div className="px-5 py-4 space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">{t('summary.onePass')}</span>
          <span className="font-semibold text-green-600">{summaryText.onePassRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">{t('summary.hinted')}</span>
          <span className="font-semibold text-amber-600">{summaryText.promptedRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">{t('summary.failed')}</span>
          <span className="font-semibold text-red-500">{summaryText.failedRate}%</span>
        </div>
        <p className="text-[11px] text-gray-400 text-center pt-1">{coverage}</p>
        <p className="text-[10px] leading-relaxed text-gray-400 text-center">{t('summary.pronunciationNote')}</p>
      </div>
      <div className="px-5 pb-4">
        <button type="button" onClick={onProceed} className="w-full py-3 rounded-card bg-[var(--ember)] text-white text-sm font-semibold shadow-md hover:bg-[var(--ember-ink)] transition-colors">
          {t('summary.details')}
        </button>
        {onUndo && undoAvailability && (
          <div className="mt-3 flex justify-center">
            <UndoLastTurnControl
              availability={undoAvailability}
              targetTurn={undoTargetTurn}
              removingTurns={1}
              onConfirm={onUndo}
              variant="summary"
            />
          </div>
        )}
      </div>
    </motion.div>
  )
}

export default function AIDialogueStage({ subSceneId, sceneName, sceneId, qaPairs, sceneHeader, onProceed, active = true }: AIDialogueStageProps) {
  const t = useTranslations('learn.dialogue')
  const tGuidance = useTranslations('learn.guidance')
  const sceneGoal = t('sceneGoal', { sceneName })
  const rubric = useMemo(() => buildRubric(qaPairs), [qaPairs])
  /**
   * 覆盖清单展示用目标：judging 的 rubric[].goal 永远是规范英文，不能直接拿来当界面文案。
   * 数据层把当前 locale 的目标放在 learningGoalText（zh 有覆盖用覆盖，无覆盖/canonical 回退）；
   * en 与缺失覆盖时它就是 canonical 英文目标，与 rubric[].goal 一致。
   */
  const goalLabels = useMemo(() => {
    const labels: Record<string, string> = {}
    for (const qa of qaPairs as Array<QAPair & { learningGoalText?: string }>) {
      const label = qa.learningGoalText || qa.learningGoal
      if (qa.id && typeof label === 'string' && label.trim()) labels[qa.id] = label.trim()
    }
    return labels
  }, [qaPairs])
  /**
   * 喂给意图分析的交际目标：用 rubric 里真实的学习者目标拼，而不是上面那句展示文案。
   *
   * sceneGoal 是页面标题语（「顺利完成「X」场景的交际任务」），不含任何具体目标信息；
   * 把它当 dialogueGoal 传下去，prompt 里「建议要符合…交际目的」这一条就退化成空话。
   * rubric[].goal 由 buildRubric 从 usageNote / 期望表达推出来（dialogue.ts:28-58），
   * 才是「这一轮要办成什么事」。取不到就不传，让 prompt 的身份兜底生效。
   */
  const intentDialogueGoal = useMemo(() => {
    const goals = Array.from(new Set(rubric.map((item) => item.goal).filter((g): g is string => !!g)))
    return goals.length > 0 ? goals.slice(0, 3).join(t('intentGoalSeparator')) : undefined
  }, [rubric, t])

  /**
   * 消息、轮次、覆盖账本与引导状态只有 flow 内核一份真源。
   * 覆盖插件（10）与引导插件（20）都只在已提交轮次 / 按轮截断事件上重算。
   */
  const rubricLengthRef = useRef(rubric.length)
  rubricLengthRef.current = rubric.length
  const flowPlugins = useMemo(
    () => [
      coverageFlowPlugin,
      createGoalGuidancePlugin({ total: () => rubricLengthRef.current }),
    ],
    [],
  )
  const flow = useDialogueFlow<GoalFlowSlices, GoalTurnData>(flowPlugins)
  const flowRef = useRef(flow)
  flowRef.current = flow
  const snapshot = flow.snapshot
  const messages = snapshot.messages
  const coverageLedger = selectCoverage(snapshot)
  const coverageDerived = coverageLedger.derived
  const coverage = coverageDerived
  const coverageHealthy = snapshot.health.coverage?.status === 'ok'
  const isComplete = coverage.isComplete
  /**
   * 协议轮次：只计 success 的账本记录数，发给服务端当 turnCount。
   *
   * **它不是界面坐标**。界面上的「第几轮」是「第几条 user 消息」（含失败/中止轮），
   * 见下面的 userTurnCount。两者只在「一轮都没失败」时相等——混用会让撤销从
   * 更早一轮开始删（失败轮把坐标顶偏），而确认层预览的却是最后一句。
   */
  const turnCount = coverageDerived.turnCount
  /**
   * 撤销成功 Toast：快照 + 5 秒寿命都收在 L1（useUndoToast）。
   * 它身上挂着会发请求的动作，所以不能像普通提示那样常驻——见 PRD §6.4。
   */
  const undoToast = useUndoToast()
  /** 撤销提示的快照：toast 的生命周期由 L1 管，展示文案由本页按当前 locale 生成。 */
  const [undoNotice, setUndoNotice] = useState<UndoSnapshot | null>(null)
  const [prefill, setPrefill] = useState<InputPrefill | undefined>()
  const prefillTokenRef = useRef(0)
  /**
   * 当前输入形态：'voice' = 按住说话，'text' = 键盘输入。
   *
   * 真源在这一页（与练习页同一口径：页面持有 inputMode，AudioInputBar 上报切换），
   * 因为撤销要不要回填原话取决于它——语音模式下把文本塞进一个没显示的输入框，
   * 用户既看不见，下次开口也会被识别结果覆盖。
   */
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice')
  const inputModeRef = useRef(inputMode)
  inputModeRef.current = inputMode
  /** 已点「查看详细反馈」：入口不再渲染，撤销必须拒绝。 */
  const reportLockedRef = useRef(false)
  const [isProcessing, setIsProcessing] = useState(false)

  /**
   * 语音轮次机制收在 useVoiceTurn（与自主练习同一份实现）。
   * 本页只声明差异：按消息 id 归档——识别回调先给音频、后给定稿文本，
   * 音频先挂 pending，定稿时 bindPending 钉到新建的那条消息 id 上。
   * 按文本归档会让同一句话重说两遍时两遍录音互相覆盖。
   */
  const {
    voice,
    isRecording,
    isRecognizing,
    interimTranscript,
    interimConfirmedChars,
    startRecording: startVoiceRecording,
    stopRecording: stopVoiceRecording,
    audioLevel,
  } = useVoiceTurn({
    lang: 'en-US',
    captureKey: 'pending',
    // 定稿文本交给同一个 handleUserSubmit（文字输入也走它），语义不外扩。
    onTurn: (text) => { handleUserSubmitRef.current(text) },
    onError: (error) => { console.log('[AIDialogueStage] 语音识别错误:', error) },
    // 发音评估统一走 analyzeCompletedTurn 的 getPronunciation：话音落地后再算，
    // 与识别共用一次采集，避免同一段音频被送两次。
    enablePronunciationAssessment: false,
  })

  const isProcessingRef = useRef(false)

  /** 朗读归属身份：流式朗读期间界面据此显示「这条在播」，与重听按钮共用同一个 id。 */
  const narrationOwnerRef = useRef<string>('opening')

  // 能力层：自动朗读 + 发音评估 + 分段播放（与自主练习共用同一实现）
  const { assess: _assess, speak, startStreaming, playSequence, stop: stopSpeech, playingId, loadingId } = useVoicePractice()

  const goBack = useHistoryBack()

  // 卸载时停掉朗读队列；在途 SSE 由 useChatStreamTurn 自己 abort（它持有 controller）。
  useEffect(() => () => { stopSpeech() }, [stopSpeech])
  // 切到复盘视图时本阶段只被隐藏、不卸载：朗读与开场白播报必须随 active=false 停下，
  // 不能等到卸载才清理。
  useEffect(() => {
    if (!active) stopSpeech()
  }, [active, stopSpeech])

  const patchMessage = useCallback(
    (id: string, patch: MessageAnnotationPatch) =>
      flowRef.current.patchMessage(id, patch),
    [],
  )

  /** 一轮异步驱动：transport 组装、流式草稿、done 规范化与提交都在 L1，这里只收结果。 */
  const turn = useGoalDialogueTurn({
    flow,
    subSceneId,
    sceneGoal,
    rubric,
    maxTurns: DEFAULT_MAX_TURNS,
    createNarration: useCallback(
      (onText, onSegments, ownerId) =>
        startStreaming(onText, {
          onSegments,
          owner: ownerId ?? narrationOwnerRef.current,
        }),
      [startStreaming],
    ),
    onBegin: useCallback(
      (info: GoalTurnBeginInfo) => {
        narrationOwnerRef.current = info.assistantMessageId
        voice.captured.bindPending(info.userMessageId)
      },
      [voice],
    ),
  })
  const activeTurn = snapshot.activeTurn
  const activeAssistantId = activeTurn?.assistantMessageId ?? null
  const generating = isProcessing || activeTurn !== null

  /** 发音评估的对齐目标：已覆盖功能点的参考表达；一个都没覆盖时用全部，避免无参考可比。 */
  const collectTargets = useCallback((coveredIds: string[]): string[] => {
    const targets: string[] = []
    for (const item of rubric) {
      if (coveredIds.includes(item.id)) targets.push(...item.referenceExpressions)
    }
    if (targets.length === 0) for (const item of rubric) targets.push(...item.referenceExpressions)
    return targets.slice(0, 12)
  }, [rubric])

  /**
   * 单句分析：机制在 useTurnAnalysis，这里只提供三件本页才知道的事——
   * 读哪份消息、结论写回哪里、以及这条发言的音频怎么取。
   */
  /**
   * UiMessage → 分析视图的唯一映射。
   *
   * 不做两处：自动分析与点击分析读的必须是同一份字段口径，
   * 否则「漏传 recordingUrl」这类缺陷只会在其中一条路径上出现。
   */
  const toAnalysisViews = useCallback((list: readonly UiMessage[]) =>
    list.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      pronunciationAssessment: m.pronunciationAssessment,
      recordingUrl: m.recordingUrl,
      utteranceAnalysis: m.utteranceAnalysis,
    })), [])

  const turnAnalysis = useTurnAnalysis({
    // 子场景链路没有角色字段，语境只有场景名；传 undefined 会让「更地道说法」
    // 退回通用口语口径，语域建议随之失准（与弹层调用处同一口径）。
    context: { sceneContext: sceneName },
    getMessages: () => toAnalysisViews(flowRef.current.getSnapshot().messages),
    patchMessage,
    getPronunciation: async (message) => {
      // 取用即删由 useVoiceTurn 保证：同一句只评估一次，重听不会再发一次请求。
      const latestCoverage = selectCoverage(flowRef.current.getSnapshot()).derived
      const result = await voice.assessOnce(message.id, {
        transcript: message.text,
        references: collectTargets([
          ...latestCoverage.once,
          ...latestCoverage.afterHint,
        ]),
      })
      if (!result) return null
      // 录音地址先落到消息上：文本分析失败时「听自己」也要能用。
      patchMessage(message.id, { recordingUrl: result.recordingUrl })
      return { pronunciation: result.pronunciation, recordingUrl: result.recordingUrl }
    },
  })

  /**
   * 消息动作控制器：翻译 / 💡 意图 / 句子分析 / 听录音的界面态与竞态守卫统一在这里。
   * 本页只声明差异：流式中的那条与开场白不给 💡；分析结论沿用 hasUsableAnalysis
   * 口径（evaluated === false 的空壳必须显示"可重试"）。
   */
  const actions = useMessageActions({
    messages,
    intentContext: { sceneContext: sceneName },
    intentGoal: intentDialogueGoal,
    intentEnabled: (message) =>
      !(activeTurn !== null && message.id === activeTurn.assistantMessageId) &&
      message.id !== openingIdRef.current,
    onRequestAnalysis: (id) => turnAnalysis.analyze(id),
    analysisUsable: hasUsableAnalysis,
  })

  /**
   * 跑一轮：组装请求 → 插占位 → 流式上屏 → 记账。
   *
   * history 由调用方在「收录这条发言之前」取下：当前这句已经由 userMessage 单独传给服务端，
   * 再放进历史等于把同一句话喂两遍。
   */
  /**
   * 一轮结束后触发单句分析。成功与降级（流失败）两条路径共用。
   *
   * 难点不在「什么时候分析」，而在「分析失败之后怎么办」：
   *   · analysis === null —— 请求/解析没拿到东西（网络、超时、异常），静默重试一次；
   *   · evaluated === false —— 模型已经返回但没给出判定，同一提示词再问大概率
   *     还是 false，只标记失败、把决定权交给用户（多问一次就是多付一次钱）。
   * 两种都必须在界面上体现为「分析失败，重试」，否则气泡停在 '?'，
   * 看起来像根本没自动分析。
   *
   * 降级轮也必须分析：用户这句话是否地道，与对方有没有接住无关；
   * 而且 fallback 台词本身就是「对方没听懂」这个语用事实的证据。
   *
   * 快照仍显式带上这条 AI 回复的最终文本：会话内核虽然同步提交，但「分析看哪段
   * aiResponse」是分析层的语义，不该依赖消息在何时被 patch 进去。显式覆盖后，
   * 无论调用顺序怎么变，证据都是这一段最终台词。
   *
   * 自动重试全局只保留一个（单个 retryTimerRef）：后一条失败会取消前一条的
   * 待执行重试。前一条仍显示「分析失败，重试」、可手动触发，所以不阻断。
   */
  const analyzeTurn = useCallback((messageId: string, outcome: Pick<GoalTurnSubmitOutcome, 'assistantMessageId' | 'assistantText'>) => {
    // assistant 文本按 outcome.assistantText 覆盖/追加，禁止回读消息数组猜——
    // 分析证据必须就是这一轮的最终台词。
    const snapshotWithAssistant = withAssistantText(
      toAnalysisViews(flowRef.current.getSnapshot().messages),
      outcome.assistantMessageId,
      outcome.assistantText,
    )
    void turnAnalysis
      .analyzeWithRetry(messageId, { retries: 1, delayMs: 1000, messages: snapshotWithAssistant })
      .then((analysis) => {
        if (turnAnalysis.isDead(messageId)) return
        if (hasUsableAnalysis(analysis)) {
          actions.clearAnalysisFailure(messageId)
          return
        }
        if (!flowRef.current.getSnapshot().messages.some((m) => m.id === messageId)) return
        actions.markAnalysisFailed(messageId)
      })
      .catch((err) => {
        console.error('[AIDialogueStage] 分析触发失败:', err)
        if (turnAnalysis.isDead(messageId)) return
        if (!flowRef.current.getSnapshot().messages.some((m) => m.id === messageId)) return
        actions.markAnalysisFailed(messageId)
      })
  }, [turnAnalysis, toAnalysisViews, actions.clearAnalysisFailure, actions.markAnalysisFailed])

  const submitTurn = turn.submit

  const handleUserSubmit = useCallback(async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isProcessingRef.current) return
    const currentFlow = flowRef.current
    const currentSnapshot = currentFlow.getSnapshot()
    if (currentSnapshot.activeTurn !== null) return
    if (currentSnapshot.health.coverage?.status !== 'ok') return
    if (selectCoverage(currentSnapshot).derived.isComplete) return

    // 正常提交意味着「刚撤销的那条路」已结束：提示作废，免得它跨轮次还挂着。
    undoToast.clear()
    setUndoNotice(null)

    // 同步单飞：双击第二次在 submit 之前返回；beginTurn 由内核同步追加 user + 空 AI 草稿。
    isProcessingRef.current = true
    setIsProcessing(true)
    try {
      const outcome = await submitTurn(trimmed)
      if (!outcome) return
      // 被中止（切页 / 新一轮抢占）：这一轮已有 aborted 账本记录，但不触发单句分析。
      if (outcome.status === 'aborted') return
      // 成功与失败都要分析：失败轮的兜底台词也要有单句反馈（M1）。
      analyzeTurn(outcome.userMessageId, outcome)
    } catch (err) {
      console.error('[AIDialogueStage] 提交失败:', err)
    } finally {
      isProcessingRef.current = false
      setIsProcessing(false)
    }
  }, [analyzeTurn, submitTurn, undoToast])
  /** 语音回调挂在 ref 上：hook 内部走 ref 调用，不必把 handler 放进依赖数组。 */
  const handleUserSubmitRef = useRef(handleUserSubmit)
  useEffect(() => { handleUserSubmitRef.current = handleUserSubmit }, [handleUserSubmit])

  /**
   * 每条用户轮次在数组中的序号（1 起）：撤销入口按轮次号定位，而不是按「是不是最后一条」。
   * 用 useMemo 一次性算好，避免在 renderMessage 里为了一个下标反复扫数组。
   */
  const turnIndexOfUserMessage = useMemo(() => buildTurnIndex(messages), [messages])
  /**
   * 界面轮次坐标：用户一共开过几次口（含失败/中止轮）。
   *
   * 撤销入口的 targetTurn、确认层的 removingTurns、完成摘要卡的落点全部用它，
   * 不能用 coverage.turnCount（那只数成功轮）。用错时最典型的症状是：
   * 「第 2 轮失败、第 3 轮成功」→ 摘要卡的撤销会从第 1 轮开始删，两轮一起没。
   */
  const userTurnCount = turnIndexOfUserMessage.size

  /**
   * 后退守卫：AI 对话的二级导航是「轮」。还没开过口时后退直接回练习页；
   * 已经有过轮次时先确认，避免误触丢掉本轮对话与复盘结果。
   *
   * `active` 由对话页按当前视图传入：落在复盘视图时本守卫停用，同页另有一个
   * 复盘守卫接管（共用同一条同 URL 哨兵），不要让两个监听同时拦截。
   */
  const backGuard = useBackGuard({
    active,
    armed: userTurnCount > 0,
    onLeave: stopSpeech,
    fallback: `/scene/${sceneId}/overview`,
  })

  /**
   * 轮次、消息与覆盖账本是否逐条对齐；不一致时 fail-closed。
   *
   * 全量对齐两层：diagnoseFlowAlignment 校验 messages ↔ turns，
   * diagnoseCoverageLedger 校验 coverage 插件切片 ↔ 用户消息。支持任意轮次撤销后，
   * 中间任何一轮都可能错位，只比末尾会让「中间少一条」看起来完全正常，然后点撤销静默无反应。
   */
  const ledgerInconsistent = useMemo(
    () => diagnoseFlowAlignment(snapshot) !== null ||
      diagnoseCoverageLedger(
        coverageLedger.records,
        snapshot.messages.filter((message) => message.role === 'user'),
      ) !== null,
    [snapshot, coverageLedger],
  )
  const undoStateRef = useRef({ undoing: false })

  const buildUndoAvailability = (undoing: boolean) =>
    resolveUndoAvailability({
      loading: false,
      hasUserTurn: messages.some((m) => m.role === 'user'),
      generating,
      recording: isRecording || isRecognizing,
      callActive: false,
      reportLocked: reportLockedRef.current,
      undoing,
      inconsistent: ledgerInconsistent || !coverageHealthy,
    })

  /**
   * 撤销适配器：先只读计算回填/清理所需的切分点，再由 flow 内核一次性原子截断
   * 消息、轮次与插件切片（校验不通过时内核拒绝且零副作用），最后逐项容错清理界面态。
   */
  const applyUndo = useCallback((target?: number): UndoSnapshot | null => {
    const currentFlow = flowRef.current
    const before = currentFlow.getSnapshot()
    const records = selectCoverage(before).records
    // 缺省 = 撤销最后一轮；显式值 = 回到第 target 轮开始（target 及之后全部消失）。
    const turnIndex = target ?? records.length
    // split 只用于「回填被撤销的原话」与清理逐条录音键；真正的原子截断由内核一次完成。
    const split = splitAtTurn(before.messages, turnIndex)
    if (!split) return null
    const result = currentFlow.undoFromTurn(turnIndex)
    if (!result) return null

    const removedIds = result.removedMessageIds
    try { turnAnalysis.invalidate(removedIds) } catch (err) { console.warn('[undo] invalidate 失败:', err) }
    try { actions.forget(removedIds) } catch (err) { console.warn('[undo] forget 失败:', err) }
    try { stopSpeech() } catch (err) { console.warn('[undo] stopSpeech 失败:', err) }
    try {
      voice.captured.discardPending()
      // 多轮撤销要逐轮丢：语音缓冲按 user 消息 id 归位，删几轮就清几个键。
      for (const message of split.removed) {
        if (message.role === 'user') voice.captured.discard(message.id)
      }
    } catch (err) { console.warn('[undo] discard 失败:', err) }

    // 真源已经原子改了（消息、轮次、插件切片同一次提交）；以下只清界面态。
    try {
      narrationOwnerRef.current = 'opening'
      isProcessingRef.current = false
    } catch (err) {
      console.warn('[undo] 清理界面态失败（真源已删除，快照照常返回）:', err)
    }

    const snapshot: UndoSnapshot = {
      turnIndex,
      removedTurnCount: result.removedTurnCount,
    }
    // 只有键盘输入模式才回填原话。
    //
    // 理由：语音模式下输入框替身是「按住说话」按钮，把文本塞进一个此刻不显示的
    // 输入框，用户看不到；等他一开口，识别结果又会把这段文本覆盖掉——回填不但没用，
    // 还会在 hasDraft 上留下一个假的「有草稿」信号（确认层因此提示「会被替换」）。
    // 要把那句话再说一遍，语音用户直接按住说即可。
    if (inputModeRef.current === 'text') {
      try {
        const token = (prefillTokenRef.current += 1)
        setPrefill({ token, text: split.turn.user.text, focus: false })
      } catch (err) {
        // 回填失败不影响撤销成立：用户仍可在输入框里手写，但不要谎报失败。
        console.warn('[undo] 回填输入框失败:', err)
      }
    }
    undoToast.showUndo(snapshot)
    setUndoNotice(snapshot)
    return snapshot
  }, [stopSpeech, actions.forget, turnAnalysis, undoToast, voice])

  const undo = useUndoLastTurn({
    readAvailability: () => buildUndoAvailability(undoStateRef.current.undoing),
    applyUndo,
  })
  undoStateRef.current.undoing = undo.undoing

  const handleUndoConfirm = useCallback((target?: number) => {
    undo.confirmUndo(target)
  }, [undo])

  /** 开场白只发一次：用 ref 记录「已经发过」，而不是比对文本——重试/StrictMode 下文本比对会漏。 */
  const openingSentRef = useRef(false)
  /** 开场白消息 id：💡 入口按 id 排除它——开场白不是对用户上一句的回应。 */
  const openingIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (rubric.length === 0) return
    const first = rubric[0]
    const timer = setTimeout(() => {
      if (openingSentRef.current) return
      openingSentRef.current = true
      // user_responds：AI 先说 triggerText（aiPrompt），学生回应。
      // user_asks：学生先开口，AI 只给一句引导学生开口的提示，绝不能替学生说出 triggerText。
      const openingText = first.aiPrompt || t('openingFallback', { prompt: first.scenarioHint || first.goal })
      // 开场白只是一条 assistant 消息，不占用户轮次；id 由内核生成并返回。
      const appended = flowRef.current.appendAssistantMessage({
        text: openingText,
        // 与改造前一致：没有 aiPrompt 的那句是「该你开口」的目标语，走 goal 语气。
        tone: first.aiPrompt ? 'default' : 'goal',
      })
      const id = appended.id
      // 记下开场白 id：renderMessage 据此不给 💡 入口。
      openingIdRef.current = id
      narrationOwnerRef.current = id
      // 开场白同样自动朗读；不写 audioUrls：重听走「文本现合成」分支即可，
      // 没必要为一个临时地址再造一份真源。
      void speak(openingText, id)
    }, 500)
    return () => clearTimeout(timer)
  }, [rubric, speak, t])

  /** 重听：播什么交给 useMessageReplay 判（分段优先、没有现成音频才现合成）。 */
  const { replay } = useMessageReplay({ playSequence, speak })

  const outcome: LearningOutcome = useMemo(() => {
    const results: QAPairResult[] = rubric.map((item) => {
      let status: QAPairResultStatus = 'failed'
      if (coverage.once.has(item.id)) status = 'fluent'
      else if (coverage.afterHint.has(item.id)) status = 'prompted'
      return { qaId: item.id, status }
    })
    return { results, mustSpeakCount: rubric.length }
  }, [rubric, coverage])

  const summaryText = useMemo(() => {
    const { results, mustSpeakCount } = outcome
    if (mustSpeakCount === 0) return { performanceScore: 100, onePassRate: 100, promptedRate: 0, failedRate: 0 }
    const pct = (n: number) => Math.min(100, Math.max(0, Math.round((n / mustSpeakCount) * 100)))
    const fluent = results.filter((r) => r.status === 'fluent').length
    const prompted = results.filter((r) => r.status === 'prompted').length
    const failed = results.filter((r) => r.status === 'failed').length
    const weighted = results.reduce((s, r) => s + (r.status === 'fluent' ? 1 : r.status === 'prompted' ? 0.6 : 0), 0)
    return { performanceScore: pct(weighted), onePassRate: pct(fluent), promptedRate: pct(prompted), failedRate: pct(failed) }
  }, [outcome])

  const handleProceed = useCallback(() => {
    // 进入复盘视图前先停掉朗读：对话面板常驻隐藏、不会卸载。
    stopSpeech()
    // 报告一旦提交就锁定撤销：入口立即消失，二次校验也会拒绝。
    reportLockedRef.current = true
    const dialogueHistory = outcome.results.map((r) => ({
      qaId: r.qaId,
      userText: coverageDerived.userTextByQa[r.qaId] || '',
      passed: r.status !== 'failed',
    }))
    // 报告只收「真实结论」：evaluated === false 的空壳只保留在消息上
    // （发音与录音仍可用），不能混进分析与报告口径。
    const analyses = flowRef.current.getSnapshot().messages
      .map((m) => m.utteranceAnalysis)
      .filter(hasUsableAnalysis)
    onProceed(outcome, dialogueHistory, analyses, sceneGoal)
  }, [outcome, onProceed, sceneGoal, stopSpeech])

  /** 展开中的弹层对象由控制器从消息/缓存派生：消息被撤销后自然为 null。 */
  const { activeAnalysis, activeIntent } = actions
  const coveredCount = coverage.once.size + coverage.afterHint.size
  const guidance = selectGoalGuidance(snapshot)
  const guidanceHealthy = snapshot.health[GOAL_GUIDANCE_PLUGIN_ID]?.status === 'ok'
  const guidanceAnnouncementData = guidanceHealthy ? buildGoalGuidanceAnnouncement(guidance) : null
  const guidanceAnnouncement = guidanceAnnouncementData
    ? tGuidance(guidanceAnnouncementData.key, guidanceAnnouncementData.values)
    : ''
  return (
    <ConversationStage
      className="flex-1 relative"
      headerSlot={
        <div className="relative">
          <StudyFlowHeader scene={sceneHeader} onBack={goBack} />
          {/* 目标清单触发器仍落在页头右栏空位，但不再改变 TopBar 的内容与高度 */}
          <div id="sub-scene-header-slot" className="absolute right-4 top-1/2 z-[3] -translate-y-1/2" />
        </div>
      }
      inputSlot={!isComplete && coverageHealthy ? (
        <InputDock
          // 回合点：原型 `.turn-dots` 在输入区上方，走到第几轮点亮第几条。
          // 轮次真源在 coverage 账本（turnCount 是已完成的回合），会话刚开始时 0，
          // 屏幕上应显示「第 1 轮」，所以 +1；总数用本子场景的问答对数量。
          leading={qaPairs.length > 0 ? <TurnDots current={turnCount + 1} total={qaPairs.length} /> : undefined}
          inputBarProps={{
            isRecording,
            isRecognizing,
            onStartRecording: startVoiceRecording,
            onStopRecording: stopVoiceRecording,
            onSendText: handleUserSubmit,
            isGeneratingResponse: generating,
            audioLevel,
            defaultMode: inputMode,
            onModeChange: setInputMode,
            prefill,
          }}
        />
      ) : undefined}
      overlaySlot={
        <MessagePanels
          analysis={actions.activeAnalysis}
          intent={actions.activeIntent}
          onCloseAnalysis={actions.closeAnalysis}
          onCloseIntent={actions.closeIntent}
          sceneGoal={sceneGoal}
          analysisContext={{ sceneContext: sceneName }}
          // 朗读走本页的 useVoicePractice（合成/互斥/播放都在 L1），
          // 面板只上抛「读这一句」；发送复用 handleUserSubmit 的全部闸门。
          intentVoice={{
            onSpeak: (text, key) => void speak(text, key),
            onStopSpeak: stopSpeech,
            speakingKey: playingId,
            loadingKey: loadingId,
          }}
          intentSend={{
            onSend: (text) => void handleUserSubmit(text),
            blockedReason: !coverageHealthy
              ? t('blocked.coverageUnavailable')
              : isComplete
                ? t('blocked.ended')
                : isProcessing
                  ? t('blocked.busy')
                  : null,
          }}
        />
      }
    >
      {undoToast.notice && undoNotice && (
        <BottomToast
          message={undoNotice.removedTurnCount > 1
            ? t('undo.multiple', { turn: undoNotice.turnIndex })
            : t('undo.single')}
          testId="undo-turn-toast"
        />
      )}
      {/* 触发器与浮层都渲染到页头右栏的空位里，不在这里占位。 */}
      <CoverageMenu
        rubric={rubric}
        goalLabels={goalLabels}
        coveredOnce={coverage.once}
        coveredAfterHint={coverage.afterHint}
        evidence={coverage.evidence}
        slotId="sub-scene-header-slot"
      />
      {!coverageHealthy && (
        <div
          role="alert"
          className="mx-4 mb-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800"
        >
          {t('coverageUnavailableAlert')}
        </div>
      )}
      <GoalGuidanceLiveRegion message={guidanceAnnouncement} />
      <BackGuardDialog
        open={backGuard.open}
        onCancel={backGuard.cancel}
        onConfirm={backGuard.confirm}
        title={t('back.title')}
        description={t('back.description')}
        cancelLabel={t('back.cancel')}
        confirmLabel={t('back.confirm')}
      />
      <MessageList
        className="px-5"
        messages={messages}
        actions={actions}
        isStreaming={generating}
        streaming={activeTurn !== null}
        streamingId={activeAssistantId}
        playingId={playingId}
        loadingId={loadingId}
        onReplay={(target) => void replay(target)}
        // 定稿消息可点词；正在上屏的那条不切词——正文每帧都在变，
        // 切一次就是一次全句重算加一次整句预取，白白打满接口。
        renderText={(message) =>
          message.id === activeAssistantId && activeTurn !== null
            ? null
            : (text) => <ClickableText text={text} sceneName={sceneName} sceneId={sceneId} />
        }
        interimTranscript={interimTranscript}
        interimConfirmedChars={interimConfirmedChars}
        isCapturing={isRecording || isRecognizing}
        emptyHint={t('emptyHint')}
        flowSnapshot={snapshot}
        flowContributions={goalGuidanceContributions}
        footerSlot={isComplete ? (
          <DialogueSummary
            summaryText={summaryText}
            coverage={t('coverage', { covered: coveredCount, total: rubric.length })}
            onProceed={handleProceed}
            undoAvailability={buildUndoAvailability(undo.undoing)}
            // 摘要卡没有「点了哪条气泡」这个信号，只能撤最后一轮——落点必须是
            // 界面轮次坐标 userTurnCount，不是成功轮数 turnCount。
            undoTargetTurn={userTurnCount}
            onUndo={handleUndoConfirm}
          />
        ) : undefined}
        // 撤销挂在**每一条**用户气泡上：它和「分析这句话 / 播放我的录音」同类，
        // 都进这条消息的动作行。点第 k 轮 = 回到第 k 轮重新说（第 k 轮及之后一起消失），
        // 因为更晚的 AI 回复是在「第 k 轮已经发生」的前提下生成的，留下就是断链历史。
        userActions={(message) => {
          if (isComplete) return undefined
          const turnIndex = turnIndexOfUserMessage.get(message.id)
          if (!turnIndex) return undefined
          return (
            <UndoLastTurnControl
              availability={buildUndoAvailability(undo.undoing)}
              targetTurn={turnIndex}
              removingTurns={userTurnCount - turnIndex + 1}
              onConfirm={handleUndoConfirm}
              variant="action"
            />
          )
        }}
      />
    </ConversationStage>
  )
}
