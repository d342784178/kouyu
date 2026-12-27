'use client'

import { useDict } from '@/components/dict/dictionary-context'
import TopBar from '@/components/ui/TopBar'
import type { SceneHeaderInfo } from '@/types'

/**
 * 学习流程的统一页头（纯呈现件，与场景大纲页 TopBar 完全同源）。
 *
 * 第一性原理：大纲页是学习路线的「总目录」，进入任一学习阶段后，用户仍处于
 * 同一个场景里，所以「我在哪」的答案不该换一套视觉语法——返回圆钮（44px）、
 * 眉标「分类 / 主题」、衬线场景名，三件事与大纲页逐像素一致。
 *
 * 早前这里加了一行「子场景 / 当前句子」+ 四阶段轨道 + 二级点阵，与大纲页
 * 页头割裂，还把正文挤下去 30px；阶段进度归各阶段正文所有，页头不再承载。
 *
 * 眉标与标题由场景目录逻辑 getSceneOverviewScene 派生，经 API 的 `scene` 字段
 * 传进来，与大纲页共用同一份数据；返回键去向由调用方从 L1 `useHistoryBack()`
 * 取回后注入，本文件不触碰 `window.history`。
 */
export interface StudyFlowHeaderProps {
  /** 所属场景的页头信息（名称 / 分类 / 主题名），与大纲页同源 */
  scene: SceneHeaderInfo
  /** 返回键的导航回调 */
  onBack: () => void
  className?: string
}

export function StudyFlowHeader({ scene, onBack, className = '' }: StudyFlowHeaderProps) {
  const { t } = useDict()
  const kicker = [t('scene-category', scene.category), scene.topicName].filter(Boolean).join(' / ')
  return (
    <TopBar
      onBack={onBack}
      kicker={kicker}
      title={scene.name}
      className={className}
      data-study-flow-header=""
    />
  )
}
