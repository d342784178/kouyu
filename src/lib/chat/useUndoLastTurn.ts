'use client'

import { useCallback, useRef, useState } from 'react'
import type { UndoAvailability, UndoSnapshot } from './undo-turn'

/**
 * 撤销上一轮的单飞协调器（L1）。
 *
 * 第一性原理：撤销的语义在两条链路上相同，差异只在「真源是什么」。页面把差异
 * 包成两个适配器传进来；本 Hook 负责单飞、二次校验与异常复位，保证重复确认
 * 只执行一次、状态在弹层打开期间变化时不产生任何副作用。
 */
export interface UndoAdapters {
  /** 每次确认后同步重读；不得用渲染时的旧值。 */
  readAvailability: () => UndoAvailability
  /**
   * 执行撤销，内部必须按三阶段完成。
   *
   * target 是「要回到第几轮开始」（1 起）；不传等价于撤销最后一轮。
   * 为什么把选择留给调用方而不是这里算：轮次是真源的事实，适配器才知道
   * 真源长什么样（消息数组 / store），本 Hook 只负责单飞与二次校验。
   *
   * 返回快照表示成功；返回 null 表示未删除任何东西（适配器保证原子）。
   */
  applyUndo: (target?: number) => UndoSnapshot | null
}

export interface UseUndoLastTurnResult {
  undoing: boolean
  /** 确认弹层点「撤销」时调用；重复调用只在第一次生效。 */
  confirmUndo: (target?: number) => UndoSnapshot | null
}

export function useUndoLastTurn(adapters: UndoAdapters): UseUndoLastTurnResult {
  const [undoing, setUndoing] = useState(false)
  const undoingRef = useRef(false)
  const adaptersRef = useRef(adapters)
  adaptersRef.current = adapters

  const confirmUndo = useCallback((target?: number): UndoSnapshot | null => {
    // 同步单飞：弹层连点或同 tick 两次确认，只有第一次进入。
    if (undoingRef.current) return null
    // 二次校验：弹层打开期间状态可能变化（开始生成/通话/报告提交）。
    if (!adaptersRef.current.readAvailability().enabled) return null

    undoingRef.current = true
    setUndoing(true)
    try {
      return adaptersRef.current.applyUndo(target)
    } catch (err) {
      console.error('[useUndoLastTurn] 撤销失败:', err)
      return null
    } finally {
      undoingRef.current = false
      setUndoing(false)
    }
  }, [])

  return { undoing, confirmUndo }
}
