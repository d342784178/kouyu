'use client'

import { usePathname } from 'next/navigation'
import RouteLoading, { type RouteLoadingPreset } from '@/components/ui/RouteLoading'
import type { PageGlowVariant } from '@/components/ui/PageShell'

/**
 * 全站唯一的路由加载边界（root loading.tsx）。
 *
 * 为什么不放三个路由级 loading.tsx：root loading.tsx 会进入初始 seedData，生产环境
 * 点击 <Link> 预取命中时先显示根 fallback；再叠路由级 loading 会出现
 * 「通用骨架 → 专属骨架 → 内容」两段闪烁。这里由 pathname 一次性选出
 * 与目标页一致的 glow / 高度，和 AppShell 的沉浸态在同一次 commit 确定。
 *
 * 本文件只做「路径 → 骨架预设」的适配，骨架本身是 L2 纯呈现件 RouteLoading。
 */

export function resolveRouteLoading(pathname: string): {
  preset: RouteLoadingPreset
  glow: PageGlowVariant
  label: string
} {
  if (/^\/topic\/[^/]+(\/|$)/.test(pathname)) {
    return { preset: 'topic', glow: 'g4', label: '主题详情加载中' }
  }
  if (/^\/scene\/[^/]+\/overview(\/|$)/.test(pathname)) {
    return { preset: 'overview', glow: 'g1', label: '场景大纲加载中' }
  }
  if (/^\/scene\/[^/]+\/sub\/[^/]+\/demo(\/|$)/.test(pathname)) {
    return { preset: 'dialogue', glow: 'g2', label: '示范对话加载中' }
  }
  // 顶层页面的 glow 与目标页 PageShell 一一对应，避免切换完成那一帧色温跳变
  if (/^\/(scene|phrase-library)\/?$/.test(pathname)) {
    return { preset: 'generic', glow: 'g2', label: '页面加载中' }
  }
  if (/^\/vocab-book\/?$/.test(pathname)) {
    return { preset: 'generic', glow: 'g3', label: '页面加载中' }
  }
  if (/^\/profile\/?$/.test(pathname)) {
    return { preset: 'generic', glow: 'g4', label: '页面加载中' }
  }
  return { preset: 'generic', glow: 'g1', label: '页面加载中' }
}

export default function Loading() {
  const pathname = usePathname()
  return <RouteLoading {...resolveRouteLoading(pathname ?? '/')} />
}
