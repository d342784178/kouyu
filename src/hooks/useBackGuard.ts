'use client'

/**
 * 学习阶段的后退守卫（L1）。
 *
 * 产品约定（用户口径）：一级导航（阶段跳转）进浏览器历史；二级导航（句 / 题 /
 * 轮）不进历史。所以浏览器后退的默认含义是「离开本阶段」，而二级导航不在第一页
 * 时直接离开会丢掉当前进度——这时要把后退拦下来，问一句再走。
 *
 * 拦截原理不依赖任何私有路由 API：
 * 1. 进入本页时在**同一 URL** 上压一条哨兵条目，浏览器后退先落到下面那条本页条目；
 * 2. 此时 URL 还没变，popstate 处理器可以判断「二级导航是否还在第一页」：
 *    - 还在第一页 → 再退一条，真的离开（不打扰）；
 *    - 已推进过 → 弹确认框；取消就补回哨兵，确认才继续后退。
 * 3. 同一页内有多个视图（AI 对话 / 复盘）时，按 `active` 只让当前视图的守卫监听，
 *    避免隐藏视图抢事件；两个守卫共用同一条哨兵，切换视图时不需要重新压栈。
 *
 * Next.js 会修补 pushState 并把内部字段（`__NA` / 路由树）合并进我们传入的
 * state，所以哨兵 state 直接以当前 state 为底、只追加自己的命名空间键。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  hasBackGuard,
  readBackGuardMark,
  withBackGuard,
} from '@/lib/scene-learning/study-back-guard'

export interface BackGuardOptions {
  /** 当前阶段视图是否可见；页内多视图共用时只有活动视图装守卫。 */
  active: boolean
  /** 二级导航是否已离开第一页（句 / 题 / 轮 / 段）。 */
  armed: boolean
  /** 确认离开前的清理（停音频、停录音等）；不负责导航。 */
  onLeave?: () => void
  /**
   * 兜底路由：本页是标签页的第一条历史（没有可退的上一页）时，按返回 / 确认离开
   * 改为 `window.location.replace(fallback)`（学习流程传所属场景的子场景列表页
   * `/scene/[sceneId]/overview`）。用 replace 不新增历史条目，且 L1 不依赖 Next
   * router 上下文（单测可直接渲染阶段组件）；不传则保持原样（`history.back()` 无操作）。
   */
  fallback?: string
}

export interface BackGuard {
  open: boolean
  cancel: () => void
  confirm: () => void
}

export function useBackGuard({ active, armed, onLeave, fallback }: BackGuardOptions): BackGuard {
  const [open, setOpen] = useState(false)
  const armedRef = useRef(armed)
  armedRef.current = armed
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  const leavingRef = useRef(false)
  /** 哨兵下方的历史条目数（含本页条目；压哨兵后 `history.length - 1`）。为 1 说明后面没有上一页。 */
  const baseRef = useRef<number | null>(null)
  // 当前条目的 URL：放进 effect 依赖，同一实例内 query 变化时守卫会跟着新 URL 重挂哨兵。
  const at = typeof window === 'undefined' ? '' : window.location.pathname + window.location.search

  useEffect(() => {
    if (!active) {
      setOpen(false)
      leavingRef.current = false
      return
    }

    const current = window.history.state as Record<string, unknown> | null
    // 进页（或切回本视图）先压一条同 URL 哨兵；已有哨兵时不重复压，
    // 兼容 React StrictMode 的二次挂载与同页切换视图的另一个守卫。
    if (!hasBackGuard(current, at)) {
      // 先压哨兵再读 `length`：pushState 会截断前进栈，压栈前的 length 可能包含
      // 随后被丢弃的前进条目，不能用来判断本页后面还有没有上一页。
      window.history.pushState(withBackGuard(current, at), '')
      const base = window.history.length - 1
      baseRef.current = base
      window.history.replaceState(withBackGuard(window.history.state, at, base), '')
    } else {
      baseRef.current = readBackGuardMark(current)?.base ?? null
    }

    /**
     * 真正离开本页：有上一条历史就退一条；本页就是标签页第一条历史
     * （`base === 1`）时 `back()` 是无操作，改走兜底路由。
     */
    const leave = () => {
      const fallback = fallbackRef.current
      if (baseRef.current !== null && baseRef.current <= 1 && fallback) {
        window.location.replace(fallback)
        return
      }
      window.history.back()
    }

    const handler = () => {
      const now = window.location.pathname + window.location.search
      // URL 已经变了：这是真的离开本页，交给 Next.js 路由
      if (now !== at) return
      // 已确认离开、正在后退：不再拦截
      if (leavingRef.current) return
      if (armedRef.current) {
        setOpen(true)
        return
      }
      // 二级导航还在第一页：再退一条，完成用户本来就想做的离开
      leave()
    }

    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [active, at])

  const cancel = useCallback(() => {
    setOpen(false)
    const at = window.location.pathname + window.location.search
    const current = window.history.state as Record<string, unknown> | null
    if (!hasBackGuard(current, at)) {
      // 取消后补回哨兵：base 必须沿用本页条目的计数，不能用前进栈仍在而变大的 length。
      if (baseRef.current !== null) {
        window.history.pushState(withBackGuard(current, at, baseRef.current), '')
      } else {
        window.history.pushState(withBackGuard(current, at), '')
        const base = window.history.length - 1
        baseRef.current = base
        window.history.replaceState(withBackGuard(window.history.state, at, base), '')
      }
    }
  }, [])

  const confirm = useCallback(() => {
    setOpen(false)
    leavingRef.current = true
    try {
      onLeaveRef.current?.()
    } catch (error) {
      console.error('[back-guard] 离开前清理失败:', error)
    }
    // 此时停在哨兵下方的本页条目：有上一阶段就退一条；本页是第一条历史则走兜底路由。
    const fallback = fallbackRef.current
    if (baseRef.current !== null && baseRef.current <= 1 && fallback) {
      window.location.replace(fallback)
      return
    }
    window.history.back()
  }, [])

  return { open, cancel, confirm }
}
