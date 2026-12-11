'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UndoSnapshot } from './undo-turn'

/**
 * 撤销成功 Toast 的状态与寿命（L1）。
 *
 * 第一性原理：这个 Toast 与别的提示不同——它身上挂着一个会发请求的动作
 * （「直接重新生成」），而动作的参数正是刚被撤销的那一轮。所以它必须满足两件事：
 *   1. 有寿命：超过窗口就不再提供这个动作。否则用户撤销后改口、正常发了新一句，
 *      仍然能点到旧的「直接重新生成」，凭空多出一轮和一次 LLM 请求（PRD §6.4 的
 *      「5 秒内」正是这条约束）。
 *   2. 只有一个所有者：两个页面各写一份 setTimeout，迟早在「谁清、清几次」上分叉。
 * 失败提示不带动作（原话已回填输入框，重试由用户显式发起），因此不参与计时，
 * 只在下一次提交时被清掉。
 */
export const UNDO_TOAST_TTL_MS = 5000

export interface UndoToast {
  snapshot: UndoSnapshot | null
  error: string | null
  /** 撤销成功：显示「直接重新生成」，并从此刻起计时。 */
  showUndo: (snapshot: UndoSnapshot) => void
  /** 重新生成失败：显示错误文案，快照与动作同时作废。 */
  showError: (message: string) => void
  /** 正常提交新一轮 / 主动重生成：动作已不成立，立即收起。 */
  clear: () => void
}

export function useUndoToast(ttlMs: number = UNDO_TOAST_TTL_MS): UndoToast {
  const [snapshot, setSnapshot] = useState<UndoSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // 卸载即停表：路由切走后回调里再 setState 是无效写，也会把计时器留在堆上。
  useEffect(() => clearTimer, [clearTimer])

  const clear = useCallback(() => {
    clearTimer()
    setSnapshot(null)
    setError(null)
  }, [clearTimer])

  const showUndo = useCallback((next: UndoSnapshot) => {
    // 连续撤销时先作废旧计时器：否则第二次撤销会被第一次的到期时间提前收走。
    clearTimer()
    setSnapshot(next)
    setError(null)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      // 只收动作、不动输入框：原话仍留在草稿里，用户照常可以直接发送。
      setSnapshot(null)
    }, ttlMs)
  }, [clearTimer, ttlMs])

  const showError = useCallback((message: string) => {
    clearTimer()
    setSnapshot(null)
    setError(message)
  }, [clearTimer])

  // 返回值保持稳定：调用方会把它写进 useCallback 依赖，每次渲染换新对象会让
  // 提交回调与 ref 赋值跟着每帧重建。
  return useMemo(
    () => ({ snapshot, error, showUndo, showError, clear }),
    [snapshot, error, showUndo, showError, clear],
  )
}
