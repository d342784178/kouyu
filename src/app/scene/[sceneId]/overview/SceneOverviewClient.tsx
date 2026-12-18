'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { deriveSubSceneState, pickContinueTarget, type SubSceneState } from '@/lib/scene-learning/scene-progress'
import Breadcrumb from '@/components/Breadcrumb'
import BackButton from '@/components/ui/BackButton'
import { useDict } from '@/components/dict/dictionary-context'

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
  /** 核心表达里的句型条数（无资源时为 0） */
  patternCount: number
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
function formatDuration(minutes: number | null): string {
  if (!minutes) return '约 5 分钟'
  return `约 ${minutes} 分钟`
}

/** 卡片只需要练习进度就能判定状态（派生逻辑在 scene-progress.ts，已单测） */
function stateOf(subScene: SubSceneItem): SubSceneState {
  return deriveSubSceneState(subScene.practice)
}

/**
 * 把「中文 / English」的双语名称拆成主标题与副标题。
 *
 * 库里同一个字段混装两种语言与两种字宽，单行 truncate 会把它们一起截断成
 * 「入座并要菜单 / Get Seated an...」——中文没读完、英文是半句，读起来像 bug。
 * 拆开后中文作主标题（完整可读）、英文作副标题（截断也只是辅助信息的省略）。
 */
function splitBilingualName(name: string): { zh: string; en: string } {
  const match = name.match(/^(.*?)\s+\/\s+(.+)$/)
  if (!match) return { zh: name, en: '' }
  return { zh: match[1].trim(), en: match[2].trim() }
}

// ============================================================
// 子组件：场景头部信息
// ============================================================

function SceneHeader({
  scene,
  subScenes,
  onContinue,
  onAIPractice,
  sceneId,
}: {
  scene: SceneInfo
  subScenes: SubSceneItem[]
  onContinue: (subSceneId: string) => void
  onAIPractice: (sceneId: string) => void
  sceneId: string
}) {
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
  const targetName = target ? splitBilingualName(target.name).zh : ''
  const ctaLabel = allDone
    ? '全部完成 · 去综合演练'
    : target
      ? `${stateOf(target) === 'active' ? '继续上次' : `开始第 ${target.order} 节`} · ${targetName}`
      : '开始学习'

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="relative mb-6 overflow-hidden rounded-[22px] border border-[#EDF1F7] bg-white p-5 shadow-[0_16px_40px_-28px_rgba(37,63,120,0.45)]"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full bg-[radial-gradient(circle,#E9EFFF_0%,rgba(233,239,255,0)_68%)]"
      />
      <div className="relative">
        <div className="flex items-center gap-2 text-[12px] text-[#7C879B]">
          <span className="rounded-full bg-[#EEF2FF] px-2.5 py-1 font-semibold text-[#3F63DC]">
            {t('scene-category', scene.category)}
          </span>
          <span className="font-medium text-[#6F7B8F]">{t('scene-difficulty', scene.difficulty)}</span>
          <span aria-hidden className="h-3 w-px bg-[#E4E9F1]" />
          <span>{total} 个环节</span>
          <span aria-hidden>·</span>
          <span>{formatDuration(minutes)}</span>
        </div>

        <h1 className="mt-3.5 text-[26px] font-bold leading-[1.25] tracking-[-0.02em] text-[#172033]">
          {scene.name}
        </h1>
        <p className={`mt-2 text-[14px] leading-6 text-[#5B6880] ${descOpen ? '' : 'line-clamp-2'}`}>
          {scene.description}
        </p>
        {scene.description.length > 60 && (
          <button
            type="button"
            onClick={() => setDescOpen((v) => !v)}
            className="mt-1 text-[11px] font-semibold text-[#3563E9]"
          >
            {descOpen ? '收起' : '展开'}
          </button>
        )}

        {total > 0 && (
          <div className="mt-5 border-t border-[#F0F3F9] pt-4">
            <div className="flex items-baseline justify-between">
              <p className="text-[12px] font-medium text-[#7C879B]">
                学习进度
                <span className="ml-1.5 text-[13px] font-semibold text-[#2A3650]">
                  {done}
                  <span className="text-[#A5AEC0]"> / {total}</span>
                </span>
              </p>
              <p className="text-[12px] text-[#8A94A6]">
                {allDone ? '全部完成' : `还剩 ${Math.max(0, total - done)} 节`}
              </p>
            </div>
            <div className="mt-2.5 flex gap-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="场景练习完成进度">
              {subScenes.map((s) => {
                const state = stateOf(s)
                return (
                  <span
                    key={s.id}
                    className={
                      'h-2 flex-1 rounded-full ' +
                      (state === 'done' ? 'bg-[#2EAE7C]' : state === 'active' ? 'bg-[#6F91F4]' : s.id === target?.id ? 'bg-[#BBCDFB]' : 'bg-[#E8EDF5]')
                    }
                  />
                )
              })}
            </div>
            <motion.button
              type="button"
              whileTap={{ scale: 0.985 }}
              onClick={() => (allDone || !target ? onAIPractice(sceneId) : onContinue(target.id))}
              className="mt-4 flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] text-[14px] font-semibold text-white shadow-[0_10px_24px_-12px_rgba(79,124,240,0.85)]"
              style={{ background: 'linear-gradient(135deg, #4F7CF0, #7B5FE8)' }}
            >
              <span className="truncate">{ctaLabel}</span>
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </motion.button>
          </div>
        )}
      </div>
    </motion.section>
  )
}

// ============================================================
// 子组件：环节卡片（主标题中文 + 副标题英文 + 简介，点击进入示范对话）
// ============================================================

function SubSceneCard({
  subScene,
  index,
  isLast,
  isCurrent,
  onClick,
}: {
  subScene: SubSceneItem
  index: number
  isLast: boolean
  isCurrent: boolean
  onClick: () => void
}) {
  const state = stateOf(subScene)
  const isDone = state === 'done'
  const { zh, en } = splitBilingualName(subScene.name)

  return (
    <motion.button
      type="button"
      onClick={onClick}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: index * 0.05 }}
      aria-current={isCurrent ? 'step' : undefined}
      className={
        'group relative flex w-full items-start gap-3 px-4 py-4 text-left transition-colors ' +
        (isCurrent ? 'bg-[#F7F9FF]' : 'hover:bg-[#FAFBFD] active:bg-[#F7F9FC]')
      }
    >
      {/* 学习路线轨迹：每行只画自己这一段，首尾行自然收口 */}
      {index > 0 && (
        <span aria-hidden className="absolute left-[30px] top-0 h-[18px] w-px bg-[#E7ECF4]" />
      )}
      {!isLast && (
        <span aria-hidden className="absolute bottom-0 left-[30px] top-[48px] w-px bg-[#E7ECF4]" />
      )}

      {/* 序号圆承载状态：完成=绿勾 / 当前=品牌渐变数字 / 未开始=灰底数字 */}
      <div
        className={
          'mt-0.5 flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ' +
          (isDone
            ? 'bg-[#E9F7F0] text-[#178A5B]'
            : isCurrent
              ? 'bg-gradient-to-br from-[#4F7CF0] to-[#7B5FE8] text-white shadow-[0_4px_12px_-4px_rgba(79,124,240,0.55)]'
              : 'border border-[#E9EDF4] bg-[#F6F8FB] text-[#8D98AA]')
        }
      >
        {isDone ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-label="已完成">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        ) : index + 1}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 text-[14.5px] font-semibold leading-5 text-[#1F2A3D]">{zh}</h3>
          {isCurrent && !isDone && (
            <span className="mt-px shrink-0 rounded-full bg-[#E9EFFF] px-2 py-0.5 text-[10.5px] font-semibold text-[#3F63DC]">
              下一节
            </span>
          )}
        </div>
        {en && (
          <p className="mt-1 truncate text-[12px] leading-4 text-[#8F9AAC]" title={en}>{en}</p>
        )}
        {subScene.goal && (
          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-[1.65] text-[#66738A]">{subScene.goal}</p>
        )}
      </div>

      <svg className="mt-1.5 h-4 w-4 shrink-0 text-[#C8D0DD] transition-transform group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </motion.button>
  )
}

// ============================================================
// 子组件：自主AI练习按钮
// ============================================================
function AIPracticeBtn({
  sceneId,
  doneCount,
  total,
  onClick,
}: {
  sceneId: string
  doneCount: number
  total: number
  onClick: (sceneId: string) => void
}) {
  const allDone = total > 0 && doneCount >= total
  return (
    <motion.button
      type="button"
      onClick={() => onClick(sceneId)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: 0.1 }}
      whileTap={{ scale: 0.985 }}
      className="group flex w-full items-center gap-3 rounded-[20px] border border-[#EDF1F7] bg-white p-4 text-left shadow-[0_10px_28px_-24px_rgba(31,51,92,0.38)] transition-colors active:bg-[#FAFBFD]"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#4F7CF0] to-[#7B5FE8] text-white shadow-[0_6px_14px_-6px_rgba(79,124,240,0.65)]">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2 2M7.5 13A1.5 1.5 0 0 0 6 14.5 1.5 1.5 0 0 0 7.5 16 1.5 1.5 0 0 0 9 14.5 1.5 1.5 0 0 0 7.5 13m9 0a1.5 1.5 0 0 0-1.5 1.5 1.5 1.5 0 0 0 1.5 1.5 1.5 1.5 0 0 0 1.5-1.5M12 17.5a1.5 1.5 0 0 0-1.5 1.5 1.5 1.5 0 0 0 1.5 1.5 1.5 1.5 0 0 0-1.5-1.5" />
        </svg>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="text-[14px] font-semibold text-[#243048]">综合演练</h3>
          {doneCount > 0 && !allDone && (
            <span className="rounded-full bg-[#F1F4FA] px-2 py-0.5 text-[10px] font-medium text-[#7C879B]">
              已完成 {doneCount}/{total}
            </span>
          )}
        </div>
        <p className="mt-1 text-[12px] leading-4 text-[#7C879B]">
          {allDone
            ? '所有环节已完成，再和 AI 完整走一遍'
            : `把 ${total} 个环节串成一次完整对话，随时可以开始`}
        </p>
      </div>
      <svg className="h-4 w-4 shrink-0 text-[#C8D0DD] transition-transform group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </motion.button>
  )
}

// ============================================================
// 子组件：内容准备中占位
// ============================================================
function ContentPreparing() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="flex flex-col items-center justify-center py-16 text-center"
    >
      <div className="w-16 h-16 rounded-full bg-[#EEF2FF] flex items-center justify-center mb-4">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#4F7CF0" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
      </div>
      <h3 className="text-base font-semibold text-gray-700 mb-2">内容准备中</h3>
      <p className="text-sm text-gray-400 max-w-[200px] leading-relaxed">
        该场景的学习内容正在精心制作，敬请期待
      </p>
    </motion.div>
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
}) {
  const router = useRouter()
  const { t } = useDict()
  const { scene, subScenes } = data

  const target = useMemo(() => pickContinueTarget(subScenes), [subScenes])
  const doneCount = useMemo(() => subScenes.filter((s) => stateOf(s) === 'done').length, [subScenes])

  const handleNavigateToSubScene = (subSceneId: string) => {
    router.push(`/scene/${sceneId}/dialogue/${subSceneId}`)
  }

  const handleNavigateToAIPractice = (id: string) => {
    router.push(`/scene/${id}/practice`)
  }

  const handleBack = () => {
    if (scene.topicId) router.push('/topic/' + encodeURIComponent(scene.topicId))
    else router.push('/scene')
  }

  return (
    <div className="h-full bg-[radial-gradient(140%_70%_at_50%_0%,#F6F9FF_0%,#FAFBFC_42%,#EEF2F8_100%)] pb-28">
      <div className="max-w-[430px] mx-auto px-4 pt-5">

        <div className="flex items-center mb-5">
          <BackButton onClick={handleBack} />
          <div className="ml-3 min-w-0">
            <Breadcrumb items={[
              { label: t('scene-category', scene.category) },
              ...(scene.topicName ? [{ label: scene.topicName, onClick: handleBack }] : []),
              { label: scene.name },
            ]} />
          </div>
        </div>

        <SceneHeader
          scene={scene}
          subScenes={subScenes}
          onContinue={handleNavigateToSubScene}
          onAIPractice={handleNavigateToAIPractice}
          sceneId={sceneId}
        />

        {subScenes.length === 0 ? (
          <ContentPreparing />
        ) : (
          <>
            <div className="mb-7">
              <div className="mb-3 px-0.5">
                <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[#273449]">学习路线</h2>
                <p className="mt-1 text-[12px] text-[#8A94A6]">点开先听示范，再练这一节</p>
              </div>
              <div className="overflow-hidden rounded-[20px] border border-[#EDF1F7] bg-white shadow-[0_12px_32px_-26px_rgba(31,51,92,0.4)] divide-y divide-[#F2F5FA]">
                {subScenes.map((subScene, index) => (
                  <SubSceneCard
                    key={subScene.id}
                    subScene={subScene}
                    index={index}
                    isLast={index === subScenes.length - 1}
                    isCurrent={target?.id === subScene.id}
                    onClick={() => handleNavigateToSubScene(subScene.id)}
                  />
                ))}
              </div>
            </div>

            <AIPracticeBtn
              sceneId={sceneId}
              doneCount={doneCount}
              total={subScenes.length}
              onClick={handleNavigateToAIPractice}
            />
          </>
        )}

      </div>
    </div>
  )
}
