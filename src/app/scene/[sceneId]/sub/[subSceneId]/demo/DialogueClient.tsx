'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import BackButton from '@/components/ui/BackButton'
import { getAudioUrl } from '@/lib/audioUrl'
import { playAudioUrl, stopSpeech } from '@/lib/scene-learning/speech-player'
import { FlowSteps, SegmentProgress, type StudySegmentState } from '../learn/components/StudyFlowBar'
import type { DemoDialogueAudioLine } from '@/lib/scene-learning/demo-dialogue'

/** 逐句展开节奏：打字指示 → 气泡出现并播音频 → 音频结束 → 下一句 */
const TYPING_MS = 420
const GAP_MS = 220
/** 这一句没有现成音频时，按阅读节奏停留，而不是瞬间跳过 */
const SILENT_READ_MS = 1300
/** 全局单一播放归属：同一时刻只可能有一句在发声 */
const OWNER = 'demo-dialogue'
const CARD_SHADOW = '0 1px 2px rgba(22,35,58,.03), 0 10px 28px rgba(22,35,58,.06)'
const PRIMARY_SHADOW = '0 8px 18px rgba(79,124,240,.24)'
const GRADIENT_ME = 'linear-gradient(135deg, #4F7CF0 0%, #6366F1 100%)'
const GLOW_ME = '0 0 0 2px rgba(79,124,240,.16), 0 0 0 7px rgba(79,124,240,.07), 0 12px 26px rgba(79,124,240,.32)'
const GLOW_THEM = '0 0 0 2px rgba(79,124,240,.16), 0 0 0 7px rgba(79,124,240,.07), 0 12px 26px rgba(79,124,240,.18)'

type Phase = 'idle' | 'playing' | 'paused' | 'done'

/** 气泡的视觉态：正在播放 / 已播完 / 未播 / 正在出字。 */
type LineVisual = 'playing' | 'played' | 'upcoming' | 'typing'

interface DialogueClientProps {
  sceneId: string
  sceneName: string
  subSceneId: string
  subSceneName: string
  goal: string
  lines: DemoDialogueAudioLine[]
}

/**
 * 由扁平台词序列还原「段」（一问一答为一段，用于「N 段 · M 句」与分段进度）。
 * 只读派生，不改台词顺序，也不重新编造任何台词：相邻两句说话人不同才归为同一段，
 * 缺一句时该句独立成段，段数始终来自真实台词。
 */
function buildRounds(lines: DemoDialogueAudioLine[]): number[][] {
  const rounds: number[][] = []
  let i = 0
  while (i < lines.length) {
    const round = [i]
    if (i + 1 < lines.length && lines[i + 1].speaker !== lines[i].speaker) {
      round.push(i + 1)
      i += 2
    } else {
      i += 1
    }
    rounds.push(round)
  }
  return rounds
}

function DemoPlayIcon({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.53.85l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5Z" />
    </svg>
  )
}

function DemoPauseIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1.2" />
      <rect x="14" y="5" width="4" height="14" rx="1.2" />
    </svg>
  )
}

function DemoReplayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 11a7.5 7.5 0 1 1 1.7 6" />
      <path d="M4.5 4.5V11H11" />
    </svg>
  )
}

function DemoArrowRightIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

/** 对话头像：对方「对」、你「你」。播放中的「你」头像切到浅蓝底 + 柔环，与气泡外发光呼应。 */
function DemoAvatar({ speaker, active = false }: { speaker: DemoDialogueAudioLine['speaker']; active?: boolean }) {
  const me = speaker === 'learner'
  const tone = me
    ? active
      ? 'bg-[#EEF2FF] text-[#3563E9] shadow-[0_0_0_3px_rgba(79,124,240,0.12)]'
      : 'bg-[#F3F0FF] text-[#7B5FE8]'
    : 'bg-[#EEF2FF] text-[#3563E9]' + (active ? ' shadow-[0_0_0_3px_rgba(79,124,240,0.12)]' : '')
  return (
    <span aria-hidden="true" className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full text-[12px] font-bold leading-none transition-[background-color,color,box-shadow] duration-200 ${tone}`}>
      {me ? '你' : '对'}
    </span>
  )
}

function PlayingBadge() {
  const bars = [
    { height: 5, delay: -200 },
    { height: 9, delay: -600 },
    { height: 7, delay: -100 },
    { height: 11, delay: -400 },
  ]
  return (
    <div className="mb-[5px] flex h-5 items-center">
      <span
        className="inline-flex h-5 items-center gap-[5px] whitespace-nowrap rounded-full bg-[#E9EEFF] px-2 text-[11px] font-bold leading-none tracking-[0.04em] text-[#3563E9]"
        data-playing-badge
      >
        <span className="inline-flex h-[11px] items-end gap-[2px]" aria-hidden="true">
          {bars.map((bar, i) => (
            <span
              key={i}
              className="audio-eq-bar block w-[2px] rounded-[2px] bg-current"
              style={{ height: `${bar.height}px`, animationDelay: `${bar.delay}ms` }}
            />
          ))}
        </span>
        播放中
      </span>
    </div>
  )
}

/**
 * 示范对话播放页（v10 视觉稿）。
 *
 * 第一性原理：这里没有「会话」——台词是数据库 qa_pair 的派生视图，整段是只读剧本。
 * 唯一随时间变化的量是「演到哪一句」，所以用 revealed 计数当游标，而不是再自持一份
 * 消息数组。这样既不会和会话内核的消息模型重复，也让暂停/续播/重播都只是游标运算。
 *
 * 音频是后端预生成的现成链接（qa_pairs.audio_url / follow_ups[].audio_url），
 * 经 getAudioUrl 解析后交给 speech-player 播放；本页不做任何实时 TTS 合成。
 *
 * 呈现层把整段台词铺在滚动区里（未播 .86 / 已播 .68），蓝色外发光与「播放中」
 * 只跟着游标指向的那一句走；播放、暂停、继续、重播、退出确认的机制保持原样。
 */
export default function DialogueClient({
  sceneId,
  sceneName,
  subSceneId,
  subSceneName,
  lines,
}: DialogueClientProps) {
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('idle')
  const [revealed, setRevealed] = useState(0)
  const [typing, setTyping] = useState(false)
  const [exitConfirm, setExitConfirm] = useState(false)

  const linesRef = useRef(lines)
  linesRef.current = lines
  const revealedRef = useRef(0)
  revealedRef.current = revealed
  const cursorRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 代数：暂停/重播/卸载都 +1，让旧的回调自然失效，避免竞态推进 */
  const runRef = useRef(0)
  const aliveRef = useRef(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const activeRef = useRef<HTMLDivElement | null>(null)
  const popHandlerRef = useRef<(() => void) | null>(null)

  const rounds = useMemo(() => buildRounds(lines), [lines])

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const later = useCallback((fn: () => void, ms: number, run: number) => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      if (run === runRef.current && aliveRef.current) fn()
    }, ms)
  }, [clearTimer])

  /** 演到第 index 句：先显示打字指示，再出气泡并播这句的音频，播完自动推进 */
  const advance = useCallback((index: number, skipTyping: boolean) => {
    const all = linesRef.current
    if (index >= all.length) {
      setPhase('done')
      setTyping(false)
      return
    }
    const run = runRef.current
    cursorRef.current = index

    const reveal = () => {
      if (run !== runRef.current || !aliveRef.current) return
      setRevealed(index + 1)
      revealedRef.current = index + 1
      setTyping(false)

      const line = all[index]
      const url = line.audioUrl ? getAudioUrl(line.audioUrl) : ''
      const next = () => later(() => advance(index + 1, false), GAP_MS, run)
      const noSound = () => later(() => advance(index + 1, false), SILENT_READ_MS, run)

      if (!url) { noSound(); return }
      const started = playAudioUrl(url, {
        key: 'demo-line-' + index,
        owner: OWNER,
        onDone: next,
        onError: noSound,
      })
      if (!started) noSound()
    }

    if (skipTyping) reveal()
    else {
      setTyping(true)
      later(reveal, TYPING_MS, run)
    }
  }, [later])

  const start = useCallback(() => {
    runRef.current += 1
    setPhase('playing')
    advance(0, false)
  }, [advance])

  const pause = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setTyping(false)
    setPhase('paused')
  }, [clearTimer])

  const resume = useCallback(() => {
    setPhase('playing')
    // 已经出过气泡的那一句不再显示打字指示，只把它的音频从头播一遍
    advance(cursorRef.current, revealedRef.current > cursorRef.current)
  }, [advance])

  const replay = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setRevealed(0)
    revealedRef.current = 0
    cursorRef.current = 0
    setTyping(false)
    setPhase('playing')
    advance(0, false)
  }, [advance, clearTimer])

  // 新一句成为当前焦点时，把它滚进内部滚动区的可视范围（直接调整 scrollTop）。
  useEffect(() => {
    const scroller = scrollRef.current
    const active = activeRef.current
    if (!scroller || !active) return
    const s = scroller.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    const topGap = 8
    const bottomGap = 54
    if (a.top < s.top + topGap || a.bottom > s.bottom - bottomGap) {
      const offsetInScroller = a.top - s.top + scroller.scrollTop
      const target = offsetInScroller - Math.max(topGap, (s.height - a.height) * 0.3)
      scroller.scrollTop = Math.max(0, target)
    }
  }, [revealed, typing, phase])

  // 卸载即停播、清计时器、撤历史拦截
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      runRef.current += 1
      if (timerRef.current) clearTimeout(timerRef.current)
      stopSpeech()
      if (popHandlerRef.current) window.removeEventListener('popstate', popHandlerRef.current)
    }
  }, [])

  // 回退拦截：进页面压一条哨兵历史；浏览器后退被拦下时再压回并弹确认框
  useEffect(() => {
    const handler = () => {
      window.history.pushState(null, '', window.location.href)
      setExitConfirm(true)
    }
    popHandlerRef.current = handler
    window.history.pushState(null, '', window.location.href)
    window.addEventListener('popstate', handler)
    return () => {
      window.removeEventListener('popstate', handler)
      popHandlerRef.current = null
    }
  }, [])

  const requestExit = useCallback(() => {
    pause()
    setExitConfirm(true)
  }, [pause])

  const confirmExit = useCallback(() => {
    setExitConfirm(false)
    if (popHandlerRef.current) {
      window.removeEventListener('popstate', popHandlerRef.current)
      popHandlerRef.current = null
    }
    // 栈顶始终是「哨兵 + 本页原条目」两条，go(-2) 回到进页前的场景大纲
    window.history.go(-2)
    // 历史 API 在个别浏览器不触发导航时兜底，避免点「退出」却卡在原页
    setTimeout(() => {
      if (aliveRef.current) router.replace('/scene/' + sceneId + '/overview')
    }, 350)
  }, [router, sceneId])

  const cancelExit = useCallback(() => setExitConfirm(false), [])

  /**
   * 逐句视觉态：只由 phase / revealed / typing / cursor 决定。
   * - 正在播放：游标已揭晓、音频或静默阅读停留中的那一句；
   * - 已播完：游标之前的句子（done 时整段都已播完）；
   * - 未播：游标之后的句子，以及 idle/paused 时尚未完成播放的句子。
   */
  const visualOf = (index: number): LineVisual => {
    if (phase === 'done') return 'played'
    if (phase === 'playing') {
      if (typing) {
        if (index === revealed) return 'typing'
        return index < revealed ? 'played' : 'upcoming'
      }
      if (index < revealed - 1) return 'played'
      if (index === revealed - 1) return 'playing'
      return 'upcoming'
    }
    if (phase === 'paused') {
      const pausedLine = revealed > 0 && cursorRef.current < revealed ? cursorRef.current : -1
      const playedCount = pausedLine >= 0 ? pausedLine : revealed
      return index < playedCount ? 'played' : 'upcoming'
    }
    return 'upcoming'
  }

  const focusLine = phase === 'done' || lines.length === 0 ? -1 : Math.min(Math.max(cursorRef.current, 0), lines.length - 1)
  const activeRound = focusLine >= 0 ? rounds.findIndex((round) => round.includes(focusLine)) : -1
  const segmentStates: StudySegmentState[] = rounds.map((_, index) => {
    if (phase === 'done') return 'done'
    if (phase === 'idle' || activeRound < 0) return 'upcoming'
    if (index < activeRound) return 'done'
    if (index === activeRound) return 'current'
    return 'upcoming'
  })
  const segmentValueNow = phase === 'idle' ? 0 : phase === 'done' ? rounds.length : Math.max(0, activeRound + 1)
  const segmentLabel =
    phase === 'idle'
      ? `示范回放进度：共 ${rounds.length} 段，尚未开始`
      : phase === 'done'
        ? `示范回放进度：${rounds.length} 段已全部播完`
        : phase === 'paused'
          ? `示范回放进度：已暂停在第 ${segmentValueNow} 段，共 ${rounds.length} 段`
          : `示范回放进度：正在播放第 ${segmentValueNow} 段，共 ${rounds.length} 段`
  // 子场景名形如「机场值机 / Airport Check-in」：中英拼成一个 H1 会折成四行，
  // 把顶栏顶到 200px。拆成各自单行截断，完整文本仍留在 title 属性里。
  const [titleZh, ...titleEnParts] = subSceneName.split(' / ')
  const titleEn = titleEnParts.join(' / ')
  const fullTitle = [sceneName, subSceneName].filter(Boolean).join(' · ')

  const primaryBtn =
    'flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[16px] border border-[#4F7CF0] bg-[#4F7CF0] px-[18px] text-[17px] font-semibold leading-none tracking-[0.005em] text-white transition-colors duration-200 hover:border-[#3F6BE2] hover:bg-[#3F6BE2] active:translate-y-px'
  const secondaryBtn =
    'inline-flex h-12 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[16px] border border-[#D8DFEA] bg-white px-4 text-[15px] font-semibold leading-none text-[#34425A] shadow-[0_1px_2px_rgba(22,35,58,0.03)] transition-colors duration-200 hover:bg-[#F8FAFD] active:translate-y-px'

  return (
    <div className="flex h-[calc(100dvh-var(--bottom-reserve))] flex-col bg-[#F2F4F8]" data-dialogue-page>
      <div className="mx-auto flex min-h-0 w-full max-w-[430px] flex-1 flex-col">
        <header className="flex-none px-5 pt-2.5">
          <FlowSteps current="demo" />
          <div className="mt-2 flex items-center gap-3">
            <BackButton
              onClick={requestExit}
              className="!h-11 !w-11 !rounded-[14px] !border !border-[#E3E9F2] !bg-white !text-[#3A475B] !shadow-[0_2px_6px_rgba(22,35,58,0.04)] hover:!bg-[#FAFBFD]"
            />
            <div className="min-w-0 flex-1">
              <h1
                className="truncate text-[19px] font-bold leading-[1.3] tracking-[-0.015em] text-[#16233A]"
                data-demo-title
                title={fullTitle}
              >
                {titleZh}
              </h1>
              {titleEn && (
                <p className="truncate text-[11px] font-normal leading-[1.4] text-[#8A93A4]" title={titleEn}>
                  {titleEn}
                </p>
              )}
            </div>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <span className="shrink-0 whitespace-nowrap text-[12px] font-medium leading-none text-[#667085]" data-demo-meta>
              {rounds.length} 段 · {lines.length} 句
            </span>
            <SegmentProgress
              className="min-w-0 flex-1"
              states={segmentStates}
              label={segmentLabel}
              valueNow={segmentValueNow}
              valueMax={rounds.length}
            />
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-2">
          <section
            className="flex min-h-0 flex-1 flex-col rounded-[20px] bg-white p-5"
            style={{ boxShadow: CARD_SHADOW }}
            aria-label="整段示范对话内容"
          >
            <div className="relative min-h-0 flex-1">
              <div
                ref={scrollRef}
                tabIndex={0}
                aria-label={`示范对话全文，可滚动；共 ${rounds.length} 段 ${lines.length} 句`}
                data-dialog-scroll
                className="scrollbar-hide h-full overflow-y-auto rounded-lg pb-12 pt-[3px] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[rgba(79,124,240,.45)]"
              >
                {lines.length === 0 ? (
                  <div className="flex h-full items-center justify-center py-16 text-center">
                    <p className="text-[13px] leading-relaxed text-[#7A8699]">这段示范对话暂无台词</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-[14px]">
                    {rounds.map((round, roundIndex) => (
                      <div key={roundIndex} className="flex flex-col gap-[9px]" data-round={roundIndex + 1}>
                        {round.map((lineIndex) => {
                          const line = lines[lineIndex]
                          const me = line.speaker === 'learner'
                          const visual = visualOf(lineIndex)
                          const isActive = visual === 'playing' || visual === 'typing'
                          const isDimmed = visual === 'played' ? 'opacity-[0.68]' : visual === 'playing' ? 'opacity-100' : 'opacity-[0.86]'
                          const bubbleRadius = me ? '18px 6px 18px 18px' : '6px 18px 18px 18px'
                          return (
                            <div
                              key={lineIndex}
                              ref={isActive ? activeRef : undefined}
                              data-speaker={line.speaker}
                              data-state={visual}
                              data-line-index={lineIndex}
                              className={`flex w-full items-end gap-2 transition-opacity duration-200 ${me ? 'flex-row-reverse' : ''} ${isDimmed}`}
                            >
                              <DemoAvatar speaker={line.speaker} active={visual === 'playing'} />
                              <div className={`flex min-w-0 flex-col ${me ? 'max-w-[226px] items-end' : 'max-w-[268px] items-start'}`}>
                                {visual === 'playing' && <PlayingBadge />}
                                {visual === 'typing' ? (
                                  <div
                                    role="status"
                                    aria-label={me ? '你正在说话' : '对方正在说话'}
                                    className="px-4 py-3"
                                    style={{
                                      borderRadius: bubbleRadius,
                                      background: me ? GRADIENT_ME : '#F3F5F9',
                                      boxShadow: me ? '0 3px 10px rgba(79,124,240,.14)' : 'none',
                                    }}
                                  >
                                    <span className="flex items-center gap-[5px]" aria-hidden="true">
                                      {[0, 1, 2].map((dot) => (
                                        <span
                                          key={dot}
                                          className={`block h-1.5 w-1.5 animate-bounce rounded-full ${me ? 'bg-white' : 'bg-[#4F7CF0]'}`}
                                          style={{ animationDelay: `${dot * 120}ms` }}
                                        />
                                      ))}
                                    </span>
                                  </div>
                                ) : (
                                  <div
                                    data-bubble={me ? 'me' : 'them'}
                                    className="max-w-full break-words px-3.5 pb-[11px] pt-2.5"
                                    style={{
                                      borderRadius: bubbleRadius,
                                      background: me ? GRADIENT_ME : '#F3F5F9',
                                      boxShadow: me
                                        ? visual === 'playing'
                                          ? GLOW_ME
                                          : visual === 'played'
                                            ? 'none'
                                            : '0 3px 10px rgba(79,124,240,.14)'
                                        : visual === 'playing'
                                          ? GLOW_THEM
                                          : 'none',
                                    }}
                                  >
                                    <p
                                      data-bubble-en
                                      className={
                                        me
                                          ? visual === 'playing'
                                            ? 'text-[18px] font-semibold leading-[1.4] tracking-[-0.008em] text-white'
                                            : 'text-[17px] font-medium leading-[1.42] tracking-[-0.006em] text-white'
                                          : 'text-[17px] font-medium leading-[1.42] tracking-[-0.006em] text-[#1E2C43]'
                                      }
                                    >
                                      {line.en}
                                    </p>
                                    {line.cn && (
                                      <p
                                        data-bubble-zh
                                        className={`mt-[3px] text-[13px] font-normal leading-[1.5] ${me ? '' : 'text-[#667085]'}`}
                                        style={me ? { color: visual === 'playing' ? 'rgba(255,255,255,.92)' : 'rgba(255,255,255,.88)' } : undefined}
                                      >
                                        {line.cn}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {/* 底部渐隐：提示还能继续滚动，不拦截指针与内部滚动。 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[34px]"
                style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,.85) 100%)' }}
              />
            </div>
          </section>
        </div>

        <footer
          className="flex flex-none items-center gap-2 bg-[#F2F4F8]/85 px-4 pb-4 pt-2.5 backdrop-blur-[14px]"
          data-dialogue-dock
        >
          {phase === 'idle' ? (
            <button type="button" onClick={start} className={primaryBtn} style={{ boxShadow: PRIMARY_SHADOW }}>
              <DemoPlayIcon />
              开始播放这段对话
            </button>
          ) : phase === 'done' ? (
            <>
              <button type="button" onClick={replay} className={secondaryBtn} aria-label="重播示范对话">
                <DemoReplayIcon />
                重播
              </button>
              <button
                type="button"
                onClick={() => router.push('/scene/' + sceneId + '/sub/' + subSceneId + '/learn')}
                className={primaryBtn}
                style={{ boxShadow: PRIMARY_SHADOW }}
              >
                听完了，去学这 {lines.length} 句
                <DemoArrowRightIcon />
              </button>
            </>
          ) : (
            <>
              <span className="w-10 shrink-0 text-[12px] font-medium tabular-nums leading-none text-[#667085]" aria-hidden="true">
                {Math.min(revealed, lines.length)}/{lines.length}
              </span>
              <button type="button" onClick={replay} className={secondaryBtn} aria-label="重播示范对话">
                <DemoReplayIcon />
                重播
              </button>
              {phase === 'playing' ? (
                <button type="button" onClick={pause} className={primaryBtn} style={{ boxShadow: PRIMARY_SHADOW }}>
                  <DemoPauseIcon />
                  暂停
                </button>
              ) : (
                <button type="button" onClick={resume} className={primaryBtn} style={{ boxShadow: PRIMARY_SHADOW }}>
                  <DemoPlayIcon />
                  继续
                </button>
              )}
            </>
          )}
        </footer>
      </div>

      <AnimatePresence>
        {exitConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={cancelExit}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-[340px] rounded-[20px] bg-white p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="text-[17px] font-bold leading-snug text-[#16233A]">退出示范对话？</h2>
              <p className="mt-2 text-[14px] leading-relaxed text-[#5A6474]">
                {phase === 'done' ? '确定要离开这一节吗？' : '这段对话还没听完，确定要离开吗？'}
              </p>
              <div className="mt-5 flex gap-2.5">
                <button
                  type="button"
                  onClick={cancelExit}
                  className="h-12 flex-1 rounded-[15px] bg-[#F4F6FA] text-[15px] font-semibold text-[#34425A] transition-colors hover:bg-[#EDF0F6]"
                >
                  {phase === 'done' ? '取消' : '继续听'}
                </button>
                <button
                  type="button"
                  onClick={confirmExit}
                  className="h-12 flex-1 rounded-[15px] text-[15px] font-semibold text-white transition-opacity hover:opacity-95"
                  style={{ background: 'linear-gradient(135deg, #4F7CF0, #6366F1)', boxShadow: '0 8px 18px rgba(79,124,240,.22)' }}
                >
                  退出
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
