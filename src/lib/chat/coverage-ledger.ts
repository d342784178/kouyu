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

import type { CoverageTerminalReason, GoalFocus } from './flow/goal-turn-data'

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
  /** success 回合协议下发的下一目标；null/缺失都表示「没有下一目标」。 */
  nextFocus?: GoalFocus | null
  /** 只有服务端明确完成时才有值；achieved 优先于 exhausted。 */
  terminal?: CoverageTerminalReason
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
  /** 最近一条 success 记录的终结原因；没有明确完成时缺省。 */
  terminal?: CoverageTerminalReason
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
  let terminal: CoverageTerminalReason | undefined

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
      terminal = record.terminal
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

  return {
    once,
    afterHint,
    evidence,
    userTextByQa,
    turnCount,
    wasHinted,
    isComplete,
    ...(terminal !== undefined ? { terminal } : {}),
  }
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
      nextFocus?: GoalFocus | null
      terminal?: CoverageTerminalReason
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
      ...(draft.nextFocus !== undefined ? { nextFocus: draft.nextFocus } : {}),
      ...(draft.terminal !== undefined ? { terminal: draft.terminal } : {}),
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

/**
 * 从第 turnIndex 轮（1 起）起截断账本：保留前 turnIndex−1 条记录，其余全部返回。
 *
 * 这是**唯一**的截断原语：撤销最后一轮就是 turnIndex = 记录数。曾经另有一个
 * popCoverageTurn（只弹末尾、带 expectedUserMessageId 校验），在支持任意轮次后
 * 它退化成特例，两套入口只会让「末轮」与「任意轮」的语义慢慢分叉，因此删除；
 * 原来那个「最后一条是否匹配」的校验改由调用方对比 records[turnIndex-1] 完成，
 * 等价且对任意轮都成立。
 *
 * 返回 null 表示 turnIndex 越界（不在 1..记录数+1 之间），不产生任何状态变化。
 */
export function truncateCoverageTo(
  ledger: CoverageLedger,
  turnIndex: number,
): { ledger: CoverageLedger; removed: CoverageTurnRecord[] } | null {
  if (!Number.isInteger(turnIndex) || turnIndex < 1) return null
  const keep = turnIndex - 1
  if (keep > ledger.records.length) return null
  if (keep === ledger.records.length) return { ledger, removed: [] }
  const records = ledger.records.slice(0, keep)
  return {
    ledger: { records, derived: rebuildCoverageLedger(records) },
    removed: ledger.records.slice(keep),
  }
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
