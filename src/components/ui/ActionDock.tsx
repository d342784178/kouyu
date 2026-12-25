import type { ReactNode } from 'react'

/**
 * 页面底部动作区：渐隐遮罩 + 安全区 + 贴在全局导航之上。
 *
 * 为什么必须有这个组件：`position: fixed` 的元素不参与 main 的 padding 让位，
 * 自己写 `bottom-0` 就会被不透明的导航压住，按钮点不到（历史上 review / test
 * 两页都踩过）。这里统一读 --bottom-reserve：学习流程内导航整条不渲染时，
 * AppShell 把该变量改成 0px，动作区自动落到底部，页面不用知道导航在不在。
 *
 * 层叠顺序是硬约定（改任一处都要同时改其它三处）：
 *   滚动内容 < .nav-fade 渐隐带（AppShell，z-40）< 本动作区（z-45）< 底部导航（z-50）。
 * 动作区必须压在渐隐带之上，否则墨胶囊会被洗成灰色；又不能高过导航，否则会盖住
 * 导航的可点区域。还有一条前提：**本组件的任何祖先都不能加 `isolate`**——那会把
 * fixed 子元素关进 z-index:auto 的层叠上下文，z-[45] 就再也不生效（PageShell 曾如此）。
 */

export interface ActionDockProps {
  children: ReactNode
  className?: string
}

export default function ActionDock({ children, className }: ActionDockProps) {
  return (
    <div className="bottom-above-nav pointer-events-none fixed inset-x-0 z-[45] mx-auto w-full max-w-[430px]">
      <div
        aria-hidden
        className="bottom-fade absolute inset-x-0 bottom-0 -z-10"
      />
      <div className="px-4">
        {/* 与 BottomNav / 示范 / 精学 / 输入底栏同一枚悬浮玻璃胶囊 */}
        <div className={['dock reader-dock pointer-events-auto', className].filter(Boolean).join(' ')}>
          {children}
        </div>
      </div>
    </div>
  )
}
