'use client'

import { usePathname } from '@/i18n/navigation'
import type { ReactNode } from 'react'
import { resolveRouteVisual, type PageGlowVariant } from '@/lib/route/visual'
import { Haze, type HazeVariant } from './Haze'

/**
 * 页面外壳：画布色 + 一层晨光 + 430px 内容列 + 底部让位。
 *
 * 为什么收成一个组件：改造前每个页面都写着 `min-h-screen bg-[#F2F4F8]` +
 * `max-w-[430px] mx-auto px-4`，三处细节各自漂移（有的带 max-w、有的自己写 pb-20）。
 * 晨光只有四套变体，用变体号表达，不允许页面自己写渐变——
 * 同一款产品里出现两种色温，看起来就像两个产品。
 *
 * glow 默认从 L0 路由视觉契约（@/lib/route/visual）派生，页面不再各写一份
 * 「路由 → glow」映射；仅在需要同一路由内临时覆写时才传 glow。
 */

export interface PageShellProps {
  /** 晨光变体：缺省按当前路由从 @/lib/route/visual 派生 */
  glow?: PageGlowVariant
  children: ReactNode
  /** 雾团变体：首页用 home（只铺上游 600px），二级页 hero 用 hero，读屏用 reader。不传则不铺 */
  haze?: HazeVariant
  /** 关闭 max-width 与自动居中（极少数需要整宽铺开的场景） */
  bare?: boolean
  /** PC 宽内容列（管理后台等桌面宽表场景），与默认 430px 移动列同属一套宽度变体 */
  wide?: boolean
  className?: string
}

export default function PageShell({ glow, haze, children, bare, wide, className }: PageShellProps) {
  const resolvedGlow = glow ?? resolveRouteVisual(usePathname() ?? '/').glow
  return (
    /**
     * 根节点**不能**加 `isolate`：那会把页面里的 `position: fixed` 贴底动作区
     * （ActionDock，z-45）关进一个 z-index:auto 的层叠上下文里，于是永远输给
     * `<nav>` 的 z-50，墨胶囊被导航的渐隐层洗成灰色。
     * 光晕自己需要一个隔离环境（它用 z-index:-1 藏到内容之后），所以单独包一层。
     */
    <div className="relative min-h-screen bg-canvas">
      {/* 光层 z-0、内容 z-1：不用负 z-index —— 负值只在最近的层叠上下文里生效，
          而本容器不能加 `isolate`（会困住页面里的 fixed 贴底动作区），于是负 z-index
          的光层会被这张 `bg-canvas` 不透明背景盖死（实测：计算样式有渐变、像素全是画布色）。
          两档正 z-index 既不依赖层叠上下文，也不影响 fixed 元素的根层叠顺序。 */}
      {/* 光层用 fixed 而不是 absolute：原型的每一屏都是一个 844px 的 `.screen`，
          光晕 `inset:0` 挂在**视口**上，滚动时洗色不动。写成 absolute 会把光晕拉到
          整篇文档的高度，radial 层被纵向抻长——同一套渐变，长页面（大纲 / 短语详情）
          读出来就是另一种色温，这正是「整页背景渐变和原型不一样」的来源。 */}
      <div aria-hidden className={`pointer-events-none fixed inset-0 z-0 page-glow page-glow--${resolvedGlow}`} />
      {haze && <Haze variant={haze} />}
      {bare ? (
        children
      ) : (
        /**
         * 底部让位由 AppShell 的 main 承担（pb = --bottom-reserve）；这里再加一份
         * 会变成 124px 的空白尾巴——页面滚到底会看到一大块什么都没有。
         */
        <div
          className={
            'relative z-[1] mx-auto w-full ' +
            (wide ? 'max-w-[1200px] px-8 py-8' : 'max-w-[430px]') +
            (className ? ' ' + className : '')
          }
        >
          {children}
        </div>
      )}
    </div>
  )
}
