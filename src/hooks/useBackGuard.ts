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
 * 3. 阶段切换（`active` 变化）时只挂载当前视图的守卫，避免隐藏视图抢事件。
 *
 * Next.js 会修补 pushState 并把内部字段（`__NA` / 路由树）合并进我们传入的
 * state，所以哨兵 state 直接以当前 state 为底、只追加自己的命名空间键。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { hasBackGuard, withBackGuard } from '@/lib/scene-learning/study-history'

export interface BackGuardOptions {
  /** 当前阶段视图是否可见；页内多视图共用时只有活动视图装守卫。 */
  active: boolean
  /** 二级导航是否已离开第一页（句 / 题 / 轮 / 段）。 */
  armed: boolean
  /** 确认离开前的清理（停音频、停录音等）；不负责导航。 */
  onLeave?: () => void
}

export interface BackGuard {
  open: boolean
  cancel: () => void
  confirm: () => void
}

export function useBackGuard({ active, armed, onLeave }: BackGuardOptions): BackGuard {
  const [open, setOpen] = useState(false)
  const armedRef = useRef(armed)
  armedRef.current = armed
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const leavingRef = useRef(false)

  useEffect(() => {
    if (!active) {
      setOpen(false)
      leavingRef.current = false
      return
    }

    const at = window.location.pathname + window.location.search
    const current = window.history.state as Record<string, unknown> | null
    // 进页（或切回本视图）先压一条同 URL 哨兵；已有哨兵时不重复压，
    // 兼容 React StrictMode 的二次挂载。
    if (!hasBackGuard(current, at)) {
      window.history.pushState(withBackGuard(current, at), '')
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
      window.history.back()
    }

    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [active])

  const cancel = useCallback(() => {
    setOpen(false)
    const at = window.location.pathname + window.location.search
    const current = window.history.state as Record<string, unknown> | null
    if (!hasBackGuard(current, at)) {
      window.history.pushState(withBackGuard(current, at), '')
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
    // 此时停在哨兵下方的本页条目，退一条就是上一阶段
    window.history.back()
  }, [])

  return { open, cancel, confirm }
}
