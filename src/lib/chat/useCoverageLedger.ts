'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import {
  appendCoverageTurn,
  emptyCoverageLedger,
  popCoverageTurn,
  restoreCoverageTurn,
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
  /** 弹出最后一轮；expectedUserMessageId 不匹配返回 null（不修改状态）。 */
  dropLastTurn: (expectedUserMessageId: string) => CoverageTurnRecord | null
  /** 仅供 commit 删除失败时原位恢复；不改 seq。 */
  restoreLastTurn: (record: CoverageTurnRecord) => void
  /** 消息最后一轮 id 是否与账本一致；页面用于 readAvailability.inconsistent。 */
  matchesLastTurn: (userMessageId: string | null) => boolean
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

  const dropLastTurn = useCallback(
    (expectedUserMessageId: string): CoverageTurnRecord | null => {
      const popped = popCoverageTurn(ledgerRef.current, expectedUserMessageId)
      if (!popped) return null
      publish(popped.ledger)
      return popped.removed
    },
    [publish],
  )

  const restoreLastTurn = useCallback(
    (record: CoverageTurnRecord): void => {
      publish(restoreCoverageTurn(ledgerRef.current, record))
    },
    [publish],
  )

  const matchesLastTurn = useCallback((userMessageId: string | null): boolean => {
    const records = ledgerRef.current.records
    if (!userMessageId) return records.length === 0
    return records.length > 0 && records[records.length - 1].userMessageId === userMessageId
  }, [])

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
    dropLastTurn,
    restoreLastTurn,
    matchesLastTurn,
  }
}
