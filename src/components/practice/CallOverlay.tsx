'use client'
import { useAutoT } from '@/i18n/use-auto-t'

/**
 * CallOverlay —— 语音通话全屏沉浸层（P5，纯展示）。
 *
 * 所有权边界：会话由页面持有（useVoiceCall 在 route 组件里），本组件不 start、不 hangup、
 * 不订阅适配器。它只接收状态与动作，因此 StrictMode 的 mount→cleanup→mount 不会误杀通话。
 *
 * 视觉语言取自练习页：`var(--ember) → var(--ember-ink)` 主渐变、`var(--ink)/var(--muted)` 文本层级；
 * 深色半透明 + 模糊压住页面，注意力收敛到声波与字幕。
 *
 * 键位：Esc 挂断，空格切换字幕。所有可操作元素都是原生 button，Tab 可遍历。
 */

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Captions, PhoneOff, Timer, TriangleAlert } from 'lucide-react'
import type { CallTranscriptMessage, VoiceCallState } from '@/hooks/useVoiceCall'
import { ChatBubble, InterimBubble, TypingBubble } from '@/components/chat/ChatBubble'

export interface CallOverlayProps {
  state: VoiceCallState
  level: number
  /** 用户实时字幕（ASR partial）：未定稿，渲染成虚线气泡。 */
  partialText: string
  /** AI 当前正在说的完整文本（delta 累积）：未定稿，与已提交气泡同形。 */
  assistantText: string
  /** 已提交的对话（与页面同一真源），字幕开启时按左右气泡呈现。 */
  messages: CallTranscriptMessage[]
  elapsedMs: number
  degraded: boolean
  error: string | null
  sceneName: string
  aiRoleName: string
  subtitlesOn: boolean
  /** 慢网轻提示：ASR 久无 final 或回合请求超时阈值后展示，不改变状态机。 */
  slowHint: boolean
  onToggleSubtitles: () => void
  onHangup: () => void
  /** 切回打字：暂停通话（保留会话），不是挂断。 */
  onUseTyping: () => void
}

// 验收要求的状态文案：只保留这 7 种，避免同一状态出现两套措辞。
const STATUS_TEXT: Record<VoiceCallState, string> = {
  idle: 'a_a7359f92c1ff',
  connecting: 'a_a7359f92c1ff',
  listening: 'a_100495ef6021',
  userSpeaking: 'a_100495ef6021',
  thinking: 'a_138d5364bb0b',
  speaking: 'a_ad1e34a58dc5',
  reconnecting: 'a_f610d02e5f94',
  // 仅为 Record<VoiceCallState, string> 类型完备保留；切回打字会立即卸载 Overlay，
  // 实际不会渲染到这一态（继续语音入口在页面输入栏）。
  suspended: 'a_dbf9ed2bf942',
  closing: 'a_50fc2d99aa06',
  ended: 'a_50fc2d99aa06',
  degraded: 'a_1772f20d33ed',
}

const BAR_WEIGHTS = [0.45, 0.72, 1, 0.86, 0.62, 0.42] as const

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function VoiceBars({ level, active, speaking }: { level: number; active: boolean; speaking: boolean }) {
  const live = active && level > 2
  return (
    <div className="flex h-16 items-center justify-center gap-1.5" aria-hidden="true">
      {BAR_WEIGHTS.map((weight, index) => {
        const target = 8 + (level / 100) * 52 * weight
        // 固定 64px（h-16）基准高度，逐帧只改 scaleY，避免每帧重排
        return (
          <motion.span
            key={index}
            className={`h-16 w-1.5 rounded-full ${speaking ? 'bg-[var(--card)]' : 'bg-card/85'}`}
            animate={
              live
                ? { scaleY: target / 64, opacity: 0.55 + weight * 0.45 }
                : {
                    scaleY: [(8 + weight * 6) / 64, (16 + weight * 22) / 64, (8 + weight * 6) / 64],
                    opacity: [0.35, 0.7, 0.35],
                  }
            }
            transition={
              live
                ? { duration: 0.12, ease: 'easeOut' }
                : { duration: 2.2 + index * 0.18, repeat: Infinity, ease: 'easeInOut', delay: index * 0.12 }
            }
            style={{ transformOrigin: 'center' }}
          />
        )
      })}
    </div>
  )
}

export default function CallOverlay({
  state,
  level,
  partialText,
  assistantText,
  messages,
  elapsedMs,
  degraded,
  error,
  sceneName,
  aiRoleName,
  subtitlesOn,
  slowHint,
  onToggleSubtitles,
  onHangup,
  onUseTyping,
}: CallOverlayProps) { const __t = useAutoT();
  const hangupRef = useRef<HTMLButtonElement>(null)
  const subtitlesEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    hangupRef.current?.focus()
  }, [])

  // Esc 挂断；空格切换字幕。capture 阶段拦截，避免按钮聚焦时空格被当成点击。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onHangup()
        return
      }
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault()
        onToggleSubtitles()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onHangup, onToggleSubtitles])

  // 字幕跟随最新一条：新气泡出现时滚到底部，否则用户说话时看不到自己的字。
  useEffect(() => {
    if (!subtitlesOn) return
    // 只滚字幕容器自身，避免 scrollIntoView 拽动整页
    const el = subtitlesEndRef.current?.closest<HTMLElement>('[data-testid="call-subtitles"]')
    if (el) el.scrollTop = el.scrollHeight
  }, [subtitlesOn, messages, partialText, assistantText])

  const speaking = state === 'speaking'
  const listening = state === 'listening' || state === 'userSpeaking'
  const suspended = state === 'suspended'
  // 本轮回复是否已经开始出字：assistantText 是「本轮 delta 累积的未定稿文本」，
  // 在 assistant 定稿与 barge-in 时清空，正是这个语义。不能用 messages 尾条判断——
  // 新一轮 thinking 开始时尾条是上一轮的 AI 消息，非空，三点就永远不出现了。
  const streamingStarted = assistantText.trim() !== ''

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.24 }}
      data-state={state}
      data-call-state={state}
      className="fixed inset-0 flex flex-col overflow-hidden overscroll-none text-white"
      style={{
        backgroundColor: 'rgba(11, 18, 32, 0.95)',
        // 用内联 z-index：全局 tabbar 是 z-50 且后渲染，必须确保通话层压过它。
        zIndex: 100,
        // 刘海/灵动岛与底部 Home Indicator：fixed inset-0 不会自动避让安全区。
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={__t("a_fd33af0f06dc", aiRoleName)}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(60% 45% at 50% 28%, rgba(79,124,240,0.28) 0%, rgba(11,18,32,0) 70%), radial-gradient(45% 35% at 78% 88%, rgba(123,95,232,0.22) 0%, rgba(11,18,32,0) 70%)',
        }}
        aria-hidden="true"
      />

      <header
        className="relative z-10 flex items-center justify-between px-5"
        // 安全区只在根容器统一避让一次，这里不再叠加，避免真机上双重留白。
        style={{ paddingTop: '1.25rem' }}
      >
        <div className="flex items-center gap-2 rounded-full bg-card/10 px-3 py-1.5 text-sm tabular-nums text-white/80">
          <Timer className="h-4 w-4" aria-hidden="true" />
          <span aria-label={__t("a_0910a3a9e632", formatElapsed(elapsedMs))}>{formatElapsed(elapsedMs)}</span>
        </div>
        <button
          type="button"
          onClick={onToggleSubtitles}
          aria-pressed={subtitlesOn}
          aria-label={subtitlesOn ? __t("a_cd100b631977") : __t("a_a6dcabffb68e")}
          className="flex items-center gap-1.5 rounded-full bg-card/10 px-3 py-1.5 text-sm text-white/80 transition-colors hover:bg-card/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <Captions className="h-4 w-4" aria-hidden="true" />
          <span>{subtitlesOn ? __t("a_2455135293e6") : __t("a_e9f6e4076af2")}</span>
        </button>
      </header>

      {/* 字幕关闭时内容居中（专注声波）；开启时要容纳多轮气泡，改为顶对齐并允许滚动。 */}
      <main
        className={`relative z-10 flex flex-1 flex-col items-center px-6 min-h-0 ${subtitlesOn ? 'justify-start pt-2' : 'justify-center'}`}
      >
        <div className="relative flex flex-col items-center">
          <motion.span
            className="absolute top-0 h-28 w-28 rounded-full border border-white/20"
            animate={speaking || listening ? { scale: [1, 1.35, 1], opacity: [0.5, 0, 0.5] } : { scale: 1, opacity: 0.18 }}
            transition={
              speaking || listening
                ? { duration: 2.4, repeat: Infinity, ease: 'easeOut' }
                : { duration: 0.3 }
            }
            aria-hidden="true"
          />
          <motion.div
            className="relative flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-[var(--ember)] to-[var(--ember-ink)] shadow-float"
            animate={speaking ? { scale: [1, 1.04, 1] } : { scale: 1 }}
            transition={speaking ? { duration: 0.7, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
          >
            <span className="text-4xl font-semibold tracking-wide text-white/[0.95]">
              {aiRoleName.trim().charAt(0) || 'AI'}
            </span>
          </motion.div>
        </div>

        <h1 className="mt-6 text-lg font-semibold text-white">{aiRoleName}</h1>
        <p className="mt-1 text-xs text-white/50">{sceneName}</p>

        <div className="mt-3 flex items-center gap-2 text-sm text-white/75" aria-live="polite">
          <motion.span
            className={`h-1.5 w-1.5 rounded-full ${
              state === 'reconnecting' || degraded
                ? 'bg-amber-400'
                : speaking
                  ? 'bg-[var(--ember)]'
                  : 'bg-emerald-400'
            }`}
            animate={state === 'thinking' || state === 'connecting' ? { opacity: [0.3, 1, 0.3] } : { opacity: 1 }}
            transition={state === 'thinking' || state === 'connecting' ? { duration: 1.2, repeat: Infinity } : { duration: 0.2 }}
            aria-hidden="true"
          />
          <span>{__t(STATUS_TEXT[state])}</span>
          {(state === 'thinking' || state === 'connecting' || state === 'reconnecting') && (
            <span className="flex gap-0.5" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="h-1 w-1 rounded-full bg-card/70"
                  animate={{ opacity: [0.2, 1, 0.2] }}
                  transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.16 }}
                />
              ))}
            </span>
          )}
        </div>

        {slowHint && (
          <p className="mt-1 text-xs text-amber-200/90" role="status">
            {__t("a_4fd541bfbe7f")}</p>
        )}

        <div className="mt-2 h-16 w-full max-w-sm">
          <VoiceBars level={level} active={state !== 'idle' && state !== 'ended' && !suspended} speaking={speaking} />
        </div>

        <AnimatePresence mode="wait">
          {degraded ? (
            <motion.div
              key="degraded"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-2 w-full max-w-sm rounded-2xl border border-amber-300/25 bg-amber-400/10 p-4 text-left"
              role="alert"
            >
              <div className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium text-amber-100">{__t("a_f424fa92d5d7")}</p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-100/70">
                    {error ?? __t("a_79ce08dcfe5d")}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={onUseTyping}
                  className="h-9 flex-1 rounded-full bg-[var(--card)] text-sm font-medium text-[var(--ink)] transition-colors hover:bg-card/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  {__t("a_a87b96db3a96")}</button>
                <button
                  type="button"
                  onClick={onHangup}
                  className="h-9 rounded-full border border-white/20 px-4 text-sm text-white/80 transition-colors hover:bg-card/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  {__t("a_b10b943e1437")}</button>
              </div>
            </motion.div>
          ) : subtitlesOn ? (
            <motion.div
              key="subtitles"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              // 字幕区沿用练习页的气泡语言：AI 左、自己右，与页面同一套 ChatBubble。
              // 淡色底衬托深色 Overlay：气泡本体是白/渐变，这里给一层半透明承载面。
              className="mt-1 w-full max-w-sm flex-1 min-h-0 overflow-y-auto rounded-2xl bg-card/[0.04] p-3"
              data-testid="call-subtitles"
            >
              <div className="space-y-4 text-left">
                {messages.length === 0 && !partialText && !assistantText && (
                  <p className="py-6 text-center text-xs text-white/[0.35]">
                    {listening ? __t("a_355b88198135") : suspended ? __t("a_31baabbcb9f1") : ' '}
                  </p>
                )}

                {/* 唯一真源：messages。assistantText 与 messages 描述的是同一件事
                    （delta 阶段就已经写进 messages 的临时消息），两条渲染路径只会
                    让同一条回复出现两个气泡，所以这里不再读 assistantText。 */}
                {messages.map((message) => (
                  <div key={message.id} data-msg-id={message.id} data-msg-role={message.role}>
                    <ChatBubble
                      role={message.role}
                      text={message.content}
                    />
                  </div>
                ))}

                {/* 思考指示只代表「回复还没开始到字」：delta 一到，messages 里就有
                    正文气泡在增长，此时再画三个点就是同一条回复两个对话框。 */}
                {state === 'thinking' && !streamingStarted && <TypingBubble />}

                {/* 用户未定稿：虚线气泡，与练习页识别中一致。 */}
                {partialText && <InterimBubble text={partialText} />}

                <div ref={subtitlesEndRef} />
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </main>

      <footer
        className="relative z-10 flex flex-col items-center gap-3"
        // 同上：底部安全区由根容器统一处理。
        style={{ paddingBottom: '2.5rem' }}
      >
        <div className="flex items-center gap-6">
          {/* 切回打字：暂停而非挂断，回来还是这一通。
              「继续语音」入口在页面输入栏（inputMode==='text' 时），不在此 Overlay：
              切回打字会立即卸载 Overlay，这里的按钮永远不可达。 */}
          <button
            type="button"
            onClick={onUseTyping}
            aria-label={__t("a_79543bb7c15c")}
            className="flex h-11 items-center gap-1.5 rounded-full border border-white/20 px-4 text-sm text-white/85 transition-colors hover:bg-card/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            {__t("a_db5c956be99d")}</button>

          <motion.button
            ref={hangupRef}
            type="button"
            onClick={onHangup}
            whileTap={{ scale: 0.94 }}
            aria-label={__t("a_6643044843df")}
            className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--err)] text-white shadow-float transition-colors hover:bg-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ember-ink)]"
          >
            <PhoneOff className="h-6 w-6" aria-hidden="true" />
          </motion.button>
        </div>
        <p className="text-[11px] text-white/[0.35]">{__t("a_1feeba5916ce")}</p>
      </footer>
    </motion.div>
  )
}
