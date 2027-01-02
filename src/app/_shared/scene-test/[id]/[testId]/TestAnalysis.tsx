'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import Loading from '@/components/Loading'
import ActionDock from '@/components/ui/ActionDock'
import Chip from '@/components/ui/Chip'
import CircleButton from '@/components/ui/CircleButton'
import EmptyState from '@/components/ui/EmptyState'
import Icon, { type IconName } from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import Paper from '@/components/ui/Paper'
import PaperList from '@/components/ui/PaperList'
import SectionHead from '@/components/ui/SectionHead'
import StatBlock from '@/components/ui/StatBlock'
import { ChatBubble } from '@/components/chat/ChatBubble'
import { playAudioUrl, stopSpeech } from '@/lib/scene-learning/speech-player'
import type { OpenTestMessage } from '@/lib/chat/types'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { handleQuotaResponse } from '@/lib/auth/client-guard'
import { formatLocaleTime } from '../../../i18n/locale-support'

// 消息模型只有一份真源（src/lib/chat/types.ts）：报告页曾经自己定义了第二份
// 「Message」，字段一改就要两处同步，漏改的表现是报告里少一条或时间显示为空。
// 所以这里直接用共享模型的别名，不再重复声明接口。
// 报告接口每条消息都带时间戳（它是回放顺序与显示时间的唯一依据），
// 而共享模型把 timestamp 标成可选——那是给其他链路用的。报告页据此收窄，
// 不做「没有时间戳就用 0 兜底」：那会让所有消息同时刻，排序与 owner 身份都会撞。
type Message = OpenTestMessage & { timestamp: number }

// 定义维度类型
interface Dimension {
  key: string
  title: string
  score: number
  explanation?: string
  /** 图标名（Icon 的路径表），改造前每个维度各存一段 SVG path 字符串 */
  icon: IconName
  description: string
}

// 定义分析结果类型
interface TestAnalysis {
  overallScore: number
  dimensions: {
    content: number
    contentExplanation?: string
    grammar: number
    grammarExplanation?: string
    vocabulary: number
    vocabularyExplanation?: string
    pronunciation: number
    pronunciationExplanation?: string
    fluency: number
    fluencyExplanation?: string
  }
  // 发音评估详细维度（新增）
  pronunciationDetails?: {
    accuracyScore: number
    fluencyScore: number
    prosodyScore: number
    completenessScore: number
    problemWords: Array<{
      word: string
      score: number
      errorType?: string
    }>
  }
  transcript: Message[]
  audioUrl?: string
  suggestions: string[]
  conversationFlow: string
}

/** Tab 的键：改造前是 `setActiveTab(tab.key as any)`，键名一改就成了静默的无效点击。 */
type TabKey = 'dimensions' | 'conversation' | 'suggestions'

const TABS: { key: TabKey; labelKey: string; icon: IconName }[] = [
  { key: 'dimensions', labelKey: 'a_cb9c70b2ab79', icon: 'chart' },
  { key: 'conversation', labelKey: 'a_8d104761cecb', icon: 'book' },
  { key: 'suggestions', labelKey: 'a_ff3e71a72d44', icon: 'bulb' },
]

/**
 * 分数到颜色的唯一口径。
 *
 * 改造前每个维度自带一套 color/tone（内容墨、语法绿、词汇灰、发音橙、流畅度红），
 * 五张卡五个颜色，颜色不再表示「好坏」，只是装饰。Dawn 里分数只有两种颜色：
 * 达标与未达标，且只用在文字和 1px 细条上——不做整块填色。
 * 阈值取 75：与 getScoreLevel 里「良好-（Level 3-）」的分界同一条线。
 */
const SCORE_PASS = 75
const scoreClass = (score: number) => (score >= SCORE_PASS ? 'text-[var(--ok)]' : 'text-[var(--err)]')
const scoreFillClass = (score: number) => (score >= SCORE_PASS ? 'bg-[var(--ok)]' : 'bg-[var(--err)]')
const scoreStroke = (score: number) => (score >= SCORE_PASS ? 'var(--ok)' : 'var(--err)')

/** 报告接口的客户端硬超时：超过即中止请求，避免界面无限 loading。 */
const ANALYSIS_TIMEOUT_MS = 40_000

/**
 * 一条消息在播放器里的稳定身份。
 *
 * 第一性原理：播放态回答的是「哪一条在响」，不是「第几行在响」。用数组下标当身份，
 * 列表一旦重排（成绩回来、Tab 切换触发重渲染）高亮就会挪到别的行上——
 * 用户点的是 A，亮的是 B。所以身份由内容本身给出：角色 + 时间戳 + 音频地址。
 *
 * 三者组合在真实报告里唯一；同一条被重复播放时身份不变，才能按它做 toggle。
 */
function messageOwnerId(message: Message): string {
  return message.role + ':' + message.timestamp + ':' + (message.audioUrl ?? '')
}

/** 报告里的时间只到分钟：秒与毫秒在这里没有信息量，反而让右侧标签变长。 */
function formatTime(timestamp: number, locale: string): string {
  return formatLocaleTime(locale, timestamp, { hour: '2-digit', minute: '2-digit' })
}

interface TestAnalysisProps {
  sceneId: string
  testId: string
  conversation: Message[]
  rounds: number
  onComplete: () => void
}

export default function TestAnalysis({ sceneId, testId, conversation, rounds, onComplete }: TestAnalysisProps) { const __t = useAutoT();
  const [analysis, setAnalysis] = useState<TestAnalysis | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')
  /** 正在播放的界面实体（消息 owner id），由播放器 onStateChange 驱动。 */
  const [playingOwner, setPlayingOwner] = useState<string | null>(null)
  /** 「播放全部」是否在跑：整段循环与单条播放互斥，二者共用一个播放槽。 */
  const [isPlaying, setIsPlaying] = useState(false)
  const [expandedDimension, setExpandedDimension] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<TabKey>('dimensions')

  // 播放态必须在事件里同步读到：state 在同一个同步块里仍是渲染时的旧值，
  // 「再点一次暂停」这类判断晚一拍就会变成叠音或点不动，所以另存一份 ref。
  const isPlayingRef = useRef(false)
  /** 整段循环的代数：开始/停止都 +1，旧循环据此自行退出，不会播到下一条。 */
  const sequenceRunRef = useRef(0)
  /** 让在途 await 立刻落地的取消口：被打断时播放器不会回调 onDone。 */
  const segmentCancelRef = useRef<(() => void) | null>(null)
  /** 播放 key 的自增序号：同一句重复播放是「再播一遍」，不能被当成 toggle 停掉自己。 */
  const playKeyRef = useRef(0)
  // 防止重复调用分析 API（React StrictMode 双调用 / 组件重渲染）
  const hasFetchedRef = useRef(false)

  // 离开报告页必须停声：音频实例的生命周期不随组件销毁结束，
  // 否则切走页面后声音继续播放，用户只能去关系统音量。
  useEffect(() => {
    return () => {
      sequenceRunRef.current += 1
      segmentCancelRef.current = null
      stopSpeech()
    }
  }, [])

  useEffect(() => {
    if (hasFetchedRef.current) return
    hasFetchedRef.current = true
    fetchAnalysis()
  }, [])

  // 获取测试分析
  // 健壮性：客户端 40s 硬超时（AbortController）。超时即给出可点击重试的错误页，
  // 不自动重试：自动重试会把用户等待翻倍到 80s，违背「40s 内出报告或给出可重试错误」。
  const fetchAnalysis = async () => {
    setLoading(true)
    setError('')

    const controller = new AbortController()
    let timedOut = false
    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, ANALYSIS_TIMEOUT_MS)

    try {
      const response = await fetch('/api/open-test/conversation-analysis', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          conversation,
          rounds,
          locale: getClientLocale(),
        }),
        signal: controller.signal,
      })

      if (await handleQuotaResponse(response)) throw new Error('本月额度已用完')

      if (!response.ok) {
        throw new Error('获取分析结果失败')
      }

      const data = await response.json()
      setAnalysis(data)
    } catch (err) {
      const aborted =
        timedOut ||
        (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
      console.error('获取分析结果失败:', err)
      setError(
        aborted
          ? __t("a_69053ae9aa3b")
          : __t("a_31677d46a116"),
      )
    } finally {
      globalThis.clearTimeout(timeoutId)
      setLoading(false)
    }
  }

  /**
   * 把播放器状态写进界面。
   *
   * 只在「清空」且当前展示的就是自己时才清：一段结束与另一段开始可能落在同一任务里，
   * 无条件的 setPlayingOwner(null) 会把刚开始的那条一起熄灭——表现是「点下去没高亮」。
   */
  const applyPlayingOwner = (owner: string) => {
    return (playing: string | null) => {
      setPlayingOwner((current) => {
        if (playing !== null) return playing
        return current === owner ? null : current
      })
    }
  }

  /**
   * 播放一条消息并等待它结束（整段回放用）。
   *
   * 为什么必须等：整段回放是「播完一条再播下一条」，不等就会把所有音频同时启动——
   * 而播放器本身有互斥，后启动的会把前一条掐掉，最终只有最后一条出声。
   * 取消时不靠播放器回调（它不会回调），由 cancel 直接落地这个 Promise。
   */
  const playSegmentAndWait = (message: Message, owner: string): Promise<void> => {
    return new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        if (segmentCancelRef.current === cancel) segmentCancelRef.current = null
        resolve()
      }
      const cancel = () => {
        finish()
      }
      segmentCancelRef.current = cancel

      // key 每次自增：同一句重复播放是「再放一遍」，不能被播放器判成 toggle 暂停。
      playKeyRef.current += 1
      const started = playAudioUrl(message.audioUrl!, {
        key: owner + '#' + playKeyRef.current,
        owner,
        onStateChange: applyPlayingOwner(owner),
        onDone: finish,
      })
      // 没播起来（地址失效/被切换）也要落地，否则整段循环停在这一条上再也不动。
      if (!started) finish()
    })
  }

  /** 停止整段回放：代数自增让循环退出，取消口让在途 await 立刻落地。 */
  const stopFullConversation = () => {
    sequenceRunRef.current += 1
    segmentCancelRef.current?.()
    isPlayingRef.current = false
    setIsPlaying(false)
    setPlayingOwner(null)
    stopSpeech()
  }

  // 播放全量对话 - 依次播放每条消息的音频
  const playFullConversation = async () => {
    if (isPlayingRef.current) {
      stopFullConversation()
      return
    }

    const messagesWithAudio = analysis?.transcript.filter(msg => msg.audioUrl) || []
    if (messagesWithAudio.length === 0) {
      setError(__t("a_edb8bca54492"))
      return
    }

    setError('')
    sequenceRunRef.current += 1
    const token = sequenceRunRef.current
    isPlayingRef.current = true
    setIsPlaying(true)

    for (const message of messagesWithAudio) {
      // 用户中途暂停或点了单条：代数已变，整段循环必须立刻停手。
      if (sequenceRunRef.current !== token) break
      await playSegmentAndWait(message, messageOwnerId(message))
    }

    // 只有本代循环负责收尾：被用户打断时状态已由 stopFullConversation 写好。
    if (sequenceRunRef.current === token) {
      isPlayingRef.current = false
      setIsPlaying(false)
      setPlayingOwner(null)
    }
  }

  // 播放单条消息语音：同一条再点一次即暂停（播放器按 owner 做 toggle）
  const playMessageAudio = (message: Message) => {
    if (!message.audioUrl) return
    const owner = messageOwnerId(message)

    // 点单条就是接管播放：不停掉整段循环，下一条会在一秒后把本条掐掉，用户以为点击无效。
    if (isPlayingRef.current) stopFullConversation()

    playKeyRef.current += 1
    const started = playAudioUrl(message.audioUrl, {
      key: owner + '#' + playKeyRef.current,
      owner,
      onStateChange: applyPlayingOwner(owner),
    })
    if (!started) setPlayingOwner(null)
  }

  // 获取评分等级 - 托福标准
  // 只保留文案与等级：颜色由 scoreClass 统一给，等级自己不再各带一套色。
  const getScoreLevel = (score: number) => {
    // Level 4: 优秀 (90-100分) - 接近母语者水平
    if (score >= 95) return {
      label: __t("a_82ad75fe301c"),
      level: 'Level 4',
      toefl: '26-30',
      description: __t("a_95f91fc3f11d")
    }
    if (score >= 90) return {
      label: __t("a_3e61f3679297"),
      level: 'Level 4',
      toefl: '26-30',
      description: __t("a_98137511ce1f")
    }

    // Level 3: 良好 (75-89分)
    if (score >= 85) return {
      label: __t("a_77cb3ae99419"),
      level: 'Level 3+',
      toefl: '23-25',
      description: __t("a_2c65923ed0eb")
    }
    if (score >= 80) return {
      label: __t("a_9d2c3d1616d2"),
      level: 'Level 3',
      toefl: '20-22',
      description: __t("a_f188b07328be")
    }
    if (score >= 75) return {
      label: __t("a_8d96cb36542e"),
      level: 'Level 3-',
      toefl: '20-22',
      description: __t("a_485738e6e6f1")
    }

    // Level 2: 中等 (60-74分)
    if (score >= 70) return {
      label: __t("a_6056a6f18bd3"),
      level: 'Level 2+',
      toefl: '17-19',
      description: __t("a_b4c068a24161")
    }
    if (score >= 65) return {
      label: __t("a_839de24a0c59"),
      level: 'Level 2',
      toefl: '17-19',
      description: __t("a_c1b97da22c1a")
    }
    if (score >= 60) return {
      label: __t("a_3c5b9afb0714"),
      level: 'Level 2-',
      toefl: '14-16',
      description: __t("a_ff77063a0d40")
    }

    // Level 1: 薄弱 (40-59分)
    if (score >= 50) return {
      label: __t("a_a41002d9e27c"),
      level: 'Level 1',
      toefl: '10-13',
      description: __t("a_15b393e50017")
    }
    if (score >= 40) return {
      label: __t("a_b31289412cab"),
      level: 'Level 1-',
      toefl: '10-13',
      description: __t("a_d4dfc56220a2")
    }

    // Level 0: 基础 (0-39分)
    return {
      label: __t("a_5f83e7f6a1ee"),
      level: 'Level 0',
      toefl: '0-9',
      description: __t("a_c6d6bcb1a599")
    }
  }

  // 获取维度数据
  const getDimensions = (analysis: TestAnalysis): Dimension[] => [
    {
      key: 'content',
      title: __t("a_4d2058159c20"),
      score: analysis.dimensions.content,
      explanation: analysis.dimensions.contentExplanation,
      icon: 'cards',
      description: __t("a_bade723322de")
    },
    {
      key: 'grammar',
      title: __t("a_4dde054971a6"),
      score: analysis.dimensions.grammar,
      explanation: analysis.dimensions.grammarExplanation,
      icon: 'check',
      description: __t("a_e702b5d0cddf")
    },
    {
      key: 'vocabulary',
      title: __t("a_72fce20c6990"),
      score: analysis.dimensions.vocabulary,
      explanation: analysis.dimensions.vocabularyExplanation,
      icon: 'book',
      description: __t("a_b555ad652ef3")
    },
    {
      key: 'pronunciation',
      title: __t("a_b267091f1bc0"),
      score: analysis.dimensions.pronunciation,
      explanation: analysis.dimensions.pronunciationExplanation,
      icon: 'mic',
      description: __t("a_919e7ecc6952")
    },
    {
      key: 'fluency',
      title: __t("a_60625ed5c884"),
      score: analysis.dimensions.fluency,
      explanation: analysis.dimensions.fluencyExplanation,
      icon: 'flame',
      description: __t("a_7c6d7bb62bd8")
    },
  ]

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 py-16">
        <Loading
          message={__t("a_c1668c3f764d")}
          subMessage={__t("a_9fa17333526e")}
          size="md"
          variant="purple"
        />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-1 flex-col justify-center px-5 py-10">
        <EmptyState
          icon={<Icon name="alert" size={22} />}
          title={error}
          desc={__t("a_2a7420f2652c")}
          action={
            <InkPill size="sm" onClick={() => void fetchAnalysis()}>
              {__t("a_2e19057052a3")}</InkPill>
          }
        />
      </div>
    )
  }

  if (!analysis) {
    return (
      <div className="flex flex-1 items-center justify-center px-5 py-16 text-[12.5px] text-muted">
        {__t("a_734dfd080e81")}</div>
    )
  }

  const dimensions = getDimensions(analysis)
  const overallLevel = getScoreLevel(analysis.overallScore)
  const dimensionAverage = Math.round(
    dimensions.reduce((sum, dim) => sum + dim.score, 0) / Math.max(dimensions.length, 1),
  )
  const playableCount = analysis.transcript.filter((msg) => msg.audioUrl).length

  return (
    /**
     * 根节点自己滚。
     *
     * 报告挂在对话页那一列里（外层是 h-[100dvh] 的定高列，不滚），改造前这里是
     * `flex-1` + 一个 fixed 底栏：内容比视口长时既滚不动也没有滚动条——Tab 下面
     * 的建议其实是「在屏幕外但拿不到」。现在滚动宿主就是报告本身，底栏交给 ActionDock。
     */
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas pb-[104px]">
      {/* 报告头：只读一次的数字（总分），其余读数排一行在下 */}
      <section className="px-5 pt-3">
        <Paper pad="none" className="overflow-hidden">
          <div className="px-5 pb-4 pt-5">
            <p className="kicker">{__t("a_506368a16f3d")}</p>
            <div className="mt-2 flex items-end gap-2">
              <span className="serif num text-[52px] leading-[0.9] tracking-[-1.5px] text-ink">
                {analysis.overallScore}
              </span>
              <span className="num pb-1 text-[12px] text-faint">/ 100</span>
              <Chip tone="paper" className="mb-1 ml-auto">{overallLevel.label}</Chip>
            </div>
            <p className="mt-2.5 text-[11.5px] leading-[1.55] text-muted">
              {__t("a_62e955fb334d")}{rounds} {__t("a_b5ac08b11991")}{overallLevel.description}
            </p>
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--hairline)] border-t border-[var(--hairline)]">
            <StatBlock className="px-3 py-3" label={__t("a_ed8b3bbbcd4e")} value={overallLevel.level} detail={overallLevel.label} />
            <StatBlock className="px-3 py-3" label={__t("a_3a97e3f6e3a3")} value={rounds} unit={__t("a_f8880e7f2c69")} />
            <StatBlock
              className="px-3 py-3"
              label={__t("a_6fdc25f5344b")}
              value={dimensionAverage}
              unit={__t("a_0d7416e2e222")}
              detail={dimensionAverage >= SCORE_PASS ? __t("a_ae4e7c5394a5") : __t("a_b1cf259d2050")}
            />
          </div>
        </Paper>
      </section>

      {/* Tab 导航：贴在滚动容器顶部；选中态是墨色下划线，不用浅色底 */}
      <div className="sticky top-0 z-10 mt-3 bg-canvas">
        <div className="flex border-b border-[var(--hairline)] px-2">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                aria-pressed={isActive}
                className={
                  'relative flex flex-1 items-center justify-center gap-1.5 pb-2.5 pt-3 text-[12.5px] transition-colors ' +
                  (isActive ? 'text-ink' : 'text-muted')
                }
              >
                <Icon name={tab.icon} size={15} />
                {__t(tab.labelKey)}
                {isActive && (
                  <span
                    aria-hidden
                    className="absolute -bottom-px left-4 right-4 h-[2px] rounded-full bg-[var(--ink)]"
                  />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 内容区域 */}
      <div className="px-5 pb-6 pt-4">
        <AnimatePresence mode="wait">
          {/* 维度分析 Tab */}
          {activeTab === 'dimensions' && (
            <motion.div
              key="dimensions"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="space-y-2.5"
            >
              {/* 雷达图：网格用发丝线，数据面用墨色 5% 淡面——五个维度不各占一个颜色 */}
              <Paper pad="none" className="px-4 pb-2 pt-3.5">
                <SectionHead title={__t("a_11a31bbb8158")} meta={__t("a_81f1f0415885", dimensions.length)} />
                <div className="relative flex h-[196px] items-center justify-center">
                  <svg viewBox="0 0 200 180" className="h-full w-full max-w-[290px]">
                    {/* 背景网格 */}
                    {[20, 40, 60, 80, 100].map((level) => (
                      <polygon
                        key={level}
                        points={dimensions.map((_, i) => {
                          const angle = (i * 72 - 90) * (Math.PI / 180)
                          const r = (level / 100) * 70
                          return `${100 + r * Math.cos(angle)},${90 + r * Math.sin(angle)}`
                        }).join(' ')}
                        fill="none"
                        stroke="var(--hairline)"
                        strokeWidth="1"
                      />
                    ))}
                    {/* 轴线 */}
                    {dimensions.map((_, i) => {
                      const angle = (i * 72 - 90) * (Math.PI / 180)
                      return (
                        <line
                          key={i}
                          x1="100"
                          y1="90"
                          x2={100 + 70 * Math.cos(angle)}
                          y2={90 + 70 * Math.sin(angle)}
                          stroke="var(--hairline)"
                          strokeWidth="1"
                        />
                      )
                    })}
                    {/* 数据区域 */}
                    <polygon
                      points={dimensions.map((d, i) => {
                        const angle = (i * 72 - 90) * (Math.PI / 180)
                        const r = (d.score / 100) * 70
                        return `${100 + r * Math.cos(angle)},${90 + r * Math.sin(angle)}`
                      }).join(' ')}
                      fill="var(--ink)"
                      fillOpacity="0.05"
                      stroke="var(--ink)"
                      strokeWidth="1.4"
                    />
                    {/* 数据点：只分达标 / 未达标两种颜色 */}
                    {dimensions.map((d, i) => {
                      const angle = (i * 72 - 90) * (Math.PI / 180)
                      const r = (d.score / 100) * 70
                      return (
                        <circle
                          key={i}
                          cx={100 + r * Math.cos(angle)}
                          cy={90 + r * Math.sin(angle)}
                          r="3.4"
                          fill="var(--card)"
                          stroke={scoreStroke(d.score)}
                          strokeWidth="1.8"
                        />
                      )
                    })}
                    {/* 标签 */}
                    {dimensions.map((d, i) => {
                      const angle = (i * 72 - 90) * (Math.PI / 180)
                      const r = 86
                      return (
                        <text
                          key={i}
                          x={100 + r * Math.cos(angle)}
                          y={90 + r * Math.sin(angle)}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize="9"
                          fill="var(--muted)"
                        >
                          {d.title.slice(0, 2)}
                        </text>
                      )
                    })}
                  </svg>
                </div>
              </Paper>

              {/* 维度详情卡片 */}
              {dimensions.map((dim, index) => {
                const level = getScoreLevel(dim.score)
                const isExpanded = expandedDimension === dim.key
                const toggle = () => setExpandedDimension(isExpanded ? null : dim.key)

                return (
                  <Paper key={dim.key} pad="none" className="card-press overflow-hidden">
                    {/* 整卡可点：改造前是 div + onClick（键盘不可达），这里补 role/tabIndex/键盘处理 */}
                    <div
                      role="button"
                      tabIndex={0}
                      aria-expanded={isExpanded}
                      onClick={toggle}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          toggle()
                        }
                      }}
                      className="cursor-pointer px-4 pb-2.5 pt-3.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--line-strong)]"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-[var(--chip)] text-[var(--ink)]">
                          <Icon name={dim.icon} size={17} />
                        </span>

                        <span className="min-w-0 flex-1">
                          <span className="serif block truncate text-[15px] leading-[1.25] tracking-[-0.15px] text-ink">
                            {dim.title}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] leading-[1.4] text-muted">
                            {dim.description}
                          </span>
                        </span>

                        <span className="shrink-0 text-right">
                          <span className="flex items-baseline justify-end gap-0.5">
                            <span className={'serif num text-[22px] leading-none ' + scoreClass(dim.score)}>
                              {dim.score}
                            </span>
                            <span className="text-[10px] text-faint">{__t("a_0d7416e2e222")}</span>
                          </span>
                          <span className={'mt-0.5 block text-[10px] font-medium ' + scoreClass(dim.score)}>
                            {level.label}
                          </span>
                        </span>

                        <Icon
                          name="chevron-down"
                          size={15}
                          className={
                            'shrink-0 text-faint transition-transform ' + (isExpanded ? 'rotate-180' : '')
                          }
                        />
                      </div>

                      {/* 进度条：1px 细条 + 达标色，不做阴影也不做渐变 */}
                      <div className="mt-3 h-1 overflow-hidden rounded-full bg-[var(--chip)]">
                        <motion.div
                          className={'h-full rounded-full ' + scoreFillClass(dim.score)}
                          initial={{ width: 0 }}
                          animate={{ width: `${dim.score}%` }}
                          transition={{ duration: 0.8, delay: 0.2 + index * 0.06 }}
                        />
                      </div>
                    </div>

                    {/* 展开详情 */}
                    <AnimatePresence>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden border-t border-[var(--hairline)]"
                        >
                          <div className="px-4 py-3.5">
                            <span className="kicker">{__t("a_64f5c5a72bf4")}</span>
                            {dim.explanation && (
                              <p className="mt-1.5 text-[12.5px] leading-[1.65] text-body">{dim.explanation}</p>
                            )}

                            {/* 发音评估详细维度展示 */}
                            {dim.key === 'pronunciation' && analysis.pronunciationDetails && (
                              <div className="mt-4">
                                <span className="kicker">{__t("a_6d0accde5cda")}</span>
                                <div className="mt-2 grid grid-cols-2 gap-2">
                                  {[
                                    { label: __t("a_ae28102ded67"), value: analysis.pronunciationDetails.accuracyScore },
                                    { label: __t("a_3ab8ad32d443"), value: analysis.pronunciationDetails.fluencyScore },
                                    { label: __t("a_072769847890"), value: analysis.pronunciationDetails.prosodyScore },
                                    { label: __t("a_d5d7517017e1"), value: analysis.pronunciationDetails.completenessScore },
                                  ].map((item) => (
                                    <div key={item.label} className="rounded-[12px] bg-[var(--chip)] px-3 py-2">
                                      <p className="text-[10px] leading-[1.3] text-muted">{item.label}</p>
                                      <p className="mt-0.5 flex items-baseline gap-0.5">
                                        <span
                                          className={'serif num text-[17px] leading-none ' + scoreClass(item.value)}
                                        >
                                          {item.value}
                                        </span>
                                        <span className="text-[9.5px] text-faint">{__t("a_0d7416e2e222")}</span>
                                      </p>
                                    </div>
                                  ))}
                                </div>

                                {/* 问题单词列表 */}
                                {analysis.pronunciationDetails.problemWords.length > 0 && (
                                  <div className="mt-3">
                                    <span className="kicker">{__t("a_59b2e8a731da")}</span>
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                      {analysis.pronunciationDetails.problemWords.slice(0, 6).map((word, i) => (
                                        <span
                                          key={i}
                                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--card)] px-2.5 py-1 text-[11px]"
                                        >
                                          <span className="font-medium text-body">{word.word}</span>
                                          <span
                                            className={
                                              'num font-semibold ' +
                                              (word.score >= 60 ? 'text-[var(--ok)]' : 'text-[var(--err)]')
                                            }
                                          >
                                            {word.score}
                                          </span>
                                          {word.errorType && word.errorType !== 'None' && (
                                            <span className="text-faint">
                                              ({word.errorType === 'Mispronunciation' ? __t("a_0d73cae6126a") :
                                                word.errorType === 'Omission' ? __t("a_935a4409bc87") :
                                                word.errorType === 'Insertion' ? __t("a_43d007774a7a") : ''})
                                            </span>
                                          )}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </Paper>
                )
              })}
            </motion.div>
          )}

          {/* 对话记录 Tab */}
          {activeTab === 'conversation' && (
            <motion.div
              key="conversation"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="space-y-2.5"
            >
              {/* 播放控制：次要动作 = 纸面胶囊（墨色胶囊留给底部唯一主行动） */}
              <Paper pad="none" className="flex items-center justify-between px-4 py-3">
                <div>
                  <h3 className="serif text-[15px] leading-[1.3] tracking-[-0.15px] text-ink">{__t("a_a2d42925596b")}</h3>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {__t("a_3b6ef811b85a")}{analysis.transcript.length} {__t("a_3bee8e7c33d8")}{playableCount > 0 ? __t("a_34d6383428bd", playableCount) : __t("a_ec898316a59e")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={playFullConversation}
                  disabled={playableCount === 0}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--card)] px-3.5 py-2 text-[11.5px] text-body transition-colors disabled:opacity-40"
                >
                  <Icon name={isPlaying ? 'pause' : 'play'} size={13} />
                  {isPlaying ? __t("a_130448bce675") : __t("a_a661761ba755")}
                </button>
              </Paper>

              {/* 对话列表：沿用聊天气泡，报告不再自己画一套「头像 + 圆角块」 */}
              <div className="space-y-2.5 pt-1">
                {analysis.transcript.map((message, index) => {
                  const owner = messageOwnerId(message)
                  const isThisPlaying = playingOwner === owner
                  return (
                    <motion.div
                      // key 用内容身份而不是下标：报告重新排序或追加时，下标会让 React
                      // 复用同一个 DOM 节点，表现为「高亮跟着行号走」而内容已经换人。
                      key={owner}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(index, 8) * 0.04 }}
                    >
                      <ChatBubble
                        role={message.role === 'assistant' ? 'assistant' : 'user'}
                        text={message.content}
                        label={
                          (message.role === 'assistant' ? __t("a_5341ec296262") : __t("a_34f201bc507e")) + ' · ' + formatTime(message.timestamp, getClientLocale())
                        }
                        actions={
                          message.audioUrl ? (
                            <CircleButton
                              size="xs"
                              ariaLabel={isThisPlaying ? __t("a_f2ae668bb930") : __t("a_29dd9a544aad")}
                              onClick={() => playMessageAudio(message)}
                              className={
                                isThisPlaying
                                  ? 'border-[var(--peach-soft)] bg-[var(--peach-tint)] text-[var(--ember-ink)]'
                                  : undefined
                              }
                            >
                              <Icon name={isThisPlaying ? 'pause' : 'play'} size={12} />
                            </CircleButton>
                          ) : undefined
                        }
                      />
                    </motion.div>
                  )
                })}
              </div>
            </motion.div>
          )}

          {/* 改进建议 Tab */}
          {activeTab === 'suggestions' && (
            <motion.div
              key="suggestions"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="space-y-2.5"
            >
              {/* 整体评价：一整段话，用左侧一条余烬线标记「这是结论」，不做色块 */}
              <Paper pad="none" className="border-l-2 border-l-[var(--ember)] px-4 py-3.5">
                <div className="flex items-start gap-2.5">
                  <Icon name="spark" size={15} className="mt-0.5 shrink-0 text-[var(--ember-ink)]" />
                  <div className="min-w-0">
                    <h4 className="serif text-[15px] leading-[1.3] tracking-[-0.15px] text-ink">{__t("a_2451a3ed9fa7")}</h4>
                    <p className="mt-1.5 text-[12.5px] leading-[1.65] text-body">{analysis.conversationFlow}</p>
                  </div>
                </div>
              </Paper>

              <SectionHead title={__t("a_789570a50018")} meta={__t("a_577183acce5b", analysis.suggestions.length)} className="pt-1.5" />
              <PaperList>
                {analysis.suggestions.map((suggestion, index) => (
                  <div key={index} className="flex items-start gap-3 px-4 py-3">
                    <span className="serif num mt-[1px] w-4 shrink-0 text-[13px] leading-[1.5] text-faint">
                      {index + 1}
                    </span>
                    <p className="text-[12.5px] leading-[1.65] text-body">{suggestion}</p>
                  </div>
                ))}
              </PaperList>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 底部动作区：这一屏唯一的墨色胶囊，行为与改造前完全一致（onComplete 回场景总览）。
          改造前是 `fixed bottom-[64px]`——本页所在路由是沉浸页（无底部导航、reserve=0），
          那个 64px 会让按钮悬在半空，还会被长报告的内容压住。 */}
      <ActionDock>
        <InkPill wide onClick={onComplete}>
          {__t("a_83ded01c992f")}</InkPill>
      </ActionDock>
    </div>
  )
}
