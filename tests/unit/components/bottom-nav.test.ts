/**
 * 底部导航盒高必须由 `--bottom-nav-h` 决定（唯一事实源）。
 *
 * 背景：导航曾靠内容撑高（border 1 + py-2 16 + link 60 = 77px），而 token 写的是 80px，
 * 于是「导航带」比导航本身高 3px。所有依赖 `--bottom-reserve` 的 fixed 底栏与页内容都会
 * 少让 3px，各页只能自己拿白底去盖那条缝。这里钉住的不是具体像素，而是那条因果：
 * 导航盒高只能来自 token，不能由内部内容反推。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), 'utf8')

describe('BottomNav 高度取自 --bottom-nav-h', () => {
  it('导航内容容器的高度表达式引用 token，而不是靠 padding/内容撑高', () => {
    const source = read('src/components/BottomNav.tsx')
    expect(source).toContain('h-[calc(var(--bottom-nav-h)-1px)]')
    // 减 1px 是为了让 nav 自己的 border-t 也算在 token 之内，所以 nav 上不能再有别的固定高度
    expect(source).not.toMatch(/<nav[^>]*h-\[/)
  })

  it('globals.css 里 --bottom-reserve 等于导航高度 + 14px 悬浮缝 + 安全区', () => {
    const css = read('src/styles/globals.css')
    // v1.86：导航带从 5rem(80px) 收到 3.875rem(62px)——真机 360×645 上 80px 的导航吃掉
    // 12% 的屏高，而图标+文字只需 45px。这一档只放得下「图标 + 一行 10.5px 文字 + 活动点」，
    // 再往上加内容就必须同时改这里和 docs/05-components，不允许内容反推高度。
    expect(css).toMatch(/--bottom-nav-h:\s*3\.875rem;/)
    // 紧凑档的上界：超过 4.5rem 就又回到「导航吃掉一成屏高」的老问题
    const rem = Number(/--bottom-nav-h:\s*([\d.]+)rem;/.exec(css)?.[1])
    expect(rem).toBeLessThanOrEqual(4.5)
    // v1.112：胶囊离底 14px（.nav-float），让位必须把这段算进去，否则滚动内容从缝里露出
    expect(css).toMatch(
      /--bottom-reserve:\s*calc\(var\(--bottom-nav-h\) \+ var\(--float-gap\) \+ 8px \+ var\(--bottom-nav-safe\)\);/,
    )
  })

  it('没有页面再去改导航的视觉（不合并面板、不盖白底板）', () => {
    const learn = read(
      'src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/LearningStage.tsx',
    )
    // v1.82 试过「底栏白底 + data-merged-dock + :has 让导航投影让位」，v1.84 撤销：
    // 底栏保持页面底色，导航自带白底 + border-t + 上投影，两块各自分层。
    expect(learn).not.toContain('data-merged-dock')
    expect(learn).not.toContain('data-merged-dock-underlay')
    const css = read('src/styles/globals.css')
    expect(css).not.toContain(':has([data-merged-dock]) .bottom-nav-shadow')
  })

  it('悬浮胶囊背景透明、渐隐带轻薄（不能把玻璃洗成实底白条）', () => {
    const css = read('src/styles/globals.css')
    const dock = css.slice(css.indexOf('  .dock {'), css.indexOf('  .reader-dock {'))
    expect(dock).toMatch(/background:\s*transparent;/)
    expect(dock).toContain('backdrop-filter: blur(16px)')
    const fade = css.slice(css.indexOf('  .bottom-fade {'), css.indexOf('  /* ---- 刻度'))
    // 底部渐隐只允许在悬浮缝里轻收文字，最大 alpha 不得超过 0.2
    // （0.42 曾在浅色晨光上洗出一条实底白横带，看起来像不悬浮的贴底栏）
    for (const alpha of fade.matchAll(/rgb\(250 248 245 \/ ([\d.]+)\)/g)) {
      expect(Number(alpha[1])).toBeLessThanOrEqual(0.2)
    }
  })

  it('底部导航有纸卡阴影与整枚 tab 按压反馈，不新增投影档位', () => {
    const css = read('src/styles/globals.css')
    expect(css).toMatch(/\.nav-float \.dock\s*\{\s*box-shadow:\s*var\(--shadow-paper\), var\(--shadow-dock\);/)
    expect(css).toMatch(/\.nav-tab:active\s*\{\s*scale:\s*0\.96;/)
    expect(css).toContain(".nav-tab[data-active='true']:active")
    const nav = read('src/components/BottomNav.tsx')
    expect(nav).toContain('nav-tab')
    expect(nav).toContain("data-active={active ? 'true' : 'false'}")
    expect(nav).not.toContain('whileTap')
  })

  it('精学页底栏绝对定位浮在滚动区上，滚动内容可从胶囊后穿过且末尾可滚出', () => {
    const learn = read(
      'src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/LearningStage.tsx',
    )
    expect(learn).toContain('className="relative flex min-h-0 flex-1 flex-col" data-learn-stage')
    expect(learn).toMatch(
      /<footer\s+className="absolute inset-x-0 bottom-0 z-\[5\] flex items-center px-4 pb-\[calc\(var\(--float-gap\)\+var\(--bottom-nav-safe\)\)\] pt-2"/,
    )
    expect(learn).not.toContain('flex flex-none items-center px-4 pb-[14px] pt-2')
    // 滚动容器补底部 padding，最后一行可以滚到胶囊上方，不被永久遮挡
    expect(learn).toContain('overflow-y-auto overflow-x-hidden pb-[88px]')
  })
})
