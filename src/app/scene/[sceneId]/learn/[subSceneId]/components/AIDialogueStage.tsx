'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import UtteranceAnalysisSheet from './UtteranceAnalysisSheet'
import CoverageMenu from './CoverageMenu'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { useVoiceTurn } from '@/lib/chat/useVoiceTurn'
import { buildRubric, DEFAULT_MAX_TURNS } from '@/lib/scene-learning/dialogue'
import { playAudioUrl } from '@/lib/scene-learning/speech-player'
import { goalDialogueTransport, type GoalDialogueDone } from '@/lib/chat/transports'
import { useChatStreamTurn } from '@/lib/chat/useChatStreamTurn'
import { hasUsableAnalysis, useTurnAnalysis, withAssistantText } from '@/lib/chat/useTurnAnalysis'
import { useMessageReplay } from '@/lib/chat/useMessageReplay'
import { useTranslation } from '@/lib/chat/useTranslation'
import { useReplyIntent } from '@/lib/chat/useReplyIntent'
import { buildReplyIntentRequest } from '@/lib/chat/reply-intent'
import { useCoverageLedger } from '@/lib/chat/useCoverageLedger'
import { useUndoLastTurn } from '@/lib/chat/useUndoLastTurn'
import { useUndoToast } from '@/lib/chat/useUndoToast'
import {
  buildTurnIndex,
  findTurnAt,
  resolveUndoAvailability,
  splitAtTurn,
  swapMessagesWithRollback,
  type InputPrefill,
  type TurnRunOutcome,
  type UndoSnapshot,
} from '@/lib/chat/undo-turn'
import type { CoverageMark } from '@/lib/chat/coverage-ledger'
import UndoLastTurnControl from '@/components/chat/UndoLastTurnControl'
import ReplyIntentSheet from '@/components/chat/ReplyIntentSheet'
import { newMessageId } from '@/lib/chat/message'
import type { TurnResult, UiMessage } from '@/lib/chat/types'
import { AiMessage, UserMessage, type AnalysisState } from '@/components/chat/message'
import { ChatSurface, ConversationStage, InputDock } from '@/components/chat/stage'
import type { QAPairResult, LearningOutcome, QAPairResultStatus } from '@/lib/scene-learning/outcome'
import type { QAPair, UtteranceAnalysis } from '@/types'

/**
 * AI 对话阶段（L4 编排 + L3 装配）。
 *
 * 第一性原理：这一屏真正独有的只有三件事——功能点覆盖怎么记、轮次上限怎么收、
 * 完成报告怎么出。其余全是两条对话链路共用的机制，不应该在本文件里再实现一遍：
 *   · 读流 / 打字机 / 分段朗读 → useChatStreamTurn + goalDialogueTransport（协议差异只存在于适配器）
 *   · 滚动到底 → ChatSurface 内部的 useAutoScroll（滚动宿主只有消息区知道）
 *   · 单句分析 → useTurnAnalysis + /api/utterance-analysis（与自主练习同一份判定）
 *   · 重听 / 翻译 / 录音播放 → useMessageReplay / useTranslation / speech-player
 *   · 气泡与布局 → AiMessage / UserMessage / ChatSurface / InputDock / ConversationStage
 *
 * 这一版把「消息」收敛成 UiMessage 单一真源：改造前既有一份 useState 消息数组、
 * 又有一份 conversationHistoryRef 手工同步，两条流一旦有一条漏写，
 * 历史就与屏幕不一致——表现是模型像没听见上一句。
 */

interface AIDialogueStageProps {
  subSceneId: string
  sceneName: string
  qaPairs: QAPair[]
  onProceed: (outcome: LearningOutcome, dialogueHistory: { qaId: string; userText: string; passed: boolean }[], utteranceAnalyses: UtteranceAnalysis[], sceneGoal: string) => void
}

/** 流失败时 AI 这一方的兜底台词：宁可承认没听清，也不假装听懂了继续推进。 */
const FALLBACK_LINE = 'Sorry, could you say that again?'


/** 对话结束总结卡：表现分 + 一次通过率 + 提示后通过率（P0-2） */
function DialogueSummary({ summaryText, coverage, onProceed, undoAvailability, undoTargetTurn, onUndo }: { summaryText: { performanceScore: number; onePassRate: number; promptedRate: number; failedRate: number }; coverage: string; onProceed: () => void; undoAvailability?: import('@/lib/chat/undo-turn').UndoAvailability; /** 摘要卡上只能撤最后一轮：这里没有「点哪条气泡」的信号。 */ undoTargetTurn?: number; onUndo?: (targetTurn?: number) => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mx-4 my-4 bg-white rounded-card shadow-card border border-gray-100 overflow-hidden">
      <div className="bg-gradient-to-r from-[#4F7CF0] to-[#7B9FF5] px-5 py-5 text-center">
        <p className="text-white/85 text-sm mb-1">对话完成！本次表现分</p>
        <div className="text-5xl font-bold text-white mb-1">{summaryText.performanceScore}</div>
        <p className="text-white/70 text-xs">/ 100</p>
      </div>
      <div className="px-4 py-4 space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">🎯 一次通过率</span>
          <span className="font-semibold text-green-600">{summaryText.onePassRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">💡 提示后通过</span>
          <span className="font-semibold text-amber-600">{summaryText.promptedRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">🔁 未通过</span>
          <span className="font-semibold text-red-500">{summaryText.failedRate}%</span>
        </div>
        <p className="text-[11px] text-gray-400 text-center pt-1">{coverage}</p>
        <p className="text-[10px] text-gray-400 text-center">发音质量在「单句分析」里逐句查看</p>
      </div>
      <div className="px-4 pb-4">
        <button type="button" onClick={onProceed} className="w-full py-3 rounded-card bg-[#4F7CF0] text-white text-sm font-semibold shadow-md hover:bg-[#3D6ADE] transition-colors">
          查看详细反馈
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

export default function AIDialogueStage({ subSceneId, sceneName, qaPairs, onProceed }: AIDialogueStageProps) {
  const sceneGoal = '顺利完成「' + sceneName + '」场景的交际任务'
  const rubric = useMemo(() => buildRubric(qaPairs), [qaPairs])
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
    return goals.length > 0 ? goals.slice(0, 3).join('；') : undefined
  }, [rubric])

  /** 消息唯一真源。对话历史、渲染、分析、报告全部从它派生。 */
  const [messages, setMessages] = useState<UiMessage[]>([])
  /**
   * 覆盖账本是唯一真源：coverage/turnCount/isComplete 全部从记录重放，
   * 页面不再保留 coverageRef / wasHintedRef / userTextByQaRef 四份缓存。
   */
  const ledger = useCoverageLedger()
  const coverageDerived = ledger.derived
  const coverage = coverageDerived
  const isComplete = coverageDerived.isComplete
  /**
   * 协议轮次：只计 success 的账本记录数，发给服务端当 turnCount。
   *
   * **它不是界面坐标**。界面上的「第几轮」是「第几条 user 消息」（含失败/中止轮），
   * 见下面的 userTurnCount。两者只在「一轮都没失败」时相等——混用会让撤销从
   * 更早一轮开始删（失败轮把坐标顶偏），而确认层预览的却是最后一句。
   */
  const turnCount = coverageDerived.turnCount
  const [activeAnalysisId, setActiveAnalysisId] = useState<string | null>(null)
  /**
   * 撤销成功 Toast：快照 + 5 秒寿命都收在 L1（useUndoToast）。
   * 它身上挂着会发请求的动作，所以不能像普通提示那样常驻——见 PRD §6.4。
   */
  const undoToast = useUndoToast()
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
  /**
   * 这次点击没拿到结论的消息 id。
   *
   * 只记失败、不记「请求中」：请求在途由消息自己的 isAnalyzing 表达（useTurnAnalysis 写回），
   * 视图再存一份就会有两个真源，表现是按钮永远转圈或请求结束后还挡着不让点。
   * 而「点了没结果」是一次性事件，L1 刻意不写回缓存，只能由离用户最近的这一层记住。
   */
  const [failedAnalysisIds, setFailedAnalysisIds] = useState<Record<string, true>>({})
  /** 正在播放录音的用户消息 id：由播放器回调驱动，不额外维护。 */
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null)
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

  /** 消息的读缓存：分析层每次调用都读最新快照，不用渲染时的闭包旧数组。 */
  const messagesRef = useRef<UiMessage[]>([])
  useEffect(() => { messagesRef.current = messages }, [messages])

  const isProcessingRef = useRef(false)

  /** 本轮流式现场：请求体与 done 解释器每轮才存在，Hook 侧只放稳定委托者。 */
  const turnRef = useRef<ReturnType<typeof goalDialogueTransport> | null>(null)
  const doneRef = useRef<GoalDialogueDone | null>(null)
  /** 本轮正在上屏的 assistant 消息 id（打字机与分段音频都写它）。 */
  const streamTargetRef = useRef<string | null>(null)
  /** 朗读归属身份：流式朗读期间界面据此显示「这条在播」，与重听按钮共用同一个 id。 */
  const narrationOwnerRef = useRef<string>('opening')

  // 能力层：自动朗读 + 发音评估 + 分段播放（与自主练习共用同一实现）
  const { assess: _assess, speak, startStreaming, playSequence, stop: stopSpeech, playingId, loadingId } = useVoicePractice()
  const translation = useTranslation()
  /**
   * 意图分析（💡）：与翻译同层——按 id 缓存、点一次拿结论、失败可重试。
   * 失败态唯一真源在 store（isFailed），页面不自建第二份。
   */
  const intent = useReplyIntent()
  /** 当前展开的意图分析面板对应的消息 id；null = 关着（与 activeAnalysisId 同型）。 */
  const [activeIntentId, setActiveIntentId] = useState<string | null>(null)
  /**
   * 「最后一次点击」序号：面板显示哪一条由点击顺序决定，不由响应到达顺序决定。
   * 点 A（在途）→ 点 B（有缓存，立刻开 B）→ A 回来时若无守卫会把 B 顶掉。
   */
  const intentSeqRef = useRef(0)

  // 卸载时停掉朗读队列；在途 SSE 由 useChatStreamTurn 自己 abort（它持有 controller）。
  useEffect(() => () => { stopSpeech() }, [stopSpeech])

  const patchMessage = useCallback((id: string, patch: Partial<UiMessage>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))
  }, [])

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
  const toAnalysisViews = useCallback((list: UiMessage[]) =>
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
    getMessages: () => toAnalysisViews(messagesRef.current),
    patchMessage,
    getPronunciation: async (message) => {
      // 取用即删由 useVoiceTurn 保证：同一句只评估一次，重听不会再发一次请求。
      const result = await voice.assessOnce(message.id, {
        transcript: message.text,
        references: collectTargets([
          ...ledger.reader.derived.once,
          ...ledger.reader.derived.afterHint,
        ]),
      })
      if (!result) return null
      // 录音地址先落到消息上：文本分析失败时「听自己」也要能用。
      patchMessage(message.id, { recordingUrl: result.recordingUrl })
      return { pronunciation: result.pronunciation, recordingUrl: result.recordingUrl }
    },
  })

  /**
   * 一轮流式对话。
   *
   * 朗读流水线交给 Hook 创建，是为了真正接住分段音频：分段只在合成侧产生，
   * 事后去收集会按合成完成顺序排列（并发 3），重听时语序就乱了。
   */
  const streamTurn = useChatStreamTurn<GoalDialogueDone>({
    request: (signal) => {
      const transport = turnRef.current
      if (!transport) return Promise.reject(new Error('本轮请求已失效'))
      return transport.request(signal)
    },
    createNarration: (onText, onSegments) =>
      startStreaming(onText, { onSegments, owner: narrationOwnerRef.current }),
    onText: (fullText) => {
      const id = streamTargetRef.current
      if (id) patchMessage(id, { text: fullText })
    },
    onSegments: (urls) => {
      const id = streamTargetRef.current
      if (id) patchMessage(id, { audioUrls: [...urls] })
    },
    parseDone: (data) => {
      // 覆盖依据（newCoverage）不在 TurnResult 里：它是本页的业务判定输入，
      // 由这里收住原始 done，再把协议字段交给适配器搬运。
      doneRef.current = data
      const transport = turnRef.current
      if (!transport) throw new Error('本轮请求已失效')
      return transport.parseDone(data)
    },
  })

  const generating = isProcessing || streamTurn.isStreaming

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
   * 快照必须显式带上这条 AI 回复的最终文本：patchMessage 只写 React state，
   * messagesRef 要等下一次 effect 才更新。紧接 patch 分析时读 ref，aiResponse
   * 会是空占位或上一段残留——那正是「对方接没接住」的唯一证据。
   *
   * 自动重试全局只保留一个（单个 retryTimerRef）：后一条失败会取消前一条的
   * 待执行重试。前一条仍显示「分析失败，重试」、可手动触发，所以不阻断。
   */
  const analyzeTurn = useCallback((messageId: string, outcome: TurnRunOutcome) => {
    // 同 tick 快照：runTurn 刚返回，messagesRef 尚未反映 patch。
    // assistant 文本按 outcome.assistantText 覆盖/追加，禁止回读 ref 猜。
    const snapshot = withAssistantText(
      toAnalysisViews(messagesRef.current),
      outcome.assistantMessageId,
      outcome.assistantText,
    )
    void turnAnalysis
      .analyzeWithRetry(messageId, { retries: 1, delayMs: 1000, messages: snapshot })
      .then((analysis) => {
        if (turnAnalysis.isDead(messageId)) return
        if (hasUsableAnalysis(analysis)) {
          setFailedAnalysisIds((prev) => {
            if (!prev[messageId]) return prev
            const next = { ...prev }
            delete next[messageId]
            return next
          })
          return
        }
        if (!messagesRef.current.some((m) => m.id === messageId)) return
        setFailedAnalysisIds((prev) => ({ ...prev, [messageId]: true }))
      })
      .catch((err) => {
        console.error('[AIDialogueStage] 分析触发失败:', err)
        if (turnAnalysis.isDead(messageId)) return
        if (!messagesRef.current.some((m) => m.id === messageId)) return
        setFailedAnalysisIds((prev) => ({ ...prev, [messageId]: true }))
      })
  }, [turnAnalysis, toAnalysisViews])

  const runTurn = useCallback(async (
    userMessage: UiMessage,
    history: Array<{ role: 'assistant' | 'user'; text: string }>,
  ): Promise<TurnRunOutcome> => {
    // 同步读账本，不用渲染闭包里的旧派生值。
    const before = ledger.reader.derived
    turnRef.current = goalDialogueTransport({
      subSceneId,
      userMessage: userMessage.text,
      history,
      sceneGoal,
      rubric,
      coveredQaIds: Array.from(new Set([...before.once, ...before.afterHint])),
      turnCount: before.turnCount,
      maxTurns: DEFAULT_MAX_TURNS,
    })
    doneRef.current = null

    const aiId = newMessageId()
    narrationOwnerRef.current = aiId
    streamTargetRef.current = aiId
    // 打字机容器：先插一条空 AI 消息，delta 逐字填。空文本时 L2 不画气泡，
    // 由消息区的打字指示表达「正在写」——两者同时出现就是屏幕上两个对话框。
    setMessages((prev) => [...prev, { id: aiId, role: 'assistant', text: '', streaming: true }])

    let result: TurnResult | null = null
    try {
      result = await streamTurn.run()
    } catch (err) {
      console.error('[AIDialogueStage] 本轮失败:', err)
      // 修正这条占位，而不是再插一条：历史里留一条空 AI 台词会污染下一轮上下文。
      patchMessage(aiId, { text: FALLBACK_LINE, tone: 'hint', streaming: false })
      return {
        status: 'failed',
        userMessageId: userMessage.id,
        assistantMessageId: aiId,
        assistantText: FALLBACK_LINE,
        coverageDraft: {
          outcome: 'failed',
          userMessageId: userMessage.id,
          assistantMessageId: aiId,
          wasHintedAfter: true,
          failure: 'transport',
        },
      }
    }
    // 被中止（切页 / 新一轮抢占）：这一轮没有结论，不分析，但账本仍要记录。
    if (!result) {
      return {
        status: 'aborted',
        userMessageId: userMessage.id,
        assistantMessageId: aiId,
        assistantText: '',
        coverageDraft: {
          outcome: 'aborted',
          userMessageId: userMessage.id,
          assistantMessageId: aiId,
          wasHintedAfter: before.wasHinted,
          failure: 'aborted',
        },
      }
    }

    patchMessage(aiId, { text: result.text, streaming: false })

    // 断言而不是直接读：同一个函数里上面刚把 current 赋成 null，TypeScript 会沿着赋值
    // 把 current 收窄成 null。这里表达的是「流已经拿到 done，值由 parseDone 写入」。
    const done = doneRef.current as GoalDialogueDone | null
    // 覆盖清单以服务端核验过的为准：它已经逐字核对过证据，本地不再二次判定。
    const coveredIds = done?.coveredQaIds ?? result.coverage ?? []
    const newlyCovered = coveredIds.filter(
      (id) => !before.once.has(id) && !before.afterHint.has(id),
    )
    const marks: Record<string, CoverageMark> = {}
    const evidence: Record<string, { evidence: string; turn: number }> = {}
    const userTextByQa: Record<string, string> = {}
    for (const id of newlyCovered) {
      marks[id] = before.wasHinted ? 'prompted' : 'fluent'
      userTextByQa[id] = userMessage.text
    }
    for (const c of done?.newCoverage ?? []) {
      evidence[c.qaId] = { evidence: c.evidence, turn: c.turn }
    }

    return {
      status: 'ok',
      userMessageId: userMessage.id,
      assistantMessageId: aiId,
      result,
      assistantText: result.text,
      coverageDraft: {
        outcome: 'success',
        userMessageId: userMessage.id,
        assistantMessageId: aiId,
        coveredQaIds: newlyCovered,
        marks,
        evidence,
        userTextByQa,
        completeAfter: result.complete,
        // 这一轮有进展就清掉提示态，否则保留。
        wasHintedAfter: !(newlyCovered.length > 0 || result.evaluation?.passed === true),
      },
    }
  }, [subSceneId, sceneGoal, rubric, ledger, patchMessage, streamTurn])

  const handleUserSubmit = useCallback(async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isProcessingRef.current) return
    if (isComplete) return

    // 正常提交意味着「刚撤销的那条路」已结束：提示作废，免得它跨轮次还挂着。
    undoToast.clear()
    // 历史直接沿用消息自己的 role：界面只有一套角色词汇，
    // 转成协议要的 'ai' 是适配器的职责（见 goalDialogueTransport）。
    const history = messagesRef.current.map((m) => ({
      role: m.role,
      text: m.text,
    }))
    const userMessage: UiMessage = {
      id: newMessageId(),
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    }
    // 音频归属：识别回调先给音频、后给定稿文本，这里把它钉到即将创建的消息 id 上。
    // 没有采集到（文字输入）时 bindPending 直接返回 null，不影响对话。
    voice.captured.bindPending(userMessage.id)
    setMessages((prev) => [...prev, userMessage])

    // 同步单飞：双击第二次在 append 之前返回。
    isProcessingRef.current = true
    setIsProcessing(true)
    try {
      const outcome = await runTurn(userMessage, history)
      if (outcome.coverageDraft) {
        if (outcome.status === 'aborted') {
          if (messagesRef.current.some((m) => m.id === userMessage.id)) {
            ledger.commitTurn(outcome.coverageDraft)
          }
        } else {
          ledger.commitTurn(outcome.coverageDraft)
        }
      }
      // 成功与失败都要分析：失败轮的兜底台词也要有单句反馈（M1）。
      analyzeTurn(userMessage.id, outcome)
    } catch (err) {
      console.error('[AIDialogueStage] 提交失败:', err)
    } finally {
      isProcessingRef.current = false
      setIsProcessing(false)
    }
  }, [analyzeTurn, isComplete, ledger, runTurn, undoToast])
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
   * 账本与消息是否逐条对齐；不一致时 fail-closed。
   *
   * 用全量对齐（diagnoseCoverageLedger）而不是「只比最后一条」：支持任意轮次撤销后，
   * 中间任何一轮都可能错位，只比末尾会让「中间少一条」看起来完全正常，然后点撤销静默无反应。
   */
  const ledgerInconsistent = useMemo(
    () => ledger.alignmentError(messages.filter((m) => m.role === 'user')) !== null,
    // 依赖 records 数组本身（只在 publish 时换引用）而不是 ledger 对象：
    // useCoverageLedger 每次渲染都返回新字面量，依赖整个对象等于每帧重算一遍全量对齐。
    [ledger.records, ledger.alignmentError, messages],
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
      inconsistent: ledgerInconsistent,
    })

  /**
   * 撤销适配器：三阶段——prepare（只读校验）→ commit（先弹账本再删真源，
   * 失败双向恢复）→ cleanup（每步独立容错）。prepare 不通过时零副作用。
   */
  const applyUndo = useCallback((target?: number): UndoSnapshot | null => {
    const records = ledger.reader.records
    // 缺省 = 撤销最后一轮；显式值 = 回到第 target 轮开始（target 及之后全部消失）。
    const turnIndex = target ?? records.length
    // 只有 splitAtTurn 一条路径：target 缺省时 turnIndex 就是末轮（records.length
    // 与「第几条 user 消息」在这里同源，账本与消息逐条对齐由 alignmentError 兜底）。
    // 留两条分支只会让「末轮」与「任意轮」两套语义慢慢分叉。
    const split = splitAtTurn(messagesRef.current, turnIndex)
    if (!split) return null
    const targetRecord = records[turnIndex - 1]
    if (!targetRecord || targetRecord.userMessageId !== split.turn.user.id) return null

    const originalMessages = messagesRef.current
    // 多轮截断一次性拿走所有记录：回滚只有「整体放回」这一种形态，
    // 因为中间态（只恢复一部分）在任何调用方眼里都是「账本比消息多几条」。
    const removedRecords = ledger.truncateTo(turnIndex)
    if (!removedRecords || removedRecords.length === 0) return null

    // 消息回写与账本恢复必须同源：任一段抛错都要把账本放回去，否则屏幕是旧轮次、
    // 账本是已删轮次，下一轮请求的覆盖证据就会比消息多几条（方案 13.2 C4）。
    // 原子性本身在 L0（swapMessagesWithRollback），这里只提供写入口与两段日志。
    const applied = swapMessagesWithRollback(
      split.remaining,
      originalMessages,
      (next) => {
        messagesRef.current = next as UiMessage[]
        setMessages(next as UiMessage[])
      },
      () => ledger.restoreTruncated(removedRecords),
      (stage, err) => {
        console.error(
          stage === 'apply'
            ? '[AIDialogueStage] 撤销删除消息失败:'
            : '[AIDialogueStage] 撤销回滚消息失败（已恢复账本）:',
          err,
        )
      },
    )
    if (!applied) return null

    const removedIds = split.removed.map((m) => m.id)
    try { turnAnalysis.invalidate(removedIds) } catch (err) { console.warn('[undo] invalidate 失败:', err) }
    try { translation.forget(removedIds) } catch (err) { console.warn('[undo] forget 失败:', err) }
    try { intent.forget(removedIds) } catch (err) { console.warn('[undo] intent forget 失败:', err) }
    try { stopSpeech() } catch (err) { console.warn('[undo] stopSpeech 失败:', err) }
    try {
      voice.captured.discardPending()
      // 多轮撤销要逐轮丢：语音缓冲按 user 消息 id 归位，删几轮就清几个键。
      for (const message of split.removed) {
        if (message.role === 'user') voice.captured.discard(message.id)
      }
    } catch (err) { console.warn('[undo] discard 失败:', err) }

    // 从这里开始真源已经改了（消息与账本都少一轮）。界面态清理即使抛错也不能
    // 中断后续——一旦跳过 return，confirmUndo 会拿到 null 当作「没撤销」，
    // 而实际已经删掉了一轮。所以整段包一层，失败只记日志。
    try {
      turnRef.current = null
      doneRef.current = null
      streamTargetRef.current = null
      narrationOwnerRef.current = 'opening'
      isProcessingRef.current = false

      setFailedAnalysisIds((prev) => {
        const next = { ...prev }
        let changed = false
        for (const id of removedIds) {
          if (next[id]) {
            delete next[id]
            changed = true
          }
        }
        return changed ? next : prev
      })
      setActiveAnalysisId(null)
      setActiveIntentId(null)
      setPlayingRecordingId(null)
    } catch (err) {
      console.warn('[undo] 清理界面态失败（真源已删除，快照照常返回）:', err)
    }

      const snapshot: UndoSnapshot = {
      turnIndex,
      removedTurnCount: split.removed.filter((m) => m.role === 'user').length,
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
    return snapshot
  }, [ledger, stopSpeech, translation, intent, turnAnalysis, undoToast, voice])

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
      const openingText = first.aiPrompt || ('轮到你先开口啦：' + (first.scenarioHint || first.goal))
      const id = newMessageId()
      // 记下开场白 id：renderMessage 据此不给 💡 入口。
      openingIdRef.current = id
      setMessages((prev) => [...prev, {
        id,
        role: 'assistant',
        text: openingText,
        // 与改造前一致：没有 aiPrompt 的那句是「该你开口」的目标语，走 goal 语气。
        tone: first.aiPrompt ? 'default' : 'goal',
      }])
      narrationOwnerRef.current = id
      // 开场白同样自动朗读；不写 audioUrls：重听走「文本现合成」分支即可，
      // 没必要为一个临时地址再造一份真源。
      void speak(openingText, id)
    }, 500)
    return () => clearTimeout(timer)
  }, [rubric, speak])

  /** 分析按钮的四种已算好的状态；有结论必须压过「失败过」，否则点成功了仍显示重试。 */
  const analysisStateOf = (message: UiMessage): AnalysisState => {
    if (message.isAnalyzing) return 'requesting'
    if (hasUsableAnalysis(message.utteranceAnalysis)) return 'ready'
    // 走到这里只剩两种事实：evaluated === false 的空壳，或请求失败。
    // 两者都必须是 failed——旧实现只看「有没有对象」，store 里的空壳会让
    // 气泡永远停在 '?'，用户看到的仍是「没自动分析」。
    if (message.utteranceAnalysis || failedAnalysisIds[message.id]) return 'failed'
    return 'idle'
  }

  /** 点分析：有结论直接开弹层（不再请求，避免重复计费）；没有才请求一次。 */
  const handleOpenAnalysis = async (message: UiMessage) => {
    // 判据只留一处（hasUsableAnalysis，与 decideAnalysis 同源）：
    // 有真实结论才直接打开；evaluated === false 的句子必须重新请求。
    if (hasUsableAnalysis(message.utteranceAnalysis)) {
      setActiveAnalysisId(message.id)
      return
    }
    const analysis = await turnAnalysis.analyze(message.id)
    if (hasUsableAnalysis(analysis)) {
      setActiveAnalysisId(message.id)
      setFailedAnalysisIds((prev) => {
        if (!prev[message.id]) return prev
        const next = { ...prev }
        delete next[message.id]
        return next
      })
      return
    }
    setFailedAnalysisIds((prev) => ({ ...prev, [message.id]: true }))
  }

  /** 💡 意图分析四值态：真源全在 store（isLoading/isFailed/get），页面不自建失败集合。 */
  const intentStateOf = (message: UiMessage): AnalysisState => {
    if (intent.isLoading(message.id)) return 'requesting'
    if (intent.get(message.id)) return 'ready'
    if (intent.isFailed(message.id)) return 'failed'
    return 'idle'
  }

  /**
   * 点「分析」：有结论直接开面板（同 handleOpenAnalysis 口径，不重复请求）；
   * 没有才请求一次。上下文只有场景名与交际目标——该页没有角色字段
   * （turnAnalysis 同口径，:246 注释），留空由 prompt 兜底到通用口语口径。
   */
  const handleAnalyzeIntent = async (message: UiMessage) => {
    // 每次点击先占号：之后的 setActiveIntentId 只在号仍是最新时才执行。
    const seq = (intentSeqRef.current += 1)
    if (intent.get(message.id)) {
      setActiveIntentId(message.id)
      return
    }
    const request = buildReplyIntentRequest({
      messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.text })),
      targetId: message.id,
      context: { sceneContext: sceneName, dialogueGoal: intentDialogueGoal },
    })
    // null = 接线错误（目标不在会话里 / 不是 assistant），不是用户可重试的失败：不请求也不置失败。
    if (!request) return
    const result = await intent.analyze(message.id, request)
    // 三道晚到守卫，缺一不可：
    //   ① 没拿到结论（失败 / store 侧 fail-closed）；
    //   ② 消息已被撤销 → 面板没有对象可指（与 AI 页 ActiveChatView.tsx:245 同一道）；
    //   ③ 期间用户又点了别的 → 这一条已经不是他要看的那条。
    // ② 现在由 store 的 fail-closed 兜着，但两页同构件出现「一道有一道没有」，
    // 下次谁把 fail-closed 改松就会在这一页先炸。
    if (!result) return
    if (!messagesRef.current.some((m) => m.id === message.id)) return
    if (seq !== intentSeqRef.current) return
    setActiveIntentId(message.id)
  }

  /** 重听：播什么交给 useMessageReplay 判（分段优先、没有现成音频才现合成）。 */
  const { replay } = useMessageReplay({ playSequence, speak })

  /** 听自己的录音：owner 用消息 id，播放器因此能把「同一条再点一次」判成暂停。 */
  const handlePlayRecording = (message: UiMessage) => {
    const url = message.recordingUrl ?? message.utteranceAnalysis?.recordingUrl
    if (!url) return
    playAudioUrl(url, { owner: message.id, onStateChange: setPlayingRecordingId })
  }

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
    // 报告一旦提交就锁定撤销：入口立即消失，二次校验也会拒绝。
    reportLockedRef.current = true
    const dialogueHistory = outcome.results.map((r) => ({
      qaId: r.qaId,
      userText: coverageDerived.userTextByQa[r.qaId] || '',
      passed: r.status !== 'failed',
    }))
    // 报告只收「真实结论」：evaluated === false 的空壳只保留在消息上
    // （发音与录音仍可用），不能混进分析与报告口径。
    const analyses = messagesRef.current
      .map((m) => m.utteranceAnalysis)
      .filter(hasUsableAnalysis)
    onProceed(outcome, dialogueHistory, analyses, sceneGoal)
  }, [outcome, onProceed, sceneGoal])

  const activeTarget = activeAnalysisId
    ? messages.find((m) => m.id === activeAnalysisId)
    : undefined
  const activeAnalysis = hasUsableAnalysis(activeTarget?.utteranceAnalysis)
    ? activeTarget.utteranceAnalysis
    : null
  /** 展开中的意图分析结论；消息被撤销后 forget 删缓存 → get null → 面板自动合上。 */
  const activeIntent = activeIntentId ? intent.get(activeIntentId) : null
  const coveredCount = coverage.once.size + coverage.afterHint.size

  return (
    <ConversationStage
      className="flex-1 bg-[#F9FAFB] relative"
      // 目标清单不再占消息区上方的一行：它 portal 进页头右栏的空位。
      // 页头是四个阶段共用的框架，账本属于第三阶段——用 portal 让两边互不知情，
      // 好过为了画一个触发器把业务状态提升到页面层。
      inputSlot={!isComplete ? (
        <InputDock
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
          // InputDock 自己已经画了顶部分隔线（border-t border-gray-100）。
          // 这里再写一条 border-t border-gray-200 就会叠成两像素双边框，
          // 视觉上像一条脏边——所以页面只负责底色。
          className="bg-white"
        />
      ) : undefined}
      overlaySlot={
        <AnimatePresence>
          {activeAnalysis && (
            <UtteranceAnalysisSheet
              // 每个分析一条独立实例：替代表达、选中的 tab 都只对当前这句成立。
              // 复用同一个实例会让「上一条发言的更地道说法」留在这一条下面。
              key={activeAnalysis.id}
              analysis={activeAnalysis}
              onClose={() => setActiveAnalysisId(null)}
              subSceneId={subSceneId}
              sceneGoal={sceneGoal}
              context={{ sceneContext: sceneName }}
            />
          )}
          {activeIntent && (
            <ReplyIntentSheet
              key={activeIntent.id}
              intent={activeIntent}
              onClose={() => setActiveIntentId(null)}
              // 朗读走本页的 useVoicePractice（合成/互斥/播放都在 L1），
              // 面板只上抛「读这一句」；发送复用 handleUserSubmit 的全部闸门。
              onSpeak={(text, key) => void speak(text, key)}
              onStopSpeak={stopSpeech}
              speakingKey={playingId}
              loadingKey={loadingId}
              onSend={(text) => void handleUserSubmit(text)}
              sendBlockedReason={
                isComplete
                  ? '本段对话已结束'
                  : isProcessing
                    ? '正在生成回复，稍后再发'
                    : null
              }
            />
          )}
        </AnimatePresence>
      }
    >
      {undoToast.notice && (
        <div
          className="fixed inset-x-0 bottom-24 z-40 mx-auto w-[calc(100%-2rem)] max-w-[398px] rounded-xl bg-gray-900/90 px-3 py-2.5 text-center text-xs text-white shadow-lg"
          data-testid="undo-turn-toast"
        >
          {undoToast.notice}
        </div>
      )}
      {/* 触发器与浮层都渲染到页头右栏的空位里，不在这里占位。 */}
      <CoverageMenu
        rubric={rubric}
        coveredOnce={coverage.once}
        coveredAfterHint={coverage.afterHint}
        evidence={coverage.evidence}
        slotId="sub-scene-header-slot"
      />
      <ChatSurface
        className="px-4"
        messages={messages}
        isStreaming={generating}
        interimTranscript={interimTranscript}
        interimConfirmedChars={interimConfirmedChars}
        isCapturing={isRecording || isRecognizing}
        emptyHint="等待对话开始..."
        footerSlot={isComplete ? (
          <DialogueSummary
            summaryText={summaryText}
            coverage={'已覆盖 ' + coveredCount + ' / ' + rubric.length + ' 个功能点'}
            onProceed={handleProceed}
            undoAvailability={buildUndoAvailability(undo.undoing)}
            // 摘要卡没有「点了哪条气泡」这个信号，只能撤最后一轮——落点必须是
            // 界面轮次坐标 userTurnCount，不是成功轮数 turnCount。
            undoTargetTurn={userTurnCount}
            onUndo={handleUndoConfirm}
          />
        ) : undefined}
        renderMessage={(message) => message.role === 'assistant' ? (
          <AiMessage
            message={message}
            isStreaming={streamTurn.isStreaming && message.id === streamTargetRef.current}
            onReplay={(target) => void replay(target)}
            replayState={playingId === message.id ? 'playing' : loadingId === message.id ? 'loading' : 'idle'}
            onTranslate={(target) => void translation.toggle(target.text, target.id)}
            translation={translation.translations[message.id]}
            translating={translation.translatingId === message.id}
            // 流式生成中与开场白不给入口：undefined = 不渲染按钮（AiMessage 约定）。
            onAnalyzeIntent={
              (streamTurn.isStreaming && message.id === streamTargetRef.current) ||
              message.id === openingIdRef.current
                ? undefined
                : handleAnalyzeIntent
            }
            intentState={intentStateOf(message)}
          />
        ) : (
          <UserMessage
            message={message}
            onOpenAnalysis={handleOpenAnalysis}
            analysisState={analysisStateOf(message)}
            onPlayRecording={handlePlayRecording}
            playingRecording={playingRecordingId === message.id}
            // 撤销挂在**每一条**用户气泡上：它和「分析这句话 / 播放我的录音」同类，
            // 都进这条消息的动作行。点第 k 轮 = 回到第 k 轮重新说（第 k 轮及之后一起消失），
            // 因为更晚的 AI 回复是在「第 k 轮已经发生」的前提下生成的，留下就是断链历史。
            actions={
              !isComplete
                ? (() => {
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
                  })()
                : undefined
            }
          />
        )}
      />
    </ConversationStage>
  )
}
