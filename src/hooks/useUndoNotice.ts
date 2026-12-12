'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * 「移出 + 撤销」提示（L1）。
 *
 * 第一性原理：删掉一条收藏是可逆的轻操作，弹二次确认框是拿用户的一次点击
 * 换我们的一次安心——而且确认框一旦出现，批量清理会变成点几十次。
 * 所以做成「先删掉 + 给 5 秒反悔窗口」：想反悔的人有时间，不想反悔的人不用多点。
 *
 * 为什么抽成钩子而不是页面里写 setTimeout：计时器的清理由「谁创建、谁清理」
 * 决定。两个页面各写一份，迟早在「连续删两条时第一条的计时器没收」上分叉，
 * 表现是第二条的提示被第一条的到期时间提前收走。
 */
export const UNDO_NOTICE_TTL_MS = 5000

export interface UndoNotice {
  /** 当前提示文案；null = 不渲染 */
  message: string | null
  /** 显示一条可撤销的提示 */
  show: (message: string, onUndo: () => void) => void
  /** 立即收起（撤销后、或离开页面时） */
  dismiss: () => void
  /** 执行撤销并收起提示 */
  runUndo: () => void
}

export function useUndoNotice(ttlMs: number = UNDO_NOTICE_TTL_MS): UndoNotice {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const undoRef = useRef<(() => void) | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // 卸载即停表：路由切走后回调里再 setState 是无效写，计时器也会留在堆上
  useEffect(() => clearTimer, [clearTimer])

  const dismiss = useCallback(() => {
    clearTimer()
    undoRef.current = null
    setMessage(null)
  }, [clearTimer])

  const show = useCallback(
    (next: string, onUndo: () => void) => {
      // 连续删除时先作废旧计时器，否则第二条提示会被第一条的到期时间收走
      clearTimer()
      undoRef.current = onUndo
      setMessage(next)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        undoRef.current = null
        setMessage(null)
      }, ttlMs)
    },
    [clearTimer, ttlMs]
  )

  /** 触发撤销；执行后立即收起提示 */
  const runUndo = useCallback(() => {
    const fn = undoRef.current
    dismiss()
    fn?.()
  }, [dismiss])

  return useMemo<UndoNotice>(() => ({ message, show, dismiss, runUndo }), [message, show, dismiss, runUndo])
}
