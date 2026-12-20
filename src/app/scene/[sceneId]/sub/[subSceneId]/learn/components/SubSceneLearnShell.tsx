'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { SubSceneDetailResponse } from '@/types'

export type LearnFlowStage = 1 | 2 | 3

const STAGES = [
  { id: 1 as const, label: '逐句学习', shortLabel: '学习' },
  { id: 2 as const, label: '练习题', shortLabel: '练习' },
  { id: 3 as const, label: 'AI对话', shortLabel: 'AI对话' },
] satisfies { id: LearnFlowStage; label: string; shortLabel: string }[]

function StageProgressBar({ currentStage }: { currentStage: LearnFlowStage }) {
  return (
    <div className="w-full px-4 pt-2 pb-1.5">
      <div className="flex justify-between mb-1.5">
        {STAGES.map((stage) => (
          <span key={stage.id} className={'text-xs font-medium ' + (currentStage === stage.id ? 'text-[#4F7CF0]' : currentStage > stage.id ? 'text-[#4F7CF0]' : 'text-gray-400')}>
            {stage.shortLabel}
          </span>
        ))}
      </div>
      <div className="flex gap-1">
        {STAGES.map((stage) => (
          <div key={stage.id} className={'flex-1 h-1 rounded-full ' + (currentStage >= stage.id ? 'bg-[#4F7CF0]' : 'bg-gray-200')} />
        ))}
      </div>
    </div>
  )
}

function SubSceneHeader({ name, currentIndex, totalSubScenes }: {
  name: string
  currentIndex: number
  totalSubScenes: number
}) {
  // 「中文 / English」分两行展示：单行 truncate 会被右侧目标触发器压断英文，
  // 两行后中文始终完整，英文只在自己的行内省略。
  const [titleZh, ...titleRest] = name.split(' / ')
  const titleEn = titleRest.join(' / ')
  return (
    <div className="w-full px-4 py-2 flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-[#8A93A4]">场景 {currentIndex} / {totalSubScenes}</p>
        <h1 aria-label={name} className="mt-0.5 text-[15px] font-semibold leading-[1.35] text-[#16233A]">
          <span className="block truncate">{titleZh}</span>
          {titleEn && (
            <span className="mt-0.5 block truncate text-[11px] font-normal leading-[1.35] text-[#8A93A4]">{titleEn}</span>
          )}
        </h1>
      </div>
      {/*
        右栏空位：AI 对话阶段把「本次目标」触发器 portal 到这里。
        改造前这块是纯空白，而目标卡却按块级元素独占消息区上方一行——
        同一屏里一边空着、一边挤着，这才是那条缺陷的真正形态。
        给空位一个稳定 id，让需要它的阶段自己注入内容，页头不必知道谁在用。
      */}
      <div id="sub-scene-header-slot" className="shrink-0 flex items-center" />
    </div>
  )
}

function LoadingSkeleton() {
  return <div className="flex-1 p-4 space-y-4 animate-pulse">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 bg-gray-100 rounded-card" />)}</div>
}

function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-sm text-gray-600">{message}</p>
      <button type="button" onClick={onRetry} className="px-5 py-2.5 rounded-card bg-[#4F7CF0] text-white text-sm font-medium">重试</button>
    </div>
  )
}

export function useSubSceneDetail(subSceneId: string) {
  const [data, setData] = useState<SubSceneDetailResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)
      const res = await fetch('/api/sub-scenes/' + subSceneId)
      if (!res.ok) { setError('加载失败，请重试'); return }
      const json: SubSceneDetailResponse = await res.json()
      setData(json)
    } catch {
      setError('网络错误，请检查连接后重试')
    } finally {
      setIsLoading(false)
    }
  }, [subSceneId])

  useEffect(() => { fetchData() }, [fetchData])

  return { data, isLoading, error, retry: fetchData }
}

export default function SubSceneLearnShell({
  data, isLoading, error, onRetry, currentStage, children, variant = 'classic', showHeader = true,
}: {
  data: SubSceneDetailResponse | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  currentStage: LearnFlowStage
  children: ReactNode
  /**
   * classic：练习 / AI 对话阶段的旧三段外壳，保持原样；
   * v10：逐句精学页面自己画顶部流程条与句进度，外壳只提供纯色画布与高度约束。
   */
  variant?: 'classic' | 'v10'
  /**
   * 是否渲染子场景页头（场景序号 + 中英文标题 + 右侧目标槽位）。
   * 练习答题阶段不展示：顶部步骤条已说明当前在「练习」，题卡自带题号与题型，
   * 再叠一遍场景标题只会挤占答题区。AI 对话阶段仍需页头承载「本次目标」触发器。
   */
  showHeader?: boolean
}) {
  const v10 = variant === 'v10'
  return (
    // 与自主练习页共用同一个高度口径：视口减掉底部导航带（含安全区）。
    // 写死 80px 在刘海机型上会少让一个安全区，页面底部被导航压住。
    <div className={`h-[calc(100dvh-var(--bottom-reserve))] flex flex-col bg-[#F2F4F8]`}>
      <div className="max-w-[430px] mx-auto w-full flex-1 min-h-0 flex flex-col">
        {!v10 && <StageProgressBar currentStage={currentStage} />}
        {isLoading && <LoadingSkeleton />}
        {!isLoading && error && <ErrorView message={error} onRetry={onRetry} />}
        {!isLoading && !error && data && (
          <>
            {!v10 && showHeader && (
              <SubSceneHeader
                name={data.subScene.name}
                currentIndex={data.currentIndex}
                totalSubScenes={data.totalSubScenes}
              />
            )}
            <div className="flex-1 min-h-0 flex flex-col">
              {children}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export function parseRetryIds(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw) return []
  return Array.from(new Set(raw.split(',').map((id) => id.trim()).filter(Boolean)))
}
