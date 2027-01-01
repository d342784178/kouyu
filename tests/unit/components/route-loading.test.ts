/**
 * 路由切换骨架与视觉契约：
 * 1. 全站只有一个根 loading.tsx（pathname 驱动），不再叠路由级 loading；
 * 2. glow / 沉浸态 / 骨架形态同源派生自 L0 @/lib/route/visual，切换那一帧不跳；
 * 3. 骨架几何按目标页真实版式对齐（页头形态、容器、圆角、底栏 dock）；
 * 4. 根 error.tsx 接住上抛的读失败，给用户可重试入口，不把故障翻译成「不存在」。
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
    expect(resolveRouteVisual('/')).toMatchObject({ glow: 'g1', immersive: false, skeletonPreset: 'index' })
    expect(resolveRouteVisual('/scene')).toMatchObject({ glow: 'g2', immersive: false, skeletonPreset: 'scene-list' })
    expect(resolveRouteVisual('/phrase-library')).toMatchObject({ glow: 'g2', immersive: false, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/phrase-detail')).toMatchObject({ glow: 'g1', immersive: false, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/vocab-book')).toMatchObject({ glow: 'g3', immersive: false, skeletonPreset: 'index' })
    expect(resolveRouteVisual('/profile')).toMatchObject({ glow: 'g4', immersive: false, skeletonPreset: 'index' })
    expect(resolveRouteVisual('/topic/travel.airport')).toMatchObject({ glow: 'g4', immersive: false, skeletonPreset: 'topic' })
  })

  it('四类沉浸学习路由的 glow 与高度口径同源，骨架形态按真实页分流', () => {
    expect(resolveRouteVisual('/scene/s-coffee/overview')).toMatchObject({ glow: 'g1', immersive: true, skeletonPreset: 'overview' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/demo')).toMatchObject({ glow: 'g2', immersive: true, skeletonPreset: 'immersive' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/learn')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/train')).toMatchObject({ glow: 'g1', immersive: true, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/scene/s-coffee/sub/sub-1/dialogue')).toMatchObject({ glow: 'g2', immersive: true, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice/role-selection')).toMatchObject({ glow: 'g3', immersive: true, skeletonPreset: 'topbar' })
    expect(resolveRouteVisual('/scene/s-coffee/open-practice/chat')).toMatchObject({ glow: 'g4', immersive: true, skeletonPreset: 'topbar' })
  })

  it('resolveRouteLoading 只做 L0 契约到骨架 props 的薄适配', () => {
    expect(resolveRouteLoading('/topic/t-daily')).toEqual({
      preset: 'topic', glow: 'g4', label: '主题详情加载中',
    })
    expect(resolveRouteLoading('/scene/s-coffee/overview')).toEqual({
      preset: 'overview', glow: 'g1', label: '场景大纲加载中',
    })
    expect(resolveRouteLoading('/scene/s-coffee/sub/sub-1/demo')).toEqual({
      preset: 'immersive', glow: 'g2', label: '页面加载中',
    })
    expect(resolveRouteLoading('/scene/s-coffee/sub/sub-1/learn')).toEqual({
      preset: 'topbar', glow: 'g3', label: '页面加载中',
    })
    expect(resolveRouteLoading('/profile')).toEqual({
      preset: 'index', glow: 'g4', label: '页面加载中',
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

  it('骨架几何与目标页同源：TopBar/PageHead、连续 PaperList、.dock 与气泡收角', () => {
    const source = read('src/components/ui/RouteLoading.tsx')
    // 页头：TopBar 44px 圆钮与 PageHead 左对齐大标题，两种形态分流
    expect(source).toContain('grid grid-cols-[44px_1fr_44px] items-center gap-2 px-4 pb-0.5 pt-2.5')
    expect(source).toContain('h-11 w-11')
    expect(source).toContain('relative px-5 pt-3.5')
    expect(source).toContain("preset === 'index' || preset === 'scene-list' ? <PageHeadBones /> : <TopBarBones />")
    // 列表：一整张 paper rows + 发丝线，不是多张独立卡
    expect(source).toContain('paper rows overflow-hidden')
    expect(source).toContain('grid-cols-[22px_1fr_12px] items-start gap-[11px] px-3.5 py-[13px]')
    expect(source).toContain('grid-cols-[24px_1fr_12px] items-start gap-[9px] px-3.5 py-3')
    // scene-list：分类标题 + 横向 248×158 主题封面轨（与 /scene 的 TopicCard 同源）
    expect(source).toContain('mb-2 mt-3 flex items-baseline justify-between gap-3 px-5 pb-2.5')
    expect(source).toContain('h-[158px] w-[248px] shrink-0 overflow-hidden rounded-[18px] bg-cover-holder')
    expect(source).toContain('inset-x-[13px] bottom-[35px] right-[46px]')
    expect(source).toContain('bottom-[11px] left-[13px] h-[18px] w-16')
    // 两个专属预设：topic 240px 封面 + SectionHead；overview 24px 纸面 + 小封面 + 单 CTA
    expect(source).toContain('h-[240px] overflow-hidden rounded-[24px] bg-chip shadow-paper')
    expect(source).toContain('rounded-paper-lg px-[15px] py-[15px] shadow-paper')
    expect(source).toContain('h-[118px] w-[84px] rounded-[10px]')
    expect(source).toContain('mt-2.5 h-[42px] w-44 rounded-[999px]')
    // 沉浸页：真实气泡 7px 收角 + .dock.reader-dock 62px 胶囊 + 50px 墨主按钮
    expect(source).toContain('rounded-[18px] rounded-bl-[7px]')
    expect(source).toContain('rounded-[18px] rounded-br-[7px]')
    expect(source).toContain('dock reader-dock')
    expect(source).toContain('pb-[calc(var(--float-gap)+var(--bottom-nav-safe))]')
    expect(source).toContain('h-[50px] flex-1')
    expect(source).toContain('tone="ink"')
    // 不再画不存在的 40×40 图标块或 48px 裸灰胶囊
    expect(source).not.toContain('h-10 w-10 shrink-0')
    expect(source).not.toContain('h-12 w-full')
  })

  it('页内骨架不使用未定义的 rounded-card，且与真实页头/纸卡同口径', () => {
    const shell = read('src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell.tsx')
    expect(shell).not.toContain('rounded-card')
    expect(shell).toContain('grid grid-cols-[44px_1fr_44px]')
    expect(shell).toContain('paper animate-pulse')

    const scene = read('src/app/[locale]/scene/page.tsx')
    expect(scene).toContain('px-5 pb-2.5')
    expect(scene).toContain('bg-cover-holder')
    expect(scene).toContain('inset-x-[13px] bottom-[35px] right-[46px]')
    expect(scene).toContain('bottom-[11px] left-[13px] h-[18px] w-16')

    const review = read('src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/ReviewStage.tsx')
    expect(review).toContain('divide-y divide-hairline')
    expect(review).not.toContain('h-16 animate-pulse rounded-[20px]')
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
