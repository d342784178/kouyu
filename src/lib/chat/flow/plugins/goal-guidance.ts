/**
 * 目标引导插件（order 20）+ 纯派生函数。
 *
 * 第一性原理：引导卡不是「覆盖账本的另一个字段」，而是本轮服务端结论经
 * 规则筛选后的投影。因此这里保留每次提交的成功/失败/中止记录：
 * - 失败/中止不改变当前引导（保留上一张已核验卡）；
 * - 只有最近一次成功决定当前卡；
 * - 最近成功缺 nextFocus / 为 null / 畸形时显示 unavailable，绝不回退旧目标；
 * - 撤销时先按 seq 截掉记录，再从零重放派生量。
 */
import {
  normalizeNextFocus,
  type CoverageTerminalReason,
  type GoalFocus,
  type GoalFlowSlices,
  type GoalTurnData,
} from '../goal-turn-data'
import type {
  DialogueFlowEvent,
  DialogueFlowPlugin,
  DialogueFlowSnapshot,
} from '../types'

export const GOAL_GUIDANCE_PLUGIN_ID = 'goal-guidance'

export type GoalGuidanceRecord =
  | {
      seq: number
      outcome: 'success'
      coveredIds: readonly string[]
      complete: boolean
      terminal?: CoverageTerminalReason
      nextFocus?: GoalFocus | null
    }
  | {
      seq: number
      outcome: 'failed' | 'aborted'
    }

export type GoalGuidance =
  | { kind: 'idle'; coveredCount: number; total: number }
  | {
      kind: 'next'
      nextFocus: GoalFocus
      coveredCount: number
      total: number
      sourceTurnSeq: number
    }
  | {
      kind: 'complete'
      finishReason: CoverageTerminalReason | 'unknown'
      coveredCount: number
      total: number
      sourceTurnSeq: number
    }
  | {
      kind: 'unavailable'
      reason: 'missing_next_focus'
      coveredCount: number
      total: number
      sourceTurnSeq: number | null
    }

export interface GoalGuidanceState {
  records: readonly GoalGuidanceRecord[]
  current: GoalGuidance
}

export type { GoalFlowSlices } from '../goal-turn-data'

export type GoalFlowSnapshot = DialogueFlowSnapshot<GoalFlowSlices>

/** 从保留的轮次记录从零重放当前引导；不读任何旧 current 做减法。 */
export function deriveGoalGuidance(
  records: readonly GoalGuidanceRecord[],
  total: number,
): GoalGuidance {
  const safeTotal = typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : 0
  if (safeTotal <= 0) return { kind: 'idle', coveredCount: 0, total: safeTotal }

  const successes = records.filter(
    (record): record is Extract<GoalGuidanceRecord, { outcome: 'success' }> =>
      record.outcome === 'success',
  )
  if (successes.length === 0) return { kind: 'idle', coveredCount: 0, total: safeTotal }

  const covered = new Set<string>()
  for (const record of successes) {
    for (const id of record.coveredIds) covered.add(id)
  }
  const coveredCount = covered.size
  const latest = successes[successes.length - 1]

  if (latest.complete) {
    return {
      kind: 'complete',
      finishReason: latest.terminal ?? 'unknown',
      coveredCount,
      total: safeTotal,
      sourceTurnSeq: latest.seq,
    }
  }

  const nextFocus = normalizeNextFocus(latest.nextFocus)
  if (nextFocus && typeof nextFocus === 'object') {
    return {
      kind: 'next',
      nextFocus,
      coveredCount,
      total: safeTotal,
      sourceTurnSeq: latest.seq,
    }
  }
  return {
    kind: 'unavailable',
    reason: 'missing_next_focus',
    coveredCount,
    total: safeTotal,
    sourceTurnSeq: latest.seq,
  }
}

export function createGoalGuidancePlugin(options: {
  /** 目标总数；传函数时每次派生读取最新值，插件对象本身可保持稳定身份。 */
  total: number | (() => number)
}): DialogueFlowPlugin<GoalGuidanceState, GoalTurnData> {
  const readTotal = (): number =>
    typeof options.total === 'function' ? options.total() : options.total
  return {
    id: GOAL_GUIDANCE_PLUGIN_ID,
    order: 20,
    createInitialState: () => ({
      records: [],
      current: deriveGoalGuidance([], readTotal()),
    }),

    reduce: (state, event: DialogueFlowEvent<GoalTurnData>) => {
      const total = readTotal()
      if (event.type === 'turns/truncated') {
        const records = state.records.filter((record) => record.seq <= event.keepThroughSeq)
        return { records, current: deriveGoalGuidance(records, total) }
      }

      const { turn, data } = event
      let record: GoalGuidanceRecord
      if (turn.outcome === 'success') {
        if (data === null) throw new Error('goal-guidance: success 回合缺少协议数据')
        record = {
          seq: turn.seq,
          outcome: 'success',
          coveredIds: [...data.coveredQaIds],
          complete: data.complete,
          ...(data.finishReason !== undefined ? { terminal: data.finishReason } : {}),
          ...(data.nextFocus !== undefined ? { nextFocus: data.nextFocus } : {}),
        }
      } else {
        record = { seq: turn.seq, outcome: turn.outcome }
      }

      const records = [...state.records, record]
      return { records, current: deriveGoalGuidance(records, total) }
    },
  }
}

export function selectGoalGuidance(snapshot: { slices: GoalFlowSlices }): GoalGuidance {
  return snapshot.slices['goal-guidance'].current
}
