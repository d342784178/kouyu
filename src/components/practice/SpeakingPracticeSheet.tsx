'use client'
import { useTranslations } from 'next-intl'
import { localizeRuntimeMessage } from '@/i18n/runtime-messages'
import { useAutoT } from '@/i18n/use-auto-t'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSheetDrag } from '@/hooks/useSheetDrag'
import { BOTTOM_SHEET_SCRIM_CLASS } from '@/components/ui/BottomSheet'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import { sceneAudioSource, useAudioPlayback, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { AudioStateGlyph } from '@/components/ui/AudioButton'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import {
  PRACTICE_PASS_THRESHOLD,
  buildPracticeVerdict,
  type PracticeVerdict,
} from '@/lib/scene-learning/practice-result'
import type { PronunciationAssessmentResult } from '@/types'

export interface SpeakingPracticeSheetProps {
  subSceneId: string
  qaId: string
  answerIndex: number
  /** 跟读目标句 */
  sentence: string
  sentenceCn?: string
  /** 示范音；为空时由服务器 TTS 合成 */
  demoAudioUrl?: string | null
  /** 标题下的位置信息，例如「第 2 / 4 句」 */
  stepLabel?: string
  passThreshold?: number
  /** 某一轮达到通过线时立即回调，用于卡片上的「已通过」状态。 */
  onPassed?: (result: PronunciationAssessmentResult) => void
  /** 结果页主按钮：带着本次结果进入下一句。 */
  onNext?: (result: PronunciationAssessmentResult) => void
  /** 结果页的「先跳过」；不传则不显示。 */
  onSkip?: () => void
  onClose: () => void
  nextLabel?: string
  skipLabel?: string
}

export interface SpeakingPracticeTriggerProps {
  onClick: () => void
  label?: string
  className?: string
  disabled?: boolean
}

// 面板与主按钮的投影走全局三档（见 globals.css）：面板=float，主按钮=pill。
// 旧值是 `0 8px 18px rgba(79,124,240,.24)`——改造前的主色蓝，在暖纸底色上是脏的。
const PASS_COLOR = 'var(--ok)'
const FAIL_COLOR = 'var(--ember-ink)'

function MicIcon({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </svg>
  )
}

function CheckIcon({ size = 18, strokeWidth = 2.7 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.3 4.3L19 7.7" />
    </svg>
  )
}

function ArrowRightIcon({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}

function StopIcon() {
  return <span aria-hidden="true" className="block h-3 w-3 rounded-[3px] bg-[var(--card)]" />
}

function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-[18px] w-[18px] animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
    />
  )
}

function DemoListenButton({
  state,
  onClick,
}: {
  state: AudioButtonState
  onClick: () => void
}) { const __t = useAutoT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={state === 'playing' ? __t("a_e6a09526359f") : __t("a_cf75f960009b")}
      aria-busy={state === 'loading'}
      data-audio-state={state}
      className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--card)] px-3.5 text-[13px] font-semibold leading-none text-[var(--ember-ink)] shadow-paper transition-colors hover:bg-[var(--chip)] active:scale-[.98]"
    >
      <AudioStateGlyph state={state} iconSize={17} bars={4} icon="speaker-outline" />
      {state === 'playing' ? __t("a_a17f70a8d3d6") : __t("a_b8c788ec8b09")}
    </button>
  )
}

function LiveWaveform({ level }: { level: number }) {
  const threshold = 5
  const normalized = level > threshold ? Math.min((level - threshold) / 45, 1) : 0
  const pattern = [0.42, 0.66, 0.9, 1, 0.74, 0.96, 0.68, 0.88, 0.5]
  return (
    <span className="flex h-8 items-center gap-[4px]" aria-hidden="true">
      {pattern.map((seed, i) => {
        const height = 6 + 20 * Math.min(1, seed * (0.4 + normalized * 0.75))
        // .audio-eq-bar 的呼吸动画占用 transform，故外层承载电平 scaleY，
        // 竖条固定 26px 基准高度并保留 CSS 动画变量，两者叠加且都不触发 layout。
        return (
          <span
            key={i}
            className="block"
            style={{
              transform: `scaleY(${(height / 26).toFixed(3)})`,
              transformOrigin: 'center',
            }}
          >
            <span
              className="audio-eq-bar block h-[26px] w-[4px] rounded-full bg-[var(--ember)]"
              style={{
              animationDelay: `${-i * 110}ms`,
              animationDuration: `${760 + (i % 4) * 90}ms`,
            }}
            />
          </span>
        )
      })}
    </span>
  )
}

function ScoreBar({ label, score, color }: { label: string; score: number; color: string }) {
  const safe = Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0
  return (
    <div className="flex items-center gap-2.5">
      <span className="w-12 shrink-0 text-[12px] font-medium text-[var(--muted)]">{label}</span>
      <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--chip)]">
        <span className={`block h-full rounded-full ${color}`} style={{ width: `${safe}%` }} />
      </span>
      <span className="w-7 shrink-0 text-right text-[12px] font-semibold tabular-nums text-[var(--text-body)]">{safe}</span>
    </div>
  )
}

function ScoreRing({ verdict }: { verdict: PracticeVerdict }) { const __t = useAutoT();
  const color = verdict.passed ? PASS_COLOR : FAIL_COLOR
  const circumference = 2 * Math.PI * 58
  const offset = circumference * (1 - verdict.score / 100)
  return (
    <div className="relative isolate grid h-[148px] w-[148px] flex-none place-items-center" aria-hidden="true">
      <span
        className="absolute -inset-4 -z-10 rounded-full"
        style={{
          background: verdict.passed
            ? 'radial-gradient(circle, rgba(46,158,107,.12) 0%, rgba(46,158,107,.04) 48%, rgba(46,158,107,0) 72%)'
            : 'radial-gradient(circle, rgba(217,102,46,.12) 0%, rgba(217,102,46,.04) 48%, rgba(217,102,46,0) 72%)',
        }}
      />
      <span className="absolute -inset-2 -z-10 rounded-full border border-[var(--chip)]" />
      <svg className="absolute inset-0 -rotate-90 overflow-visible" width="148" height="148" viewBox="0 0 148 148" fill="none">
        <circle cx="74" cy="74" r="58" fill="none" stroke="var(--chip)" strokeWidth="7" />
        <circle
          cx="74"
          cy="74"
          r="58"
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference.toFixed(2)}
          strokeDashoffset={offset.toFixed(2)}
        />
      </svg>
      <div className="relative z-[1] flex items-baseline justify-center">
        <span className="text-[44px] font-extrabold leading-none tracking-[-0.035em] tabular-nums" style={{ color }}>
          {verdict.score}
        </span>
        <span className="ml-[3px] text-[15px] font-bold leading-none" style={{ color }}>
          {__t("a_0d7416e2e222")}</span>
      </div>
      <span
        className="absolute right-0 top-0 z-[2] grid h-8 w-8 place-items-center rounded-full text-white"
        style={{ background: color, boxShadow: '0 0 0 4px var(--card), 0 6px 14px rgba(22,35,58,.18)' }}
      >
        {verdict.passed ? <CheckIcon size={17} strokeWidth={2.8} /> : <span className="text-[17px] font-bold leading-none">!</span>}
      </span>
    </div>
  )
}

/**
 * 公共跟读触发按钮（紧凑胶囊）。
 *
 * 只负责「把面板叫出来」这一件事；录音、评分、结果全部在 SpeakingPracticeSheet 内闭环。
 * 页面把它直接贴在需要跟读的目标句后面，不再另占吸底大按钮，也不再自己画录音条。
 */
export function SpeakingPracticeTrigger({
  onClick,
  label: labelProp,
  className = '',
  disabled = false,
}: SpeakingPracticeTriggerProps) { const __t = useAutoT();
  const label = labelProp ?? __t("a_74c34402a739")
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-practice-trigger
      className={`inline-flex h-9 min-w-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--peach-soft)] bg-[var(--chip)] px-3.5 text-[13px] font-semibold leading-none tracking-[0.005em] text-[var(--ember-ink)] transition-colors duration-200 hover:border-[var(--peach-soft)] hover:bg-[var(--chip)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <MicIcon size={14} />
      {label}
    </button>
  )
}

/**
 * 公共跟读面板（L2）。
 *
 * 闭环只有三步：页面点触发按钮 → 面板打开并自动开始录音 → 录音结束展示评估结果。
 * 它不依赖任何页面路由，也不自己发请求：识别与评估走 useSpeechRecognition，
 * 示范音走 useAudioPlayback，结果口径走 L0 buildPracticeVerdict。
 *
 * 组件按「打开即挂载」使用（父级用 open 条件渲染），卸载即结束这一轮：
 * 麦克风与音频都在 hook 的清理里归还，不需要页面再调 stop。
 */
export function SpeakingPracticeSheet({
  subSceneId,
  qaId,
  answerIndex,
  sentence,
  sentenceCn,
  demoAudioUrl,
  stepLabel,
  passThreshold = PRACTICE_PASS_THRESHOLD,
  onPassed,
  onNext,
  onSkip,
  onClose,
  nextLabel: nextLabelProp,
  skipLabel,
}: SpeakingPracticeSheetProps) { const __t = useAutoT();
  const tPractice = useTranslations('practice')
  const tRuntime = useTranslations('runtime')
  const nextLabel = nextLabelProp ?? __t("a_2774dcd2025e")
  const [assessment, setAssessment] = useState<PronunciationAssessmentResult | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [transcript, setTranscript] = useState('')
  const aliveRef = useRef(true)
  const startedRef = useRef(false)
  const playback = useAudioPlayback()

  const verdict = assessment ? buildPracticeVerdict(assessment, passThreshold, tPractice) : null
  const demoSource = sceneAudioSource(demoAudioUrl ?? null, sentence)
  const demoState = playback.stateOf(demoSource)

  const handleAssessment = useCallback(
    (result: PronunciationAssessmentResult) => {
      if (!aliveRef.current) return
      setAssessment(result)
      const passed = buildPracticeVerdict(result, passThreshold, tPractice).passed
      if (passed) onPassed?.(result)
    },
    [onPassed, passThreshold, tPractice]
  )

  const handleVoiceInput = useCallback((text: string) => {
    if (!aliveRef.current) return
    setTranscript(text)
  }, [])

  const handleError = useCallback((message: string) => {
    if (!aliveRef.current) return
    setErrorMessage(message)
  }, [])

  const speech = useSpeechRecognition({
    onResult: handleVoiceInput,
    onError: handleError,
    enablePronunciationAssessment: true,
    referenceText: sentence,
    onPronunciationResult: handleAssessment,
  })

  const { startRecording, stopRecording, isRecording, isRecognizing, isAssessing, isSupported, audioLevel, recordingUrl, isPlaying, playRecording, pauseRecording, browserCompatibility } = speech

  const close = useCallback(() => {
    playback.stop()
    pauseRecording()
    onClose()
  }, [playback, pauseRecording, onClose])

  // 抓手条接同一套下拉关闭手势（close 会一并停掉示范音与录音）
  const { dragY, dragging, handlers, dragAreaStyle } = useSheetDrag(close)

  const start = useCallback(async () => {
    if (!aliveRef.current) return
    setAssessment(null)
    setErrorMessage('')
    setTranscript('')
    playback.stop()
    pauseRecording()
    await startRecording()
  }, [pauseRecording, playback, startRecording])

  /**
   * 能力探测在 hook 的挂载 effect 里才落到 state，首帧的 isSupported 一定是 false。
   * 自动开始若直接闭包首帧的 isSupported / startRecording，会把「还没探测完」误判成
   * 「浏览器不支持」。这里用 ref 拿最新一版，等探测落定后再起录。
   */
  const supportedRef = useRef(isSupported)
  const startRef = useRef(start)
  useEffect(() => {
    supportedRef.current = isSupported
    startRef.current = start
  }, [isSupported, start])

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // 打开面板就进入录音：触发按钮本身是用户手势，晚一帧起录音既能先完成入场动画，
  // 也不会被浏览器当成「没有用户手势的自动播放」。
  useEffect(() => {
    if (startedRef.current) return
    const timer = setTimeout(() => {
      if (!aliveRef.current) return
      if (startedRef.current) return
      if (!supportedRef.current) {
        startedRef.current = true
        setErrorMessage(localizeRuntimeMessage(browserCompatibility.unsupportedReason || '您的浏览器不支持语音识别', tRuntime))
        return
      }
      startedRef.current = true
      void startRef.current()
    }, 320)
    return () => clearTimeout(timer)
    // 只在挂载时执行一次：这是「打开即开始」的语义，不随后续状态重跑。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 面板关闭/切页时停止示范音；录音回放由 hook 自己释放。
  useEffect(() => {
    return () => {
      playback.stop()
      pauseRecording()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!speech.error) return
    setErrorMessage(speech.error)
  }, [speech.error])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  const toggleDemo = useCallback(() => {
    if (isRecording) stopRecording()
    pauseRecording()
    playback.toggle(demoSource)
  }, [demoSource, isRecording, pauseRecording, playback, stopRecording])

  const retry = useCallback(() => {
    playback.stop()
    void start()
  }, [playback, start])

  const handleNext = useCallback(() => {
    if (!assessment) return
    onNext?.(assessment)
  }, [assessment, onNext])

  const handleSkip = useCallback(() => {
    if (!onSkip) return
    playback.stop()
    pauseRecording()
    onSkip()
  }, [onSkip, pauseRecording, playback])

  const busy = isRecognizing || isAssessing
  const stage: 'starting' | 'recording' | 'processing' | 'result' | 'error' = verdict
    ? 'result'
    : errorMessage
      ? 'error'
      : isRecording
        ? 'recording'
        : busy
          ? 'processing'
          : 'starting'

  if (typeof document === 'undefined') return null

  const secondaryClass =
    'inline-flex h-12 min-w-0 flex-[0_0_40%] items-center justify-center gap-1 whitespace-nowrap rounded-[15px] border border-[var(--hairline)] bg-[var(--card)] px-1 text-[15px] font-semibold leading-none text-[var(--text-body)] shadow-paper transition-colors hover:bg-[var(--canvas)] active:translate-y-px'
  const primaryClass =
    'inline-flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[15px] border border-[var(--ember)] bg-[var(--ember)] shadow-pill px-[18px] text-[17px] font-semibold leading-none tracking-[0.005em] text-white transition-colors hover:border-[var(--ember-ink)] hover:bg-[var(--ember-ink)] active:translate-y-px'

  return createPortal(
    <div className="fixed inset-0 z-[60]" data-practice-sheet>
      <motion.div
        aria-hidden="true"
        className={'absolute inset-0 ' + BOTTOM_SHEET_SCRIM_CLASS}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.18 }}
      />
      <motion.section
        role="dialog"
        aria-modal="true"
        aria-label={__t("a_74c34402a739")}
        data-practice-stage={stage}
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--card)] shadow-float"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 14px)' }}
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      >
        {/* 内层承接拖拽位移：外层 motion.section 负责入场，两者不抢同一个 y */}
        <div
          className="flex min-h-0 flex-1 flex-col"
          style={{
            transform: `translateY(${dragY}px)`,
            transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.32, 0.72, 0, 1)',
          }}
        >
          <div
            className="flex flex-none cursor-grab select-none justify-center pb-2 pt-3 active:cursor-grabbing"
            style={dragAreaStyle}
            {...handlers}
            data-testid="speaking-sheet-drag"
          >
            <span aria-hidden="true" className="h-1 w-9 rounded-full bg-[var(--hairline)]" />
          </div>

        <header className="flex flex-none items-start gap-3 px-5 pb-2 pt-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-[18px] font-bold leading-[1.35] tracking-[-0.01em] text-[var(--ink)]">{__t("a_74c34402a739")}</h2>
            <p className="mt-0.5 truncate text-[12px] font-medium leading-[1.4] text-[var(--muted)]">
              {stepLabel || __t("a_fb4161699e32")}
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={__t("a_f6a33c16458a")}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--muted)] transition-colors hover:bg-[var(--hairline)] hover:text-[var(--ink)]"
          >
            <CloseIcon />
          </button>
        </header>

        <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-5 pb-2">
          <div className="rounded-[18px] bg-[var(--chip)] px-4 py-3.5">
            <div className="flex items-start gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold leading-[1.4] tracking-[0.02em] text-[var(--muted)]">{__t("a_9ddd9e5d0937")}</p>
                <p className="mt-1 break-words text-[19px] font-bold leading-[1.38] tracking-[-0.01em] text-[var(--ink)]" data-practice-target>
                  {sentence}
                </p>
                {sentenceCn && <p className="mt-1 text-[13px] font-normal leading-[1.5] text-[var(--muted)]">{sentenceCn}</p>}
              </div>
              <DemoListenButton state={demoState} onClick={toggleDemo} />
            </div>
          </div>

          {stage === 'starting' && (
            <div className="mt-6 flex flex-col items-center px-2 text-center" role="status" aria-live="polite" data-practice-starting>
              <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--chip)] text-[var(--ember)]">
                <Spinner className="h-5 w-5" />
              </span>
              <p className="mt-3 text-[16px] font-semibold leading-[1.4] text-[var(--ink)]">{__t("a_78111bbed348")}</p>
              <p className="mt-1 text-[13px] leading-[1.6] text-[var(--muted)]">{__t("a_7cbc9dde9662")}</p>
            </div>
          )}

          {stage === 'recording' && (
            <div className="mt-5 flex flex-col items-center px-2 text-center" role="group" aria-label={__t("a_fc731efb56c1")} data-practice-recording>
              <div className="relative grid h-[104px] w-[104px] place-items-center">
                <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-ember/10" />
                <span className="relative grid h-[84px] w-[84px] place-items-center rounded-full bg-[var(--chip)] text-[var(--ember)]">
                  <MicIcon size={32} />
                </span>
              </div>
              <p className="mt-3 text-[17px] font-bold leading-[1.4] text-[var(--ink)]">{__t("a_8437aab038fa")}</p>
              <p className="mt-1 text-[13px] leading-[1.6] text-[var(--muted)]">{__t("a_939e143b36a0")}</p>
              <div className="mt-3">
                <LiveWaveform level={audioLevel} />
              </div>
              {transcript && (
                <p className="mt-3 max-h-[3.2em] w-full overflow-hidden break-words text-[13px] leading-[1.6] text-[var(--muted)]">
                  {transcript}
                </p>
              )}
            </div>
          )}

          {stage === 'processing' && (
            <div className="mt-7 flex flex-col items-center px-2 text-center" role="status" aria-live="polite" data-practice-processing>
              <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--chip)] text-[var(--ember)]">
                <Spinner className="h-5 w-5" />
              </span>
              <p className="mt-3 text-[16px] font-semibold leading-[1.4] text-[var(--ink)]">{__t("a_57fd9652065e")}</p>
              <p className="mt-1 text-[13px] leading-[1.6] text-[var(--muted)]">{__t("a_f8f141bae2dd")}</p>
            </div>
          )}

          {stage === 'error' && (
            <div className="mt-6 flex flex-col items-center px-2 text-center" role="alert" data-practice-error>
              <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--peach-tint)] text-[var(--ember-ink)]">
                <span className="text-[24px] font-bold leading-none">!</span>
              </span>
              <p className="mt-3 text-[16px] font-semibold leading-[1.4] text-[var(--ink)]">{__t("a_b6747e5cb815")}</p>
              <p className="mt-1.5 break-words text-[13px] leading-[1.6] text-[var(--muted)]">{errorMessage || __t("a_c74770a14b95")}</p>
              {isSupported && (
                <p className="mt-2 text-[12px] leading-[1.6] text-[var(--faint)]">{__t("a_bbe4086fb5ef")}</p>
              )}
            </div>
          )}

          {stage === 'result' && verdict && assessment && (
            <div className="mt-3 flex flex-col items-center text-center" role="status" aria-live="polite" data-practice-result={verdict.passed ? 'pass' : 'fail'}>
              <ScoreRing verdict={verdict} />
              <h3 className="mt-2.5 text-[21px] font-bold leading-[1.35] tracking-[0.005em]" style={{ color: verdict.passed ? PASS_COLOR : 'var(--ink)' }}>
                {verdict.title}
              </h3>
              <p className="mt-1.5 max-w-[320px] text-[13px] font-normal leading-[1.6] text-[var(--text-body)]">{verdict.comment}</p>

              <div className="mt-4 w-full space-y-2 rounded-[16px] bg-[var(--chip)] p-3.5">
                <ScoreBar label={__t("a_ae28102ded67")} score={assessment.accuracyScore} color="bg-[var(--ember)]" />
                <ScoreBar label={__t("a_3ab8ad32d443")} score={assessment.fluencyScore} color="bg-[var(--ok)]" />
                <ScoreBar label={__t("a_d5d7517017e1")} score={assessment.completenessScore} color="bg-[var(--ember-ink)]" />
              </div>

              {verdict.weakWords.length > 0 && (
                <div className="mt-3 w-full text-left">
                  <p className="text-[12px] font-semibold leading-[1.4] text-[var(--muted)]">{__t("a_e13e4c096e99")}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {verdict.weakWords.map((word, index) => (
                      <span
                        key={`${word.word}-${index}`}
                        className="inline-flex h-8 items-center rounded-full border border-[var(--ember)] bg-[var(--peach-tint)] px-2.5 text-[13px] font-semibold text-[var(--ember)]"
                        title={__t("a_531730165068", Math.round(word.accuracyScore), word.errorType && word.errorType !== 'None' ? ` · ${word.errorType}` : '')}
                      >
                        {word.word}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {recordingUrl && (
                <button
                  type="button"
                  onClick={isPlaying ? pauseRecording : playRecording}
                  aria-label={isPlaying ? __t("a_e36058fecc3c") : __t("a_b208376e5d1c")}
                  className="mt-3.5 inline-flex h-11 items-center gap-1.5 rounded-full bg-[var(--card)] px-4 text-[13px] font-semibold text-[var(--text-body)] shadow-paper transition-colors hover:bg-[var(--canvas)]"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {isPlaying ? (
                      <>
                        <rect x="6" y="4" width="4" height="16" />
                        <rect x="14" y="4" width="4" height="16" />
                      </>
                    ) : (
                      <polygon points="5 3 19 12 5 21 5 3" />
                    )}
                  </svg>
                  {isPlaying ? __t("a_ccfe53572368") : __t("a_b208376e5d1c")}
                </button>
              )}
            </div>
          )}
        </div>

        <footer className="flex flex-none items-stretch gap-2.5 px-5 pt-2.5">
          {stage === 'recording' ? (
            <button
              type="button"
              onClick={stopRecording}
              aria-label={__t("a_7d91f4f5e360")}
              className={primaryClass}
             
            >
              <StopIcon />
              {__t("a_3f2db75e9753")}</button>
          ) : stage === 'starting' || stage === 'processing' ? (
            <button type="button" disabled className={primaryClass + ' opacity-60'}>
              {stage === 'processing' ? __t("a_57fd9652065e") : __t("a_572335f8359c")}
            </button>
          ) : stage === 'error' ? (
            <>
              <button type="button" onClick={close} className={secondaryClass}>
                {__t("a_6c14bd7f6f9e")}</button>
              {isSupported ? (
                <button type="button" onClick={retry} className={primaryClass}>
                  {__t("a_e2d53a6d3a6a")}</button>
              ) : null}
            </>
          ) : stage === 'result' && verdict ? (
            <>
              <button type="button" onClick={verdict.passed ? retry : toggleDemo} className={secondaryClass}>
                {verdict.passed ? __t("a_c9fd662973d6") : __t("a_04058784b065")}
              </button>
              {verdict.passed ? (
                <button type="button" onClick={handleNext} className={primaryClass}>
                  {nextLabel}
                  <ArrowRightIcon />
                </button>
              ) : (
                <button type="button" onClick={retry} className={primaryClass}>
                  {__t("a_ab6b7d8c4c37")}</button>
              )}
            </>
          ) : null}
        </footer>

        {stage === 'result' && !verdict?.passed && onSkip && (
          <button
            type="button"
            onClick={handleSkip}
            className="mx-auto mt-1 h-9 shrink-0 px-3 text-[13px] font-semibold text-[var(--muted)] transition-colors hover:text-[var(--ink)]"
          >
            {skipLabel || __t("a_43f737d82b8f")}
          </button>
        )}
        </div>
      </motion.section>
    </div>,
    document.body
  )
}

export default SpeakingPracticeSheet
