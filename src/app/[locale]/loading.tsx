'use client'

import { usePathname } from '@/i18n/navigation'
import { useTranslations } from 'next-intl'
import RouteLoading from '@/components/ui/RouteLoading'
import { resolveRouteVisual, type PageGlowVariant, type RouteLoadingPreset } from '@/lib/route/visual'

/**
 * 全站唯一的路由加载边界（root loading.tsx）。
 *
 * 为什么不放三个路由级 loading.tsx：root loading.tsx 会进入初始 seedData，生产环境
 * 点击 <Link> 预取命中时先显示根 fallback；再叠路由级 loading 会出现
 * 「通用骨架 → 专属骨架 → 内容」两段闪烁。这里 glow / 形态 / 高度全部由
 * L0 路由视觉契约（@/lib/route/visual）派生，与 AppShell 沉浸态、目标页晨光
 * 在同一次 commit 确定，不再维护第二份映射。
 *
 * 本文件只做「pathname → 骨架预设」的适配，骨架本身是 L2 纯呈现件 RouteLoading。
 */

export function resolveRouteLoading(pathname: string): {
  preset: RouteLoadingPreset
  glow: PageGlowVariant
  label: string
} {
  const visual = resolveRouteVisual(pathname)
  return { preset: visual.skeletonPreset, glow: visual.glow, label: visual.skeletonLabel }
}

export default function Loading() {
  const pathname = usePathname()
  const t = useTranslations('common')
  return <RouteLoading {...resolveRouteLoading(pathname ?? '/')} label={t('loading')} />
}
