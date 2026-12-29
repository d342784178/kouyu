'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useState, useRef, useEffect } from 'react'
import { motion } from 'framer-motion'
import { Send, Mic, Keyboard } from 'lucide-react'
import { LoadingSpinner } from '@/components/Loading'
import type { InputPrefill } from '@/lib/chat/undo-turn'

export interface AudioInputBarProps {
  isRecording: boolean
  isRecognizing: boolean
  onStartRecording: () => void
  onStopRecording: () => void
  onSendText: (text: string) => void
  isGeneratingResponse: boolean
  isAssessing?: boolean
  audioLevel?: number
  defaultMode?: 'voice' | 'text'
  /** 用户手动切换输入形态时通知外部真源（页面持有 inputMode）。 */
  onModeChange?: (mode: 'voice' | 'text') => void
  disabledReason?: string
  /** 撤销后的草稿回填；只在 token 变化时覆盖，避免父级重渲染打断编辑。 */
  prefill?: InputPrefill
  /** 真实草稿变化：输入、prefill 覆盖、发送清空时都上报；页面据此计算 hasDraft。 */
  onDraftChange?: (text: string) => void
  className?: string
  /** 输入框提示语，由页面按场景给（默认英文练习） */
  placeholder?: string
}

function RecordingWaveform({ isRecording, audioLevel }: { isRecording: boolean; audioLevel?: number }) {
  if (!isRecording) return null

  const threshold = 5
  const normalizedLevel = audioLevel && audioLevel > threshold 
    ? Math.min((audioLevel - threshold) / 45, 1) 
    : 0

  return (
    <div className="flex items-center gap-0.5 h-4">
      {[0, 1, 2, 3, 4].map((i) => {
        const baseHeight = 4
        const maxHeight = 16
        const barLevel = normalizedLevel * (1 - Math.abs(i - 2) * 0.15)
        const targetHeight = baseHeight + (maxHeight - baseHeight) * barLevel
        // 固定 16px 高度，逐帧只改 scaleY（合成层），不再触发布局
        const scale = targetHeight / maxHeight

        return (
          <motion.div
            key={i}
            className="h-4 w-0.5 bg-[var(--card)] rounded-full"
            animate={{
              scaleY: audioLevel !== undefined ? scale : [0.25, 1, 0.25],
            }}
            transition={{
              duration: 0.5,
              repeat: audioLevel !== undefined ? 0 : Infinity,
              delay: i * 0.1,
              ease: "easeInOut"
            }}
            style={{ transformOrigin: 'center' }}
          />
        )
      })}
    </div>
  )
}

export default function AudioInputBar({
  isRecording,
  isRecognizing,
  onStartRecording,
  onStopRecording,
  onSendText,
  isGeneratingResponse,
  isAssessing = false,
  audioLevel,
  defaultMode = 'voice',
  onModeChange,
  disabledReason,
  prefill,
  onDraftChange,
  className = '',
  placeholder: placeholderProp,
}: AudioInputBarProps) { const __t = useAutoT();
  const placeholder = placeholderProp ?? __t("a_a9081d963e3a")
  const [showTextInput, setShowTextInput] = useState(defaultMode === 'text')
  const [textInput, setTextInput] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const onDraftChangeRef = useRef(onDraftChange)
  onDraftChangeRef.current = onDraftChange
  const prefillTokenRef = useRef<number | undefined>(prefill?.token)
  /** 语音模式回填不弹键盘：跳过下一次 showTextInput 的自动聚焦。 */
  const suppressAutoFocusRef = useRef(false)

  // 输入形态由调用方决定，不是组件私有状态：用户点「切回打字」时外部把
  // defaultMode 切到 'text'，这里必须跟着切，否则用户还要再点一次键盘按钮。
  useEffect(() => {
    setShowTextInput(defaultMode === 'text')
  }, [defaultMode])

  useEffect(() => {
    if (!prefill || prefill.token === prefillTokenRef.current) return
    prefillTokenRef.current = prefill.token
    suppressAutoFocusRef.current = prefill.focus === false
    setShowTextInput(true)
    setTextInput(prefill.text)
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.value = prefill.text
        if (prefill.focus !== false) {
          el.focus()
          const end = el.value.length
          el.setSelectionRange(end, end)
        }
        })
    }
    onDraftChangeRef.current?.(prefill.text)
  }, [prefill])

  useEffect(() => {
    if (showTextInput && inputRef.current) {
      if (suppressAutoFocusRef.current) {
        suppressAutoFocusRef.current = false
        return
      }
      inputRef.current.focus()
    }
  }, [showTextInput])

  const handleSendText = () => {
    const currentValue = inputRef.current?.value || textInput
    if (currentValue.trim()) {
      onSendText(currentValue.trim())
      setTextInput('')
      if (inputRef.current) {
        inputRef.current.value = ''
      }
      onDraftChangeRef.current?.('')
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && textInput.trim()) {
      handleSendText()
    }
  }

  const handleToggleVoice = () => {
    setShowTextInput(false)
    onModeChange?.('voice')
  }

  const handleToggleText = () => {
    setShowTextInput(true)
    onModeChange?.('text')
  }

  const handleMainButtonClick = () => {
    if (isRecording) {
      onStopRecording()
    } else {
      onStartRecording()
    }
  }

  const isDisabled = isGeneratingResponse
  const showAssessing = isAssessing && !isRecording && !isRecognizing

  return (
    <div className={`shrink-0 ${className}`}>
      {showTextInput ? (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={textInput}
            onChange={(e) => {
              setTextInput(e.target.value)
              onDraftChangeRef.current?.(e.target.value)
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className="flex-1 min-w-0 h-[50px] px-5 rounded-full border border-[var(--hairline)] focus:outline-none focus:border-[var(--ember)] focus:ring-2 focus:ring-ember/20 bg-[var(--chip)] text-[15px] text-[var(--ink)] placeholder:text-[var(--faint)]"
            disabled={isGeneratingResponse}
          />
          <motion.button
            whileTap={{ scale: 0.95 }}
            className="shrink-0 h-11 w-11 bg-[var(--ink)] text-[var(--on-ink)] rounded-full flex items-center justify-center disabled:bg-[var(--chip)] disabled:text-[var(--faint)] shadow-pill hover:bg-[var(--text-body)]"
            onClick={handleSendText}
            disabled={isGeneratingResponse}
            aria-label={__t("a_1214d633a448")}
          >
            <Send className="h-5 w-5" />
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.95 }}
            className="shrink-0 h-11 w-11 bg-[var(--card)] text-[var(--ink)] rounded-full flex items-center justify-center disabled:bg-[var(--chip)] shadow-paper border border-[var(--hairline)] hover:bg-[var(--chip)]"
            onClick={handleToggleVoice}
            disabled={isGeneratingResponse}
            aria-label={__t("a_42a88a4d3258")}
          >
            <Mic className="h-5 w-5" />
          </motion.button>
        </div>
      ) : (
        <div className="flex items-center justify-center gap-1.5">
          <motion.button
            whileTap={{ scale: 0.98 }}
            className={`flex h-[50px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold transition-all ${
              isRecording
                ? 'bg-[var(--ember)] text-white ring-recording'
                : isRecognizing
                ? 'bg-[var(--line-strong)] text-[var(--muted)] cursor-wait'
                : showAssessing
                ? 'bg-[var(--line-strong)] text-[var(--muted)] cursor-wait'
                : isGeneratingResponse
                ? 'bg-[var(--chip)] text-[var(--faint)] cursor-not-allowed'
                : 'bg-[var(--ink)] text-[var(--on-ink)] shadow-pill hover:opacity-90'
            }`}
            onClick={handleMainButtonClick}
            disabled={isDisabled || (!isRecording && (isRecognizing || showAssessing))}
          >
            {isRecording ? (
              <>
                <RecordingWaveform isRecording={true} audioLevel={audioLevel} />
                <span className="whitespace-nowrap">{__t("a_6b4a00b6421a")}</span>
              </>
            ) : isRecognizing ? (
              <>
                <LoadingSpinner size="sm" variant="primary" className="border-white/30 border-t-white" />
                <span className="whitespace-nowrap">{__t("a_04f8cce1f193")}</span>
              </>
            ) : showAssessing ? (
              <>
                <LoadingSpinner size="sm" variant="primary" className="border-white/30 border-t-white" />
                <span className="whitespace-nowrap">{__t("a_1f9f34e6759f")}</span>
              </>
            ) : isGeneratingResponse ? (
              <>
                <LoadingSpinner size="sm" variant="primary" className="border-white/30 border-t-white" />
                <span className="whitespace-nowrap">{__t("a_81033c713dc6")}</span>
              </>
            ) : (
              <>
                {/* 原型是「文字在前、麦克风在后」（.ink-pill 内 = 开始录音 + i-mic）：
                    图标在右才像一颗动作按钮，图标在左会让整条读成麦克风模式的开关 */}
                <span className="whitespace-nowrap">{__t("a_736ac7c73c67")}</span>
                <Mic className="h-5 w-5 shrink-0" />
              </>
            )}
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.95 }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--card)] text-[var(--text-body)] shadow-none transition-colors hover:bg-[var(--chip)] disabled:bg-[var(--chip)]"
            onClick={handleToggleText}
            disabled={isGeneratingResponse}
            aria-label={__t("a_a87b96db3a96")}
          >
            <Keyboard className="h-5 w-5" />
          </motion.button>
        </div>
      )}

      {disabledReason && (
        <div className="text-center text-[var(--err)] text-xs mt-2">
          {disabledReason}
        </div>
      )}
    </div>
  )
}
