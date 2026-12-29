/**
 * 路由切换骨架与视觉契约：
 * 1. 全站只有一个根 loading.tsx（pathname 驱动），不再叠路由级 loading；
 * 2. glow / 沉浸态 / 骨架形态同源派生自 L0 @/lib/route/visual，切换那一帧不跳；
 * 3. 根 error.tsx 接住上抛的读失败，给用户可重试入口，不把故障翻译成「不存在」。
 */
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveRouteLoading } from '@/app/[locale]/loading'
import { resolveRouteVisual } from '@/lib/route/visual'

// The loading boundary now consumes the locale-aware navigation wrapper. Unit tests
// render without a Next request context, so provide only the pathname it reads.
vi.mock('@/i18n/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  Link: () => null,
}))

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('resolveRouteVisual: 路由 → 视觉契约单一真源', () => {
  it('顶层页与索引链路的 glow 与真实页一一对应', () => {
    expect(resolveRouteVisual('/')).toMatchObject({ glow: 'g1', immersive: false })
    expect(resolveRouteVisual('/scene')).toMatchObject({ glow: 'g2', immersive: false })
    expect(resolveRouteVisual('/phrase-library')).toMatchObject({ glow: 'g2', immersive: false })
    expect(resolveRouteVisual('/vocab-book')).toMatchObject({ glow: 'g3', immersive: false })
    expect(resolveRouteVisual('/profile')).toMatchObject({ glow: 'g4', immersive: false })
    expect(resolveRouteVisual('/topic/travel.airport')).toMatchObject({ glow: 'g4', immersive: false })
    expect(resolveRouteVisual('/phrase-detail')).toMatchObject({ glow: 'g1', immersive: false })
  })

  it('四类沉浸学习路由的 glow 与高度口径同源，不再回退 g1', () => {
    expect(resolveRouteVisual('/scene/s-coffee/overview')).toMatchObject({ glow: 'g1', immersive: true, skeletonPreset: 'overview' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/demo')).toMatchObject({ glow: 'g2', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/learn')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/train')).toMatchObject({ glow: 'g1', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/dialogue')).toMatchObject({ glow: 'g2', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice/role-selection')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice/chat')).toMatchObject({ glow: 'g4', immersive: true, skeletonPreset: 'immersive' })
  })

  it('resolveRouteLoading 只做 L0 契约到骨架 props 的薄适配', () => {
    expect(resolveRouteLoading('/topic/t-daily')).toEqual({
      preset: 'topic', glow: 'g4', label: '主题详情加载中',
    })
    expect(resolveRouteLoading('/scene/s-coffee/overview')).toEqual({
      preset: 'overview', glow: 'g1', label: '场景大纲加载中',
    })
    expect(resolveRouteLoading('/scene/s-coffee/sub/sub-1/learn')).toEqual({
      preset: 'immersive', glow: 'g3', label: '页面加载中',
    })
    expect(resolveRouteLoading('/profile')).toEqual({
      preset: 'generic', glow: 'g4', label: '页面加载中',
    })
  })
})

describe('路由加载边界的物理约束', () => {
  it('只有根 loading.tsx，没有路由级 loading.tsx（避免双骨架闪烁）', () => {
    const root = read('src/app/[locale]/loading.tsx')
    expect(root).toContain("'use client'")
    expect(root).toContain('usePathname()')
    expect(root).toContain('resolveRouteLoading')

    expect(existsSync(path.join(process.cwd(), 'src/app/topic/[topicId]/loading.tsx'))).toBe(false)
    expect(existsSync(path.join(process.cwd(), 'src/app/[locale]/scene/[sceneId]/overview/loading.tsx'))).toBe(false)
    expect(existsSync(path.join(process.cwd(), 'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/demo/loading.tsx'))).toBe(false)
  })

  it('页面、外壳、骨架都不再自带路由 → glow 的第二份映射', () => {
    expect(read('src/app/[locale]/loading.tsx')).toContain('resolveRouteVisual')
    expect(read('src/app/_shared/shell/AppShell.tsx')).toContain('resolveRouteVisual')
    expect(read('src/components/ui/PageShell.tsx')).toContain('resolveRouteVisual')
    expect(read('src/components/ui/RouteLoading.tsx')).not.toMatch(/page-glow--g\d/)
    expect(read('src/components/ui/RouteLoading.tsx')).not.toMatch(/glow="g\d"/)
    for (const file of [
      'src/app/[locale]/page.tsx',
      'src/app/[locale]/scene/page.tsx',
      'src/app/[locale]/profile/page.tsx',
      'src/app/[locale]/vocab-book/VocabBookClient.tsx',
      'src/app/[locale]/scene/[sceneId]/overview/SceneOverviewClient.tsx',
      'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/demo/DialogueClient.tsx',
      'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell.tsx',
    ]) {
      expect(read(file)).not.toMatch(/glow="g\d"/)
    }
  })

  it('RouteLoading 是纯呈现件，不触碰网络 / 播放 / 滚动 / 动画延迟', () => {
    const source = read('src/components/ui/RouteLoading.tsx')
    expect(source).toContain('role="status"')
    expect(source).toContain('animate-pulse')
    expect(source).not.toMatch(/fetch\(/)
    expect(source).not.toContain('new Audio(')
    expect(source).not.toContain('scrollIntoView')
    expect(source).not.toMatch(/motion\./)
  })

  it('immersive 骨架不套 PageShell，满屏高度与真实沉浸页同口径且 glow 由 prop 决定', () => {
    const source = read('src/components/ui/RouteLoading.tsx')
    expect(source).toContain('h-[calc(100dvh-var(--bottom-reserve))]')
    expect(source).toContain('page-glow page-glow--${glow}')
    // 沉浸页骨架分支在 PageShell 分支之前 return
    expect(source.indexOf("if (preset === 'immersive')")).toBeLessThan(
      source.indexOf('<PageShell glow={glow}>'),
    )
  })

  it('根 error.tsx 给出可重试的失败态，只记录 digest', () => {
    const source = read('src/app/[locale]/error.tsx')
    expect(source).toContain("'use client'")
    expect(source).toContain('reset: () => void')
    expect(source).toContain('<EmptyState')
    expect(source).toContain('onClick={reset}')
    expect(source).not.toContain('notFound(')
    expect(source).toContain("console.error('[route-error]', error?.digest)")
  })
})
