'use client'

import { usePathname } from 'next/navigation'
import { useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import BottomNav from '@/components/BottomNav'

/**
 * 全站外壳：把「导航在不在」这件事集中到一处判断。
 *
 * 第一性原理：底部导航带是一条全局空间契约（见 globals.css 的
 * --bottom-nav-h / --bottom-reserve）。契约有两半——
 *   1) 让位：main 的 padding-bottom = --bottom-reserve；
 *   2) 占用：导航自己 fixed 贴底，高度正好是同一个变量。
 * 这两半必须同时存在或同时不存在。之前导航在 layout 里无条件挂载，
 * 学习流程（场景大纲 → 示范 → 精学 → 练习 → 对话 → 开放对话）也压着一条
 * 无用的 tab 栏：既吃 62px 屏高，又让「继续 / 提交」这类页面底栏无处安放。
 *
 * 所以由外壳同时决定两半：进入学习流程时整条导航不渲染，并在根上把
 * --bottom-reserve 覆写为 0px——main 的内边距与页面底栏的偏移读的是同一个
 * 变量，一起归零，不会出现「导航没了、底栏还悬在半空」。
 *
 * 判定依据是路由，而不是页面自己传 showNav：展示型细节不该由十几个页面
 * 各自决定（协议在 docs/05-components 里明确禁止给 BottomNav 加视觉 prop）。
 * 主题详情 /topic/**、短语库 /phrase-library、短语详情 /phrase-detail 属于
 * 索引链路，导航保留——它们需要「我在哪」的定位感。
 */

/** 学习流程：导航整条隐藏的路由 */
const IMMERSIVE_ROUTES: RegExp[] = [
  // 场景大纲：学习流程的入口，页内自己给出「开始 / 继续」
  /^\/scene\/[^/]+\/overview(\/|$)/,
  // 环节正文：示范 / 精学 / 练习 / 对话 / 复盘
  /^\/scene\/[^/]+\/sub\/[^/]+(\/|$)/,
  // 开放对话：角色选择 / 通话，一直是沉浸式
  /^\/scene\/[^/]+\/open-practice(\/|$)/,
]

export function isImmersiveRoute(pathname: string): boolean {
  return IMMERSIVE_ROUTES.some((pattern) => pattern.test(pathname))
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const immersive = isImmersiveRoute(pathname ?? '/')

  // useLayoutEffect 而不是 useEffect：路由切换后要先改变量再让浏览器绘制，
  // 否则会看到内容「先按有导航的高度排版、再跳一下」。
  useLayoutEffect(() => {
    const root = document.documentElement
    if (immersive) root.setAttribute('data-chrome', 'immersive')
    else root.removeAttribute('data-chrome')
  }, [immersive])

  return (
    <>
      {/* 底部让位由 main 承担：in-flow 内容永远不进导航带 */}
      <main className="pb-[var(--bottom-reserve)]">{children}</main>
      {immersive ? null : (
        <>
          {/* 渐隐带：画在滚动内容之上（z-40）、页面贴底动作区之下（z-45）、导航之下（z-50）。
              它不能挂在 <nav> 里——那样会连动作区一起洗掉（见 ActionDock 注释）。 */}
          <div aria-hidden className="bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-40" />
          <BottomNav />
        </>
      )}
    </>
  )
}
