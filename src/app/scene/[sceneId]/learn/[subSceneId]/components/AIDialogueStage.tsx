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
import { hasUsableAnalysis, mergeMessagePatch, useTurnAnalysis } from '@/lib/chat/useTurnAnalysis'
import { useMessageReplay } from '@/lib/chat/useMessageReplay'
import { useTranslation } from '@/lib/chat/useTranslation'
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

/**
 * 功能点覆盖账本。
 *
 * 三份信息必须放在同一个状态里：一次通过 / 提示后通过 / 覆盖依据。
 * 拆成三个 useState 时，「这一轮提示过没有」要在两次异步回调之间保持一致，
 * 结果就是改造前那对 coveredOnceRef / coveredAfterHintRef——同一笔账记两遍，
 * 界面与请求体各自读一份，迟早对不上。
 */
interface CoverageState {
  once: Set<string>
  afterHint: Set<string>
  evidence: Record<string, { evidence: string; turn: number }>
}

function emptyCoverage(): CoverageState {
  return { once: new Set(), afterHint: new Set(), evidence: {} }
}

/** 流失败时 AI 这一方的兜底台词：宁可承认没听清，也不假装听懂了继续推进。 */
const FALLBACK_LINE = 'Sorry, could you say that again?'


/** 对话结束总结卡：表现分 + 一次通过率 + 提示后通过率（P0-2） */
function DialogueSummary({ summaryText, coverage, onProceed }: { summaryText: { performanceScore: number; onePassRate: number; promptedRate: number; failedRate: number }; coverage: string; onProceed: () => void }) {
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
      </div>
    </motion.div>
  )
}

export default function AIDialogueStage({ subSceneId, sceneName, qaPairs, onProceed }: AIDialogueStageProps) {
  const sceneGoal = '顺利完成「' + sceneName + '」场景的交际任务'
  const rubric = useMemo(() => buildRubric(qaPairs), [qaPairs])

  /** 消息唯一真源。对话历史、渲染、分析、报告全部从它派生。 */
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [isComplete, setIsComplete] = useState(false)
  const [coverage, setCoverage] = useState<CoverageState>(emptyCoverage)
  const [turnCount, setTurnCount] = useState(0)
  const [activeAnalysisId, setActiveAnalysisId] = useState<string | null>(null)
  /**
   * 这次点击没拿到结论的消息 id。
   *
   * 只记失败、不记「请求中」：请求在途由消息自己的 isAnalyzing 表达（useTurnAnalysis 写回），
   * 视图再存一份就会有两个真源，表现是按钮永远转圈或请求结束后还挡着不让点。
   * 而「点了没结果」是一次性事件，L1 刻意不写回缓存，只能由离用户最近的这一层记住。
   */
  const [failedAnalysisIds, setFailedAnalysisIds] = useState<Record<string, true>>({})
  /**
   * 自动重试的定时器，同一时刻只允许一个。
   *
   * 不清理的后果不是多一次 setState，而是一次用户已经离开页面后的付费请求。
   * 手动点击重试时也要先取消它——用户的操作必须成为唯一的重试来源。
   */
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])
  useEffect(() => clearRetryTimer, [clearRetryTimer])
  /** 正在播放录音的用户消息 id：由播放器回调驱动，不额外维护。 */
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)

  /**
   * 异步续段用的读缓存，不是第二份真源：
   * 只有 commitCoverage 写它，所以账本永远只有一份内容。
   * 需要它是因为「本轮是否提示过」要在 await 之后读最新值，闭包里的 state 会过期。
   */
  const coverageRef = useRef<CoverageState>(emptyCoverage())
  const commitCoverage = useCallback((next: CoverageState) => {
    coverageRef.current = next
    setCoverage(next)
  }, [])
  const wasHintedRef = useRef(false)
  /** 每轮覆盖对应的学习者原话，完成报告按 qaId 回填 userText。 */
  const userTextByQaRef = useRef<Map<string, string>>(new Map())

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
        references: collectTargets([...coverageRef.current.once, ...coverageRef.current.afterHint]),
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
  const analyzeTurn = useCallback((
    messageId: string,
    aiReply: { id: string; text: string },
  ) => {
    const snapshot = mergeMessagePatch(toAnalysisViews(messagesRef.current), aiReply)
    void turnAnalysis.analyze(messageId, { messages: snapshot }).then((analysis) => {
      if (hasUsableAnalysis(analysis)) return
      setFailedAnalysisIds((prev) => ({ ...prev, [messageId]: true }))
      if (analysis) return
      clearRetryTimer()
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null
        void turnAnalysis.analyze(messageId).then((retry) => {
          if (!hasUsableAnalysis(retry)) return
          setFailedAnalysisIds((prev) => {
            if (!prev[messageId]) return prev
            const next = { ...prev }
            delete next[messageId]
            return next
          })
        })
      }, 1000)
    }).catch((err) => {
      // analyzeCompletedTurn 内部已吞掉大部分异常，这里兜住剩余 rejection：
      // 未处理的 rejection 会让按钮停在 requesting，学生既拿不到结论也点不动。
      console.error('[AIDialogueStage] 分析触发失败:', err)
      setFailedAnalysisIds((prev) => ({ ...prev, [messageId]: true }))
    })
  }, [turnAnalysis, clearRetryTimer, toAnalysisViews])

  const runTurn = useCallback(async (
    userMessage: UiMessage,
    history: Array<{ role: 'assistant' | 'user'; text: string }>,
  ) => {
    turnRef.current = goalDialogueTransport({
      subSceneId,
      userMessage: userMessage.text,
      history,
      sceneGoal,
      rubric,
      coveredQaIds: Array.from(new Set([...coverageRef.current.once, ...coverageRef.current.afterHint])),
      turnCount,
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
      wasHintedRef.current = true
      // 对方没接住也是事实：这句照样值得点评，缺的只是 aiResponse。
      analyzeTurn(userMessage.id, { id: aiId, text: FALLBACK_LINE })
      return
    }
    // 被中止（切页 / 新一轮抢占）：这一轮没有结论，不记账、不分析。
    if (!result) return

    patchMessage(aiId, { text: result.text, streaming: false })

    // 断言而不是直接读：同一个函数里上面刚把 current 赋成 null，TypeScript 会沿着赋值
    // 把 current 收窄成 null，于是 done?.coveredQaIds 落到 never。这里表达的是「流已经
    // 拿到 done，值由 parseDone 写入」，与上面那次清空无关。
    const done = doneRef.current as GoalDialogueDone | null
    // 覆盖清单以服务端核验过的为准：它已经逐字核对过证据，本地不再二次判定。
    const coveredIds = done?.coveredQaIds ?? result.coverage ?? []
    const newlyCovered = coveredIds.filter(
      (id) => !coverageRef.current.once.has(id) && !coverageRef.current.afterHint.has(id),
    )
    const hinted = wasHintedRef.current
    const next: CoverageState = {
      once: new Set(coverageRef.current.once),
      afterHint: new Set(coverageRef.current.afterHint),
      evidence: { ...coverageRef.current.evidence },
    }
    // 本轮提示过则记为 prompted，否则一次通过。
    for (const id of newlyCovered) (hinted ? next.afterHint : next.once).add(id)
    for (const c of done?.newCoverage ?? []) next.evidence[c.qaId] = { evidence: c.evidence, turn: c.turn }
    for (const id of newlyCovered) userTextByQaRef.current.set(id, userMessage.text)
    commitCoverage(next)

    setTurnCount((prev) => prev + 1)
    // 这一轮有进展就清掉提示态，否则保留——提示态是「上一轮没接住」的事实，不能随手抹掉。
    wasHintedRef.current = !(newlyCovered.length > 0 || result.evaluation?.passed === true)

    // 对方已经回应，此时才具备判「这句该不该这么说」的全部事实。
    //
    // 这条分析与上面的台词生成是**两个独立请求、两个独立接口**：
    //   · 台词 ← /api/sub-scenes/[id]/ai-dialogue（SSE，只产出台词与覆盖判定）
    //   · 点评 ← /api/utterance-analysis（只产出语法/语用/表达）
    // 与自主练习完全同一套节奏（practice/chat/page.tsx 的 handleVoiceInput 同样在这里触发）。
    //
    // 曾经这两件事由同一个判定调用一起返回（judge 提示词里要求 evaluation.expression），
    // 于是「对方下一句」和「我这句话哪里不对」总是同时出现，看起来像一个接口吐了两份东西；
    // 而且两处各判一次语法，结论迟早互相打架。拆开之后，各自只有一个真源。
    //
    // 不 await：分析失败不能拖住对话继续，气泡按钮仍可点重试。
    analyzeTurn(userMessage.id, { id: aiId, text: result.text })

    if (result.complete) setIsComplete(true)
  }, [subSceneId, sceneGoal, rubric, turnCount, commitCoverage, patchMessage, streamTurn, analyzeTurn])

  const handleUserSubmit = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isProcessingRef.current || isComplete) return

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

    isProcessingRef.current = true
    setIsProcessing(true)
    void runTurn(userMessage, history).finally(() => {
      isProcessingRef.current = false
      setIsProcessing(false)
    })
  }, [isComplete, runTurn])
  /** 语音回调挂在 ref 上：hook 内部走 ref 调用，不必把 handler 放进依赖数组。 */
  const handleUserSubmitRef = useRef(handleUserSubmit)
  useEffect(() => { handleUserSubmitRef.current = handleUserSubmit }, [handleUserSubmit])

  /** 开场白只发一次：用 ref 记录「已经发过」，而不是比对文本——重试/StrictMode 下文本比对会漏。 */
  const openingSentRef = useRef(false)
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
    // 用户点重试＝接管：先取消待执行的自动重试，避免两次请求叠在一起。
    clearRetryTimer()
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

  /** 重听：播什么交给 useMessageReplay 判（分段优先、没有现成音频才现合成）。 */
  const { replay } = useMessageReplay({ playSequence, speak })

  /** 听自己的录音：owner 用消息 id，播放器因此能把「同一条再点一次」判成暂停。 */
  const handlePlayRecording = (message: UiMessage) => {
    const url = message.recordingUrl ?? message.utteranceAnalysis?.recordingUrl
    if (!url) return
    playAudioUrl(url, { owner: message.id, onStateChange: setPlayingRecordingId })
  }

  const translation = useTranslation()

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
    const dialogueHistory = outcome.results.map((r) => ({
      qaId: r.qaId,
      userText: userTextByQaRef.current.get(r.qaId) || '',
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
        </AnimatePresence>
      }
    >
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
          />
        ) : (
          <UserMessage
            message={message}
            onOpenAnalysis={handleOpenAnalysis}
            analysisState={analysisStateOf(message)}
            onPlayRecording={handlePlayRecording}
            playingRecording={playingRecordingId === message.id}
          />
        )}
      />
    </ConversationStage>
  )
}
