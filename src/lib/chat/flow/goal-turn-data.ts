/**
 * 目标引导轮的协议数据规范化（L0，纯函数）。
 *
 * 新旧服务端会长期并存：旧 done 没有 goalAchieved / exhausted / finishReason，
 * nextFocus 在完成时也可能是 undefined。规范化不猜测缺失字段：
 * 只有 isComplete === true 才有终结原因，且 achieved 优先于 exhausted；
 * nextFocus 缺失、畸形或 null 一律视为「没有下一目标」，不回退旧目标。
 */
import type { EvaluationResult } from '@/lib/scene-learning/evaluation'
import type { CoverageLedger } from '../coverage-ledger'
import type { GoalGuidanceState } from './plugins/goal-guidance'

export interface GoalFocus {
  id: string
  hint: string
}

export type CoverageTerminalReason = 'achieved' | 'exhausted'

export interface GoalCoverageEntry {
  qaId: string
  evidence: string
  turn: number
}

/** 一轮提交给 flow 插件的业务数据（不含展示文本）。 */
export interface GoalTurnData {
  coveredQaIds: readonly string[]
  newCoverage: readonly GoalCoverageEntry[]
  complete: boolean
  finishReason?: CoverageTerminalReason
  nextFocus?: GoalFocus | null
  evaluation?: EvaluationResult
}

export interface NormalizedGoalDone extends GoalTurnData {
  text: string
}

/** 目标驱动会话的完整切片映射（L1/页面按此选插件与读快照）。 */
export type GoalFlowSlices = {
  coverage: CoverageLedger
  'goal-guidance': GoalGuidanceState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 独立的 nextFocus 归一化：null 明确表达「没有」；缺失/畸形降级为 undefined。 */
export function normalizeNextFocus(raw: unknown): GoalFocus | null | undefined {
  if (raw === null) return null
  if (!isRecord(raw)) return undefined
  if (typeof raw.id !== 'string' || raw.id.trim() === '') return undefined
  if (typeof raw.hint !== 'string' || raw.hint.trim() === '') return undefined
  return { id: raw.id, hint: raw.hint }
}

/** 规范化 done 载荷；必填字段畸形直接抛错，交给 L1 归类为 no_result。 */
export function normalizeGoalDone(raw: unknown): NormalizedGoalDone {
  if (!isRecord(raw)) throw new Error('goal-turn-data: done 必须是对象')
  if (typeof raw.aiMessage !== 'string') {
    throw new Error('goal-turn-data: done.aiMessage 必须是字符串')
  }
  if (typeof raw.isComplete !== 'boolean') {
    throw new Error('goal-turn-data: done.isComplete 必须是布尔值')
  }
  if (!Array.isArray(raw.coveredQaIds) || !raw.coveredQaIds.every((id) => typeof id === 'string')) {
    throw new Error('goal-turn-data: done.coveredQaIds 必须是字符串数组')
  }

  const complete = raw.isComplete
  const goalAchieved = typeof raw.goalAchieved === 'boolean' ? raw.goalAchieved : undefined
  const exhausted = typeof raw.exhausted === 'boolean' ? raw.exhausted : undefined

  let finishReason: CoverageTerminalReason | undefined
  if (complete) {
    // achieved 是更强的结论：新老字段冲突时不能被 exhausted 覆盖。
    if (goalAchieved === true) {
      finishReason = 'achieved'
    } else if (raw.finishReason === 'achieved' || raw.finishReason === 'exhausted') {
      finishReason = raw.finishReason
    } else if (exhausted === true) {
      finishReason = 'exhausted'
    }
  }

  const nextFocus = normalizeNextFocus(raw.nextFocus)

  const newCoverage: GoalCoverageEntry[] = []
  if (Array.isArray(raw.newCoverage)) {
    for (const entry of raw.newCoverage) {
      if (!isRecord(entry)) continue
      if (typeof entry.qaId !== 'string' || typeof entry.evidence !== 'string') continue
      if (typeof entry.turn !== 'number' || !Number.isFinite(entry.turn)) continue
      newCoverage.push({ qaId: entry.qaId, evidence: entry.evidence, turn: entry.turn })
    }
  }

  const evaluation = isRecord(raw.evaluation) ? (raw.evaluation as unknown as EvaluationResult) : undefined

  return {
    text: raw.aiMessage,
    coveredQaIds: [...raw.coveredQaIds],
    newCoverage,
    complete,
    finishReason,
    nextFocus,
    evaluation,
  }
}
