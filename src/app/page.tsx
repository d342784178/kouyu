'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import SceneCard from './SceneCard'
import PageHead from '@/components/ui/PageHead'
import PageShell from '@/components/ui/PageShell'
import TimeScale from '@/components/ui/TimeScale'
import InkPill from '@/components/ui/InkPill'
import Paper from '@/components/ui/Paper'
import SectionHead from '@/components/ui/SectionHead'
import StatBlock from '@/components/ui/StatBlock'
import Icon from '@/components/ui/Icon'

/**
 * 首页：一屏之内只回答一个问题——「现在该学什么」。
 *
 * 结构照着原型 01（晨桃底）：
 *   问候与日期 → 当前场景（封面 + 标题 + 时间刻度 + 现在这一行 + 墨色 CTA）
 *   → 两格读数 → 待复习 → 快捷三格 → 推荐场景（图片行） → 每日一句
 *
 * 与改造前的三个结构性差别（都不是纯换色）：
 * 1. 顶部从「搜索框 + 彩色头像」变成「问候 + 日期 + 墨色头像」：搜索框在全站
 *    没有任何行为（只存 state、没有 onSubmit），留着就是一个点了没反应的入口。
 * 2. 「今日学习」从 88px 进度环变成两格读数 + 一条时间刻度：环只能表达百分比，
 *    而学习是「本场景有 6 节、你走到第 0 节」，刻度才答得上「还有多少」。
 * 3. 推荐场景从「渐变图标卡」变成「真实封面行」：封面是数据属性
 *    （resolveTopicCover），不该由每个页面的样式各决定一次。
 */

/** 短语类型（首页只读这两个字段的上限判断，不再拉全量列表） */
interface Scene {
  id: string
  name: string
  category: string
  description: string
  difficulty: string
  duration?: number
  coverImage?: string | null
  topicId?: string | null
  dialogueCount?: number
  createdAt?: string
  updatedAt?: string
}

interface SubScene {
  id: string
  title?: string
  name?: string
}

// 用户进度数据（暂无真实统计源，保持改造前的 mock 口径）
const mockUserProgress = {
  todayLearned: 12,
  todayMinutes: 25,
  consecutiveDays: 7,
  reviewCount: 8,
  totalLearned: 156,
}
const DAILY_GOAL = 20

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 原型日期行是「12月23日 · 周三」：日期 + 中文星期，都是本机时间算出来的，不写死 */
function dateTextFor(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAYS[date.getDay()]}`
}

function greetingFor(hour: number): string {
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export default function Home() {
  const [recommendedScenes, setRecommendedScenes] = useState<Scene[]>([])
  const [heroScene, setHeroScene] = useState<Scene | null>(null)
  const [subScenes, setSubScenes] = useState<SubScene[]>([])
  const [isLoading, setIsLoading] = useState(true)
  // 问候语与日期按本机时间算：首帧不知道客户端的时区，所以挂载后再填，
  // 不用 suppressHydrationWarning 硬压——压掉的是「以后真的水合出错」的告警。
  const [now, setNow] = useState<Date | null>(null)

  useEffect(() => {
    setNow(new Date())
  }, [])

  const progress = mockUserProgress
  const goalRatio = Math.round((progress.todayLearned / DAILY_GOAL) * 100)
  const remaining = Math.max(DAILY_GOAL - progress.todayLearned, 0)

  // 推荐场景：取前 3 个，第一个同时充当「当前场景」。
  // 原来这里是「随机打乱后取 3 个」——每次刷新 hero 都换一个场景，
  // 首页的「现在该学什么」就没有答案了。改成按接口顺序取，稳定且可解释。
  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        setIsLoading(true)
        // 多取一页候选：库里目前只有部分场景排好了环节，只取 3 个经常全是「环节待准备」的，
        // hero 就会退化成空态（原型那张卡的刻度/从第 N 节开始/开始第 1 节 全都消失）。
        const response = await fetch('/api/scenes?pageSize=20')
        if (!response.ok) throw new Error('Failed to fetch scenes')
        const result = await response.json()
        const candidates: Scene[] = (result.data || []).slice(0, 20)
        const scenes: Scene[] = candidates.slice(0, 3)
        if (cancelled) return

        // hero 必须是「点进去就能开始」的那一个：原型首页 hero 带刻度（0/6）、
        // 「从第 1 节开始」和「开始第 1 节」墨胶囊，三者都依赖环节数。
        // 只认第一个推荐场景时，遇到还没排环节的场景（环节为 0），首页会退化成
        // 「本场景的环节还在准备中 + 进入场景」——原型那张卡片的四个信息层全没了。
        // 对所有候选**并发**查环节（串行查 20 个会把首屏拖到十几秒），
        // 按原顺序挑第一个有环节的；全都没有才退回第一个。
        const probeList = candidates
        const probed = await Promise.all(
          probeList.map(async (scene) => {
            try {
              const subResponse = await fetch(`/api/scenes/${scene.id}/sub-scenes`)
              if (!subResponse.ok) return { scene, subs: [] as SubScene[] }
              const subResult = await subResponse.json()
              return { scene, subs: (subResult.subScenes || []) as SubScene[] }
            } catch (error) {
              console.error('Error fetching sub scenes:', error)
              return { scene, subs: [] as SubScene[] }
            }
          }),
        )
        const ready = probed.find((entry) => entry.subs.length > 0) ?? probed[0]
        const hero = ready?.scene ?? scenes[0] ?? null
        const heroSubs = ready?.subs ?? []
        if (cancelled) return
        setHeroScene(hero)
        setSubScenes(heroSubs)
        // hero 若不在前三里，把它提到列表首位，避免「hero 讲 A、列表里没有 A」
        const list = hero && !scenes.some((scene) => scene.id === hero!.id) ? [hero, ...scenes].slice(0, 3) : scenes
        setRecommendedScenes(list)
      } catch (error) {
        console.error('Error fetching home data:', error)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  const firstSub = subScenes[0]
  const totalUnits = subScenes.length
  const heroHref = firstSub
    ? `/scene/${heroScene?.id}/sub/${firstSub.id}/demo`
    : heroScene
      ? `/scene/${heroScene.id}/overview`
      : '/scene'

  return (
    <PageShell>
      {/* 问候 + 日期 + 头像：日期是这一屏的「今天」锚点，比任何标语都具体 */}
      <PageHead titleSize="date"
        kicker={now ? greetingFor(now.getHours()) : '你好'}
        title={now ? dateTextFor(now) : '语习集'}
        trailing={
          <Link
            href="/profile"
            aria-label="我的"
            className="flex h-12 w-12 items-center justify-center rounded-full border border-hairline bg-card text-[13px] font-semibold text-ink shadow-paper"
          >
            我
          </Link>
        }
      />

      <div className="px-5">
        {/* ---- 当前场景 ---- */}
        {isLoading ? (
          <div className="mx-auto h-[228px] w-[164px] animate-pulse rounded-[16px] bg-chip" />
        ) : heroScene ? (
          <>
            <div className="mt-[22px] flex justify-center">
              <Link href={`/scene/${heroScene.id}/overview`} aria-label={heroScene.name}>
                <HomeCover scene={heroScene} />
              </Link>
            </div>

            <h1 className="serif mt-[18px] text-center text-[24px] font-normal leading-[1.2] tracking-[-0.45px] text-ink">
              {heroScene.name}
            </h1>
            <p className="mx-auto mt-[5px] max-w-[300px] text-center text-[12px] leading-[1.5] text-muted">
              {heroScene.description}
            </p>

            <div className="mt-3.5">
              {totalUnits > 0 ? (
                <TimeScale
                  total={totalUnits}
                  done={0}
                  left={
                    <>
                      本场景 <b className="font-semibold text-ink">0</b> / {totalUnits}
                    </>
                  }
                  right={`还剩 ${totalUnits} 节`}
                />
              ) : (
                <p className="text-center text-[11px] text-faint">本场景的环节还在准备中</p>
              )}
            </div>

            {firstSub ? (
              <p className="mt-[9px] flex items-center justify-center gap-[5px] text-[11.5px] text-muted">
                <span aria-hidden className="h-1 w-1 rounded-full bg-tick-read" />
                从第 1 节开始{firstSub.title ? ` · ${firstSub.title}` : ''}
              </p>
            ) : null}

            <div className="mt-[13px] flex justify-center">
              <InkPill href={heroHref} className="h-12 gap-[7px] px-[22px] text-[13px]">
                <Icon name="play" size={14} />
                {firstSub ? '开始第 1 节' : '进入场景'}
              </InkPill>
            </div>
          </>
        ) : (
          <Paper pad="none" className="px-5 py-6 text-center">
            <p className="text-[13px] text-ink">还没有可学的场景</p>
            <p className="mt-1 text-[11px] text-muted">去场景学习挑一个主题开始吧</p>
          </Paper>
        )}

        {/* ---- 两格读数 ---- */}
        <div className="mt-[15px] grid grid-cols-2 gap-3">
          <StatBlock
            className="min-h-[96px] rounded-[18px] bg-card px-[14px] py-[12px] shadow-paper"
            label="连续学习"
            value={progress.consecutiveDays}
            unit="天"
            detail={`今日已学 ${progress.todayMinutes} 分钟`}
          />
          <StatBlock
            className="min-h-[96px] rounded-[18px] bg-card px-[14px] py-[12px] shadow-paper"
            label="今日短语"
            value={progress.todayLearned}
            unit={`/ ${DAILY_GOAL}`}
            detail={`已完成 ${goalRatio}% · 还差 ${remaining} 个`}
          />
        </div>

        {/* ---- 待复习：一行读数，不做成卡片（它只是一个入口） ---- */}
        {progress.reviewCount > 0 ? (
          <div className="mt-[13px] flex items-center justify-between text-[10.5px] text-muted">
            <span>{progress.reviewCount} 个短语待复习</span>
            <Link
              href="/vocab-book"
              className="inline-flex items-center gap-0.5 font-semibold text-ember-ink"
            >
              去复习
              <Icon name="chevron-right" size={11} />
            </Link>
          </div>
        ) : null}

        {/* ---- 快捷三格：改造前是三个按钮，但都没有 onClick，点了没反应。
               保留外观、去掉假的可点感（button → div），避免再一次「点了没反应」。 ---- */}
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            { glyph: '🎯', label: '每日任务' },
            { glyph: '🔥', label: '热门场景' },
            { glyph: '📊', label: '学习报告' },
          ].map((item) => (
            <div
              key={item.label}
              className="flex flex-col items-center gap-[5px] rounded-[16px] bg-card px-1 py-[10px] text-[10px] text-muted shadow-paper"
            >
              <span aria-hidden className="text-[16px] leading-none">
                {item.glyph}
              </span>
              {item.label}
            </div>
          ))}
        </div>

        {/* ---- 推荐场景 ---- */}
        <div className="mt-5">
          <SectionHead size="md" title="推荐场景" link={{ label: '更多', href: '/scene' }} />
          <div className="flex flex-col gap-2">
            {isLoading
              ? [0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex animate-pulse items-center gap-3 rounded-[18px] bg-card px-3 py-2.5 shadow-paper"
                  >
                    <div className="h-[46px] w-[46px] shrink-0 rounded-[13px] bg-chip" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-1/3 rounded bg-chip" />
                      <div className="h-2.5 w-2/3 rounded bg-chip" />
                    </div>
                  </div>
                ))
              : recommendedScenes.map((scene, i) => (
                  <motion.div
                    key={scene.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: 0.04 * i }}
                  >
                    <SceneCard scene={scene} />
                  </motion.div>
                ))}
          </div>
        </div>

        {/* ---- 每日一句 ---- */}
        <Paper className="mt-3">
          <p className="text-[10.5px] text-muted">每日一句</p>
          <blockquote className="serif mt-[5px] text-[14px] leading-[1.4] tracking-[-0.05px] text-ink">
            “The best time to plant a tree was 20 years ago.
            <br />
            The second best time is now.”
          </blockquote>
          <p className="mt-[5px] text-[10.5px] leading-[1.5] text-muted">
            种树最好的时机是 20 年前，其次是现在。
          </p>
        </Paper>
      </div>
    </PageShell>
  )
}

/**
 * 首页 hero 封面：原型 `.cover`（164×228）的完整移植——四段渐变底、三圈涟漪、
 * 七根声波、麦克风角标、卡内场景名 + 编号。
 *
 * 为什么不用照片：这张卡表达的是「即将开始的一段对话」，不是某个主题的策展图；
 * 用纯 CSS 画，也就不会出现「场景没有 cover_image 就破图」。
 * 渐变必须四段（桃→奶→奶油→雾蓝）：只铺单色 `#F3C7A5` 时，卡片下半部会变成一块饱和的橙，
 * 和原型那种「上半身暖、下半身凉」的纸感完全不同。
 */
function HomeCover({ scene }: { scene: Scene }) {
  const serial = (scene.id.split('.').pop() || '').replace(/\D/g, '').padStart(2, '0')
  const code = `${scene.category.toUpperCase()} · ${serial}`
  const bars = [14, 28, 42, 58, 42, 28, 14]

  return (
    <div
      className="card-press relative h-[228px] w-[164px] overflow-hidden rounded-[16px]"
      style={{
        background: 'linear-gradient(180deg, #F3B58F 0%, #F7D2B8 43%, #FBE7D7 70%, #DCE6EE 100%)',
        boxShadow: '0 26px 52px rgba(240,122,59,.30), 0 10px 22px rgba(90,70,50,.17)',
      }}
    >
      {/* 一层极淡的斜向洗色：让冷暖交界不生硬 */}
      <span
        aria-hidden
        className="absolute inset-0"
        style={{ background: 'linear-gradient(160deg, rgba(240,122,59,.10), rgba(120,140,160,.12))' }}
      />
      {/* 三圈涟漪：外圈 104px，内圈各收 15/31px */}
      <span
        aria-hidden
        className="absolute left-1/2 top-[96px] h-[104px] w-[104px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ border: '1px solid rgba(107,74,52,.20)' }}
      >
        <span
          aria-hidden
          className="absolute inset-[15px] rounded-full"
          style={{ border: '1px solid rgba(107,74,52,.13)' }}
        />
        <span
          aria-hidden
          className="absolute inset-[31px] rounded-full"
          style={{ border: '1px solid rgba(107,74,52,.13)' }}
        />
      </span>
      {/* 声波：七根竖条，中间高两边低 */}
      <div className="absolute left-1/2 top-[96px] z-[2] flex -translate-x-1/2 -translate-y-1/2 items-center gap-1">
        {bars.map((h, i) => (
          <i
            key={i}
            className="block w-1 rounded-[2px]"
            style={{ height: h, background: 'rgba(107,74,52,.60)' }}
          />
        ))}
      </div>
      <span className="absolute right-3.5 top-[22px] z-[3] flex h-[26px] w-[26px] items-center justify-center rounded-full text-[#8A5B3D]">
        <span aria-hidden className="absolute inset-0 rounded-full" style={{ background: 'rgba(255,253,250,.66)' }} />
        <Icon name="mic" size={13} className="relative" />
      </span>
      <div className="absolute inset-x-[10px] bottom-[15px] left-[13px] z-[4] text-[#6B4A34]">
        <p className="serif text-[15px] leading-[1.2] tracking-[0.01em]" style={{ fontWeight: 500 }}>
          {scene.name}
        </p>
        <p className="mt-[5px] text-[7px] font-semibold tracking-[0.15em] opacity-[0.74]">{code}</p>
      </div>
    </div>
  )
}
