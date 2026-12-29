'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname, useRouter } from '@/i18n/navigation'
import { BubbleShell } from '@/components/chat/ChatBubble'
import MessageAction from '@/components/chat/MessageAction'
import { ClickableText } from '@/components/vocab/ClickableText'
import Icon from '@/components/ui/Icon'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { useBackGuard } from '@/hooks/useBackGuard'
import { getAudioUrl } from '@/lib/audioUrl'
import { resolveRouteVisual } from '@/lib/route/visual'
import {
  getPlaybackSnapshot,
  playAudioUrl,
  stopSpeech,
  subscribePlayback,
} from '@/lib/scene-learning/speech-player'
import { StudyFlowHeader } from '../learn/components/StudyFlowBar'
import { useHistoryBack } from '@/hooks/useHistoryBack'
import type { DemoDialogueAudioLine } from '@/lib/scene-learning/demo-dialogue'
import type { SceneHeaderInfo } from '@/types'

/** 音频播完到下一句出现的停顿；气泡不做「打字指示」，下一句直接出现并开播 */
const GAP_MS = 220
/** 这一句没有现成音频时，按阅读节奏停留，而不是瞬间跳过 */
const SILENT_READ_MS = 1300
/** 全局单一播放归属：同一时刻只可能有一句在发声 */
const OWNER = 'demo-dialogue'

type Phase = 'idle' | 'playing' | 'paused' | 'done'

/** 气泡的视觉态：正在播放 / 已播过 / 未播到。由游标派生，只写进 data-state，不改变气泡外观。 */
type LineVisual = 'playing' | 'played' | 'upcoming'

interface DialogueClientProps {
  sceneId: string
  subSceneId: string
  scene: SceneHeaderInfo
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
 * 音频只播后端预生成的现成链接（qa_pairs.audio_url / follow_ups[].audio_url），
 * 经 getAudioUrl 解析后交给 speech-player 播放；**不做实时 TTS 合成**——没有音频地址的
 * 句子（如待补录音的学习者回应）只按阅读节奏停留后跳过，气泡下方的音频按钮保留为禁用态
 * （原型每句都有圆钮，缺录音时不能让间距忽长忽短）。
 *
 * 呈现层把整段台词铺在滚动区里；气泡外壳复用 AI 对话页的公共 `BubbleShell`，
 * 「正在播」只体现在气泡下方的音频按钮上（与 AI 对话页同一个 `MessageAction tone="audio"`：
 * 图标固定为原型 #i-volume 喇叭、出声时 aria-pressed=true、加载中显示转圈），
 * **不往气泡里面塞任何会改变高度的东西**——
 * 否则同一句在播放前后气泡高度会跳，旁边已滚动的台词也会跟着抖。
 * 气泡出现前也不再画三点打字指示：那是聊天机器人在「想」的隐喻，剧本台词只是依次开播。
 */
export default function DialogueClient({
  sceneId,
  subSceneId,
  scene,
  lines,
}: DialogueClientProps) { const __t = useAutoT();
  const router = useRouter()
  const glow = resolveRouteVisual(usePathname() ?? '/').glow
  const goBack = useHistoryBack()
  const [phase, setPhase] = useState<Phase>('idle')
  const [cursor, setCursor] = useState(0)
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
      return
    }
    const run = runRef.current
    cursorRef.current = index
    setCursor(index)

    const line = all[index]
    const url = line.audioUrl ? getAudioUrl(line.audioUrl) : ''
    const next = () => later(() => advance(index + 1), GAP_MS, run)
    const noSound = () => later(() => advance(index + 1), SILENT_READ_MS, run)

    // 只有预生成录音才播；没有音频地址的句子按阅读节奏停留后直接跳过，不做实时 TTS 合成
    // （缺失的录音属于数据补全，不在页面里兜底）。
    if (!url) { noSound(); return }
    const started = playAudioUrl(url, {
      key: audioKeyOf(index),
      owner: OWNER,
      onDone: next,
      onError: noSound,
    })
    if (!started) { noSound() }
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
    'ink-pill transition-opacity duration-200 hover:opacity-90'
  const secondaryBtn =
    'inline-flex h-12 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--line-strong)] bg-[var(--card)] px-4 text-[13.5px] font-medium leading-none text-[var(--text-body)] transition-colors duration-200 hover:bg-[var(--chip)] active:translate-y-px'
  /** 跳过是退路：比主按钮小一档、低一档字色，不与「播放对话」争主次 */
  const skipBtn =
    'inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-[var(--line-strong)] bg-[var(--card)] px-3 text-[12px] font-medium leading-none text-[var(--muted)] transition-colors duration-200 hover:bg-[var(--chip)] active:translate-y-px'
  const goLearn = () => {
    pause()
    router.push('/scene/' + sceneId + '/sub/' + subSceneId + '/learn')
  }

  return (
    <div className="relative flex h-[calc(100dvh-var(--bottom-reserve))] flex-col overflow-hidden bg-[var(--canvas)]" data-dialogue-page>
      {/* 示范对话的晨光是 g2（雾青），与精学 g3 / 练习 g1 区分阶段色温。
          光层 z-0、内容 z-1（不用负 z-index）：负值只在最近的层叠上下文里生效，
          容器不创建上下文时会被自身不透明背景盖住；加 isolate 又会困住 fixed 面板 */}
      <div aria-hidden className={`pointer-events-none absolute inset-0 z-0 page-glow page-glow--${glow}`} />
      <div className="relative z-[1] mx-auto flex min-h-0 w-full max-w-[430px] flex-1 flex-col">
        <StudyFlowHeader scene={scene} onBack={goBack} />

        {/* 原型 .body 的内边距是 10px 20px 0：左右 20（不是 16），顶部 10 */}
        {/* 原型 .body = 10px 20px 0，示范页用 .tight 再收到 6px 顶距 */}
        <div className="flex min-h-0 flex-1 flex-col px-5 pt-1.5">
          {/* 原型 05 的气泡直接铺在画布上：没有卡片、没有内边距，
              气泡自己的 .bubble 白底 + 细边就是唯一容器。 */}
          <section className="flex min-h-0 flex-1 flex-col" aria-label={__t("a_c5221cc9044d")}>
            <div className="relative min-h-0 flex-1">
              <div
                ref={scrollRef}
                tabIndex={0}
                aria-label={__t("a_6549d6e8825f", rounds.length, lines.length)}
                data-dialog-scroll
                className="scrollbar-hide h-full overflow-y-auto rounded-lg pb-[104px] pt-[3px] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[rgba(28,23,20,.35)]"
              >
                {lines.length === 0 ? (
                  <div className="flex h-full items-center justify-center py-16 text-center">
                    <p className="text-[13px] leading-relaxed text-[var(--muted)]">{__t("a_84d7453dd3c2")}</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-[14px]">
                    {lines.map((line, lineIndex) => {
                      const me = line.speaker === 'learner'
                      const visual = visualOf(lineIndex)
                      const isActive = visual === 'playing'
                      const lineKey = audioKeyOf(lineIndex)
                      const linePlayback = playback && playback.key === lineKey ? playback : null
                      const audioPlaying = linePlayback?.phase === 'playing'
                      const audioLoading = linePlayback?.phase === 'loading'
                      const hasAudio = Boolean(line.audioUrl && getAudioUrl(line.audioUrl))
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
                            label={me ? __t("a_34f201bc507e") : __t("a_51c29d677d87")}
                            animateIn={false}
                            actions={
                              (
                                <MessageAction
                                  ariaLabel={
                                    audioPlaying
                                      ? __t("a_943ced07c467")
                                      : audioLoading
                                        ? __t("a_fcf45b381476")
                                        : __t("a_25d5c9581de5")
                                  }
                                  onClick={hasAudio ? () => onLineAudio(lineIndex) : undefined}
                                  loading={audioLoading}
                                  active={audioPlaying}
                                  size="sm"
                                  tone="audio"
                                  disabled={!hasAudio}
                                  title={hasAudio ? undefined : __t("a_aee02e24bfab")}
                                >
                                  {/* 原型 .bubble-actions .circle 用 #i-volume 喇叭，不是播放三角 */}
                                  <Icon name="speaker" size={12} />
                                </MessageAction>
                              )
                            }
                          >
                            <div data-bubble-en className="serif text-[15.5px] leading-[1.32] tracking-[-0.1px] whitespace-pre-wrap">
                              <ClickableText text={line.en} sentence={line.en} sceneName={scene.name} sceneId={sceneId} />
                            </div>
                            {line.translation && (
                              <div
                                data-bubble-zh
                                className={
                                  'mt-[5px] border-t pt-[5px] font-sans text-[10.5px] leading-[1.45] ' +
                                  (me
                                    ? 'border-[rgba(107,74,52,0.14)] text-[#8A6448]'
                                    : 'border-[var(--hairline)] text-[var(--muted)]')
                                }
                              >
                                {line.translation}
                              </div>
                            )}
                          </BubbleShell>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* 底栏绝对定位覆盖在滚动区上（原型 .dock-row{position:absolute;bottom:14}）：
            滚动内容会从透明胶囊后穿过并被 136px 渐隐带柔和淡出，这才是「悬浮」。
            原来 footer 占文档流，滚动区止于胶囊上沿，背后没有内容，透明也看不出来。 */}
        <footer
          className="absolute inset-x-0 bottom-0 z-[5] flex items-center px-4 pb-[calc(var(--float-gap)+var(--bottom-nav-safe))] pt-2"
          data-dialogue-dock
        >
          {/* 渐隐带从底栏下沿向上铺 136px，盖住胶囊背后与滚动区末端 */}
          <div aria-hidden="true" className="bottom-fade pointer-events-none absolute inset-x-0 bottom-0 z-0" />
          {/* idle：墨胶囊「播放对话」占主位 + 右侧小按钮「跳过」；
              播放圆钮与「播放对话」重复，已去掉，不再有第二个同义入口 */}
          <div className="dock reader-dock relative z-[1] w-full">
          {phase === 'idle' ? (
            <>
              <button type="button" onClick={start} className={primaryBtn}>
                {__t("a_5fb862343e30")}</button>
              <button type="button" onClick={goLearn} className={skipBtn}>
                {__t("a_31a98593f16d")}</button>
            </>
          ) : phase === 'done' ? (
            <>
              <button type="button" onClick={replay} className={secondaryBtn} aria-label={__t("a_c15cd0c6aa40")}>
                <DemoReplayIcon />
                {__t("a_67597dbce834")}</button>
              <button
                type="button"
                onClick={() => router.push('/scene/' + sceneId + '/sub/' + subSceneId + '/learn')}
                className={primaryBtn}
               
              >
                {__t("a_589dcb7c955f")}{lines.length} {__t("a_27df1ce63cbd")}<DemoArrowRightIcon />
              </button>
            </>
          ) : (
            <>
              <span className="w-10 shrink-0 text-[12px] font-medium tabular-nums leading-none text-[var(--muted)]" aria-hidden="true">
                {Math.min(cursor + 1, lines.length)}/{lines.length}
              </span>
              <button type="button" onClick={replay} className={secondaryBtn} aria-label={__t("a_c15cd0c6aa40")}>
                <DemoReplayIcon />
                {__t("a_67597dbce834")}</button>
              {phase === 'playing' ? (
                <button type="button" onClick={pause} className={primaryBtn}>
                  <DemoPauseIcon />
                  {__t("a_130448bce675")}</button>
              ) : (
                <button type="button" onClick={resume} className={primaryBtn}>
                  <DemoPlayIcon />
                  {__t("a_1fc1afc5c55e")}</button>
              )}
            </>
          )}
          </div>
        </footer>
      </div>

      <BackGuardDialog
        open={backGuard.open}
        onCancel={backGuard.cancel}
        onConfirm={backGuard.confirm}
        title={__t("a_81c62c788293")}
        description={phase === 'done' ? __t("a_e515599e15c3") : __t("a_2800f6504b9a")}
        cancelLabel={phase === 'done' ? __t("a_4d0b4688c787") : __t("a_efc9b43972c9")}
        confirmLabel={__t("a_feecb1e6adec")}
      />
    </div>
  )
}
