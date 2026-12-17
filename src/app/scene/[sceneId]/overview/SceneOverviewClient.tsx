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
    <div className="mb-5">
      <h1 className="text-2xl font-bold text-gray-900 mb-2">{scene.name}</h1>

      <p className={`text-sm text-gray-600 leading-relaxed ${descOpen ? '' : 'line-clamp-2'}`}>
        {scene.description}
      </p>
      {scene.description.length > 60 && (
        <button
          type="button"
          onClick={() => setDescOpen((v) => !v)}
          className="text-xs font-medium text-[#3563E9] mt-1"
        >
          {descOpen ? '收起' : '展开'}
        </button>
      )}

      <div className="flex items-center gap-2 mt-3">
        <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#3563E9]">
          {t('scene-category', scene.category)}
        </span>
        <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-gray-100 text-gray-600">
          {t('scene-difficulty', scene.difficulty)}
        </span>
        <span className="text-xs text-gray-500">
          {total} 个环节 · {formatDuration(minutes)}
        </span>
      </div>

      {total > 0 && (
        <div className="mt-4 bg-white rounded-card shadow-card border border-gray-100 px-4 py-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <p className="text-sm font-semibold text-gray-900">
              已完成 <span className="text-[#3563E9]">{done}</span>/{total}
            </p>
            <p className="text-xs text-gray-400">
              {allDone ? '全部练完' : `还剩 ${Math.max(0, total - done)} 节`}
            </p>
          </div>
          <div className="flex gap-1 mb-3.5" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="场景练习完成进度">
            {subScenes.map((s) => {
              const state = stateOf(s)
              return (
                <span
                  key={s.id}
                  className={
                    'h-1.5 flex-1 rounded-full ' +
                    (state === 'done' ? 'bg-[#22A06B]' : state === 'active' ? 'bg-[#7C9BF5]' : s.id === target?.id ? 'bg-[#C7D5FB]' : 'bg-gray-200')
                  }
                />
              )
            })}
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={() => (allDone || !target ? onAIPractice(sceneId) : onContinue(target.id))}
            className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow-sm"
            style={{ background: 'linear-gradient(135deg, #4F7CF0, #6366F1)' }}
          >
            {ctaLabel}
          </motion.button>
        </div>
      )}
    </div>
  )
}

// ============================================================
// 子组件：环节卡片（主标题中文 + 副标题英文 + 简介，点击进入示范对话）
// ============================================================

function SubSceneCard({
  subScene,
  index,
  isCurrent,
  onClick,
}: {
  subScene: SubSceneItem
  index: number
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
      className={
        'w-full text-left relative py-3 pl-4 pr-3.5 flex items-start gap-3 transition-colors ' +
        (isCurrent ? 'bg-[#F5F8FF]' : 'hover:bg-gray-50')
      }
    >
      {isCurrent && (
        <span className="absolute left-0 top-3.5 bottom-3.5 w-0.5 rounded-full bg-[#4F7CF0]" aria-hidden />
      )}

      {/* 序号圆承载状态：完成=绿勾 / 当前=蓝底数字 / 未开始=灰底数字 */}
      <div
        className={
          'w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 mt-0.5 ' +
          (isDone
            ? 'bg-[#E8F6EF] text-[#1A7F53]'
            : isCurrent
              ? 'bg-[#EEF2FF] text-[#3563E9]'
              : 'bg-gray-100 text-gray-500')
        }
      >
        {isDone ? (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-label="已完成">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        ) : index + 1}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-gray-900 text-[15px] leading-snug line-clamp-2">{zh}</h3>
          {isCurrent && !isDone && (
            <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#3563E9]">
              下一节
            </span>
          )}
        </div>
        {en && (
          <p className="text-[11px] text-gray-400 mt-0.5 truncate" title={en}>{en}</p>
        )}
        {subScene.goal && (
          <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">{subScene.goal}</p>
        )}
      </div>

      <svg className="w-4 h-4 text-gray-300 shrink-0 mt-2" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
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
  return (
    <div>
      <h3 className="text-sm font-medium text-gray-500 mb-2">综合演练</h3>
      <motion.button
        type="button"
        onClick={() => onClick(sceneId)}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.1 }}
        whileTap={{ scale: 0.97 }}
        className="w-full py-4 rounded-card font-semibold text-base text-white shadow-md transition-all active:shadow-sm"
        style={{
          background: 'linear-gradient(135deg, #4F7CF0, #6366F1)',
        }}
      >
        <span className="flex items-center justify-center gap-2">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2 2M7.5 13A1.5 1.5 0 0 0 6 14.5 1.5 1.5 0 0 0 7.5 16 1.5 1.5 0 0 0 9 14.5 1.5 1.5 0 0 0 7.5 13m9 0a1.5 1.5 0 0 0-1.5 1.5 1.5 1.5 0 0 0 1.5 1.5 1.5 1.5 0 0 0 1.5-1.5M12 17.5a1.5 1.5 0 0 0-1.5 1.5 1.5 1.5 0 0 0 1.5 1.5 1.5 1.5 0 0 0-1.5-1.5" />
          </svg>
          自主AI练习
        </span>
      </motion.button>
      <p className="text-xs text-gray-500 mt-2 leading-relaxed">
        把 {total} 个环节连起来，和 AI 完整走一遍
        {doneCount < total && `（已完成 ${doneCount}/${total}，也可以直接开始）`}
      </p>
    </div>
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
    <div className="h-full bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] pb-28">
      <div className="max-w-[430px] mx-auto px-4 pt-6">

        <div className="flex items-center mb-4">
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
            <div className="mb-6">
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="text-sm font-semibold text-gray-700">学习路线</h3>
                <span className="text-xs text-gray-400">点开先听示范，再练这一节</span>
              </div>
              <div className="bg-white rounded-card shadow-card border border-gray-100 overflow-hidden divide-y divide-gray-100">
                {subScenes.map((subScene, index) => (
                  <SubSceneCard
                    key={subScene.id}
                    subScene={subScene}
                    index={index}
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
