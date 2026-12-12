'use client'

/**
 * 消息动作控制器（L1）：把"一条消息能做什么"的**状态机**从两个对话页收拢到一处。
 *
 * 第一性原理：翻译、意图分析、句子分析、听录音，本质是同一种东西——"这条消息上的
 * 一次异步能力 + 一个面板选择"。两页各自实现一遍，就会出现：
 *  · 一页有竞态守卫、另一页没有（晚到的响应把用户刚打开的面板顶掉）；
 *  · 一页撤销后清理缓存、另一页漏清（撤销掉的译文又贴回新气泡）；
 *  · 新增一个动作要在两页各接一次线，行号注释慢慢全部失效。
 *
 * 这里只做编排，不碰业务事实：消息真源仍在页面，请求实现由页面注入，
 * 缓存/去重/失败/fail-closed 在 message-resource.ts 的通用宿主里。
 * 页面剩下的是"这条消息的入口要不要给"（流式中、开场白）和"面板画在哪"（overlaySlot）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UtteranceAnalysis } from '@/types'
import type { DialogueContext } from '@/lib/scene-learning/utterance-context'
import { playAudioUrl } from '@/lib/scene-learning/speech-player'
import type { AnalysisState, UiMessage } from './types'
import { buildReplyIntentRequest, type ReplyIntent } from './reply-intent'
import { useReplyIntent } from './useReplyIntent'
import { useTranslation } from './useTranslation'

export interface UseMessageActionsOptions {
  /** 当前会话消息：用于组装请求、判断消息是否还在，以及派生面板对象。 */
  messages: readonly UiMessage[]
  /** 意图分析的场景/身份上下文；dialogueGoal 缺省时用 intentGoal 兜底。 */
  intentContext?: DialogueContext
  /** 页面对「本次交际目的」的补充（练习页给 sceneGoal，AI 页给 rubric 目标）。 */
  intentGoal?: string
  /** 这条 AI 消息是否给 💡 入口（流式中、开场白返回 false）。缺省全部给。 */
  intentEnabled?: (message: UiMessage) => boolean
  /** 用户消息的句子分析请求；不传则不给分析入口（"点了没反应的按钮比没有更糟"）。 */
  onRequestAnalysis?: (messageId: string) => Promise<UtteranceAnalysis | null>
  /** 分析结论是否可用；AI 页传 hasUsableAnalysis（空壳算失败），练习页默认"有对象即可用"。 */
  analysisUsable?: (analysis: UtteranceAnalysis | null | undefined) => boolean
}

/** AI 消息动作条的属性包：页面直接展开给 AiMessage，不再逐项接线。 */
export interface AiActionProps {
  onAnalyzeIntent?: (message: UiMessage) => void
  intentState: AnalysisState
  onTranslate: (message: UiMessage) => void
  translation?: string
  translating: boolean
}

/** 用户消息动作条的属性包：页面直接展开给 UserMessage。 */
export interface UserActionProps {
  onOpenAnalysis?: (message: UiMessage) => void
  analysisState: AnalysisState
  onPlayRecording: (message: UiMessage) => void
  playingRecording: boolean
}

export interface MessageActionsApi {
  /** 💡 四值态：真源全在 store，页面不自建失败集合。 */
  intentStateOf(message: UiMessage): AnalysisState
  /** 点 💡：有结论直接开面板，没有才请求；晚到响应只有在"仍是最新点击 + 消息还在"时生效。 */
  analyzeIntent(message: UiMessage): Promise<void>
  /** 展开中的意图结论；消息被移除后 get 返回 null，面板自动合上。 */
  activeIntent: ReplyIntent | null
  closeIntent(): void
  /** 句子分析四值态。 */
  analysisStateOf(message: UiMessage): AnalysisState
  /** 点分析：有可用结论直接开，否则请求一次。 */
  openAnalysis(message: UiMessage): Promise<void>
  activeAnalysis: UtteranceAnalysis | null
  closeAnalysis(): void
  /** 听自己的录音（owner 用消息 id，播放器据此把"再点一次"判成暂停）。 */
  playRecording(message: UiMessage): void
  playingRecordingId: string | null
  /** 这条消息有没有"点了没拿到结论"的分析失败（驱动输入区的一次性提示条）。 */
  analysisFailed: boolean
  clearAnalysisFailures(): void
  /** 页面自己的自动分析链路拿到结论后同步失败标记（失败态只有这一个真源）。 */
  clearAnalysisFailure(messageId: string): void
  /** 页面自己的自动分析链路没拿到可用结论时置失败（撤销后由 forget 清理）。 */
  markAnalysisFailed(messageId: string): void
  /** 消息被移除（撤销 / 重建）时清掉缓存与界面态；也用于撤销路径的同步清理。 */
  forget(ids: readonly string[]): void
  aiActionProps(message: UiMessage): AiActionProps
  userActionProps(message: UiMessage): UserActionProps
}

export function useMessageActions(options: UseMessageActionsOptions): MessageActionsApi {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const messagesRef = useRef<readonly UiMessage[]>(options.messages)
  messagesRef.current = options.messages

  const translation = useTranslation()
  const intent = useReplyIntent()

  const [activeIntentId, setActiveIntentId] = useState<string | null>(null)
  /**
   * 展开中的分析结论随 id 一起存下来：不能只存 id 再从 messages 里派生。
   * 派生要求调用方必须把结论写回消息（当前两页经 useTurnAnalysis 确实写回），
   * 但那是实现细节、不是契约；只返回不写回的实现会让面板静默打不开。
   */
  const [activeAnalysis, setActiveAnalysis] = useState<{ id: string; value: UtteranceAnalysis } | null>(null)
  const [failedAnalysisIds, setFailedAnalysisIds] = useState<Record<string, true>>({})
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null)
  /**
   * 「最后一次点击」序号。面板显示哪一条由**点击顺序**决定，不由响应到达顺序决定。
   *
   * 竞态现场：点 A（请求在途）→ 点 B（B 有缓存，面板立刻开 B）→ A 的响应回来，
   * 若无守卫会执行 setActiveIntentId('A')，把用户刚打开的 B 顶掉。
   * 有缓存那条路径同样要占号：它也是一次点击，晚到的旧请求不该越过它。
   */
  const intentSeqRef = useRef(0)
  /** 分析面板的同一条规则：点击顺序决定面板归属，不是响应到达顺序。 */
  const analysisSeqRef = useRef(0)

  const isUsable = useCallback((analysis: UtteranceAnalysis | null | undefined): boolean => {
    const check = optionsRef.current.analysisUsable
    return check ? check(analysis) : Boolean(analysis)
  }, [])

  /** 消息是否还在：撤销后晚到的结果不得再打开面板或落失败标记。 */
  const isAlive = (id: string): boolean => messagesRef.current.some((m) => m.id === id)

  const forget = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return
    translation.forget(ids)
    intent.forget(ids)
    const gone = new Set(ids)
    setActiveIntentId((prev) => (prev && gone.has(prev) ? null : prev))
    setActiveAnalysis((prev) => (prev && gone.has(prev.id) ? null : prev))
    setPlayingRecordingId((prev) => (prev && gone.has(prev) ? null : prev))
    setFailedAnalysisIds((prev) => {
      const stale = ids.filter((id) => prev[id])
      if (stale.length === 0) return prev
      const next = { ...prev }
      for (const id of stale) delete next[id]
      return next
    })
  }, [translation, intent])

  /**
   * 消息数组变小 = 发生了撤销/重建。两页原先各写一份"对比上一帧 id 集合"的 effect，
   * 且都漏了同一件事：面板选择也要跟着关。这里统一处理，页面不再持有消息 id 快照。
   */
  const knownIdsRef = useRef<Set<string>>(new Set())
  // 经 ref 调用：forget 的身份随两个 store 的版本号变化，直接进依赖会让这个 effect
  // 在每个流式 chunk 上重跑（本 effect 只关心消息集合，不关心 store 版本）。
  const forgetRef = useRef(forget)
  forgetRef.current = forget
  useEffect(() => {
    const current = new Set(options.messages.map((m) => m.id))
    const removed: string[] = []
    for (const id of knownIdsRef.current) {
      if (!current.has(id)) removed.push(id)
    }
    knownIdsRef.current = current
    if (removed.length > 0) forgetRef.current(removed)
  }, [options.messages])

  const intentStateOf = useCallback((message: UiMessage): AnalysisState => {
    if (intent.isLoading(message.id)) return 'requesting'
    if (intent.get(message.id)) return 'ready'
    if (intent.isFailed(message.id)) return 'failed'
    return 'idle'
  }, [intent])

  const analyzeIntent = useCallback(async (message: UiMessage) => {
    // 每次点击先占号：之后的 setActiveIntentId 只在号仍是最新时才执行。
    const seq = (intentSeqRef.current += 1)
    if (intent.get(message.id)) {
      setActiveIntentId(message.id)
      return
    }
    const opts = optionsRef.current
    const request = buildReplyIntentRequest({
      messages: messagesRef.current.map((m) => ({ id: m.id, role: m.role, content: m.text })),
      targetId: message.id,
      context: {
        ...opts.intentContext,
        // 交际目标由页面补充兜底；上下文五项齐全时以它为准。
        dialogueGoal: opts.intentContext?.dialogueGoal ?? opts.intentGoal,
      },
    })
    // null = 接线错误（目标不在会话里 / 不是 assistant），不是用户可重试的失败：不请求也不置失败。
    if (!request) return
    const result = await intent.analyze(message.id, request)
    // 两道晚到守卫，缺一不可：
    //   ① 没拿到结论（失败 / store 侧 fail-closed）；
    //   ② 消息已被撤销 → 面板没有对象可指；
    //   ③ 期间用户又点了别的 → 这一条已经不是他要看的那条。
    if (!result || !isAlive(message.id)) return
    if (seq !== intentSeqRef.current) return
    setActiveIntentId(message.id)
  }, [intent])

  const analysisStateOf = useCallback((message: UiMessage): AnalysisState => {
    if (message.isAnalyzing) return 'requesting'
    if (isUsable(message.utteranceAnalysis)) return 'ready'
    // 走到这里只剩两种事实：不可用的空壳，或请求失败。两者都必须显示可重试。
    if (message.utteranceAnalysis || failedAnalysisIds[message.id]) return 'failed'
    return 'idle'
  }, [failedAnalysisIds, isUsable])

  const openAnalysis = useCallback(async (message: UiMessage) => {
    // 每次点击先占号：有结论直开那条路径同样占号——它也是一次点击，
    // 晚到的旧请求不该越过它（同一竞态在 💡 那侧由 intentSeqRef 处理）。
    const seq = (analysisSeqRef.current += 1)
    const existing = message.utteranceAnalysis
    if (existing && isUsable(existing)) {
      setActiveAnalysis({ id: message.id, value: existing })
      return
    }
    const request = optionsRef.current.onRequestAnalysis
    if (!request) return
    const analysis = await request(message.id)
    // 晚到守卫：撤销后消息已不存在，或期间用户又点了别的，都不得抢面板。
    if (!isAlive(message.id)) return
    if (seq !== analysisSeqRef.current) return
    if (analysis && isUsable(analysis)) {
      setActiveAnalysis({ id: message.id, value: analysis })
      setFailedAnalysisIds((prev) => {
        if (!prev[message.id]) return prev
        const next = { ...prev }
        delete next[message.id]
        return next
      })
      return
    }
    setFailedAnalysisIds((prev) => ({ ...prev, [message.id]: true }))
  }, [isUsable])

  const playRecording = useCallback((message: UiMessage) => {
    const url = message.recordingUrl ?? message.utteranceAnalysis?.recordingUrl
    if (!url) return
    playAudioUrl(url, { owner: message.id, onStateChange: setPlayingRecordingId })
  }, [])

  const closeIntent = useCallback(() => setActiveIntentId(null), [])
  const closeAnalysis = useCallback(() => setActiveAnalysis(null), [])
  const clearAnalysisFailures = useCallback(() => setFailedAnalysisIds({}), [])
  const clearAnalysisFailure = useCallback((messageId: string) => {
    setFailedAnalysisIds((prev) => {
      if (!prev[messageId]) return prev
      const next = { ...prev }
      delete next[messageId]
      return next
    })
  }, [])
  const markAnalysisFailed = useCallback((messageId: string) => {
    setFailedAnalysisIds((prev) => ({ ...prev, [messageId]: true }))
  }, [])

  const toggleTranslation = useCallback((message: UiMessage) => {
    void translation.toggle(message.text, message.id)
  }, [translation])

  /** 展开中的结论本身随面板一起保存；消息没了由 forget 关面板（undo 与移除检测两条路都走它）。 */
  const activeAnalysisValue = activeAnalysis?.value ?? null

  const activeIntent = activeIntentId ? intent.get(activeIntentId) : null

  const aiActionProps = useCallback((message: UiMessage): AiActionProps => {
    const enabled = optionsRef.current.intentEnabled
    return {
      onAnalyzeIntent: !enabled || enabled(message) ? analyzeIntent : undefined,
      intentState: intentStateOf(message),
      onTranslate: toggleTranslation,
      translation: translation.translations[message.id],
      translating: translation.translatingId === message.id,
    }
  }, [analyzeIntent, intentStateOf, toggleTranslation, translation])

  const userActionProps = useCallback((message: UiMessage): UserActionProps => ({
    onOpenAnalysis: optionsRef.current.onRequestAnalysis ? openAnalysis : undefined,
    analysisState: analysisStateOf(message),
    onPlayRecording: playRecording,
    playingRecording: playingRecordingId === message.id,
  }), [openAnalysis, analysisStateOf, playRecording, playingRecordingId])

  return useMemo(() => ({
    intentStateOf,
    analyzeIntent,
    activeIntent,
    closeIntent,
    analysisStateOf,
    openAnalysis,
    activeAnalysis: activeAnalysisValue,
    closeAnalysis,
    playRecording,
    playingRecordingId,
    analysisFailed: Object.keys(failedAnalysisIds).length > 0,
    clearAnalysisFailures,
    clearAnalysisFailure,
    markAnalysisFailed,
    forget,
    aiActionProps,
    userActionProps,
  }), [
    intentStateOf, analyzeIntent, activeIntent, analysisStateOf, openAnalysis,
    activeAnalysisValue, playRecording, playingRecordingId, failedAnalysisIds, forget,
    aiActionProps, userActionProps, closeIntent, closeAnalysis, clearAnalysisFailures,
    clearAnalysisFailure, markAnalysisFailed,
  ])
}
