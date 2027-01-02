'use client'
import { useTranslations } from 'next-intl'
import { localizeRuntimeMessage } from '@/i18n/runtime-messages'

import { useState, useCallback, useRef, useEffect } from 'react'
import type { PronunciationAssessmentResult } from '@/types'
import { requestPronunciationAssessment } from '@/lib/scene-learning/utterance-analysis-client'
import { startStreamAsr, pcmBytesToWav, pcmBytesToBlob, type StreamAsrSession } from '@/lib/scene-learning/streaming-asr'
import { detectAsrCapability, getSpeechRecognitionCtor, type AsrCapability } from '@/lib/scene-learning/asr-capability'
import { composeDraft, type DraftState } from '@/lib/chat/draft-reveal'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

/**
 * 句末标点：出现它就说明"这一句说完了"，收尾窗口可以缩短到 sentenceSilenceTimeout。
 * 引号/括号收尾也认——ASR 有时把标点包在引号里。
 */
const TURN_SENTENCE_END = /[.!?。！？…]["')\]]?\s*$/

/**
 * 用户主动点停止后的定稿宽限（毫秒）。
 * 不再等服务端跑完端点检测（实测约 1.4s）：手上的 final + 半句已经是用户说的内容，
 * 留 250ms 只是给"最后一个分片刚发出的 final"一个到达机会。
 */
const STOP_COMMIT_GRACE_MS = 250

export interface UseSpeechRecognitionOptions {
  onResult: (transcript: string) => void
  onError?: (error: string) => void
  lang?: string
  /**
   * 收尾窗口（毫秒），默认 1000。没有句末标点时用它——用户可能只是换气、还没说完。
   * 句子边界由 ASR 判定；这个值只决定"ASR 判完一句后，再等多久没有下一句就认为这轮说完了"。
   * 注意与 asrEndpointMs 分开：同一个值同时驱动两套检测会让用户说完后白等两遍。
   */
  silenceTimeout?: number
  /**
   * 文本已以句末标点收尾时的收尾窗口（毫秒），默认 600。
   * 标点就是"这句话说完了"的现成信号：这时用户停顿通常不是在换气，没必要等满 silenceTimeout。
   * 取 600 而不是 0：给最后一个字的尾部音与 ASR 的 final 留出到达时间。
   */
  sentenceSilenceTimeout?: number
  /**
   * 云端 ASR 自身的断句阈值（毫秒），默认 400。
   * 直传 Speech_SegmentationSilenceTimeoutMs：静音多久算一句话说完。
   * 该值应显著小于 silenceTimeout——它负责"多快出字"，silenceTimeout 负责"多快收轮"。
   */
  asrEndpointMs?: number
  maxRecordingTime?: number
  /** 是否启用发音评估模式 */
  enablePronunciationAssessment?: boolean
  /** 发音评估的目标文本 */
  referenceText?: string
  /** 发音评估结果回调 */
  onPronunciationResult?: (result: PronunciationAssessmentResult) => void
  /** 捕获到的 16kHz Int16 PCM 音频回调（供外部做发音评估/分析） */
  onAudioCaptured?: (pcmBlob: Blob, transcript: string, playableUrl?: string, sampleRate?: number) => void
}

export interface BrowserCompatibility {
  hasSpeechRecognition: boolean
  hasGetUserMedia: boolean
  isSecureContext: boolean
  isSupported: boolean
  unsupportedReason?: string
}

export interface PermissionStatus {
  state: 'prompt' | 'granted' | 'denied' | 'unknown'
  canRequest: boolean
}

export interface UseSpeechRecognitionReturn {
  isSupported: boolean
  isRecording: boolean
  isRecognizing: boolean
  /**
   * 本轮实际使用的采集/识别模式。
   * 为什么必须暴露：useAzureFallback 只表达"原生引擎不可用"，而同一个页面
   * 打开发音评估后实际走的是流式（需要整段 PCM），两者可以不一致——
   * 界面若拿 useAzureFallback 当引擎标签，就会显示 "native" 却在跑流式，
   * 排查时把人引到完全错误的方向。模式必须以真实分支为准。
   */
  recordingMode: 'native' | 'streaming' | 'assessment'
  /** 这一轮到目前为止的完整草稿（已定稿句子 + 正在判定的半句）。 */
  interimTranscript: string
  /**
   * interimTranscript 中已被识别器定稿的字符数（UTF-16 口径）。
   * 草稿气泡据此把「已确认 / 可能还会变」分开着色；0 表示一个都没定稿。
   */
  interimConfirmedChars: number
  startRecording: () => Promise<void>
  stopRecording: () => void
  error: string | null
  audioLevel: number
  browserCompatibility: BrowserCompatibility
  permissionStatus: PermissionStatus
  checkPermission: () => Promise<PermissionStatus>
  requestPermission: () => Promise<boolean>
  useAzureFallback: boolean
  /** 发音评估结果 */
  pronunciationResult: PronunciationAssessmentResult | null
  /** 是否正在进行发音评估 */
  isAssessing: boolean
  /** 录音音频 Blob URL */
  recordingUrl: string | null
  /** 录音音频是否正在播放 */
  isPlaying: boolean
  /** 播放录音 */
  playRecording: () => void
  /** 暂停录音播放 */
  pauseRecording: () => void
}

// ============================================================
// 浏览器检测工具函数
// ============================================================

/**
 * 把能力层的探测结果投影成组件协议。
 * 判定只在 asr-capability 里发生一次，这里不重复任何 UA / API 判断。
 */
function toBrowserCompatibility(cap: AsrCapability): BrowserCompatibility {
  return {
    hasSpeechRecognition: cap.hasNativeApi,
    hasGetUserMedia: cap.hasUserMedia,
    isSecureContext: cap.isSecureContext,
    isSupported: cap.isSupported,
    unsupportedReason: cap.unsupportedReason,
  }
}

// ============================================================
// 音频电平检测工具函数
// ============================================================

interface AudioLevelDetector {
  audioContext: AudioContext
  analyser: AnalyserNode
  stream: MediaStream
  cleanup: () => void
}

/**
 * 创建音频电平检测器
 * 使用 RMS（均方根）算法计算音量，兼容所有浏览器
 */
async function createAudioLevelDetector(
  onLevelUpdate: (level: number) => void,
  existingStream?: MediaStream
): Promise<AudioLevelDetector> {
  // 使用现有 stream 或创建新的
  const stream = existingStream || await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  })

  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
  const audioContext = new AudioContextClass()
  const analyser = audioContext.createAnalyser()
  const microphone = audioContext.createMediaStreamSource(stream)
  microphone.connect(analyser)
  
  // 配置分析器
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = 0.3

  const timeDomainData = new Uint8Array(analyser.fftSize)
  let animationFrameId: number | null = null

  const updateLevel = () => {
    // 使用时域数据计算 RMS 音量（更可靠，兼容所有浏览器）
    analyser.getByteTimeDomainData(timeDomainData)
    let sum = 0
    for (let i = 0; i < timeDomainData.length; i++) {
      const normalized = (timeDomainData[i] - 128) / 128
      sum += normalized * normalized
    }
    const rms = Math.sqrt(sum / timeDomainData.length)
    const level = Math.round(rms * 100) // 转换为 0-100 范围
    
    onLevelUpdate(level)
    animationFrameId = requestAnimationFrame(updateLevel)
  }

  updateLevel()

  return {
    audioContext,
    analyser,
    stream,
    cleanup: () => {
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId)
      }
      audioContext.close()
      // 只清理自己创建的 stream，不清理传入的
      if (!existingStream) {
        stream.getTracks().forEach(track => track.stop())
      }
    }
  }
}

// ============================================================
// 主 Hook
// ============================================================

export function useSpeechRecognition({
  onResult,
  onError,
  lang = 'en-US',
  silenceTimeout = 1000,
  sentenceSilenceTimeout = 600,
  asrEndpointMs = 900,
  maxRecordingTime = 30000,
  enablePronunciationAssessment = false,
  referenceText = '',
  onPronunciationResult,
  onAudioCaptured,
}: UseSpeechRecognitionOptions): UseSpeechRecognitionReturn {
  const t = useTranslations('runtime')
  // 状态
  const [browserCompatibility, setBrowserCompatibility] = useState<BrowserCompatibility>({
    hasSpeechRecognition: false,
    hasGetUserMedia: false,
    isSecureContext: false,
    isSupported: false,
    unsupportedReason: undefined
  })
  const [isRecording, setIsRecording] = useState(false)
  const [isRecognizing, setIsRecognizing] = useState(false)
  // 草稿 = 一段连续文本 + 其中已定稿的字符数。必须合成一个 state：
  // 分成两个 state 时，两处 set 之间可能渲染出「新文本 + 旧长度」，尾词边界会切错字。
  const [draft, setDraft] = useState<DraftState>({ text: '', confirmedChars: 0 })
  const interimTranscript = draft.text
  /** 所有清空点共用：文本和定稿长度必须一起归零，漏一个就会把上一轮的长度带进下一轮。 */
  function resetInterim() {
    setDraft({ text: '', confirmedChars: 0 })
  }
  const [error, setError] = useState<string | null>(null)
  const [audioLevel, setAudioLevel] = useState(0)
  /** 电平只驱动波形：60Hz 逐帧 setState 会穿透整棵消息树，节流到 ~15Hz（P-15） */
  const lastAudioLevelAtRef = useRef(0)
  function publishAudioLevel(level: number) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (now - lastAudioLevelAtRef.current < 60) return
    lastAudioLevelAtRef.current = now
    setAudioLevel(level)
  }
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>({
    state: 'unknown',
    canRequest: true
  })
  const [useAzureFallback, setUseAzureFallback] = useState(false)
  const [pronunciationResult, setPronunciationResult] = useState<PronunciationAssessmentResult | null>(null)
  const [isAssessing, setIsAssessing] = useState(false)
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  // Refs
  const recognitionRef = useRef<any>(null)
  const finalTranscriptRef = useRef<string>('')
  const interimTranscriptRef = useRef<string>('')
  const hasResultRef = useRef<boolean>(false)
  const recordingTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const streamAsrRef = useRef<StreamAsrSession | null>(null)
  // 当前录音模式：决定停止时由谁定稿（ASR 端点检测 or 本地提交）
  const recordingModeRef = useRef<'native' | 'streaming' | 'assessment'>('native')
  // 同一事实的可渲染副本：ref 改了不会触发重渲染，界面拿不到。
  // 两者必须同步更新，所以只走 setMode() 这一个入口——分别赋值迟早会漏掉一边。
  const [recordingMode, setRecordingMode] = useState<'native' | 'streaming' | 'assessment'>('native')
  const setMode = useCallback((mode: 'native' | 'streaming' | 'assessment') => {
    recordingModeRef.current = mode
    setRecordingMode(mode)
  }, [])
  // 会话身份：每次起录自增。定时器/回调闭包一律先比对身份再动手，
  // 否则"停→立刻重开"时旧闭包会杀掉新会话（first-principles：跨会话共享的可变状态必须带世代）。
  const sessionSeqRef = useRef(0)
  const activeSessionRef = useRef<number>(0)
  // 原生识别器的会话身份。recognition 实例在整个 hook 生命周期内只建一次，
  // 但它的 onend/onerror 是异步到达的：用户"停→立刻重开"时，旧实例的 onend
  // 可能落在新会话已经开始之后。onend 里要 cleanup()（归还硬件），
  // 所以必须能判断"这条 end 属于哪一次录音"，否则会拆掉新会话的资源。
  const nativeSessionRef = useRef(0)
  // 上游中止句柄：卸载/重新起录时统一 abort，断开 fetch 与 SSE 读循环
  const abortRef = useRef<AbortController | null>(null)
  // 收尾窗口：从「麦克风真正静下来」开始计时，窗口内又开口就作废。
  // 计时起点必须是采集端的静音判定，不能是 ASR 的 final——见 onVoiceActivity 的说明。
  const finalSilenceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 当前流式会话的"立刻定稿"入口：用户主动停止时不必等服务端跑完端点检测。
  // 由 startStreamingRecording 在定义 commitStreaming 后写入，cleanup 统一置空。
  const commitNowRef = useRef<(() => void) | null>(null)
  // 当前是否有人在说话（逐帧 RMS，来自采集端）。收尾计时的唯一依据。
  const voiceActiveRef = useRef(false)
  const onResultRef = useRef(onResult)
  const onErrorRef = useRef(onError)
  const onPronunciationResultRef = useRef(onPronunciationResult)
  const onAudioCapturedRef = useRef(onAudioCaptured)
  const audioLevelDetectorRef = useRef<AudioLevelDetector | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const isRecordingRef = useRef<boolean>(false)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const enablePronunciationAssessmentRef = useRef(enablePronunciationAssessment)
  const referenceTextRef = useRef(referenceText)
  const recordingAudioRef = useRef<HTMLAudioElement | null>(null)
  const originalAudioRef = useRef<Blob | null>(null)

  useEffect(() => {
    onResultRef.current = onResult
  }, [onResult])

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  /** 回调与 state 共用一个出口：对调用方展示当前语言，内部仍保留规范中文事实。 */
  const emitError = useCallback((message: string) => {
    if (message) onErrorRef.current?.(localizeRuntimeMessage(message, t))
  }, [t])

  useEffect(() => {
    onPronunciationResultRef.current = onPronunciationResult
  }, [onPronunciationResult])

  // "调用方需要音频"是一个独立的引擎选择依据，不能隐含在 enablePronunciationAssessment 里。
  // 事实：原生 Web Speech API 只给文本，永远拿不到 PCM。
  // 所以只要有人注册了 onAudioCaptured（页面要自己做发音评估），就必须走服务端流式，
  // 否则回调永远不会被调用，页面侧显示"发音分析（无音频）"——静默降级，没有任何报错。
  const needsAudioRef = useRef(false)
  useEffect(() => {
    onAudioCapturedRef.current = onAudioCaptured
    needsAudioRef.current = !!onAudioCaptured
  }, [onAudioCaptured])

  useEffect(() => {
    enablePronunciationAssessmentRef.current = enablePronunciationAssessment
  }, [enablePronunciationAssessment])

  useEffect(() => {
    referenceTextRef.current = referenceText
  }, [referenceText])

  // 初始化：检测浏览器兼容性
  useEffect(() => {
    const capability = detectAsrCapability()
    const compatibility = toBrowserCompatibility(capability)

    console.log('[useSpeechRecognition] 能力探测:', {
      engine: capability.engine,
      hasNativeApi: capability.hasNativeApi,
      userAgent: navigator.userAgent
    })

    setBrowserCompatibility(compatibility)

    // 引擎选择只由能力层决定：原生可用就用原生，否则（含已知失效的国产浏览器）走云端
    const useFallback = capability.engine === 'cloud'
    setUseAzureFallback(useFallback)

    if (!capability.isSupported) {
      console.log('[useSpeechRecognition] 浏览器不支持:', capability.unsupportedReason)
      return
    }

    if (useFallback) {
      console.log('[useSpeechRecognition] 使用服务端流式识别模式')
      return
    }

    const SpeechRecognition = getSpeechRecognitionCtor()
    if (!SpeechRecognition) return

    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = lang

    // 停顿/断句完全由 ASR 的 isFinal 端点检测负责，不再手写静音定时器。
    recognition.onresult = (event: any) => {
      let finalText = ''
      let interimText = ''

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript
        if (event.results[i].isFinal) {
          finalText += transcript
        } else {
          interimText += transcript
        }
      }

      // 只有 isFinal 才进正文：interim 是 ASR 的草稿，永远不当作识别结果提交
      if (finalText) {
        finalTranscriptRef.current += finalText
      }
      if (interimText) {
        interimTranscriptRef.current = interimText
        // 原生引擎只把「当前半句」放在 interim 里，已 final 的句子已移出——这段全都未定稿。
        setDraft({ text: interimText, confirmedChars: 0 })
      }

      // 有两类"停顿"，必须分开处理：
      //  1) 句内停顿 —— ASR 不给 isFinal，只是 interim 不再更新。这种停顿不能切句。
      //  2) 句尾停顿 —— ASR 给 isFinal，说明它自己已经判定这句说完了。
      // 所以：只有 isFinal 才起"收尾窗口"；一旦又有 interim（用户接着说话）立刻取消窗口。
      // 定时器语义从"猜停顿"变成"等下一句"，长度 = silenceTimeout。
      if (interimText.trim()) {
        if (finalSilenceRef.current) {
          clearTimeout(finalSilenceRef.current)
          finalSilenceRef.current = null
        }
      }

      if (finalText.trim()) {
        if (finalSilenceRef.current) clearTimeout(finalSilenceRef.current)
        finalSilenceRef.current = setTimeout(() => {
          finalSilenceRef.current = null
          const transcript = finalTranscriptRef.current.trim()
          if (!transcript) return
          hasResultRef.current = true
          onResultRef.current(transcript)
          try {
            recognition.stop()
          } catch (_) {}
        }, TURN_SENTENCE_END.test(finalText.trim()) ? sentenceSilenceTimeout : silenceTimeout)
      }
    }

    recognition.onerror = (event: any) => {
      let errorMessage = '语音识别失败，请重试'

      switch (event.error) {
        case 'audio-capture':
          errorMessage = '无法访问麦克风，请检查麦克风权限和设备'
          break
        case 'not-allowed':
          errorMessage = '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风'
          break
        case 'network':
          errorMessage = '网络错误，语音识别服务不可用'
          break
        case 'aborted':
          errorMessage = ''
          break
        case 'no-speech':
          errorMessage = '未检测到语音，请重试'
          break
        default:
          errorMessage = `语音识别失败: ${event.error}`
      }

      if (errorMessage) {
        setError(errorMessage)
        emitError(errorMessage)
      }
      hasResultRef.current = false
      setIsRecording(false)
      isRecordingRef.current = false
      // 识别器自己结束了（no-speech / network / 浏览器侧终止）也必须归还硬件。
      // 这条路径此前只改状态、不释放：音量检测器的 AudioContext、rAF 循环和
      // 我们自己开的那路 getUserMedia 会一直挂着，麦克风指示灯不灭，
      // 直到下一次起录把 refs 覆盖掉——那一路就永久泄漏了。
      // 带身份判断：这条 error 若属于已被新会话取代的旧实例，不能动新会话的资源。
      if (activeSessionRef.current === nativeSessionRef.current) {
        activeSessionRef.current = 0
        cleanup()
      }
    }

    recognition.onend = () => {
      // 浏览器可能在我们的收尾窗口之前就结束识别（continuous 模式会周期性重启），
      // 此时把 ASR 已判定的 final 文本兜底交出去，避免整句丢失。
      if (finalSilenceRef.current) {
        clearTimeout(finalSilenceRef.current)
        finalSilenceRef.current = null
      }
      const pending = finalTranscriptRef.current.trim()
      if (pending && !hasResultRef.current) {
        hasResultRef.current = true
        onResultRef.current(pending)
      }

      if (!hasResultRef.current && !pending && !interimTranscriptRef.current) {
        setError('未检测到语音，请重试')
      }
      hasResultRef.current = false
      finalTranscriptRef.current = ''
      interimTranscriptRef.current = ''
      resetInterim()
      setIsRecording(false)
      isRecordingRef.current = false
      if (recordingTimeoutRef.current) {
        clearTimeout(recordingTimeoutRef.current)
        recordingTimeoutRef.current = null
      }
      // 同上：onend 是原生识别的终点，硬件必须在这里归还。
      // 同样带身份判断——旧实例的 onend 迟到时不能拆掉新会话。
      if (activeSessionRef.current === nativeSessionRef.current) {
        activeSessionRef.current = 0
        cleanup()
      }
    }

    recognitionRef.current = recognition

    return () => {
      try {
        recognition.stop()
      } catch (_) {}
      if (recordingTimeoutRef.current) {
        clearTimeout(recordingTimeoutRef.current)
      }
    }
  }, [lang])

  const checkPermission = useCallback(async (): Promise<PermissionStatus> => {
    if (!navigator.permissions) {
      return { state: 'unknown', canRequest: true }
    }

    try {
      const result = await navigator.permissions.query({ name: 'microphone' as PermissionName })
      const status: PermissionStatus = {
        state: result.state as 'prompt' | 'granted' | 'denied',
        canRequest: result.state !== 'denied'
      }
      setPermissionStatus(status)
      return status
    } catch {
      return { state: 'unknown', canRequest: true }
    }
  }, [])

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (!browserCompatibility.hasGetUserMedia) {
      const msg = '浏览器不支持麦克风访问'
      setError(msg)
      emitError(msg)
      return false
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach(track => track.stop())
      setPermissionStatus({ state: 'granted', canRequest: false })
      return true
    } catch (err) {
      let errorMessage = '无法访问麦克风'
      if (err instanceof Error) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          errorMessage = '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风'
          setPermissionStatus({ state: 'denied', canRequest: false })
        } else if (err.name === 'NotFoundError') {
          errorMessage = '未找到麦克风设备'
        } else if (err.name === 'NotReadableError') {
          errorMessage = '麦克风被其他应用占用'
        }
      }
      setError(errorMessage)
      emitError(errorMessage)
      return false
    }
  }, [browserCompatibility.hasGetUserMedia])

  // 释放全部硬件与网络资源：麦克风轨道、AudioContext、rAF 循环、上传会话、
  // SSE 连接、定时器。幂等，重复调用无副作用。
  // 单独抽出来的理由：停止录音、路由切走、整页关闭三条路径要释放的是同一批资源，
  // 之前各写一份，卸载那条漏了 audioLevelDetector——于是每进一次页面都会留下
  // 一个永不停止的 rAF 循环和一个 running 的 AudioContext（实测切走后 rAF 仍在增长）。
  const releaseResources = useCallback(() => {
    activeSessionRef.current = 0
    sessionSeqRef.current += 1

    if (abortRef.current) {
      try { abortRef.current.abort() } catch (_) {}
      abortRef.current = null
    }
    if (streamAsrRef.current) {
      try { streamAsrRef.current.abort() } catch (_) {}
      streamAsrRef.current = null
    }
    if (finalSilenceRef.current) {
      clearTimeout(finalSilenceRef.current)
      finalSilenceRef.current = null
    }
    if (recordingTimeoutRef.current) {
      clearTimeout(recordingTimeoutRef.current)
      recordingTimeoutRef.current = null
    }
    if (audioLevelDetectorRef.current) {
      try { audioLevelDetectorRef.current.cleanup() } catch (_) {}
      audioLevelDetectorRef.current = null
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => { try { t.stop() } catch (_) {} })
      mediaStreamRef.current = null
    }
    if (mediaRecorderRef.current) {
      try { mediaRecorderRef.current.stop() } catch (_) {}
      mediaRecorderRef.current = null
    }
    try { recognitionRef.current?.stop() } catch (_) {}
  }, [])

  // 软释放：只收硬件与定时器，不 abort 上传流。
  // 和 releaseResources 的区别是唯一且关键的：流式路径的 final/done 还在路上，
  // abort 掉会把尾巴整段丢掉。所以"录制自然结束"走这里，"用户离开/换会话"走硬释放。
  // 幂等：多处终点（stopRecording、onend、onstop、finish）都会调。
  const cleanup = useCallback(() => {
    // 清理音频检测器
    if (audioLevelDetectorRef.current) {
      audioLevelDetectorRef.current.cleanup()
      audioLevelDetectorRef.current = null
    }
    
    // 清理媒体流
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop())
      mediaStreamRef.current = null
    }
    
    // 清理录音器
    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.stop()
      } catch (_) {}
      mediaRecorderRef.current = null
    }
    
    // 清理定时器
    if (recordingTimeoutRef.current) {
      clearTimeout(recordingTimeoutRef.current)
      recordingTimeoutRef.current = null
    }
    if (streamAsrRef.current) {
      streamAsrRef.current.stop()
      streamAsrRef.current = null
    }
    if (finalSilenceRef.current) {
      clearTimeout(finalSilenceRef.current)
      finalSilenceRef.current = null
    }
    commitNowRef.current = null
    
    setAudioLevel(0)
  }, [])

  // 离开页面就释放：组件卸载（SPA 切页）与整页关闭/隐藏两条路径。
  // 第一性：麦克风是进程级独占资源，生命周期由"这个 hook 是否还在用"决定，
  // 而不是由"用户有没有点停止"决定。卸载时若只信任 React 的 cleanup，
  // 会把"浏览器要销毁文档"这种没有下一帧的场景交给 likely 不会跑完的异步清理，
  // 所以 pagehide 也走同一条 releaseResources（幂等，重复调用无害）。
  useEffect(() => {
    // persisted=true 表示进 bfcache，页面还会被原样恢复（含录音），此时不能拆资源
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return
      releaseResources()
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.removeEventListener('pagehide', handlePageHide)
      releaseResources()
    }
  }, [releaseResources])

  // 发音评估录音：发音评估必须拿到整段完整 PCM，只能录完再一次性上传，
  // 因此这里保留 MediaRecorder；停顿不在此判定，用户手动停止或达到 maxRecordingTime 才结束。
  const startAssessmentRecording = useCallback(async () => {
    console.log('[useSpeechRecognition] 启动发音评估录音模式')
    setMode('assessment')
    // 评估模式同样带会话身份：onstop 里要发一次整段上传，
    // 用户中途离开页面时这次上传必须作废，否则会一边卸载一边发请求、还回写已卸载的 state。
    const mySession = ++sessionSeqRef.current
    activeSessionRef.current = mySession
    const isCurrent = () => activeSessionRef.current === mySession

    try {
      hasResultRef.current = false
      finalTranscriptRef.current = ''
      interimTranscriptRef.current = ''
      setIsRecording(true)
      isRecordingRef.current = true
      setError(null)
      resetInterim()
      audioChunksRef.current = []

      // 获取麦克风权限
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 16000
        }
      })
      mediaStreamRef.current = stream
      console.log('[useSpeechRecognition] 麦克风权限已获取')

      // 创建 MediaRecorder
      const mimeType = MediaRecorder.isTypeSupported('audio/wav')
        ? 'audio/wav'
        : MediaRecorder.isTypeSupported('audio/webm;codecs=pcm')
          ? 'audio/webm;codecs=pcm'
          : 'audio/webm;codecs=opus'

      const mediaRecorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 128000
      })
      mediaRecorderRef.current = mediaRecorder

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data)
        }
      }

      mediaRecorder.onstop = async () => {
        console.log('[useSpeechRecognition] 录音停止，发送到服务端处理...')
        // 卸载/重开后到来的 onstop：采集已作废，不再上传、不再改 state
        if (!isCurrent()) return

        setIsRecording(false)
        isRecordingRef.current = false
        
        // 保存录音 Blob 并创建播放 URL
        if (audioChunksRef.current && audioChunksRef.current.length > 0) {
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType })
          originalAudioRef.current = audioBlob
          const url = URL.createObjectURL(audioBlob)
          setRecordingUrl(url)
        }
        
        cleanup()

        if (!audioChunksRef.current || audioChunksRef.current.length === 0) {
          setError('未检测到录音数据，请重试')
          return
        }

        try {
          // 解码音频并转换为 PCM
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType })
          const arrayBuffer = await audioBlob.arrayBuffer()

          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
          const offlineCtx = new AudioContextClass()
          // decodeAudioData 拿到的 AudioBuffer 是独立内存，decode 完就可以关上下文。
          // 不关的话每次发音评估都留下一个 running 的 AudioContext（Chrome 同域上限 ~6 个，
          // 之后 new AudioContext() 直接抛错，表现为"评了几次之后录音打不开"）。
          let decoded: AudioBuffer
          try {
            decoded = await offlineCtx.decodeAudioData(arrayBuffer)
          } finally {
            try { void offlineCtx.close() } catch (_) {}
          }

          // 转换为 16kHz 单声道 16bit PCM。
          //
          // 重采样必须交给浏览器做：按步长抽点是无抗混叠抽取，48k→16k 时
          // 8~24kHz 的能量会整体折叠进 0~8kHz 语音带，形成金属音/嘶声，
          // 而发音评估正是靠音素频谱判分的——这一步错了，后面全都白算。
          // OfflineAudioContext 用的是浏览器自带的 SRC（带低通抗混叠），
          // 并且是离线渲染，不占实时音频设备。
          const targetSampleRate = 16000
          const sourceSampleRate = decoded.sampleRate
          let sourceData: Float32Array
          if (sourceSampleRate === targetSampleRate) {
            sourceData = decoded.getChannelData(0)
          } else {
            const frames = Math.max(1, Math.ceil(decoded.duration * targetSampleRate))
            const offline = new OfflineAudioContext(1, frames, targetSampleRate)
            const node = offline.createBufferSource()
            node.buffer = decoded
            node.connect(offline.destination)
            node.start()
            const rendered = await offline.startRendering()
            sourceData = rendered.getChannelData(0)
          }
          const pcmLength = sourceData.length
          const pcmInt16 = new Int16Array(pcmLength)

          for (let i = 0; i < pcmLength; i++) {
            const sample = Math.max(-1, Math.min(1, sourceData[i]))
            pcmInt16[i] = sample < 0 ? sample * 32768 : sample * 32767
          }

          const pcmBlob = new Blob([pcmInt16.buffer], { type: 'audio/pcm' })

          // 判断是否启用发音评估模式
          if (enablePronunciationAssessmentRef.current && referenceTextRef.current) {
            // 发音评估模式
            setIsAssessing(true)
            console.log('[useSpeechRecognition] 发音评估模式，目标文本:', referenceTextRef.current)

            // 能力层：formData 拼装 + 结果解析由共享函数完成；
            // 本 hook 保留自己的编排：拿 recognizedText 回传，并在失败时降级到普通识别。
            const { success, recognizedText, assessment } = await requestPronunciationAssessment(
              pcmBlob,
              referenceTextRef.current,
              targetSampleRate,
            )
            console.log('[useSpeechRecognition] 发音评估结果:', { success, recognizedText })

            if (success && assessment) {
              setPronunciationResult(assessment)
              onPronunciationResultRef.current?.(assessment)

              // 同时返回识别的文本
              if (recognizedText) {
                finalTranscriptRef.current = recognizedText
                hasResultRef.current = true
                onResultRef.current(recognizedText)
                onAudioCapturedRef.current?.(
                  pcmBlob,
                  recognizedText,
                  originalAudioRef.current ? URL.createObjectURL(originalAudioRef.current) : undefined
                )
              }
            }
            setIsAssessing(false)
          } else {
            // 普通语音识别模式
            setIsRecognizing(true)
            
            const formData = new FormData()
            formData.append('audio', pcmBlob, 'recording.pcm')
            formData.append('sampleRate', String(targetSampleRate))

            const response = await fetch('/api/speech/recognize', {
              method: 'POST',
              body: formData,
            })

            if (!response.ok) {
              if (await handleQuotaResponse(response)) throw new Error('语音额度已用完')
              let errMsg = '语音识别失败'
              try {
                const errData = await response.json()
                errMsg = errData.error || errMsg
              } catch (_) {
                errMsg = `语音识别失败 (HTTP ${response.status})`
              }
              throw new Error(errMsg)
            }

            const result = await response.json()
            console.log('[useSpeechRecognition] 识别结果:', result.transcript)

            if (result.transcript) {
              finalTranscriptRef.current = result.transcript
              hasResultRef.current = true
              onResultRef.current(result.transcript)
              onAudioCapturedRef.current?.(
                pcmBlob,
                result.transcript,
                originalAudioRef.current ? URL.createObjectURL(originalAudioRef.current) : undefined
              )
            }
            setIsRecognizing(false)
          }
        } catch (err) {
          console.error('[useSpeechRecognition] 服务端处理失败:', err)
          const errorMessage = err instanceof Error ? err.message : '处理失败'
          setError(errorMessage)
          emitError(errorMessage)
          setIsRecognizing(false)
          setIsAssessing(false)
        }
      }

      // 启动录音
      mediaRecorder.start(1000)
      console.log('[useSpeechRecognition] MediaRecorder 已启动')

      // 音频电平仅驱动 UI 波形，不参与停顿判定。
      // 复用已经打开的那路流：再调一次 getUserMedia 可能拿到另一个设备，
      // 而且会多占一路麦克风。复用后轨道由 cleanup() 统一停。
      audioLevelDetectorRef.current = await createAudioLevelDetector((level) => {
        publishAudioLevel(level)
      }, mediaStreamRef.current || undefined)

      // 设置最大录音时长
      recordingTimeoutRef.current = setTimeout(() => {
        console.log('[useSpeechRecognition] 达到最大录音时长，停止录音')
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          mediaRecorderRef.current.stop()
        }
      }, maxRecordingTime)

    } catch (err) {
      console.error('[useSpeechRecognition] 启动录音失败:', err)
      let errorMessage = '无法访问麦克风，请检查麦克风权限和设备'

      if (err instanceof Error) {
        if (err.name === 'NotAllowedError') {
          errorMessage = '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风'
        } else if (err.name === 'NotFoundError') {
          errorMessage = '未找到麦克风设备，请连接麦克风后重试'
        }
      }

      setError(errorMessage)
      emitError(errorMessage)
      setIsRecording(false)
      isRecordingRef.current = false
      cleanup()
    }
  }, [maxRecordingTime, cleanup])

  // 原生 Web Speech API 模式
  const startNativeRecording = useCallback(async () => {
    setMode('native')
    // 本次录音的身份：onend/onerror 靠它判断自己是否还属于当前会话
    nativeSessionRef.current = ++sessionSeqRef.current
    activeSessionRef.current = nativeSessionRef.current
    if (!browserCompatibility.isSupported) {
      const msg = browserCompatibility.unsupportedReason || '您的浏览器不支持语音识别'
      setError(msg)
      emitError(msg)
      return
    }

    if (!recognitionRef.current) {
      const msg = '语音识别初始化失败，请刷新页面重试'
      setError(msg)
      emitError(msg)
      return
    }

    if (isRecording) return

    try {
      hasResultRef.current = false
      finalTranscriptRef.current = ''
      interimTranscriptRef.current = ''
      setIsRecording(true)
      isRecordingRef.current = true
      setError(null)
      resetInterim()

      // 获取麦克风权限
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      mediaStreamRef.current = stream
      setPermissionStatus({ state: 'granted', canRequest: false })

      // 启动音频电平检测
      audioLevelDetectorRef.current = await createAudioLevelDetector((level) => {
        publishAudioLevel(level)
      }, stream)

      // 启动语音识别
      recognitionRef.current.start()
      console.log('[useSpeechRecognition] 原生语音识别已启动')

      // 设置最大录音时长
      recordingTimeoutRef.current = setTimeout(() => {
        if (recognitionRef.current) {
          try {
            const transcript = finalTranscriptRef.current || interimTranscriptRef.current
            if (transcript.trim()) {
              hasResultRef.current = true
              onResultRef.current(transcript.trim())
            }
            recognitionRef.current.stop()
          } catch (_) {}
        }
      }, maxRecordingTime)

    } catch (err) {
      console.error('[useSpeechRecognition] 启动录音失败:', err)
      let errorMessage = '无法访问麦克风，请检查麦克风权限和设备'

      if (err instanceof Error) {
        if (err.name === 'NotReadableError') {
          errorMessage = '麦克风设备被占用或故障，请检查是否有其他应用正在使用麦克风'
        } else if (err.name === 'NotAllowedError') {
          errorMessage = '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风'
        } else if (err.name === 'NotFoundError') {
          errorMessage = '未找到麦克风设备，请连接麦克风后重试'
        } else {
          errorMessage = err.message
        }
      }

      setError(errorMessage)
      emitError(errorMessage)
      setIsRecording(false)
      isRecordingRef.current = false
      cleanup()
    }
  }, [browserCompatibility, isRecording, maxRecordingTime, cleanup])

  // 流式语音识别：边录边把 16kHz PCM 推给服务端，final 由 ASR 端点检测触发。
  // 前端不做任何静音计时——停顿多长算一句，由 ASR 的 segmentationMs 决定。
  const startStreamingRecording = useCallback(async () => {
    console.log('[useSpeechRecognition] 启动流式语音识别模式，asrEndpointMs:', asrEndpointMs, 'silenceTimeout:', silenceTimeout)
    setMode('streaming')

    try {
      const mySession = ++sessionSeqRef.current
      activeSessionRef.current = mySession
      hasResultRef.current = false
      finalTranscriptRef.current = ''
      interimTranscriptRef.current = ''
      setIsRecording(true)
      isRecordingRef.current = true
      // 流式期间用户仍然在说话：这是"录音中"，不是"识别中"。
      // 之前在这里置 true 会让停止按钮被 disabled 掉，用户只能等 30s 超时。
      setIsRecognizing(false)
      setError(null)
      resetInterim()

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })

      // 起录期间用户可能已经点了停止/重开：此时本次启动必须整体作废，不能留下僵尸会话
      if (activeSessionRef.current !== mySession || !isRecordingRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      mediaStreamRef.current = stream
      setPermissionStatus({ state: 'granted', canRequest: false })

      audioLevelDetectorRef.current = await createAudioLevelDetector((level) => {
        publishAudioLevel(level)
      }, stream)

      // 新会话换新的中止句柄：旧连接的 abort 不会波及本次
      abortRef.current?.abort()
      const localAbort = new AbortController()
      abortRef.current = localAbort

      // 所有回调先过这道闸：只有当前会话还能改状态
      const isCurrent = () => activeSessionRef.current === mySession

      /** 清掉收尾窗口（只清定时器，不提交）。 */
      const cancelTurnTimer = () => {
        if (finalSilenceRef.current) {
          clearTimeout(finalSilenceRef.current)
          finalSilenceRef.current = null
        }
      }
      /**
       * 从此刻起等收尾窗口；期间任何新话音都会把它作废（见 onVoiceActivity）。
       * 窗口长度分两档：已经以句末标点收尾就是"说完了"，等 sentenceSilenceTimeout（600ms）；
       * 没有标点则可能只是换气，按 silenceTimeout（1000ms）留足余地。
       */
      const armTurnTimer = () => {
        cancelTurnTimer()
        const text = finalTranscriptRef.current.trim()
        const delay = TURN_SENTENCE_END.test(text) ? sentenceSilenceTimeout : silenceTimeout
        finalSilenceRef.current = setTimeout(() => commitStreaming(), delay)
      }

      // 本会话的收尾出口。定时器与音频会话的释放都交给 cleanup()（它幂等地做同一批事），
      // 这里只补一件 cleanup() 做不到的事：abort 而不是 stop。
      // stop 还要把残留分片发完并等 done，而走到 finish 时这一轮已经定稿，继续上传只是浪费。
      const finish = () => {
        if (!isCurrent()) return
        commitNowRef.current = null
        activeSessionRef.current = 0
        setIsRecognizing(false)
        setIsRecording(false)
        isRecordingRef.current = false
        const live = streamAsrRef.current
        streamAsrRef.current = null
        live?.abort()
        cleanup()
      }

      // 提交本轮文本：交给业务层 → 打包 WAV 供回放/评估 → 收尾
      const commitStreaming = () => {
        finalSilenceRef.current = null
        if (!isCurrent()) return
        const trimmed = finalTranscriptRef.current.trim()
        if (!trimmed) {
          // 用户点「停止」时流式会话才刚 endSession：分片排空 + 封口 POST + 服务端端点检测
          // 通常要 1s 以上，远慢于 STOP_COMMIT_GRACE_MS(250ms)。此时 final 还没回来，
          // 绝不能在这里 finish()/abort 会话——那会把即将到达的 final 一起丢掉，
          // 表现为「点完录音结束没有任何反应」。定稿与「未检测到语音」都交给 onDone：
          // 它要么带着迟到的 final 调 commitStreaming()，要么明确报错后 finish()。
          return
        }
        hasResultRef.current = true
        resetInterim()
        // 提交即消费：不清空的话，迟到的 onFinal 会把旧句再拼一遍提交（重复消息根因）
        finalTranscriptRef.current = ''

        // 音频必须在 onResult 之前备好，且必须是同步的。
        // 页面侧（chat / open-test / AIDialogueStage）按 transcript 建索引取 PCM：
        // onResult → 业务层拿文本去查映射。此前这里是"先 onResult、再异步 arrayBuffer 后回调"，
        // 于是查的时候映射还没写入（取空 → 该句永远没有发音评估），
        // 下一句才把上一句的音频塞进去（错位）。同步取字节 + 同步打包 WAV 才能保证顺序。
        const live = streamAsrRef.current
        const rate = live?.sampleRate ?? 16000
        // 只取"本轮"的声音：多轮对话里整段 PCM 会让评估基准与音频错位
        const pcmBytes = live ? live.takePcmBytes() : new Uint8Array(0)
        let playableUrl: string | undefined
        let pcmBlob = new Blob([], { type: 'audio/pcm' })
        if (pcmBytes.byteLength > 0) {
          pcmBlob = pcmBytesToBlob(pcmBytes)
          // 回放 URL 与 PCM 同帧就绪：音频、文本、评估基准三者对齐同一时刻
          playableUrl = URL.createObjectURL(pcmBytesToWav(pcmBytes, rate))
          setRecordingUrl(playableUrl)
        }
        onAudioCapturedRef.current?.(pcmBlob, trimmed, playableUrl, rate)
        // 文本交给业务层放在音频就绪之后：业务层一旦拿到文本就会去查这条 PCM
        onResultRef.current(trimmed)
        finish()
      }
      // 主动停止时走这里：不必等服务端跑完端点检测（实测约 1.4s）。
      commitNowRef.current = commitStreaming

      const session: StreamAsrSession = await startStreamAsr(stream, {
        lang,
        segmentationMs: asrEndpointMs,
        signal: localAbort.signal,
        // 气泡里显示「这一轮到目前为止的完整草稿」= 已定稿的句子 + 正在判定的半句。
        // 只显示当前半句是不行的：Azure 一切句就 final，草稿瞬间清空，
        // 界面看起来像「说到一半就断了」，而实际上这一轮远没结束。
        onInterim: (text) => {
          if (!isCurrent()) return
          interimTranscriptRef.current = text
          setDraft(composeDraft(finalTranscriptRef.current, text))
          // Azure 还在出字，说明人还在说：收尾窗口作废
          cancelTurnTimer()
        },
        // final 只代表「ASR 认定这一小段说完了」，不代表「用户这一轮说完了」。
        // 所以这里只累积文本、不启动计时；计时交给采集端的静音判定（onVoiceActivity）。
        onFinal: (text) => {
          if (!isCurrent()) return
          const next = composeDraft(finalTranscriptRef.current, text)
          finalTranscriptRef.current = next.text
          setDraft(next)
          // 兜底：环境安静到触发不了人声判定（轻声/远场）时靠这条收尾，
          // 否则这一轮永远等不到结束，只能手动停止。
          if (!voiceActiveRef.current) armTurnTimer()
        },
        /**
         * 采集端的静音判定，是收尾计时的唯一权威来源：
         * 说→静：从这一刻起等 silenceTimeout；静→说：立刻作废。
         */
        onVoiceActivity: (speaking) => {
          if (!isCurrent()) return
          voiceActiveRef.current = speaking
          if (speaking) cancelTurnTimer()
          else if (finalTranscriptRef.current.trim()) armTurnTimer()
        },
        onDone: () => {
          if (!isCurrent()) return
          // 服务端收尾：还有未提交的文本就立刻交，别丢
          cancelTurnTimer()
          const pending = finalTranscriptRef.current.trim()
          if (pending && !hasResultRef.current) {
            commitStreaming()
            return
          }
          // 一句都没出：必须给用户一个明确的失败信号。
          // 此前这里是静默 finish()——麦克风关了、界面回 idle、什么都没发生，
          // 用户无法判断是"没听见"还是"坏了"。原生路径一直有这条提示，流式路径漏了。
          if (!hasResultRef.current) {
            const msg = '未检测到语音，请重试'
            setError(msg)
            emitError(msg)
          }
          finish()
        },
        onError: (message) => {
          if (!isCurrent()) return
          setError(message)
          emitError(message)
          finish()
        },
      })
      if (!isCurrent()) {
        session.abort()
        return
      }
      streamAsrRef.current = session

      // 上限到点走与"用户点停止"完全相同的收尾路径：
      // 只 stop() 上传流而不改 UI，会让按钮停在"停止录音"上直到 final 回来，
      // 期间用户再点一次就会叠一个新会话。
      recordingTimeoutRef.current = setTimeout(() => {
        console.log('[useSpeechRecognition] 达到最大录音时长，停止录音')
        if (!isCurrent()) return
        setIsRecording(false)
        setIsRecognizing(true)
        if (streamAsrRef.current) streamAsrRef.current.stop()
        if (mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      }, maxRecordingTime)
    } catch (err) {
      console.error('[useSpeechRecognition] 启动流式识别失败:', err)
      let errorMessage = '无法访问麦克风，请检查麦克风权限和设备'

      if (err instanceof Error) {
        if (err.name === 'NotAllowedError') {
          errorMessage = '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风'
        } else if (err.name === 'NotFoundError') {
          errorMessage = '未找到麦克风设备，请连接麦克风后重试'
        }
      }

      setError(errorMessage)
      emitError(errorMessage)
      setIsRecording(false)
      isRecordingRef.current = false
      setIsRecognizing(false)
      cleanup()
    }
  }, [lang, asrEndpointMs, silenceTimeout, maxRecordingTime, cleanup])

  const startRecording = useCallback(async () => {
    console.log('[useSpeechRecognition] startRecording, useAzureFallback:', useAzureFallback, 'enablePronunciationAssessment:', enablePronunciationAssessmentRef.current)

    // 引擎选择的唯一依据：这次录音要不要音频字节、要不要 hook 直接出评估分。
    //  1) 要 hook 出分且有参考文本 → 一次性整段录音（跟读评估）
    //  2) 其他任何"要音频"或"原生不可用" → 服务端流式（唯一能给 PCM 的路径）
    //  3) 都不要 → 原生（浏览器自带端点检测，最省资源）
    if (enablePronunciationAssessmentRef.current && referenceTextRef.current) {
      await startAssessmentRecording()
    } else if (useAzureFallback || enablePronunciationAssessmentRef.current || needsAudioRef.current) {
      await startStreamingRecording()
    } else {
      await startNativeRecording()
    }
  }, [useAzureFallback, startAssessmentRecording, startStreamingRecording, startNativeRecording])

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false
    const mode = recordingModeRef.current

    // 原生模式：用户主动停止时补交当前文本（ASR 可能还没判定句尾）
    if (mode === 'native') {
      const transcript = finalTranscriptRef.current || interimTranscriptRef.current
      if (transcript.trim()) {
        hasResultRef.current = true
        onResultRef.current(transcript.trim())
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop()
        } catch (_) {}
      }
      cleanup()
      return
    }

    // 流式模式：只结束采集，定稿交给 ASR 端点检测（onFinal / onDone），避免重复提交
    if (mode === 'streaming') {
      setIsRecording(false)
      // 进入"识别中"：服务端还要跑完端点检测才会给 final/done。
      // 不置这一位的话，界面在尾部等待期间显示"开始录音"且可点，
      // 用户点下去会起新会话、把旧会话的身份顶掉 —— 刚说的那句直接丢失。
      setIsRecognizing(true)
      // 用户主动停止 = 不再等"后续还有没有下一句"，收尾窗口立即失效
      if (finalSilenceRef.current) {
        clearTimeout(finalSilenceRef.current)
        finalSilenceRef.current = null
      }
      // 只关上传流；服务端仍会用剩余音频跑完端点检测，final / done 照常回来。
      // 不置空 streamAsrRef：commitStreaming 还要靠它取整段 PCM。
      if (streamAsrRef.current) streamAsrRef.current.stop()
      // 主动停止 = 用户已经决定"说完了"，不必等服务端端点检测：留一个很短的宽限就定稿。
      // 宽限内如果 onDone 先到，它会照常提交；commitStreaming 幂等，第二次进来文本已清空。
      const commitNow = commitNowRef.current
      if (commitNow) {
        if (finalSilenceRef.current) clearTimeout(finalSilenceRef.current)
        finalSilenceRef.current = setTimeout(() => {
          finalSilenceRef.current = null
          commitNow()
        }, STOP_COMMIT_GRACE_MS)
      }
      // 采集即刻停止：commitStreaming 用的是已经攒下的 PCM，不需要麦克风继续开着。
      // 不在这里关轨道的话，用户停止后麦克风要一直开到 final 回来（弱网可达数秒），
      // 这段时间里"停→立刻重开"会出现两个麦克风同时占用。
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop())
      }
      if (recordingTimeoutRef.current) {
        clearTimeout(recordingTimeoutRef.current)
        recordingTimeoutRef.current = null
      }
      return
    }

    // 评估模式：停止录音即触发整段上传识别。
    // cleanup() 内部已经对 mediaRecorder 调过 stop()，onstop 才是真正发请求的地方；
    // 这里只需要归还资源，不要再判断一次 ref——它已经被置空了，那是死代码。
    cleanup()
  }, [cleanup])

  // 播放录音
  const playRecording = useCallback(() => {
    if (!recordingUrl) return
    
    if (!recordingAudioRef.current) {
      recordingAudioRef.current = new Audio(recordingUrl)
      recordingAudioRef.current.onended = () => {
        setIsPlaying(false)
      }
    }
    
    recordingAudioRef.current.play()
    setIsPlaying(true)
  }, [recordingUrl])

  // 暂停录音播放
  const pauseRecording = useCallback(() => {
    if (recordingAudioRef.current) {
      recordingAudioRef.current.pause()
      setIsPlaying(false)
    }
  }, [])

  // 清理资源时释放音频对象
  useEffect(() => {
    return () => {
      if (recordingAudioRef.current) {
        recordingAudioRef.current.pause()
        recordingAudioRef.current.src = ''
        recordingAudioRef.current = null
      }
      if (recordingUrl) {
        URL.revokeObjectURL(recordingUrl)
      }
    }
  }, [recordingUrl])

  return {
    isSupported: browserCompatibility.isSupported,
    isRecording,
    isRecognizing,
    recordingMode,
    interimTranscript,
    interimConfirmedChars: draft.confirmedChars,
    startRecording,
    stopRecording,
    error: error ? localizeRuntimeMessage(error, t) : null,
    audioLevel,
    browserCompatibility,
    permissionStatus,
    checkPermission,
    requestPermission,
    useAzureFallback,
    pronunciationResult,
    isAssessing,
    recordingUrl,
    isPlaying,
    playRecording,
    pauseRecording,
  }
}
