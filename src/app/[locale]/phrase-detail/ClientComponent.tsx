'use client'
import { useAutoT } from '@/i18n/use-auto-t'
import { getClientLocale } from '@/lib/i18n/client-locale'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { useRouter } from '@/i18n/navigation'
import { useAudioPlayback, useAudioProgress, type AudioSource } from '@/hooks/useAudioPlayback'
import Loading, { LoadingSpinner } from '@/components/Loading'
import { ClickableText } from '@/components/vocab/ClickableText'
import PageShell from '@/components/ui/PageShell'
import { Haze } from '@/components/ui/Haze'
import TopBar from '@/components/ui/TopBar'
import Paper from '@/components/ui/Paper'
import PaperList from '@/components/ui/PaperList'
import Chip from '@/components/ui/Chip'
import CircleButton from '@/components/ui/CircleButton'
import SectionHead from '@/components/ui/SectionHead'
import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'
import PhraseAudioButton from '@/components/ui/PhraseAudioButton'

// 定义短语类型
interface PhraseExample {
  id: number
  title: string
  desc: string
  english: string
  /** Support-language translation from the published overlay; absent in English UI. */
  translation?: string
  usage: string
  audioUrl: string
  createdAt: string
  updatedAt: string
}

interface Phrase {
  id: string
  english: string
    translation?: string
  partOfSpeech: string
  scene: string
  difficulty: string
  pronunciationTips: string
  audioUrl: string
  createdAt: string
  updatedAt: string
  phraseExamples: PhraseExample[]
}

/**
 * 短语详情（L4 装配页）。
 *
 * 这一版只改呈现，不动任何行为：取数、播放层的调用、录音机、示例音频的
 * 懒设 src 与 alert 文案全部逐字保留。结构上的变化有三处，都是为了回到
 * 「一屏一个结论」：
 *
 * 1. 页头从「白底顶栏 + 阴影」换成 TopBar（返回圆钮 + 眉标 + 衬线标题）。
 *    原来 header 是 card 底色铺满 + shadow-paper，和底部导航的白底叠成两层白，
 *    标题又与下方普通加粗文字同档，读起来没有「页」的层级。
 * 2. 短语本体从「散落的 h2 + 标签行」收成一张纸面：英文用衬线 26px、中文释义
 *    一行、词性/场景降成 chip，学习状态压成同一张纸里的一条发丝线行。
 *    改造前「学习状态」独占页面最底部一整块 chip 底 + 绿色圆底图标，
 *    它是这条短语的属性，不是页面的结论，放回短语本体旁边才对。
 * 3. 发音播放器里「正在播放」才用余烬橙（eq 条 + 「播放中」），其余状态是纸面与墨；
 *    播放次数、循环状态降为等宽小字。原来大同小异的两个分支（短音频 / 长音频）
 *    各写了一套蓝底大按钮 + 蓝色「已听 N 次」，同一件事说了两遍颜色。
 *
 * 页面唯一的墨色胶囊是内容流末尾的「开始测试」（不走 ActionDock：这一屏保留全局
 * 导航，贴底 dock 会被导航的渐隐层洗成灰的），收藏/分享是页头动作位里的图标钮——
 * 它们都是次级动作，不该和主行动抢同一档视觉重量。
 */
/** 英式 / 美式：原型 .audio-row 各占一行，右侧各自一颗 32px 圆钮。 */
const PRONUNCIATION_VARIANTS = [
  { key: 'british', label: 'a_19497e820a8a' },
  { key: 'american', label: 'a_d75f2c3f89c4' },
] as const

/**
 * 口音 → 播放来源。换口音只是换了一个 URL，对播放层就是「另一个来源」；
 * 两行各有自己的播放钮，所以要能按口音单独取源（而不是只取「当前选中的那个」）。
 */
function pronunciationSource(audioUrl: string, type: string, loop: boolean): AudioSource | null {
  if (!audioUrl) return null
  const path = type === 'american' ? audioUrl.replace(/british|uk/i, 'american') : audioUrl
  return { kind: 'url', url: path, loop }
}

export default function PhraseDetailClient() { const __t = useAutoT();
  const searchParams = useSearchParams()
  const router = useRouter()
  const phraseId = searchParams.get('phraseId') || 'phrase1'

  const [phrase, setPhrase] = useState<Phrase | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 音频不可用/播放失败的页内轻提示，不阻塞、不弹 alert */
  const [notice, setNotice] = useState<string | null>(null)

  const [pronunciationType, setPronunciationType] = useState('british')
  const [isRecording, setIsRecording] = useState(false)
  const [recordingTimer, setRecordingTimer] = useState(0)
  const [showAIFeedback, setShowAIFeedback] = useState(false)
  const [isFavorite, setIsFavorite] = useState(false)
  const [masteryStatus, setMasteryStatus] = useState(false)

  // 示例播放状态 - 使用对象存储每个示例的播放状态
  const [examplePlayStates, setExamplePlayStates] = useState<Record<number, boolean>>({})
  const [exampleLoadingStates, setExampleLoadingStates] = useState<Record<number, boolean>>({})

  // 录音相关状态
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null)
  const [isPlayingRecording, setIsPlayingRecording] = useState(false)

  // 全局播放层 + 进度订阅（详情页需要进度条与「已听 N 次」）
  const playback = useAudioPlayback()
  // 进度条只画在「正在响的那一行」里，不需要已播秒数
  const { progress, duration } = useAudioProgress()
  const [playCount, setPlayCount] = useState(0)

  // 循环播放状态
  const [isLooping, setIsLooping] = useState(false)

  /**
   * 详情页要播的那一段声音：英式/美式切换只是换了一个 URL，
   * 对播放层来说就是「另一个来源」——切到美式再点，英式那段自然停下。
   */
  const phraseSource = useMemo<AudioSource | null>(
    () => pronunciationSource(phrase?.audioUrl || '', pronunciationType, isLooping),
    [phrase?.audioUrl, pronunciationType, isLooping]
  )

  // 正在响的是不是「选中的那个口音」——听了几次按它计。两行各自的播放态分开取。
  const isPlaying = phraseSource ? playback.stateOf(phraseSource) === 'playing' : false

  // 计数放在页面：播放层不知道「听了几次」这种业务含义。
  const wasPlayingRef = useRef(false)
  useEffect(() => {
    if (isPlaying && !wasPlayingRef.current) setPlayCount((n) => n + 1)
    wasPlayingRef.current = isPlaying
  }, [isPlaying])

  // 示例音频引用
  const exampleAudioRefs = useRef<Record<number, HTMLAudioElement>>({})

  // 录音音频引用
  const recordingAudioRef = useRef<HTMLAudioElement>(null)

  // 媒体记录器引用
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])

  // 从 API 获取短语详情；提取为可复用入口，失败态重试不整页刷新
  const fetchPhrase = useCallback(async () => {
    try {
      setIsLoading(true)
      const response = await fetch(`/api/phrases/${phraseId}?locale=${getClientLocale()}`)
      if (!response.ok) {
        throw new Error('Failed to fetch phrase details')
      }
      const data = await response.json()
      console.log('Fetched phrase:', data)
      setPhrase(data)
      setError(null)
      setNotice(null)
    } catch (err) {
      setError(__t("a_93267a3232d7"))
      console.error('Error fetching phrase:', err)
    } finally {
      setIsLoading(false)
    }
  }, [phraseId])

  useEffect(() => {
    fetchPhrase()
  }, [fetchPhrase])

  // 检查掌握状态
  useEffect(() => {
    // 模拟70%的概率已掌握
    const isMastered = Math.random() > 0.7
    setMasteryStatus(isMastered)
  }, [phraseId])

  // 录音定时器
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null
    if (isRecording) {
      interval = setInterval(() => {
        setRecordingTimer(prev => prev + 1)
      }, 1000)
    } else {
      setRecordingTimer(0)
    }
    return () => {
      if (interval) clearInterval(interval)
    }
  }, [isRecording])

  // 开始录音
  const startRecording = async () => {
    try {
      // 获取用户媒体设备
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })

      // 创建媒体记录器
      const mediaRecorder = new MediaRecorder(stream)
      mediaRecorderRef.current = mediaRecorder
      audioChunksRef.current = []

      // 处理录音数据
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data)
        }
      }

      // 录音结束处理
      mediaRecorder.onstop = () => {
        // 创建录音 blob
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/wav' })
        setRecordedBlob(audioBlob)

        // 停止所有音频轨道
        stream.getTracks().forEach(track => track.stop())

        // 显示AI反馈
        setShowAIFeedback(true)
      }

      // 开始录音
      mediaRecorder.start()
      setIsRecording(true)
    } catch (error) {
      console.error('Error starting recording:', error)
      setError(__t("a_1192655088ca"))
    }
  }

  // 停止录音
  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
      setIsRecording(false)
    }
  }

  // 播放录音
  const playRecording = () => {
    if (!recordedBlob || !recordingAudioRef.current) return

    const audioUrl = URL.createObjectURL(recordedBlob)
    recordingAudioRef.current.src = audioUrl

    if (isPlayingRecording) {
      recordingAudioRef.current.pause()
      setIsPlayingRecording(false)
    } else {
      recordingAudioRef.current.play()
      setIsPlayingRecording(true)
    }
  }

  // 监听录音播放结束
  useEffect(() => {
    const audioElement = recordingAudioRef.current
    if (!audioElement) return

    const handleEnded = () => {
      setIsPlayingRecording(false)
    }

    audioElement.addEventListener('ended', handleEnded)
    return () => {
      audioElement.removeEventListener('ended', handleEnded)
    }
  }, [])

  // 格式化录音时间
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60).toString().padStart(2, '0')
    const secs = (seconds % 60).toString().padStart(2, '0')
    return `${mins}:${secs}`
  }

  // 如果加载中，显示加载状态
  if (isLoading) {
    return (
      <Loading
        message={__t("a_514c33af5cf4")}
        subMessage={__t("a_95535f32d977")}
        fullScreen
      />
    )
  }

  // 如果出错，显示错误状态
  if (error || !phrase) {
    return (
      <PageShell>
        <div id="main-content">
          <TopBar onBack={() => router.back()} kicker={__t("a_5ffd6840970c")} title={__t("a_f3d62ee16b56")} />
          <div className="px-5 pt-6">
            {/* 失败态收进共享 EmptyState：重试是唯一的主行动（墨胶囊），
                「返回短语库」是次级动作，用正文色下划线文字链，不再并排两颗同重量按钮。 */}
            <EmptyState
              icon={<Icon name="alert" size={20} />}
              title={__t("a_f6b7a41e5600")}
              desc={error || __t("a_109b04bb494d")}
              action={
                <div className="flex flex-col items-center gap-3">
                  <button
                    type="button"
                    className="ink-pill ink-pill--sm"
                    onClick={fetchPhrase}
                  >
                    {__t("a_e2d53a6d3a6a")}</button>
                  <button
                    type="button"
                    className="text-[12px] text-[var(--text-body)] underline decoration-[var(--tick)] underline-offset-2"
                    onClick={() => router.back()}
                  >
                    {__t("a_8a665c81b3a0")}</button>
                </div>
              }
            />
          </div>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell>
      <div id="main-content">
        {/* 二级页页头：返回圆钮 + 居中两行标题。收藏/分享下移到短语纸面的右上角，
            它们是对「这条短语」的动作，放进页头会变成三个图标挤在一行。 */}
        <TopBar
          onBack={() => router.back()}
          kicker={__t("a_5ffd6840970c")}
          title={__t("a_f3d62ee16b56")}
          trailing={
            <span id="favorite-btn">
              {/* 原型用书签（#i-bookmark）收藏，不是心形：书签是"存起来待会看"，
                  心形是"喜欢"，这里收藏的是要复习的短语 */}
              <CircleButton
                ariaLabel={isFavorite ? __t("a_26acae04cf87") : __t("a_d07cee786ae5")}
                onClick={() => setIsFavorite(!isFavorite)}
                className={isFavorite ? 'text-[var(--ember-ink)]' : 'text-[var(--ink)]'}
              >
                <Icon name="bookmark" size={15} strokeWidth={1.7} />
              </CircleButton>
            </span>
          }
        />

        {notice && (
          <p
            role="status"
            aria-live="polite"
            className="mx-5 mt-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--peach-tint)] px-3 py-2 text-[12px] leading-[1.5] text-[var(--ember-ink)]"
          >
            {notice}
          </p>
        )}

        <div className="px-5 pb-4 pt-2">
          {/* 短语基本信息：一张纸装下「怎么说 / 什么意思 / 属于哪类 / 学到哪了」 */}
          <section id="phrase-basic">
            {/* 原型 .detail-hero：不只是「一张纸」，纸里还有两团模糊色（.haze 的 hp 桃 /
                hm 雾青收到 200px、blur 34px、opacity .5），左下桃光 + 右上雾青，这才是
                用户说的「渐变背景的卡片」。列表卡（.card-list）在原型里始终是纯纸色。 */}
            <Paper pad="none" size="lg" className="relative overflow-hidden px-4 pb-3 pt-3">
              <Haze variant="detail" />
              <div id="phrase-text-section" className="relative z-[2]">
                {/* 短语文本：英文句用衬线（可点词），中文释义降一档到正文色 */}
                <h1 id="phrase-text" className="serif mt-[5px] text-[32px] leading-[1.1] tracking-[-0.7px] text-ink">
                  <ClickableText text={phrase.english} sceneName={phrase.scene} />
                </h1>
                {phrase.translation && (
                  <p id="phrase-meaning" className="mt-[7px] text-[12.5px] leading-[1.5] text-[var(--text-body)]">
                    {phrase.translation}
                  </p>
                )}
              </div>

              {/* 词性与场景：原型是两枚 chip，标签与值写在同一个胶囊里。
                  之前拆成「11px 灰标签 + 值」两组，读起来像表单字段，而它们只是分类。 */}
              <div id="tags-section" className="relative z-[2] mt-3 flex flex-wrap items-center gap-2">
                <Chip id="pos-tag" tone="paper">
                  {__t("a_4bf0e3e819d1")}{phrase.partOfSpeech}
                </Chip>
                <Chip id="scene-tag">
                  {__t("a_f14e1e658c86")}{phrase.scene}
                </Chip>
              </div>

            </Paper>
          </section>

          {/* 标准发音：原型是「一张纸 + 两行 .audio-row + 一行 .tip-row」——
              英式/美式各占一行，右边各自一颗 32px 圆钮，发音要点是这张纸的脚注
              （发丝线上的一行），不是纸外第二块卡。
              原实现是「两枚 chip 切换 + 56px 大播放钮 + 循环钮 + 已听次数 + 进度条」，
              同一件「听标准发音」的事说了三层（切换 / 播放 / 进度）；原型只留最底一层。
              次数与循环是这一节的读数，收到区段标题右侧的 .group-head span 位。 */}
          <section id="pronunciation-section" className="mt-4">
            <SectionHead
              title={__t("a_dd037db53dd5")}
              meta={
                <span className="inline-flex items-center gap-2.5">
                  {playCount > 0 ? <span className="num">{__t("a_aa0050f4d641")}{playCount} {__t("a_5e5b8169eee6")}</span> : null}
                  <button
                    id="loop-btn"
                    type="button"
                    aria-pressed={isLooping}
                    aria-label={isLooping ? __t("a_3a6ac6d5e40b") : __t("a_40d9cb2d8e5a")}
                    onClick={() => {
                      setIsLooping((prev) => {
                        playback.setLoop(!prev)
                        return !prev
                      })
                    }}
                    className={
                      'inline-flex items-center gap-1 transition-colors ' +
                      (isLooping ? 'text-[var(--ember-ink)]' : 'text-[var(--tertiary)] hover:text-ink')
                    }
                  >
                    <Icon name="repeat" size={11} strokeWidth={1.9} />
                    {__t("a_a76d0b303106")}</button>
                </span>
              }
            />

            <div id="audio-player">
              {/* .card-list 内联 padding 4px 14px */}
              <Paper pad="none" className="px-3.5 py-1">
                {/* 录音播放音频元素 */}
                <audio
                  ref={recordingAudioRef}
                  onPlay={() => setIsPlayingRecording(true)}
                  onPause={() => setIsPlayingRecording(false)}
                  onEnded={() => setIsPlayingRecording(false)}
                />

                {PRONUNCIATION_VARIANTS.map(({ key, label }, index) => {
                  const source = pronunciationSource(phrase.audioUrl || '', key, isLooping)
                  const state = source ? playback.stateOf(source) : 'idle'
                  const rowIsPlaying = state === 'playing'
                  const rowIsLoading = state === 'loading'
                  return (
                    <div
                      key={key}
                      id={`pronunciation-row-${key}`}
                      className={
                        'grid grid-cols-[1fr_auto] items-center gap-2 py-2.5' +
                        (index > 0 ? ' border-t border-[var(--hairline)]' : '')
                      }
                    >
                      <div className="min-w-0">
                        <div className="serif text-[14px] leading-[1.3] text-ink">{__t(label)}</div>
                        <div className="num mt-0.5 text-[10.5px] text-[var(--muted)]">
                          {rowIsPlaying && duration > 0 ? formatTime(Math.floor(duration)) : '00:00'}
                        </div>
                        {rowIsPlaying && duration >= 3 ? (
                          <div
                            id="audio-progress"
                            className="mt-1.5 h-[2px] w-full overflow-hidden rounded-full bg-[var(--chip)]"
                          >
                            <div
                              id="audio-progress-bar"
                              className="h-full rounded-full bg-[var(--ember)] transition-[width] duration-100 ease-linear"
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                        ) : null}
                      </div>

                      <PhraseAudioButton
                        id={`play-btn-${key}`}
                        size="md"
                        tone="body"
                        playing={rowIsPlaying}
                        loading={rowIsLoading}
                        disabled={!source}
                        label={rowIsPlaying ? __t("a_06cea8d5d5bb", label) : __t("a_15408e0e972c", label)}
                        onClick={() => {
                          if (!source) {
                            setNotice(__t("a_6eefb97ba10d"))
                            return
                          }
                          setNotice(null)
                          if (pronunciationType !== key) setPronunciationType(key)
                          playback.toggle(source)
                        }}
                      />
                    </div>
                  )
                })}

                {/* 发音要点：.tip-row —— 9px 上 / 3px 下内边距，上方发丝线 */}
                <div
                  id="pronunciation-tips"
                  className="flex items-baseline gap-2 border-t border-[var(--hairline)] pb-[3px] pt-[9px]"
                >
                  <span id="tips-title" className="flex-none text-[10px] text-[var(--tertiary)]">
                    {__t("a_145e7b9b9840")}</span>
                  <p id="tips-text" className="text-[11px] leading-[1.5] text-[var(--text-body)]">
                    {phrase.pronunciationTips}
                  </p>
                </div>
              </Paper>
            </div>
          </section>

          {/* 发音练习 */}
          <section id="pronunciation-practice" className="mt-4">
            <div id="practice-content">
              <SectionHead title={__t("a_6fb4da86894f")} />

              {/* .card-list 内联 padding 14px */}
              <Paper pad="none" className="p-3.5">
                <div id="recording-section" className="text-center">
                  {/* 录音计时：正在发生，用余烬橙 + 呼吸点 */}
                  <div
                    id="recording-timer"
                    className={
                      isRecording
                        ? 'mb-3 flex items-center justify-center gap-2'
                        : 'hidden'
                    }
                  >
                    <span aria-hidden className="h-[5px] w-[5px] animate-pulse rounded-full bg-[var(--ember)]" />
                    <span className="num text-[15px] font-semibold leading-none text-[var(--ember-ink)]">
                      {formatTime(recordingTimer)}
                    </span>
                  </div>

                  {/* 录音按钮或播放控制按钮 */}
                  {isRecording ? (
                    // 录音中状态
                    <div id="recording-in-progress" className="flex flex-col items-center">
                      <div className="relative grid h-[64px] w-[64px] place-items-center">
                        <span
                          aria-hidden
                          className="absolute inset-0 animate-ping rounded-full bg-ember/10"
                        />
                        {/* 录音中 = 正在发生，所以这一档才出现余烬橙；静止态是墨色 */}
                        <button
                          id="stop-record-btn"
                          type="button"
                          aria-label={__t("a_6b4a00b6421a")}
                          onClick={stopRecording}
                          className="relative grid h-[64px] w-[64px] place-items-center rounded-full bg-[var(--ember)] text-[var(--on-ink)] shadow-float transition-transform active:scale-[.96]"
                        >
                          <Icon name="stop" size={21} />
                        </button>
                      </div>
                      <p id="recording-status" className="mt-2.5 text-[11.5px] text-muted">
                        {__t("a_f11b92ea1be0")}</p>
                    </div>
                  ) : recordedBlob ? (
                    // 录音完成状态 - 显示播放和重新录制按钮
                    <div id="recording-controls" className="flex items-center justify-center gap-2.5">
                      <button
                        id="play-recording-btn"
                        type="button"
                        aria-label={isPlayingRecording ? __t("a_e36058fecc3c") : __t("a_b68a42a66bd4")}
                        onClick={playRecording}
                        className="grid h-[54px] w-[54px] place-items-center rounded-full border border-[var(--line-strong)] bg-[var(--card)] text-ink shadow-paper transition-transform active:scale-[.96]"
                      >
                        <Icon
                          name={isPlayingRecording ? 'pause' : 'play'}
                          size={19}
                          className={isPlayingRecording ? '' : 'ml-0.5'}
                        />
                      </button>

                      <CircleButton ariaLabel={__t("a_9a0d07305762")} onClick={() => {
                        setRecordedBlob(null)
                        setShowAIFeedback(false)
                        startRecording()
                      }}>
                        <Icon name="refresh" size={16} />
                      </CircleButton>
                    </div>
                  ) : (
                    // 初始状态：原型 .mic-line —— 52px 麦克风与说明横向并排（不是居中的大圆钮）
                    <div id="start-recording" className="flex items-center gap-[11px] text-left">
                      {/* 原型 .mic-orb.sm：52px 墨色球 + 一圈 7px 桃色晕
                          （box-shadow 0 0 0 7px rgba(240,122,59,.10)）。晕之外还有一层
                          .recording-animation（pulse-ring 1.5s，1→1.1 缩放）向外呼吸；
                          prefers-reduced-motion 下 globals 会把它关掉，静态晕留着。 */}
                      <div className="relative grid h-[52px] w-[52px] shrink-0 place-items-center">
                        <span
                          aria-hidden
                          className="recording-animation absolute inset-0 rounded-full bg-[rgba(240,122,59,.12)]"
                        />
                        <button
                          id="start-record-btn"
                          type="button"
                          aria-label={__t("a_736ac7c73c67")}
                          onClick={startRecording}
                          className="relative grid h-[52px] w-[52px] place-items-center rounded-full bg-[var(--ink)] text-[var(--on-ink)] mic-orb-glow transition-transform active:scale-[.96]"
                        >
                          <Icon name="mic" size={18} />
                        </button>
                      </div>
                      <div>
                        <p id="record-status" className="text-[13px] leading-[1.4] text-ink">
                          {__t("a_3d39e30c5a0b")}</p>
                        <p className="mt-0.5 text-[10.5px] text-[var(--muted)]">{__t("a_f0972f58c4de")}</p>
                      </div>
                    </div>
                  )}

                  {/* AI反馈区域 - 始终显示当showAIFeedback为true */}
                  <div id="ai-feedback" className={showAIFeedback ? 'mt-4' : 'hidden'}>
                    <h4 id="feedback-title" className="kicker text-left">
                      {__t("a_d36abd5cbb0e")}</h4>
                    <div
                      id="feedback-content"
                      className="mt-1.5 rounded-[14px] border border-[var(--hairline)] bg-[var(--canvas)] px-3.5 py-3 text-left"
                    >
                      <div id="feedback-score" className="flex items-baseline justify-between gap-3">
                        <span className="text-[11.5px] text-muted">{__t("a_f52f398c7159")}</span>
                        {/* 读数用衬线大数字；结果语义色只落在这一处 */}
                        <span id="score-value" className="serif num text-[22px] leading-none text-[var(--ok)]">
                          85
                          <span className="ml-0.5 font-sans text-[11.5px] font-normal text-muted">{__t("a_0d7416e2e222")}</span>
                        </span>
                      </div>
                      <div id="feedback-suggestions" className="mt-2.5 border-t border-[var(--hairline)] pt-2.5">
                        <p id="feedback-text" className="text-[11.5px] leading-[1.6] text-body">
                          {__t("a_6ff8102c2caa")}</p>
                        <ul id="feedback-list" className="mt-1.5 space-y-1">
                          <li className="flex gap-1.5 text-[11.5px] leading-[1.6] text-muted">
                            <span aria-hidden className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-[var(--tick)]" />
                            <span>{__t("a_1c65497b2aa3")}</span>
                          </li>
                          <li className="flex gap-1.5 text-[11.5px] leading-[1.6] text-muted">
                            <span aria-hidden className="mt-[7px] h-[3px] w-[3px] shrink-0 rounded-full bg-[var(--tick)]" />
                            <span>{__t("a_a97b24d27bff")}</span>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              </Paper>
            </div>
          </section>

          {/* 场景示例：原型是 .group-head（标题 + 「2 条」）+ 一张 .card-list，
              每行 .example-row = 左列（例句 → 译文 → 一行 ex-tag「title · desc · usage」）
              + 右侧 30px 圆钮。原实现把「粗体标题 + 灰说明」放在行首当表头，
              例句被挤成第二段——而例句才是这一行要读的那句。 */}
          <section id="scene-examples" className="mt-4">
            <div id="examples-content">
              <SectionHead title={__t("a_338f6517ebc4")} meta={__t("a_577183acce5b", phrase.phraseExamples.length)} />

              {/* .card-list 内联 padding 2px 14px；行是 10px 上下、行间发丝线 */}
              <PaperList className="px-3.5 py-[2px]">
                {phrase.phraseExamples.map((example, index) => (
                  <div
                    key={example.id}
                    id={`example-${index + 1}`}
                    className={
                      'grid grid-cols-[1fr_auto] items-center gap-2 py-2.5' +
                      (index > 0 ? ' border-t border-[var(--hairline)]' : '')
                    }
                  >
                    <div id={`example-${index + 1}-content`} className="min-w-0">
                      {/* 示例音频元素 - 隐藏 */}
                      <audio
                        ref={el => {
                          if (el) exampleAudioRefs.current[example.id] = el
                        }}
                        onPlay={() => setExamplePlayStates(prev => ({ ...prev, [example.id]: true }))}
                        onPause={() => setExamplePlayStates(prev => ({ ...prev, [example.id]: false }))}
                        onEnded={() => setExamplePlayStates(prev => ({ ...prev, [example.id]: false }))}
                      />

                      <p id={`example-${index + 1}-english`} className="en-line">
                        <ClickableText text={example.english} sentence={example.english} sceneName={phrase.scene} />
                      </p>
                      {example.translation && (
                        <p
                          id={`example-${index + 1}-translation`}
                          className="mt-[3px] text-[10.5px] leading-[1.45] text-muted"
                        >
                          {example.translation}
                        </p>
                      )}
                      {/* ex-tag：标题 · 说明 · 用法 连成一行 9.5px 灰字 */}
                      <p
                        id={`example-${index + 1}-usage`}
                        className="mt-1 text-[9.5px] leading-[1.5] text-[var(--tertiary)]"
                      >
                        {[example.title, example.desc, example.usage].filter(Boolean).join(' · ')}
                      </p>
                    </div>

                    <PhraseAudioButton
                      id={`example-${index + 1}-audio`}
                      bordered={false}
                      tone="body"
                      playing={!!examplePlayStates[example.id]}
                      loading={!!exampleLoadingStates[example.id]}
                      label={examplePlayStates[example.id] ? __t("a_566945e09d0e") : __t("a_be42f78e36b6")}
                      onClick={async () => {
                        if (!example.audioUrl) {
                          console.log('No audio URL available for this example');
                          setNotice(__t("a_518c60afecdd"));
                          return;
                        }

                        const audioElement = exampleAudioRefs.current[example.id];
                        if (!audioElement) return;
                        setNotice(null);

                        try {
                          // 如果正在加载，不执行操作
                          if (exampleLoadingStates[example.id]) return;

                          if (audioElement.paused) {
                            // 如果音频没有 src，使用代理接口获取
                            if (!audioElement.src) {
                              setExampleLoadingStates(prev => ({ ...prev, [example.id]: true }));

                              // 使用代理接口直接播放
                              const proxyUrl = `/api/audio/proxy?path=${encodeURIComponent(example.audioUrl)}`;
                              audioElement.src = proxyUrl;
                            }

                            await audioElement.play();
                          } else {
                            audioElement.pause();
                          }
                        } catch (error) {
                          console.error('Error playing example audio:', error);
                          setNotice(__t("a_9b9a50955dfa"));
                        } finally {
                          setExampleLoadingStates(prev => ({ ...prev, [example.id]: false }));
                        }
                      }}
                    />
                  </div>
                ))}
              </PaperList>
            </div>
          </section>
        </div>

        {/* 页面唯一的主行动。这一屏保留全局导航（索引链路），所以主行动留在内容流末尾
            （原实现也是文档流里的按钮）：贴底 ActionDock 会被导航的 z-50 渐隐层盖住，
            墨胶囊会洗成灰的——dock 只在导航整条隐藏的沉浸式页面成立。 */}
        <div className="px-5 pb-6">
          <button
            id="test-btn"
            type="button"
            className="ink-pill ink-pill--wide"
            onClick={() => router.push(`/test?phraseId=${phraseId}`)}
          >
            <Icon name="target" size={16} />
            {__t("a_e6cf545fbe20")}</button>

          {/* 学习状态：原型把它放在主行动之后的 .status-row（一行「学习状态 / 待学习」）。
              之前它在短语纸面内部占一整行带图标，既抢了 hero 的注意力，也让纸面变高。 */}
          <div id="mastery-status" className="mt-3 flex items-center justify-between px-0.5">
            <span className="text-[11px] text-[var(--muted)]">{__t("a_0ca397a83aae")}</span>
            <b id="status-text" className="text-[11.5px] font-semibold text-ink">
              {masteryStatus ? __t("a_7c844894f371") : __t("a_8e0281274a8e")}
            </b>
          </div>
        </div>
      </div>
    </PageShell>
  )
}
