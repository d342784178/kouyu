'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useMemo, useState } from 'react'
import { useRouter } from '@/i18n/navigation'
import { usePrefetchOnIntent } from '@/hooks/usePrefetchOnIntent'
import { motion } from 'framer-motion'
import { deriveSubSceneState, pickContinueTarget, type SubSceneState } from '@/lib/scene-learning/scene-progress'
import { useDict } from '@/components/dict/dictionary-context'
import PageShell from '@/components/ui/PageShell'
import { Haze } from '@/components/ui/Haze'
import TopBar from '@/components/ui/TopBar'
import Paper from '@/components/ui/Paper'
import PaperList from '@/components/ui/PaperList'
import Chip from '@/components/ui/Chip'
import InkPill from '@/components/ui/InkPill'
import SectionHead from '@/components/ui/SectionHead'
import TimeScale from '@/components/ui/TimeScale'
import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'

/**
 * 场景大纲：这是「这一关有多长、我现在在哪、下一步是什么」的唯一答案页。
 *
 * 原型 04 的三段结构：
 *   1) hero 卡：分类/难度/环节数三个 chip + 场景名 + 说明 + 时长 + 时间刻度 + 墨色 CTA；
 *      右侧压一张 84×118 的小封面（旋转 -4°），把「这是一段具体的旅程」说清楚。
 *   2) 学习路线：一张纸面里的环节行，序号用衬线两位数（01 / 02），当前环节用余烬标出。
 *   3) 综合演练：把 N 个环节串成一次完整对话的出口。
 *
 * 改造前的问题不是配色，是信息层级：hero 里用一个 26px 加粗标题 + 彩色标签 + 紫色
 * 渐变按钮，三个高亮同时抢注意力；进度条是「每环节一段」的色块，看不出「这是一条路」。
 * 现在高亮只剩墨色主行动与一枚余烬指针，进度改用与首页同一把刻度尺（同一份读数口径）。
 *
 * 保留的既有逻辑：进度派生（scene-progress.ts，已单测）、继续目标选择、
 * 全部完成时 CTA 改为「去综合演练」、描述展开/收起、无障碍 progressbar 语义。
 */

// ============================================================
// 类型定义
// ============================================================

/** 子场景列表项 */
export interface SubSceneItem {
  id: string
  sceneId: string
  name: string
  description: string
  order: number
  estimatedMinutes: number | null
  /** 学习者视角的环节目标（由 description 转换，见设计 6.3） */
  goal: string
  /** 核心表达里的词汇条数（无资源时为 0） */
  vocabularyCount: number
  /** 核心表达里的换一种说法条数（无资源时为 0） */
  alternativeCount: number
  /** 练习进度；该子场景尚无题目时为 null */
  practice: { total: number; attempted: number; passed: number } | null
  /** 最近一次练习时间（ISO）；没练过为 null。用于决定「继续上次」 */
  lastAttemptAt: string | null
}

/** 场景基本信息 */
export interface SceneInfo {
  id: string
  name: string
  description: string
  category: string
  difficulty: string
  topicId: string | null
  topicName: string | null
}

/** 页面数据结构 */
export interface SceneOverviewData {
  scene: SceneInfo
  subScenes: SubSceneItem[]
}

// ============================================================
// 工具函数
// ============================================================

/** 格式化预计时长显示 */
function formatDuration(minutes: number | null, translate: (key: string, ...values: unknown[]) => string): string {
  if (!minutes) return translate('a_9934e14a32b1')
  return translate('a_070898a12dd3', minutes)
}

/** 卡片只需要练习进度就能判定状态（派生逻辑在 scene-progress.ts，已单测） */
function stateOf(subScene: SubSceneItem): SubSceneState {
  return deriveSubSceneState(subScene.practice)
}

/** 环节序号统一两位：路线是「01 / 02」而不是「1 / 2」 */
function padOrder(order: number): string {
  return String(order).padStart(2, '0')
}

// ============================================================
// 子组件：hero（场景信息 + 刻度 + 主行动）
// ============================================================

function SceneHero({
  scene,
  subScenes,
  sceneId,
}: {
  scene: SceneInfo
  subScenes: SubSceneItem[]
  sceneId: string
}) { const __t = useAutoT();
  const [descOpen, setDescOpen] = useState(false)
  const { t } = useDict()
  const { done, total, minutes } = useMemo(() => {
    const stats = subScenes.reduce(
      (acc, s) => {
        if (stateOf(s) === 'done') acc.done += 1
        acc.minutes += s.estimatedMinutes ?? 5
        return acc
      },
      { done: 0, minutes: 0 }
    )
    return { ...stats, total: subScenes.length }
  }, [subScenes])
  const target = pickContinueTarget(subScenes)
  const allDone = total > 0 && done === total
  const targetName = target?.name ?? ''
  const ctaLabel = allDone
    ? __t("a_c9aceffe87da")
    : target
      ? `${stateOf(target) === 'active' ? __t("a_2fc35dfc1c58") : __t("a_e94af762b0c3", target.order)} · ${targetName}`
      : __t("a_bd6578c0b078")

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-paper-lg bg-card p-[15px] shadow-paper"
    >
      {/* 晨雾：三团模糊色，只出现在 hero 背后，给白纸一点空气。复用 .haze--hero，
          与 globals.css 的 220px/blur38/.48 是同一套几何，不再各写一份 */}
      <Haze variant="hero" />

      <SceneMiniCover scene={scene} className="absolute right-3.5 top-[15px] z-[3] rotate-[-4deg]" />

      <div className="relative z-[2] pr-[98px]">
        <div className="flex flex-wrap gap-1.5">
          <Chip size="sm" tone="ink">{t('scene-category', scene.category)}</Chip>
          <Chip size="sm">{t('scene-difficulty', scene.difficulty)}</Chip>
          <Chip size="sm">{total} {__t("a_acc91d794c18")}</Chip>
        </div>

        <h1 className="serif mt-[9px] text-[22px] leading-[1.18] tracking-[-0.35px] text-ink">
          {scene.name}
        </h1>
        <p className={`mt-[5px] text-[11.5px] leading-[1.5] text-body ${descOpen ? '' : 'line-clamp-2'}`}>
          {scene.description}
        </p>
        {scene.description.length > 60 && (
          <button
            type="button"
            onClick={() => setDescOpen((v) => !v)}
            className="mt-1 text-[10.5px] font-semibold text-ember-ink"
          >
            {descOpen ? __t("a_5d5815647c76") : __t("a_b0e24833f752")}
          </button>
        )}
        <p className="mt-1.5 text-[10px] text-muted">{formatDuration(minutes, __t)}</p>
      </div>

      {total > 0 && (
        <>
          <div
            className="relative z-[2] mt-3"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label={__t("a_6808878fbf92")}
          >
            <TimeScale
              total={total}
              done={done}
              size="sm"
              labelsPosition="below"
              left={
                <>
                  {__t("a_0b736cb92167")}<b className="font-semibold text-ink">{done}</b> / {total}
                </>
              }
              right={allDone ? __t("a_79236c3acfb1") : __t("a_9c63b9e3fab9", Math.max(0, total - done))}
            />
          </div>

          <div className="relative z-[2] mt-2.5 flex">
            <InkPill
              size="xs"
              className="max-w-full"
              href={
                allDone || !target
                  ? `/scene/${sceneId}/open-practice`
                  : `/scene/${sceneId}/sub/${target.id}/demo`
              }
            >
              <span className="min-w-0 truncate">{ctaLabel}</span>
            </InkPill>
          </div>
        </>
      )}
    </motion.section>
  )
}

/**
 * hero 右侧的小封面：渐变天光 + 一圈扩散的涟漪 + 场景名与编号。
 *
 * 它不承载数据（不是主题的策展照），所以画出来而不是取图：任何场景都有封面，
 * 类别不同也不会出现「用餐厅的图表示机场」。编号取自 scenes 表的 order/序号。
 */
function SceneMiniCover({ scene, className }: { scene: SceneInfo; className?: string }) {
  const serial = (scene.id.split('.').pop() || '').replace(/\D/g, '').padStart(2, '0')
  // 编号取「主题」那一段（travel.airport.1 → AIRPORT），分类再大一级（TRAVEL）
  const parts = scene.id.split('.')
  const code = (parts.length >= 3 ? parts[1] : scene.category).toUpperCase()
  return (
    <span
      aria-hidden
      className={['block h-[118px] w-[84px] overflow-hidden rounded-[10px]', className].filter(Boolean).join(' ')}
      style={{
        background: 'linear-gradient(180deg,#F3B58F 0%,#F7D2B8 43%,#FBE7D7 70%,#DCE6EE 100%)',
        boxShadow: '0 14px 26px rgba(240,122,59,.24), 0 5px 12px rgba(90,70,50,.16)',
      }}
    >
      <span className="relative block h-full w-full">
        {/* 涟漪：两圈同心描边，像声波扩散 */}
        <span className="absolute left-1/2 top-[50px] h-[54px] w-[54px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/55" />
        <span className="absolute left-1/2 top-[50px] h-[32px] w-[32px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70" />
        <span className="absolute inset-x-[9px] bottom-[9px] block" style={{ color: 'var(--ember-ink)' }}>
          <span className="serif block truncate text-[9.5px] font-medium leading-[1.2]">{scene.name}</span>
          <span className="mt-[3px] block text-[5px] font-semibold tracking-[0.15em] opacity-70">
            {code} · {serial}
          </span>
        </span>
      </span>
    </span>
  )
}

// ============================================================
// 子组件：环节行（主标题中文 + 目标，点击进入示范对话）
// ============================================================

function SubSceneRow({
  subScene,
  index,
  isCurrent,
  onClick,
  intent,
}: {
  subScene: SubSceneItem
  index: number
  isCurrent: boolean
  onClick: () => void
  intent?: { onMouseEnter: () => void; onTouchStart: () => void; onFocus: () => void }
}) {
  const state = stateOf(subScene)
  const isDone = state === 'done'
  const title = subScene.name

  return (
    <motion.button
      type="button"
      onClick={onClick}
      {...intent}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: index * 0.05 }}
      aria-current={isCurrent ? 'step' : undefined}
      className={
        'grid w-full grid-cols-[24px_1fr_12px] items-start gap-[9px] py-3 text-left transition-colors ' +
        (isCurrent ? 'active:bg-chip/60' : 'active:bg-chip/60')
      }
    >
      <span className="pt-px">
        {isDone ? (
          <Icon name="check" size={13} className="mt-0.5 text-ok" />
        ) : (
          <span
            className={
              'serif num text-[14px] ' +
              (isCurrent ? 'text-ember-ink' : 'text-faint')
            }
          >
            {padOrder(subScene.order)}
          </span>
        )}
      </span>

      <span className="min-w-0">
        {/* 原型路线行只有「编号 + 中文标题 + 描述 + chevron」四件：不塞英文副行，
            也不再叠状态标签（当前节的提示由左侧编号变余烬色 + 行底色承担）。 */}
        <span className="block text-[12.5px] font-semibold leading-[1.35] text-ink">{title}</span>
        {subScene.goal ? (
          <span className="mt-[3px] line-clamp-2 block text-[10.5px] leading-[1.5] text-muted">
            {subScene.goal}
          </span>
        ) : null}
      </span>

      <span className="pt-1 text-faint">
        <Icon name="chevron-right" size={11} />
      </span>
    </motion.button>
  )
}

// ============================================================
// 子组件：综合演练入口
// ============================================================
function AIPracticeRow({
  onClick,
  intent,
}: {
  onClick: () => void
  intent?: { onMouseEnter: () => void; onTouchStart: () => void; onFocus: () => void }
}) { const __t = useAutoT();
  return (
    <motion.button
      type="button"
      onClick={onClick}
      {...intent}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: 0.1 }}
      className="card-press grid w-full grid-cols-[1fr_12px] items-start gap-[9px] rounded-[18px] bg-card px-3.5 py-3 text-left shadow-paper"
    >
      <span className="min-w-0">
        <span className="block text-[12.5px] font-semibold text-ink">{__t("a_51557b282f8d")}</span>
        <span className="mt-[3px] block text-[10.5px] leading-[1.5] text-muted">
          {__t("a_ebce89a859c0")}</span>
      </span>
      <span className="pt-[3px] text-faint">
        <Icon name="chevron-right" size={11} />
      </span>
    </motion.button>
  )
}

// ============================================================
// 子组件：内容准备中占位
// ============================================================
function ContentPreparing() { const __t = useAutoT();
  return (
    <EmptyState
      icon={<Icon name="bulb" size={22} />}
      title={__t("a_e981353b7b79")}
      desc={__t("a_b06c6ca06cd3")}
    />
  )
}

// ============================================================
// 主客户端组件
// ============================================================
export default function SceneOverviewClient({
  data,
  sceneId,
}: {
  data: SceneOverviewData
  sceneId: string
}) { const __t = useAutoT();
  const router = useRouter()
  const { t } = useDict()
  const prefetchOnIntent = usePrefetchOnIntent()
  const { scene, subScenes } = data

  const target = useMemo(() => pickContinueTarget(subScenes), [subScenes])

  const handleNavigateToSubScene = (subSceneId: string) => {
    router.push(`/scene/${sceneId}/sub/${subSceneId}/demo`)
  }

  const handleNavigateToAIPractice = (id: string) => {
    router.push(`/scene/${id}/open-practice`)
  }

  const handleBack = () => {
    if (scene.topicId) router.push('/topic/' + encodeURIComponent(scene.topicId))
    else router.push('/scene')
  }

  // 眉标 = 分类 / 主题名：这条信息在改造前是面包屑，现在压成一行小字，
  // 中文标题因此能独占页头（面包屑在这个深度只有一个可点层级）。
  const kicker = [t('scene-category', scene.category), scene.topicName].filter(Boolean).join(' / ')

  return (
    <PageShell>
      <TopBar onBack={handleBack} kicker={kicker} title={scene.name} />

      {/* 学习流程内导航整条不渲染（--bottom-reserve=0），这里自己补一点收尾留白 */}
      <div className="px-5 pb-7 pt-1.5">
        <SceneHero
          scene={scene}
          subScenes={subScenes}
          sceneId={sceneId}
        />

        {subScenes.length === 0 ? (
          <div className="mt-4">
            <ContentPreparing />
          </div>
        ) : (
          <>
            <div className="mt-4">
              <SectionHead size="md" title={__t("a_102cf7e4b212")} meta={__t("a_0bd73a197e97")} />
              <PaperList className="px-3.5 py-[3px]">
                {subScenes.map((subScene, index) => (
                  <SubSceneRow
                    key={subScene.id}
                    subScene={subScene}
                    index={index}
                    isCurrent={target?.id === subScene.id}
                    onClick={() => handleNavigateToSubScene(subScene.id)}
                    intent={prefetchOnIntent(`/scene/${sceneId}/sub/${subScene.id}/demo`)}
                  />
                ))}
              </PaperList>
            </div>

            <div className="mt-3">
              <AIPracticeRow
                onClick={() => handleNavigateToAIPractice(sceneId)}
                intent={prefetchOnIntent(`/scene/${sceneId}/open-practice`)}
              />
            </div>
          </>
        )}
      </div>
    </PageShell>
  )
}
