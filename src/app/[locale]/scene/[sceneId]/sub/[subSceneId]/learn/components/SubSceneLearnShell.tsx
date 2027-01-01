'use client'

import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Haze } from '@/components/ui/Haze'
import type { HazeVariant } from '@/components/ui/Haze'
import { usePathname } from '@/i18n/navigation'
import { resolveRouteVisual, type PageGlowVariant } from '@/lib/route/visual'
import type { SubSceneDetailResponse } from '@/types'

/** 页内加载骨架：与真实学习流程同为 TopBar + 纸面卡，避免加载完成时页头突然出现、卡片从直角跳圆角 */
function LoadingSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex min-h-0 flex-1 flex-col">
      <div className="relative z-[2] grid grid-cols-[44px_1fr_44px] items-center gap-2 px-4 pb-0.5 pt-2.5">
        <div className="h-11 w-11 animate-pulse rounded-full bg-chip" />
        <div className="flex animate-pulse flex-col items-center gap-1">
          <div className="h-2.5 w-20 rounded-full bg-chip" />
          <div className="h-[17px] w-32 rounded-full bg-chip" />
        </div>
        <div />
      </div>
      <div className="flex-1 space-y-4 px-4 pt-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="paper animate-pulse px-4 py-5">
            <div className="h-3 w-1/3 rounded-full bg-chip" />
            <div className="mt-3 h-3.5 w-11/12 rounded-full bg-chip" />
            <div className="mt-2 h-3.5 w-4/5 rounded-full bg-chip" />
          </div>
        ))}
      </div>
    </div>
  )
}

function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useTranslations('learn.shell')
  return (
    <div className="flex-1 px-5 py-10">
      <EmptyState
        icon={<Icon name="alert" size={20} />}
        title={t('title')}
        desc={message}
        action={<InkPill size="sm" onClick={onRetry}>{t('retry')}</InkPill>}
      />
    </div>
  )
}

/**
 * 子场景详情读取（retry 通道）。
 *
 * 带请求代际守卫（P-21 / ARCH-035）：subSceneId 变化或组件卸载时，
 * 旧请求的晚到响应不得覆盖当前子场景；initialData 由 Server Component 注入时
 * 跳过首帧请求，只在显式重试时走 HTTP。
 */
export function useSubSceneDetail(subSceneId: string, initialData?: SubSceneDetailResponse | null) {
  const t = useTranslations('learn.shell')
  const locale = useLocale()
  const [data, setData] = useState<SubSceneDetailResponse | null>(initialData ?? null)
  const [isLoading, setIsLoading] = useState(!initialData)
  const [errorKey, setErrorKey] = useState<'http' | 'network' | null>(null)
  const requestIdRef = useRef(0)
  const skipInitialFetchRef = useRef(Boolean(initialData))

  const fetchData = useCallback(async () => {
    const requestId = ++requestIdRef.current
    try {
      setIsLoading(true)
      setErrorKey(null)
      const res = await fetch('/api/sub-scenes/' + subSceneId + '?locale=' + encodeURIComponent(locale))
      if (requestId !== requestIdRef.current) return
      if (!res.ok) { setErrorKey('http'); return }
      const json: SubSceneDetailResponse = await res.json()
      if (requestId !== requestIdRef.current) return
      setData(json)
    } catch {
      if (requestId !== requestIdRef.current) return
      setErrorKey('network')
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false)
    }
  }, [subSceneId, locale])

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false
      return
    }
    fetchData()
    return () => { requestIdRef.current += 1 }
  }, [fetchData])

  return { data, isLoading, error: errorKey ? t(`errors.${errorKey}`) : null, retry: fetchData }
}

export default function SubSceneLearnShell({
  data, isLoading, error, onRetry, glow, haze, children,
}: {
  data: SubSceneDetailResponse | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  /** 晨光变体：缺省按当前路由从 @/lib/route/visual 派生（四阶段色温随阶段变化） */
  glow?: PageGlowVariant
  haze?: HazeVariant
  children: ReactNode
}) {
  const resolvedGlow = glow ?? resolveRouteVisual(usePathname() ?? '/').glow
  const tCommon = useTranslations('common')
  return (
    // 与自主练习页共用同一个高度口径：视口减掉底部导航带（含安全区）。
    // 写死 80px 在刘海机型上会少让一个安全区，页面底部被导航压住。
    <div className="relative h-[calc(100dvh-var(--bottom-reserve))] flex flex-col overflow-hidden bg-[var(--canvas)]">
      {/*
        晨光的层叠写法：光层 z-0、内容 z-1，都不用负 z-index。
        为什么不用 `isolate` + `z-index:-1`（PageShell 早期写法）：负 z-index 只在
        **最近的层叠上下文**里生效，而这个容器不创建上下文时，光层会被父级那张
        `bg-[var(--canvas)]` 不透明背景盖死——实测计算样式有渐变色、像素却全是画布色。
        给容器加 `isolate` 能修好光层，却会把页面里的 `position: fixed`
        （跟读面板、语法浮层）关进局部层叠上下文。z-0/z-1 两档都不越界，两个问题一起解决。
      */}
      <div aria-hidden className={`pointer-events-none absolute inset-0 z-0 page-glow page-glow--${resolvedGlow}`} />
      {haze && <Haze variant={haze} />}
      <div className="relative z-[1] max-w-[430px] mx-auto w-full flex-1 min-h-0 flex flex-col">
        {isLoading && <LoadingSkeleton label={tCommon('loading')} />}
        {!isLoading && error && <ErrorView message={error} onRetry={onRetry} />}
        {!isLoading && !error && data && children}
      </div>
    </div>
  )
}

export function parseRetryIds(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw) return []
  return Array.from(new Set(raw.split(',').map((id) => id.trim()).filter(Boolean)))
}
