'use client'

import { useEffect, useRef } from 'react'

/**
 * PC 端把横向列表上的纵向滚轮转成横向滚动（L1，副作用唯一归属）。
 *
 * 为什么做成 Hook 而不是页面内联 listener：滚轮监听必须是 `{ passive: false }`
 * 才能 preventDefault，且需要随挂载/卸载清理；这类副作用按 P-06 只能由 Hook 拥有。
 *
 * 三条不变量：
 * 1. 只作用于带 `data-hscroll` 的后代轨道（多条横滑列表用一个委托 listener）。
 * 2. 到达滚动边界时**不** preventDefault，把滚轮交还给页面纵向滚动；
 *    否则用户在列表末尾会被困住，整页滚不动。
 * 3. 不拦截 ctrlKey（捏合缩放）、横向触控板手势（|deltaX| > |deltaY|）和不可滚轨道。
 */
export function useWheelHorizontalScroll<T extends HTMLElement = HTMLDivElement>() {
  const containerRef = useRef<T | null>(null)

  useEffect(() => {
    const root = containerRef.current
    if (!root) return

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      const target = event.target
      if (!(target instanceof Element)) return
      const track = target.closest<HTMLElement>('[data-hscroll]')
      if (!track || !root.contains(track)) return

      const max = track.scrollWidth - track.clientWidth
      if (max <= 1) return
      const delta = event.deltaY
      // 到边界且继续朝外滚：放行给页面纵向滚动
      if (delta > 0 && track.scrollLeft >= max - 1) return
      if (delta < 0 && track.scrollLeft <= 1) return

      event.preventDefault()
      track.scrollLeft += delta
    }

    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [])

  return containerRef
}
