'use client'

/**
 * useVoiceCall —— 语音通话呈现层 hook（P5）。
 *
 * 第一性原理：React 只做「订阅 + 映射」，不参与通话决策。
 *  - 唯一事实源是 PracticeCallAdapter（P4）；这里把 PracticeCallEvent 转成可渲染状态。
 *  - 会话只在 start() 回调里创建，render 期不产生任何副作用。
 *  - 卸载/挂断必须收敛：退订、hangup、清定时器，不留悬挂回调。
 *
 * 与适配器的偏差（实现完成后核对）：
 *  - start 需要 voice/difficulty/role + 场景字段，这里用 Omit<PracticeCallStartOptions,'onEvent'>
 *    原样透传，不做二次拼装。
 *  - 适配器事件不含音频电平；state 为 speaking/userSpeaking 时由 UI 层生成平滑包络，
 *    真实电平接入点见 levelFallback 注释（不另开采集，避免两套麦克风）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPracticeCall } from '@/lib/scene-learning/call/practice-adapter'
import type {
  PracticeCallAdapter,
  PracticeCallEvent,
  PracticeCallStartOptions,
} from '@/lib/scene-learning/call/practice-adapter'
import type { PracticeMessage } from '@/lib/scene-learning/call/practice-turn'
import { ACTIVE_STATES, type CallState } from '@/lib/scene-learning/call/call-session'
import { describeCallError } from '@/lib/scene-learning/call/describe-call-error'
import type { ConversationStore } from '@/lib/scene-learning/conversation/conversation-store'

export type VoiceCallState = CallState

/** 与页面 Message 结构兼容；保留适配器产出的分析与发音字段，挂断后直接并入 messages。 */
export type CallTranscriptMessage = PracticeMessage

/** 直接复用适配器的启动参数（去掉 onEvent，订阅由 hook 统一管理）。 */
export type VoiceCallProfile = Omit<PracticeCallStartOptions, 'onEvent'>

export interface UseVoiceCallResult {
  state: VoiceCallState
  /** 0–100；适配器无电平事件时由 state 生成包络（见下方 levelFallback）。 */
  level: number
  /** 用户实时字幕（ASR partial）。 */
  partialText: string
  /** AI 当前正在说的完整文本（由 delta 累积）。 */
  assistantText: string
  messages: CallTranscriptMessage[]
  error: string | null
  /** true 表示权限拒绝 / ASR 不可恢复，Overlay 必须给出「改用打字」出口。 */
  degraded: boolean
  /** 适配器已判定轮次/服务端结束：回页面后直接进入提交评测。 */
  limitReached: boolean
  /** 慢网轻提示：8s 无 final / 回合 >10s 时为 true；不参与状态机。 */
  slowHint: boolean
  elapsedMs: number
  active: boolean
  /**
   * 启动通话。conversation 是页面持有的唯一真源，这里只做透传与保留引用：
   * 通话层（practice-adapter / turn-runner）尚未消费它，Step 3 接上历史继承与 round 同步。
   */
  start: (profile: VoiceCallProfile, conversation?: ConversationStore) => Promise<void>
  hangup: () => void
  /**
   * 切回打字：释放麦克风与 ASR，但保留通话会话，可用 resume 回来。
   * 与 hangup 的区别只在会话是否还活着——挂断会产出 ended 与报告。
   */
  suspend: () => void
  /** 从打字切回语音：同一通会话继续，不重播开场。 */
  resume: () => void
  reset: () => void
}

/** 暂停超过该时长自动结束通话，避免麦克风权限被长期占住。 */
const SUSPEND_TIMEOUT_MS = 90_000

export function useVoiceCall(): UseVoiceCallResult {
  const [state, setState] = useState<VoiceCallState>('idle')
  const [level, setLevel] = useState(0)
  const [partialText, setPartialText] = useState('')
  const [assistantText, setAssistantText] = useState('')
  const [messages, setMessages] = useState<CallTranscriptMessage[]>([])
  const [error, setError] = useState<string | null>(null)
  const [degraded, setDegraded] = useState(false)
  const [limitReached, setLimitReached] = useState(false)
  const [slowHint, setSlowHint] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)

  const adapterRef = useRef<PracticeCallAdapter | null>(null)
  // 会话真源引用：只保存不改写。Step 3 由适配器据此读 historyForLLM/roundForRequest。
  const conversationRef = useRef<ConversationStore | null>(null)
  const unsubRef = useRef<(() => void) | null>(null)
  const activeRef = useRef(false)
  const mountedRef = useRef(true)
  const startedAtRef = useRef<number | null>(null)
  const assistantTempIdRef = useRef<string | null>(null)
  // Node 与 DOM 的 setTimeout 返回类型不同，统一按运行时返回值取类型。
  const hangupTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  // 慢网轻提示的观测点：只读时间，不参与任何通话决策。
  const slowTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)
  // 暂停超时：超过 SUSPEND_TIMEOUT_MS 未回来就结束通话，避免长期占用麦克风。
  const suspendTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      unsubRef.current?.()
      unsubRef.current = null
      const adapter = adapterRef.current
      adapterRef.current = null
      activeRef.current = false
      if (hangupTimerRef.current !== null) {
        globalThis.clearTimeout(hangupTimerRef.current)
        hangupTimerRef.current = null
      }
      if (suspendTimerRef.current !== null) {
        globalThis.clearTimeout(suspendTimerRef.current)
        suspendTimerRef.current = null
      }
      try {
        // 同步异常与异步 reject 都必须自行收口，不能冒泡成 unhandled rejection。
        Promise.resolve(adapter?.hangup()).catch(() => {})
      } catch {
        // 卸载路径不允许抛错打断 React 清理。
      }
    }
  }, [])

  const handleEvent = useCallback((event: PracticeCallEvent) => {
    if (!mountedRef.current) return

    switch (event.type) {
      case 'state':
        setState(event.state)
        if (event.state === 'ended' || event.state === 'degraded') activeRef.current = false
        if (event.state === 'degraded') setDegraded(true)
        break

      case 'partial':
        setPartialText(event.text)
        break

      case 'user': {
        const message = event.message
        if (!message.content.trim()) break
        setSlowHint(false)
        setPartialText('')
        setAssistantText('')
        assistantTempIdRef.current = null
        setMessages((prev) => [...prev, message])
        break
      }

      case 'assessment':
        setMessages((prev) => prev.map((m) => (m.id === event.message.id ? event.message : m)))
        break

      case 'opening':
        setAssistantText(event.message.content)
        setMessages((prev) => (
          prev.some((m) => m.id === event.message.id) ? prev : [...prev, event.message]
        ))
        break

      case 'assistant-delta': {
        if (!event.text) break
        const tempId = assistantTempIdRef.current
        if (!tempId) {
          const id = `call-assistant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
          assistantTempIdRef.current = id
          setMessages((prev) => [
            ...prev,
            { id, role: 'assistant', content: event.text, timestamp: Date.now() },
          ])
          setAssistantText(event.text)
          break
        }
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, content: m.content + event.text } : m)),
        )
        setAssistantText((prev) => prev + event.text)
        break
      }

      case 'assistant': {
        const message = event.message
        const tempId = assistantTempIdRef.current
        assistantTempIdRef.current = null
        if (tempId) {
          setMessages((prev) => prev.map((m) => (m.id === tempId ? message : m)))
        } else {
          setMessages((prev) => (
            prev.some((m) => m.id === message.id) ? prev : [...prev, message]
          ))
        }
        // final 已把完整文本写进 messages（唯一真源）。此时必须清空 assistantText：
        // 它只表达「还在流式生成、尚未定稿的那一段」，留着就会让同一条回复
        // 在 Overlay 里被渲染第二次（messages 一次 + 未定稿气泡一次）。
        setAssistantText('')
        break
      }

      case 'limit':
        setLimitReached(true)
        break

      case 'barge-in':
        // 打断不是错误：清空当前 AI 字幕，等新一轮 delta。
        setAssistantText('')
        assistantTempIdRef.current = null
        break

      case 'error':
        setError(describeCallError(event.error))
        if (event.scope === 'audio' || event.scope === 'asr') setDegraded(true)
        break

      case 'ended':
        setState('ended')
        activeRef.current = false
        // 报告是权威终稿（含分析与评估）；有则整体替换，避免追踪中的临时 id 残留。
        if (event.report.messages.length > 0) setMessages(event.report.messages)
        break

      default:
        break
    }
  }, [])

  const start = useCallback(async (profile: VoiceCallProfile, conversation?: ConversationStore) => {
    if (activeRef.current) return
    activeRef.current = true
    // 仅保留引用：本层不读快照、不写入，避免缓存出陈旧 messages/round（见计划 §9）。
    conversationRef.current = conversation ?? null
    setState('connecting')
    setError(null)
    setDegraded(false)
    setLimitReached(false)
    setSlowHint(false)
    setPartialText('')
    setAssistantText('')
    setMessages([])
    setLevel(0)
    setElapsedMs(0)
    assistantTempIdRef.current = null
    startedAtRef.current = Date.now()

    // 二次通话：先彻底收掉上一轮（挂断 / 退订 / 计时器），再建新会话。
    // 否则上一轮若停在 degraded/closing，会留下未释放的麦克风与悬挂回调。
    if (hangupTimerRef.current !== null) {
      globalThis.clearTimeout(hangupTimerRef.current)
      hangupTimerRef.current = null
    }
    unsubRef.current?.()
    unsubRef.current = null
    const previous = adapterRef.current
    adapterRef.current = null
    if (previous) {
      try {
        Promise.resolve(previous.hangup()).catch(() => {})
      } catch {
        // 旧会话清理失败不能阻断新通话。
      }
    }

    const adapter = createPracticeCall()
    adapterRef.current = adapter
    unsubRef.current = adapter.onEvent(handleEvent)

    try {
      // 会话唯一真源下传：通话直接继承文字练习的历史与轮次（无缝切换的落点）。
      // 只传引用，本层不读快照，避免缓存陈旧。
      await adapter.start({
        ...profile,
        conversation: conversationRef.current ?? undefined,
        onEvent: handleEvent,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setError(describeCallError(err instanceof Error ? err : new Error('无法开始语音通话')))
      setDegraded(true)
      setState('degraded')
      activeRef.current = false
    }
  }, [handleEvent])

  const hangup = useCallback(() => {
    const adapter = adapterRef.current
    activeRef.current = false
    setState((prev) => (prev === 'ended' || prev === 'degraded' ? prev : 'closing'))
    try {
      Promise.resolve(adapter?.hangup()).catch(() => {
        if (mountedRef.current) setState('ended')
      })
    } catch {
      if (mountedRef.current) setState('ended')
    }
    // 适配器未在 2s 内回 ended 时本地收敛，避免 Overlay 卡在 closing。
    if (hangupTimerRef.current !== null) globalThis.clearTimeout(hangupTimerRef.current)
    hangupTimerRef.current = globalThis.setTimeout(() => {
      hangupTimerRef.current = null
      if (!mountedRef.current) return
      setState((prev) => (prev === 'closing' ? 'ended' : prev))
    }, 2000)
  }, [])

  /**
   * 切回打字：只暂停，不结束。
   *
   * activeRef 保持 true——会话还活着，只是没有麦克风。若这里置 false，
   * 页面再次点「语音通话」会走 start() 重开一整通（重播开场、丢当前回合）。
   */
  const suspend = useCallback(() => {
    const adapter = adapterRef.current
    if (!adapter) return
    setPartialText('')
    setAssistantText('')
    assistantTempIdRef.current = null
    try {
      Promise.resolve(adapter.suspend()).catch(() => {})
    } catch {
      // 暂停失败不改变本地状态：下一次 resume 会重新走采集与 ASR 的启动路径。
    }
    // 重复 suspend 不续期：只在首次进入暂停时布点，避免长期占麦的本意被反过来破坏。
    if (suspendTimerRef.current !== null) return
    // 代次捕获：React StrictMode 的 mount→cleanup→mount 会让 mountedRef 在第二次
    // 挂载时重新变 true；若定时器闭包引用全局 adapterRef，上一代的 90s 定时器
    // 会挂断用户刚打开的新通话。用闭包捕获的 adapter 比对当前实例即可隔离。
    const captured = adapter
    suspendTimerRef.current = globalThis.setTimeout(() => {
      suspendTimerRef.current = null
      if (!mountedRef.current || adapterRef.current !== captured) return
      // 长时间不回：主动结束，释放可能被系统回收的麦克风权限与识别会话。
      hangup()
    }, SUSPEND_TIMEOUT_MS)
  }, [hangup])

  /** 从打字切回语音：同一通会话继续，不重播开场、不重置历史与轮次。 */
  const resume = useCallback(() => {
    const adapter = adapterRef.current
    if (!adapter) return
    if (suspendTimerRef.current !== null) {
      globalThis.clearTimeout(suspendTimerRef.current)
      suspendTimerRef.current = null
    }
    setError(null)
    try {
      Promise.resolve(adapter.resume()).catch(() => {})
    } catch {
      // 恢复失败由适配器内部 degrade 上报，这里不再重复报错。
    }
  }, [])

  const reset = useCallback(() => {
    try {
      Promise.resolve(adapterRef.current?.hangup()).catch(() => {})
    } catch {
      // reset 语义是强制归零，适配器异常不能阻断本地清理。
    }
    unsubRef.current?.()
    unsubRef.current = null
    adapterRef.current = null
    conversationRef.current = null
    activeRef.current = false
    startedAtRef.current = null
    assistantTempIdRef.current = null
    if (hangupTimerRef.current !== null) {
      globalThis.clearTimeout(hangupTimerRef.current)
      hangupTimerRef.current = null
    }
    if (suspendTimerRef.current !== null) {
      globalThis.clearTimeout(suspendTimerRef.current)
      suspendTimerRef.current = null
    }
    setState('idle')
    setLevel(0)
    setPartialText('')
    setAssistantText('')
    setMessages([])
    setError(null)
    setDegraded(false)
    setLimitReached(false)
    setSlowHint(false)
    setElapsedMs(0)
  }, [])

  /**
   * 慢网轻提示（P1-3）：只观测，不改状态机。
   *  - userSpeaking 持续 8s 且期间出现过 ASR partial（确实有人在说）→ 提示；
   *  - thinking（回合请求）持续 10s → 提示。
   * 进入其它状态（final / 回复 / 结束）立即清除。
   */
  useEffect(() => {
    if (slowTimerRef.current !== null) {
      globalThis.clearTimeout(slowTimerRef.current)
      slowTimerRef.current = null
    }
    setSlowHint(false)
    if (state !== 'userSpeaking' && state !== 'thinking') return

    const isSpeech = state === 'userSpeaking'
    // userSpeaking 本身即 VAD 已判定“正在说话”。ASR 完全无回包时不会有 partial，
    // 若把 partial 当语音证据，最该提示的死慢场景反而会被漏掉。
    slowTimerRef.current = globalThis.setTimeout(() => {
      slowTimerRef.current = null
      if (!mountedRef.current) return
      setSlowHint(true)
    }, isSpeech ? 8000 : 10000)

    return () => {
      if (slowTimerRef.current !== null) {
        globalThis.clearTimeout(slowTimerRef.current)
        slowTimerRef.current = null
      }
    }
  }, [state])

  // 计时器只在运行态存在；idle/ended/degraded 立即停止。
  useEffect(() => {
    if (!ACTIVE_STATES.has(state) || startedAtRef.current === null) return
    const startedAt = startedAtRef.current
    const tick = () => setElapsedMs(Date.now() - startedAt)
    tick()
    const timer = globalThis.setInterval(tick, 500)
    return () => globalThis.clearInterval(timer)
  }, [state])

  /**
   * levelFallback：PracticeCallAdapter 目前不转发 rms/电平（CallEvent 无 level），
   * 这里用状态包络驱动 6 根竖条，保证「说话时起伏、空闲时呼吸」的可视反馈。
   * 不另开 AnalyserNode：采集唯一所有者是 AudioSource，UI 二次采集会造成回声与权限冲突。
   * 适配器未来补 level 事件时，在此处优先消费真实值、仅缺失时走包络。
   */
  useEffect(() => {
    if (state !== 'speaking' && state !== 'userSpeaking') {
      setLevel(0)
      return
    }
    let phase = 0
    const speaking = state === 'speaking'
    const timer = globalThis.setInterval(() => {
      phase += speaking ? 0.62 : 0.42
      const base = speaking ? 56 : 32
      const amplitude = speaking ? 26 : 16
      const value = base + Math.sin(phase) * amplitude + Math.sin(phase * 2.3) * 7
      setLevel(Math.max(0, Math.min(100, Math.round(value))))
    }, 120)
    return () => globalThis.clearInterval(timer)
  }, [state])

  return {
    state,
    level,
    partialText,
    assistantText,
    messages,
    error,
    degraded,
    limitReached,
    slowHint,
    elapsedMs,
    active: ACTIVE_STATES.has(state),
    start,
    hangup,
    suspend,
    resume,
    reset,
  }
}
