/**
 * 覆盖证据逐轮账本：L0 纯函数。
 *
 * 第一性原理：覆盖进度不是「当前累计值」，而是「每一个用户轮次留下的证据」。
 * 只记成功轮会让撤销失败轮时误弹上一成功轮；对累计值做减一又无法恢复
 * wasHinted / isComplete 这类布尔。所以每条用户轮次都记一条记录，
 * 派生量一律由剩余记录从零重放，禁止减法补丁。
 *
 * 本文件纯函数、无 React、无随机数、无时间依赖，可直接单测与属性测试。
 */

export type CoverageMark = 'fluent' | 'prompted'
export type CoverageTurnOutcome = 'success' | 'failed' | 'aborted'
export type CoverageTurnFailure = 'transport' | 'no_result' | 'aborted'

export interface CoverageEvidenceRecord {
  evidence: string
  /** 服务端返回的轮号（evidence.turn），原样保留，不本地重算。 */
  turn: number
}

export interface CoverageTurnRecord {
  /** 账本内单调序号，1 起，等于 records.length + 1；只用于排序/调试，不参与请求。 */
  seq: number
  /** 该用户轮次的结局；只有 success 计 turnCount。 */
  outcome: CoverageTurnOutcome
  userMessageId: string
  /** success 必填（AI 每轮都有 assistant 占位）；failed/aborted 可缺省，推荐记录占位 id。 */
  assistantMessageId?: string
  /** 仅 success 有值；failed/aborted 为空数组。 */
  coveredQaIds: string[]
  /** 仅 success 有值；failed/aborted 为空对象。 */
  marks: Record<string, CoverageMark>
  /** 仅 success 有值；key 为 qaId。 */
  evidence: Record<string, CoverageEvidenceRecord>
  /** 仅 success 有值；本轮首次覆盖时记录的学习者原话。 */
  userTextByQa: Record<string, string>
  /** 仅 success 有意义；failed/aborted 恒 false。 */
  completeAfter: boolean
  /** 本轮开始前的 wasHinted（撤销后精确恢复）。 */
  wasHintedBefore: boolean
  /** 本轮结束后的 wasHinted；failed 恒 true，aborted 等于 before。 */
  wasHintedAfter: boolean
  /** 失败/中止诊断，不参与派生。 */
  failure?: CoverageTurnFailure
}

export interface CoverageLedgerState {
  once: Set<string>
  afterHint: Set<string>
  evidence: Record<string, CoverageEvidenceRecord>
  userTextByQa: Record<string, string>
  /** 只计 outcome === success 的记录数；请求 turnCount 就是它。 */
  turnCount: number
  wasHinted: boolean
  isComplete: boolean
}

export interface CoverageLedger {
  records: readonly CoverageTurnRecord[]
  derived: CoverageLedgerState
}

export function emptyCoverageLedger(): CoverageLedger {
  return { records: [], derived: rebuildCoverageLedger([]) }
}

/** 从零重放账本；重复 qaId 只认第一次 success 出现。 */
export function rebuildCoverageLedger(
  records: readonly CoverageTurnRecord[],
): CoverageLedgerState {
  const once = new Set<string>()
  const afterHint = new Set<string>()
  const evidence: Record<string, CoverageEvidenceRecord> = {}
  const userTextByQa: Record<string, string> = {}
  let turnCount = 0
  let wasHinted = false
  let isComplete = false

  const ordered = [...records].sort((a, b) => a.seq - b.seq)
  for (const record of ordered) {
    if (record.outcome === 'success') {
      for (const qaId of record.coveredQaIds) {
        if (once.has(qaId) || afterHint.has(qaId)) continue
        const mark = record.marks[qaId] ?? 'fluent'
        if (mark === 'prompted') afterHint.add(qaId)
        else once.add(qaId)
        if (record.evidence[qaId]) evidence[qaId] = record.evidence[qaId]
        if (record.userTextByQa[qaId] !== undefined) {
          userTextByQa[qaId] = record.userTextByQa[qaId]
        }
      }
      turnCount += 1
      wasHinted = record.wasHintedAfter
      isComplete = record.completeAfter
      continue
    }
    if (record.outcome === 'failed') {
      // 失败轮不合并覆盖、不增 turnCount；提示态与既有分支同口径。
      wasHinted = true
      continue
    }
    // aborted：不合并覆盖、不增 turnCount；wasHinted 回到本轮开始前。
    wasHinted = record.wasHintedAfter
  }

  return { once, afterHint, evidence, userTextByQa, turnCount, wasHinted, isComplete }
}

export type CoverageTurnDraft =
  | {
      outcome: 'success'
      userMessageId: string
      /** success 必填：本轮最后一条 assistant 的 id。 */
      assistantMessageId: string
      coveredQaIds: readonly string[]
      marks: Record<string, CoverageMark>
      evidence: Record<string, CoverageEvidenceRecord>
      userTextByQa: Record<string, string>
      /** 必填：服务端本轮 complete 结论。 */
      completeAfter: boolean
      /** 必填：!(newlyCovered.length > 0 || evaluation.passed === true)。 */
      wasHintedAfter: boolean
    }
  | {
      outcome: 'failed' | 'aborted'
      userMessageId: string
      assistantMessageId?: string
      /** failed 缺省 true；aborted 缺省取当前 derived.wasHinted。 */
      wasHintedAfter?: boolean
      failure?: CoverageTurnFailure
    }

function assertSuccessDraft(draft: Extract<CoverageTurnDraft, { outcome: 'success' }>): void {
  if (
    typeof draft.assistantMessageId !== 'string' ||
    !draft.assistantMessageId ||
    !Array.isArray(draft.coveredQaIds) ||
    typeof draft.marks !== 'object' ||
    draft.marks === null ||
    typeof draft.evidence !== 'object' ||
    draft.evidence === null ||
    typeof draft.userTextByQa !== 'object' ||
    draft.userTextByQa === null ||
    typeof draft.completeAfter !== 'boolean' ||
    typeof draft.wasHintedAfter !== 'boolean'
  ) {
    throw new Error('coverage-ledger: success 记录缺少必填字段')
  }
}

export function appendCoverageTurn(
  ledger: CoverageLedger,
  draft: CoverageTurnDraft,
): CoverageLedger {
  const seq = ledger.records.length + 1
  const wasHintedBefore = ledger.derived.wasHinted
  let record: CoverageTurnRecord

  if (draft.outcome === 'success') {
    assertSuccessDraft(draft)
    record = {
      seq,
      outcome: 'success',
      userMessageId: draft.userMessageId,
      assistantMessageId: draft.assistantMessageId,
      coveredQaIds: [...draft.coveredQaIds],
      marks: { ...draft.marks },
      evidence: { ...draft.evidence },
      userTextByQa: { ...draft.userTextByQa },
      completeAfter: draft.completeAfter,
      wasHintedBefore,
      wasHintedAfter: draft.wasHintedAfter,
    }
  } else {
    const failure = draft.failure ?? (draft.outcome === 'aborted' ? 'aborted' : 'transport')
    const wasHintedAfter =
      draft.wasHintedAfter ?? (draft.outcome === 'failed' ? true : wasHintedBefore)
    record = {
      seq,
      outcome: draft.outcome,
      userMessageId: draft.userMessageId,
      assistantMessageId: draft.assistantMessageId,
      coveredQaIds: [],
      marks: {},
      evidence: {},
      userTextByQa: {},
      completeAfter: false,
      wasHintedBefore,
      wasHintedAfter,
      failure,
    }
  }

  const records = [...ledger.records, record]
  return { records, derived: rebuildCoverageLedger(records) }
}

/** 仅供 commit 回滚：把刚 pop 的记录按原 seq 放回；seq 必须等于 records.length + 1。 */
export function restoreCoverageTurn(
  ledger: CoverageLedger,
  record: CoverageTurnRecord,
): CoverageLedger {
  if (record.seq !== ledger.records.length + 1) {
    throw new Error('coverage-ledger: restore 的 seq 与账本末尾不连续')
  }
  const records = [...ledger.records, record]
  return { records, derived: rebuildCoverageLedger(records) }
}

/** expectedUserMessageId 不匹配时返回 null（不 pop）。 */
export function popCoverageTurn(
  ledger: CoverageLedger,
  expectedUserMessageId?: string,
): { ledger: CoverageLedger; removed: CoverageTurnRecord } | null {
  if (ledger.records.length === 0) return null
  const removed = ledger.records[ledger.records.length - 1]
  if (expectedUserMessageId !== undefined && removed.userMessageId !== expectedUserMessageId) {
    return null
  }
  const records = ledger.records.slice(0, -1)
  return { ledger: { records, derived: rebuildCoverageLedger(records) }, removed }
}

/** 诊断：记录数/顺序是否与 user 消息一一对应；正常返回 null。 */
export function diagnoseCoverageLedger(
  records: readonly CoverageTurnRecord[],
  userMessages: readonly { id: string }[],
): string | null {
  if (records.length !== userMessages.length) {
    return `账本记录数 ${records.length} 与用户消息数 ${userMessages.length} 不一致`
  }
  for (let i = 0; i < records.length; i += 1) {
    if (records[i].seq !== i + 1) {
      return `账本第 ${i + 1} 条 seq 应为 ${i + 1}，实际为 ${records[i].seq}`
    }
    if (records[i].userMessageId !== userMessages[i].id) {
      return `账本第 ${i + 1} 条 userMessageId 与用户消息不一致`
    }
  }
  return null
}
