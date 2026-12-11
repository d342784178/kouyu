'use client'

/**
 * 语音轮次的机制层（L1）：采集 → 归档 → 一句只评估一次 → 释放。
 *
 * 第一性原理：一段录音的归属只由「哪一句发言」决定，与页面无关。
 * 改造前两个页面各写一遍同样的 Map + 取用即删，差异其实只有两处：
 *  - 键是什么：自主练习要等 onResult 才拿到文本，只能按 transcript 键；
 *    AI 对话先建 userMessage，按消息 id 键才能保证「同一句说两遍」不串音。
 *  - 参考表达从哪来：练习页用识别文本自对齐，AI 对话按已覆盖功能点取目标句。
 * 这两处是页面知识，留在页面；其余全部收在这里，否则两边迟早写歪
 * （历史事实：AI 对话曾因按文本查找而把同一段音频评估两次）。
 *
 * 三条不变量写死在本文件，不给开关：
 * 1) 取用即删：同一 key 第二次取返回 undefined，杜绝二次计费；
 * 2) 采集先于消费：onAudioCaptured 与 onResult 必须在同一个同步栈里，
 *    归档只做同步写入，绝不排微任务——排了 AI 对话就会拿到空音频；
 * 3) 卸载即清空：缓冲清掉、在途评估不写回，页面也就不会 patch 已离开的消息。
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import {
  assessPronunciationFromAudio,
  type PronunciationAudioInput,
} from '@/lib/scene-learning/utterance-analysis-client'
import type { UtteranceAnalysis } from '@/types'

export type PronunciationResult = Pick<
  UtteranceAnalysis,
  'pronunciation' | 'pronunciationBasis' | 'recordingUrl'
>

/** 采集到的这一句音频。音频是瞬时资源：只在采集那一刻拿得到。 */
export interface CapturedAudio {
  pcmBlob: Blob
  playableUrl?: string
  /** 采集实际采样率：评估接口必须按它解释 PCM，否则时长/音高整体失真。 */
  sampleRate?: number
}

export interface VoiceTurnBuffer {
  /**
   * 归档一段刚采集的音频。
   *
   * 给了 key 就直接进按 key 的表；不给先挂 pending——AI 对话是「音频先到、
   * 消息后建」，没有这一格，页面就得自己再存一份，等于把同一个真源拆成两半。
   */
  capture(audio: CapturedAudio, key?: string): void
  /** 把 pending 归到刚出现的 key 上；没有 pending 返回 null。 */
  bindPending(key: string): CapturedAudio | null
  /** 取用即删：同一 key 只可能取到一次。 */
  take(key: string): CapturedAudio | undefined
  /** 按链路键丢弃尚未消费的音频；不存在时无操作。 */
  discard(key: string): void
  /** 丢弃尚未绑定到消息 id 的 pending 音频。 */
  discardPending(): void
  /** 清空全部缓冲（卸载或换页）。 */
  clear(): void
  /** 当前缓冲条数：便于断言「评估后确实释放了」。 */
  size(): number
}

export function createVoiceTurnBuffer(): VoiceTurnBuffer {
  let pending: CapturedAudio | null = null
  const byKey = new Map<string, CapturedAudio>()
  return {
    capture(audio, key) {
      if (key) {
        byKey.set(key, audio)
        return
      }
      pending = audio
    },
    bindPending(key) {
      const audio = pending
      if (!audio) return null
      pending = null
      byKey.set(key, audio)
      return audio
    },
    take(key) {
      const audio = byKey.get(key)
      if (!audio) return undefined
      // 取用即删：留着会让同一句话的第二遍拿到第一遍的录音，
      // 评估结果与这次的发音对不上，而接口仍然 200——静默错误最难发现。
      byKey.delete(key)
      return audio
    },
    discard(key) {
      byKey.delete(key)
    },
    discardPending() {
      pending = null
    },
    clear() {
      pending = null
      byKey.clear()
    },
    size() {
      return byKey.size + (pending ? 1 : 0)
    },
  }
}

/**
 * 一句只评估一次。
 *
 * 抽成不依赖 React 的纯函数，是为了能直接验证三条边界：没采集到音频就不发请求、
 * 取用即删、采集采样率原样透传。抽不出来就只能靠浏览器手测，而手测永远测不到
 * 「第二次取用」这条最贵的分支。
 */
export async function assessCapturedOnce(
  buffer: VoiceTurnBuffer,
  key: string,
  input: {
    transcript: string
    references?: string[]
    assess: (input: PronunciationAudioInput) => Promise<PronunciationResult | null>
    /** 卸载判定：返回 false 时丢弃这次结果，页面拿不到可写回的值。 */
    isAlive?: () => boolean
  },
): Promise<PronunciationResult | null> {
  const audio = buffer.take(key)
  // 没有音频即跳过：没有这一段录音就不能凭空发一次评估请求，也不能因此阻塞对话。
  if (!audio) return null
  const result = await input.assess({
    pcmBlob: audio.pcmBlob,
    transcript: input.transcript,
    playableUrl: audio.playableUrl,
    references: input.references ?? [],
    sampleRate: audio.sampleRate,
  })
  if (input.isAlive && !input.isAlive()) return null
  return result
}

/** 一次发言的交接物：页面在 onTurn 里按自己的键取音频或直接评估。 */
export interface VoiceTurn {
  captured: VoiceTurnBuffer
  assessOnce: (
    key: string,
    input: { transcript: string; references?: string[] },
  ) => Promise<PronunciationResult | null>
}

export interface UseVoiceTurnOptions {
  lang?: string
  /**
   * 键语义必须显式声明：
   * - 'transcript'：采集时就已知这一句的文本（自主练习），直接按文本归档；
   * - 'pending'：音频先到、归属键后建（AI 对话），由页面在 onTurn 里 bindPending。
   * 不给默认值——默认值会让两个页面在不知情的情况下共用一种键，
   * 而键语义正是两者唯一真正的差异。
   */
  captureKey: 'transcript' | 'pending'
  /** 定稿发言。采集已归档，页面在这一步决定键和后续业务。 */
  onTurn: (text: string, turn: VoiceTurn) => void
  onError?: (error: string) => void
  /**
   * 是否让识别引擎顺带做发音评估（自主练习靠它强制走服务端识别以拿到 PCM）。
   * 注意这与本 hook 的 assessOnce 是两件事：引擎侧结果页面并不使用。
   */
  enablePronunciationAssessment?: boolean
}

export function useVoiceTurn(options: UseVoiceTurnOptions) {
  const { lang, captureKey, onTurn, onError, enablePronunciationAssessment = false } = options

  const bufferRef = useRef<VoiceTurnBuffer | null>(null)
  if (!bufferRef.current) bufferRef.current = createVoiceTurnBuffer()

  // StrictMode 下 effect 会跑两遍（挂载→清理→挂载）：存活标记必须由 effect 自己复位，
  // 否则第二次挂载后所有评估结果都会被当成「已卸载」丢掉。
  const aliveRef = useRef(true)

  const onTurnRef = useRef(onTurn)
  useEffect(() => { onTurnRef.current = onTurn }, [onTurn])
  const onErrorRef = useRef(onError)
  useEffect(() => { onErrorRef.current = onError }, [onError])

  /**
   * 同步归档。引擎在同一个调用栈里紧接着触发 onResult，
   * 页面此时必须已经能取到音频——这里一旦变成异步，AI 对话的发音评估就会拿到空音频。
   */
  const handleAudioCaptured = useCallback(
    (pcmBlob: Blob, transcript: string, playableUrl?: string, sampleRate?: number) => {
      bufferRef.current!.capture(
        { pcmBlob, playableUrl, sampleRate },
        captureKey === 'transcript' ? transcript : undefined,
      )
    },
    [captureKey],
  )

  const assessOnce = useCallback(
    (key: string, input: { transcript: string; references?: string[] }) =>
      assessCapturedOnce(bufferRef.current!, key, {
        ...input,
        assess: assessPronunciationFromAudio,
        isAlive: () => aliveRef.current,
      }),
    [],
  )

  // turn 必须先于 handleResult 构造：它被回调闭包直接引用，
  // 声明顺序颠倒会在模块初始化阶段触发块级作用域错误。
  const voice = useMemo<VoiceTurn>(
    () => ({ captured: bufferRef.current!, assessOnce }),
    [assessOnce],
  )

  const handleResult = useCallback(
    (transcript: string) => {
      onTurnRef.current(transcript, voice)
    },
    [voice],
  )

  const recognition = useSpeechRecognition({
    lang,
    onResult: handleResult,
    onError: (error: string) => { onErrorRef.current?.(error) },
    onAudioCaptured: handleAudioCaptured,
    enablePronunciationAssessment,
  })

  useEffect(() => {
    aliveRef.current = true
    return () => {
      // 卸载即清空：缓冲留在内存里只会等到下一次误取用。
      aliveRef.current = false
      bufferRef.current?.clear()
    }
  }, [])

  return {
    voice,
    isSupported: recognition.isSupported,
    isRecording: recognition.isRecording,
    isRecognizing: recognition.isRecognizing,
    isAssessing: recognition.isAssessing,
    interimTranscript: recognition.interimTranscript,
    interimConfirmedChars: recognition.interimConfirmedChars,
    audioLevel: recognition.audioLevel,
    startRecording: recognition.startRecording,
    stopRecording: recognition.stopRecording,
  }
}
