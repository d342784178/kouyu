'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import {
  appendCoverageTurn,
  diagnoseCoverageLedger,
  emptyCoverageLedger,
  rebuildCoverageLedger,
  truncateCoverageTo,
  type CoverageLedger,
  type CoverageLedgerState,
  type CoverageTurnDraft,
  type CoverageTurnRecord,
} from './coverage-ledger'

/**
 * 覆盖账本的 React 接入口（L1）。
 *
 * 第一性原理：派生量（turnCount/coverage/wasHinted/isComplete）只能有一个真源，
 * 页面不得再留 coverageRef / wasHintedRef / userTextByQaRef / turnCount 四份缓存。
 * 同一 tick 内组装请求必须读 reader（ref 的同步视图），不能读渲染闭包里的 state。
 */
export interface CoverageLedgerReader {
  readonly records: readonly CoverageTurnRecord[]
  readonly derived: CoverageLedgerState
}

export interface UseCoverageLedgerResult {
  records: readonly CoverageTurnRecord[]
  derived: CoverageLedgerState
  /** 同步读取口：同一 tick 内组装请求时用，避免闭包旧值。 */
  reader: CoverageLedgerReader
  /** 追加一轮；同时同步 recordsRef 与 derivedRef。 */
  commitTurn: (draft: CoverageTurnDraft) => CoverageTurnRecord
  /**
   * 账本与消息是否逐条对齐（数量、seq、user 消息 id）。
   *
   * 为什么是「全量对齐」而不是「只比最后一条」：任意轮次撤销后，任何一个
   * records[i] 与 messages 中的第 i 条 user 都可能错位；只比最后一条会让
   * 「中间少了一条」这种分叉看起来完全正常，然后点撤销静默失败。
   */
  alignmentError: (userMessages: readonly { id: string }[]) => string | null
  /** 从第 turnIndex 轮（1 起）起截断；返回被截掉的记录（失败时传给 restoreTruncated）。 */
  truncateTo: (turnIndex: number) => CoverageTurnRecord[] | null
  /** 把 truncateTo 截掉的记录整体放回（commit 失败回滚用）。 */
  restoreTruncated: (removed: readonly CoverageTurnRecord[]) => void
}

export function useCoverageLedger(): UseCoverageLedgerResult {
  const [ledger, setLedger] = useState<CoverageLedger>(emptyCoverageLedger)
  const ledgerRef = useRef<CoverageLedger>(ledger)
  ledgerRef.current = ledger

  const publish = useCallback((next: CoverageLedger) => {
    ledgerRef.current = next
    setLedger(next)
  }, [])

  const commitTurn = useCallback(
    (draft: CoverageTurnDraft): CoverageTurnRecord => {
      const next = appendCoverageTurn(ledgerRef.current, draft)
      publish(next)
      return next.records[next.records.length - 1]
    },
    [publish],
  )

  /**
   * 从第 turnIndex 轮（1 起）起截断账本；返回被截掉的记录，供失败时整体恢复。
   * null 表示越界（此时不产生任何状态变化）。
   */
  const truncateTo = useCallback(
    (turnIndex: number): CoverageTurnRecord[] | null => {
      const truncated = truncateCoverageTo(ledgerRef.current, turnIndex)
      if (!truncated) return null
      if (truncated.removed.length > 0) publish(truncated.ledger)
      return truncated.removed
    },
    [publish],
  )

  /** 把 truncateTo 截掉的记录整体放回（用于 commit 失败回滚）。 */
  const restoreTruncated = useCallback(
    (removed: readonly CoverageTurnRecord[]): void => {
      if (removed.length === 0) return
      const kept = ledgerRef.current.records
      const records = [...kept, ...removed]
      publish({ records, derived: rebuildCoverageLedger(records) })
    },
    [publish],
  )

  const alignmentError = useCallback(
    (userMessages: readonly { id: string }[]): string | null =>
      diagnoseCoverageLedger(ledgerRef.current.records, userMessages),
    [],
  )

  const reader = useMemo<CoverageLedgerReader>(
    () => ({
      get records() {
        return ledgerRef.current.records
      },
      get derived() {
        return ledgerRef.current.derived
      },
    }),
    [],
  )

  return {
    records: ledger.records,
    derived: ledger.derived,
    reader,
    commitTurn,
    truncateTo,
    restoreTruncated,
    alignmentError,
  }
}
