'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Pause, Play } from 'lucide-react'
import { BubbleShell } from '@/components/chat/ChatBubble'
import MessageAction from '@/components/chat/MessageAction'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { useBackGuard } from '@/hooks/useBackGuard'
import { getAudioUrl } from '@/lib/audioUrl'
import {
  ensureSpeechUrl,
  getPlaybackSnapshot,
  playAudioUrl,
  stopSpeech,
  subscribePlayback,
} from '@/lib/scene-learning/speech-player'
import { StudyFlowHeader } from '../learn/components/StudyFlowBar'
import { useHistoryBack } from '@/hooks/useHistoryBack'
import type { DemoDialogueAudioLine } from '@/lib/scene-learning/demo-dialogue'

/** 音频播完到下一句出现的停顿；气泡不做「打字指示」，下一句直接出现并开播 */
const GAP_MS = 220
/** 这一句没有现成音频时，按阅读节奏停留，而不是瞬间跳过 */
const SILENT_READ_MS = 1300
/** 全局单一播放归属：同一时刻只可能有一句在发声 */
const OWNER = 'demo-dialogue'
const CARD_SHADOW = '0 1px 2px rgba(22,35,58,.03), 0 10px 28px rgba(22,35,58,.06)'
const PRIMARY_SHADOW = '0 8px 18px rgba(79,124,240,.24)'

type Phase = 'idle' | 'playing' | 'paused' | 'done'

/** 气泡的视觉态：正在播放 / 已播过 / 未播到。由游标派生，只写进 data-state，不改变气泡外观。 */
type LineVisual = 'playing' | 'played' | 'upcoming'

interface DialogueClientProps {
  sceneId: string
  subSceneId: string
  subSceneName: string
  goal: string
  lines: DemoDialogueAudioLine[]
}

/** 每句音频在播放层里的实例身份：播放按钮据此判断「正在响的是不是这一句」 */
function audioKeyOf(index: number): string {
  return 'demo-line-' + index
}

/** SSR / 首帧没有播放快照；客户端由 useSyncExternalStore 订阅 */
const getServerSnapshot = () => null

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

/**
 * 示范对话播放页。
 *
 * 第一性原理：这里没有「会话」——台词是数据库 qa_pair 的派生视图，整段是只读剧本。
 * 唯一随时间变化的量是「演到哪一句」，所以用单一游标 cursor（以及播放阶段 phase）而不是再自持
 * 一份消息数组。这样既不会和会话内核的消息模型重复，也让暂停/续播/重播/从某句重听
 * 都只是游标运算；底栏进度就是「当前第几句 / 总句数」。
 *
 * 音频优先用后端预生成的现成链接（qa_pairs.audio_url / follow_ups[].audio_url），
 * 经 getAudioUrl 解析后交给 speech-player 播放；没有预生成录音的句子（如
 * user_responds 的学习者回应）按文本走 `ensureSpeechUrl` 现合成，与 AI 对话页重听同一口径。
 *
 * 呈现层把整段台词铺在滚动区里；气泡外壳复用 AI 对话页的公共 `BubbleShell`，
 * 「正在播」只体现在气泡下方的音频按钮上（与 AI 对话页同一个 `MessageAction tone="audio"`：
 * 出声时显示暂停图标 + active、加载中显示转圈），**不往气泡里面塞任何会改变高度的东西**——
 * 否则同一句在播放前后气泡高度会跳，旁边已滚动的台词也会跟着抖。
 * 气泡出现前也不再画三点打字指示：那是聊天机器人在「想」的隐喻，剧本台词只是依次开播。
 */
export default function DialogueClient({
  sceneId,
  subSceneId,
  subSceneName,
  lines,
}: DialogueClientProps) {
  const router = useRouter()
  const goBack = useHistoryBack()
  const [phase, setPhase] = useState<Phase>('idle')
  const [cursor, setCursor] = useState(0)
  /** 正在按文本现合成（无现成录音）的句子下标；合成完成交给播放层后由快照接管 */
  const [preparing, setPreparing] = useState<number | null>(null)
  /** 播放层快照：哪一句的音频真的在响 / 在加载，播放按钮据此呈现播放态 */
  const playback = useSyncExternalStore(subscribePlayback, getPlaybackSnapshot, getServerSnapshot)

  const linesRef = useRef(lines)
  linesRef.current = lines
  const cursorRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 代数：暂停/重播/从别的句子开播/卸载都 +1，让旧的回调自然失效，避免竞态推进 */
  const runRef = useRef(0)
  const aliveRef = useRef(true)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const activeRef = useRef<HTMLDivElement | null>(null)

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

  /**
   * 演到第 index 句：气泡当场出现（不画打字指示），就播这句的音频，播完自动推进。
   * 整段台词本来就始终可见，游标只决定「现在在演哪一句」与底栏进度，不控制显隐。
   */
  const advance = useCallback((index: number) => {
    const all = linesRef.current
    if (index >= all.length) {
      setPhase('done')
      setPreparing(null)
      return
    }
    const run = runRef.current
    cursorRef.current = index
    setCursor(index)
    setPreparing(null)

    const line = all[index]
    const url = line.audioUrl ? getAudioUrl(line.audioUrl) : ''
    const next = () => later(() => advance(index + 1), GAP_MS, run)
    const noSound = () => later(() => advance(index + 1), SILENT_READ_MS, run)

    const playResolved = (resolvedUrl: string) => {
      if (run !== runRef.current || !aliveRef.current) return
      const started = playAudioUrl(resolvedUrl, {
        key: audioKeyOf(index),
        owner: OWNER,
        onDone: next,
        onError: noSound,
      })
      if (!started) { noSound(); return }
      // 下一句没有现成录音时，趁这一句还在播先把它的合成预热好（命中缓存就不再等合成）。
      const upcoming = all[index + 1]
      if (upcoming && upcoming.en.trim() && !(upcoming.audioUrl && getAudioUrl(upcoming.audioUrl))) {
        void ensureSpeechUrl(upcoming.en).catch(() => {})
      }
    }

    if (url) { playResolved(url); return }

    // 与 AI 对话页的重听同一条口径：没有预生成录音时按文本现合成（音色 / 难度走默认档，
    // 同文本再次出现直接命中合成缓存）。合成期间按钮显示加载态；失败才退回静默阅读停留。
    const text = line.en.trim()
    if (!text) { noSound(); return }
    setPreparing(index)
    void ensureSpeechUrl(text).then(
      (ttsUrl) => {
        if (run !== runRef.current || !aliveRef.current) return
        setPreparing(null)
        if (ttsUrl) playResolved(ttsUrl)
        else noSound()
      },
      () => {
        if (run !== runRef.current || !aliveRef.current) return
        setPreparing(null)
        noSound()
      },
    )
  }, [later])

  const start = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setPhase('playing')
    advance(0)
  }, [advance, clearTimer])

  const pause = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setPreparing(null)
    setPhase('paused')
  }, [clearTimer])

  /**
   * 从第 index 句开始播：这也是「继续」「点某句的音频按钮」共用的唯一入口。
   * 先作废旧一轮（代数 +1、清计时器、停当前音频），再让新的游标开播。
   */
  const playFrom = useCallback((index: number) => {
    const all = linesRef.current
    if (index < 0 || index >= all.length) return
    runRef.current += 1
    clearTimer()
    stopSpeech()
    setPhase('playing')
    advance(index)
  }, [advance, clearTimer])

  const resume = useCallback(() => {
    playFrom(cursorRef.current)
  }, [playFrom])

  const replay = useCallback(() => {
    runRef.current += 1
    clearTimer()
    stopSpeech()
    cursorRef.current = 0
    setCursor(0)
    setPhase('playing')
    advance(0)
  }, [advance, clearTimer])

  /**
   * 气泡下方的音频按钮：与 AI 对话页的重听按钮同构——
   * 这句正在加载/播放时再点是「停」；否则从这句起播（继续往下轮播）。
   */
  const onLineAudio = useCallback((index: number) => {
    if (playback?.key === audioKeyOf(index)) {
      pause()
      return
    }
    playFrom(index)
  }, [pause, playback, playFrom])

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
  }, [cursor, phase])

  // 卸载即停播、清计时器
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      runRef.current += 1
      if (timerRef.current) clearTimeout(timerRef.current)
      stopSpeech()
    }
  }, [])

  /**
   * 后退守卫：示范对话的二级导航是「段」。还在第 1 段时，浏览器后退就是真的离开
   * （回到进入本页前的页面）；已经演进到后面几段时先确认，避免误触丢掉播放位置。
   */
  const firstRoundLines = rounds[0]?.length ?? 0
  const backGuard = useBackGuard({
    active: true,
    armed: cursor + 1 > firstRoundLines,
    onLeave: pause,
    fallback: '/scene/' + sceneId + '/overview',
  })

  /**
   * 逐句视觉态：只由 phase 与游标决定，只用于 data-state 与滚动锚定，不影响外观。
   * - playing：游标指向的那一句正在演（有音频时同步表现为下方按钮的播放态）；
   * - played：游标之前、已经演过的句子（done 时整段都已演完）；
   * - upcoming：游标及之后的句子。
   */
  const visualOf = (index: number): LineVisual => {
    if (phase === 'done') return 'played'
    if (phase === 'idle') return 'upcoming'
    if (index < cursor) return 'played'
    if (phase === 'playing' && index === cursor) return 'playing'
    return 'upcoming'
  }

  const primaryBtn =
    'flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[16px] border border-[#4F7CF0] bg-[#4F7CF0] px-[18px] text-[17px] font-semibold leading-none tracking-[0.005em] text-white transition-colors duration-200 hover:border-[#3F6BE2] hover:bg-[#3F6BE2] active:translate-y-px'
  const secondaryBtn =
    'inline-flex h-12 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[16px] border border-[#D8DFEA] bg-white px-4 text-[15px] font-semibold leading-none text-[#34425A] shadow-[0_1px_2px_rgba(22,35,58,0.03)] transition-colors duration-200 hover:bg-[#F8FAFD] active:translate-y-px'

  return (
    <div className="flex h-[calc(100dvh-var(--bottom-reserve))] flex-col bg-[#F2F4F8]" data-dialogue-page>
      <div className="mx-auto flex min-h-0 w-full max-w-[430px] flex-1 flex-col">
        <StudyFlowHeader
          current="demo"
          subSceneName={subSceneName}
          qapairTitle={lines[Math.min(cursor, Math.max(0, lines.length - 1))]?.qaTitleCn ?? ''}
          onBack={goBack}
        />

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
                  <div className="flex flex-col gap-5">
                    {lines.map((line, lineIndex) => {
                      const me = line.speaker === 'learner'
                      const visual = visualOf(lineIndex)
                      const isActive = visual === 'playing'
                      const lineKey = audioKeyOf(lineIndex)
                      const linePlayback = playback && playback.key === lineKey ? playback : null
                      const audioPlaying = linePlayback?.phase === 'playing'
                      const audioLoading = preparing === lineIndex || linePlayback?.phase === 'loading'
                      const hasAudio = Boolean(line.en.trim())
                      return (
                        <div
                          key={lineIndex}
                          ref={isActive ? activeRef : undefined}
                          data-speaker={line.speaker}
                          data-state={visual}
                          data-line-index={lineIndex}
                          data-bubble={me ? 'me' : 'them'}
                          className="w-full"
                        >
                          {/*
                            气泡外壳直接复用 AI 对话页的公共 `BubbleShell`：
                            同样的 80% 最大宽度、16px 圆角、阴影、白底细边 / 蓝紫渐变、
                            说话人标签与 14px 正文。示范页只在里面多放双语译文；
                            音频按钮走 `actions` 插槽挂在气泡下方（与 AI 对话页重听按钮同款），
                            播放态由播放层快照决定，气泡本体在播放前后尺寸完全一致。
                          */}
                          <BubbleShell
                            side={me ? 'right' : 'left'}
                            surface={me ? 'user' : 'tone'}
                            label={me ? '我' : '对方'}
                            animateIn={false}
                            actions={
                              hasAudio ? (
                                <MessageAction
                                  ariaLabel={
                                    audioPlaying
                                      ? '暂停这句示范音频'
                                      : audioLoading
                                        ? '正在准备这句示范音频'
                                        : '播放这句示范音频'
                                  }
                                  onClick={() => onLineAudio(lineIndex)}
                                  loading={audioLoading}
                                  active={audioPlaying}
                                  tone="audio"
                                >
                                  {audioPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                                </MessageAction>
                              ) : undefined
                            }
                          >
                            <div data-bubble-en className="leading-relaxed whitespace-pre-wrap">
                              {line.en}
                            </div>
                            {line.cn && (
                              <div
                                data-bubble-zh
                                className={
                                  'mt-2.5 border-t pt-2.5 text-[13px] leading-relaxed ' +
                                  (me ? 'border-white/25 text-white/80' : 'border-gray-200/70 text-[#6B7280]')
                                }
                              >
                                {line.cn}
                              </div>
                            )}
                          </BubbleShell>
                        </div>
                      )
                    })}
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
                {Math.min(cursor + 1, lines.length)}/{lines.length}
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

      <BackGuardDialog
        open={backGuard.open}
        onCancel={backGuard.cancel}
        onConfirm={backGuard.confirm}
        title="退出示范对话？"
        description={phase === 'done' ? '确定要离开这一节吗？' : '这段对话还没听完，确定要离开吗？'}
        cancelLabel={phase === 'done' ? '取消' : '继续听'}
        confirmLabel="退出"
      />
    </div>
  )
}
