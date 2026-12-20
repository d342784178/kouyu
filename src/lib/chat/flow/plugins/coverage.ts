/**
 * 覆盖插件（order 10）：把覆盖账本从页面双写迁进 flow 内核。
 *
 * 账本仍由 coverage-ledger.ts 的纯函数从「每轮记录」重放；插件只负责把
 * 一次已提交的协议结果翻译成本轮记录，或在撤销时按 seq 截断并整体重放。
 */
import {
  appendCoverageTurn,
  emptyCoverageLedger,
  truncateCoverageTo,
  type CoverageLedger,
} from '../../coverage-ledger'
import type { GoalTurnData } from '../goal-turn-data'
import type { DialogueFlowEvent, DialogueFlowPlugin } from '../types'

export const COVERAGE_PLUGIN_ID = 'coverage'

export interface CoverageFlowSnapshot {
  slices: {
    coverage: CoverageLedger
  }
}

export const coverageFlowPlugin: DialogueFlowPlugin<CoverageLedger, GoalTurnData> = {
  id: COVERAGE_PLUGIN_ID,
  order: 10,
  createInitialState: () => emptyCoverageLedger(),

  reduce: (state, event: DialogueFlowEvent<GoalTurnData>) => {
    if (event.type === 'turns/truncated') {
      const result = truncateCoverageTo(state, event.keepThroughSeq + 1)
      if (!result) throw new Error('coverage: 截断序号超出账本范围')
      return result.ledger
    }

    const { turn, data } = event
    if (turn.outcome === 'success' && data !== null) {
      const before = state.derived
      const newlyCovered = data.coveredQaIds.filter(
        (qaId) => !before.once.has(qaId) && !before.afterHint.has(qaId),
      )
      const marks: Record<string, 'fluent' | 'prompted'> = {}
      const evidence: Record<string, { evidence: string; turn: number }> = {}
      const userTextByQa: Record<string, string> = {}

      for (const qaId of newlyCovered) {
        marks[qaId] = before.wasHinted ? 'prompted' : 'fluent'
        userTextByQa[qaId] = event.userMessageText
      }
      for (const entry of data.newCoverage) {
        if (!newlyCovered.includes(entry.qaId)) continue
        if (evidence[entry.qaId]) continue
        evidence[entry.qaId] = { evidence: entry.evidence, turn: entry.turn }
      }

      return appendCoverageTurn(state, {
        outcome: 'success',
        userMessageId: turn.userMessageId,
        assistantMessageId: turn.assistantMessageId ?? '',
        coveredQaIds: newlyCovered,
        marks,
        evidence,
        userTextByQa,
        completeAfter: data.complete,
        wasHintedAfter: !(
          newlyCovered.length > 0 || data.evaluation?.passed === true
        ),
        ...(data.nextFocus !== undefined ? { nextFocus: data.nextFocus } : {}),
        ...(data.finishReason !== undefined ? { terminal: data.finishReason } : {}),
      })
    }

    return appendCoverageTurn(state, {
      outcome: turn.outcome === 'aborted' ? 'aborted' : 'failed',
      userMessageId: turn.userMessageId,
      ...(turn.assistantMessageId !== undefined
        ? { assistantMessageId: turn.assistantMessageId }
        : {}),
      ...(turn.failure !== undefined ? { failure: turn.failure } : {}),
    })
  },
}

export function selectCoverage(snapshot: {
  slices: { coverage: CoverageLedger }
}): CoverageLedger {
  return snapshot.slices.coverage ?? emptyCoverageLedger()
}
