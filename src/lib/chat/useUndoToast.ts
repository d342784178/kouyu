'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UndoSnapshot } from './undo-turn'

/**
 * 撤销成功提示的状态与寿命（L1）。
 *
 * 第一性原理：它只是一条「刚才发生了什么」的通知，身上不挂动作（「直接重新生成」
 * 已于 2026-12-11 下线：撤销后要重说，用户直接说/直接发即可，多一个按钮等于把
 * 「撤销」和「重发」两件事缝在一起）。所以它只需要两件事：
 *   1. 有寿命：到点自己消失。常驻提示会挤在输入栏上方，久了变成噪声。
 *   2. 只有一个所有者：两个页面各写一份 setTimeout，迟早在「谁清、清几次」上分叉。
 */
export const UNDO_TOAST_TTL_MS = 4000

export interface UndoToast {
  /** 当前要显示的文案；null = 不渲染。 */
  notice: string | null
  /** 撤销成功：按删掉几轮生成文案，并从此刻起计时。 */
  showUndo: (snapshot: UndoSnapshot) => void
  /** 正常提交新一轮：这条提示已经过期，立即收起。 */
  clear: () => void
}

export function useUndoToast(ttlMs: number = UNDO_TOAST_TTL_MS): UndoToast {
  const [notice, setNotice] = useState<string | null>(null)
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
    setNotice(null)
  }, [clearTimer])

  const showUndo = useCallback((next: UndoSnapshot) => {
    // 连续撤销时先作废旧计时器：否则第二次撤销会被第一次的到期时间提前收走。
    clearTimer()
    setNotice(
      next.removedTurnCount > 1
        ? `已撤销到第 ${next.turnIndex} 轮`
        : '已撤销上一轮',
    )
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setNotice(null)
    }, ttlMs)
  }, [clearTimer, ttlMs])

  // 返回值保持稳定：调用方会把它写进 useCallback 依赖，每次渲染换新对象会让
  // 提交回调与 ref 赋值跟着每帧重建。
  return useMemo(() => ({ notice, showUndo, clear }), [notice, showUndo, clear])
}
