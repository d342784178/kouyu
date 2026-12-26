/**
 * 路由切换骨架的契约：
 * 1. 全站只有一个根 loading.tsx（pathname 驱动），不再叠 3 个路由级 loading；
 * 2. 骨架与目标页 glow / 高度一致，切换那一帧不跳；
 * 3. 根 error.tsx 接住上抛的读失败，给用户可重试入口，不把故障翻译成「不存在」。
 */
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveRouteLoading } from '@/app/loading'

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('resolveRouteLoading: 路径 → 与真实页一致的骨架预设', () => {
  it('主题详情用 g4 / topic', () => {
    expect(resolveRouteLoading('/topic/t-daily')).toEqual({
      preset: 'topic',
      glow: 'g4',
      label: '主题详情加载中',
    })
  })

  it('场景大纲用 g1 / overview', () => {
    expect(resolveRouteLoading('/scene/s-coffee/overview')).toEqual({
      preset: 'overview',
      glow: 'g1',
      label: '场景大纲加载中',
    })
  })

  it('示范对话用 g2 / dialogue', () => {
    expect(resolveRouteLoading('/scene/s-coffee/sub/sub-1/demo')).toEqual({
      preset: 'dialogue',
      glow: 'g2',
      label: '示范对话加载中',
    })
  })

  it('顶层页面的 glow 对齐各自 PageShell', () => {
    expect(resolveRouteLoading('/')).toEqual({ preset: 'generic', glow: 'g1', label: '页面加载中' })
    expect(resolveRouteLoading('/scene').glow).toBe('g2')
    expect(resolveRouteLoading('/phrase-library').glow).toBe('g2')
    expect(resolveRouteLoading('/vocab-book').glow).toBe('g3')
    expect(resolveRouteLoading('/profile').glow).toBe('g4')
  })
})

describe('路由加载边界的物理约束', () => {
  it('只有根 loading.tsx，没有路由级 loading.tsx（避免双骨架闪烁）', () => {
    const root = read('src/app/loading.tsx')
    expect(root).toContain("'use client'")
    expect(root).toContain('usePathname()')
    expect(root).toContain('resolveRouteLoading')

    expect(existsSync(path.join(process.cwd(), 'src/app/topic/[topicId]/loading.tsx'))).toBe(false)
    expect(existsSync(path.join(process.cwd(), 'src/app/scene/[sceneId]/overview/loading.tsx'))).toBe(false)
    expect(existsSync(path.join(process.cwd(), 'src/app/scene/[sceneId]/sub/[subSceneId]/demo/loading.tsx'))).toBe(false)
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

  it('dialogue 骨架不套 PageShell，满屏高度与真实示范页同口径', () => {
    const source = read('src/components/ui/RouteLoading.tsx')
    expect(source).toContain('h-[calc(100dvh-var(--bottom-reserve))]')
    expect(source).toContain('page-glow page-glow--g2')
    // 沉浸页骨架分支在 PageShell 分支之前 return
    expect(source.indexOf("if (preset === 'dialogue')")).toBeLessThan(
      source.indexOf('<PageShell glow={glow}>'),
    )
  })

  it('根 error.tsx 给出可重试的失败态，不把异常伪装成 notFound', () => {
    const source = read('src/app/error.tsx')
    expect(source).toContain("'use client'")
    expect(source).toContain('reset: () => void')
    expect(source).toContain('<EmptyState')
    expect(source).toContain('onClick={reset}')
    expect(source).not.toContain('notFound(')
  })
})
