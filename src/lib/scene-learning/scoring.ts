/**
 * 兼容层：评分工具的对外入口。
 *
 * 核心逻辑已迁移到 outcome.ts（单一真值来源）。本文件保留旧的函数签名，
 * 让尚未迁移的调用方继续工作；新代码应直接依赖 outcome.ts。
 */
export type { QAPairResult, QAPairResultStatus } from './outcome'
import { summarizeOutcome, buildReviewPlan, STATUS_WEIGHT, type LearningOutcome, type QAPairResult } from './outcome'

export { STATUS_WEIGHT }

/** @deprecated 语义即"一次通过率×100"。新代码请用 summarizeOutcome().onePassRate */
export function calculateFluencyScore(results: QAPairResult[], mustSpeakCount: number): number {
  return summarizeOutcome({ results, mustSpeakCount }).onePassRate
}

/**
 * @deprecated 复盘已统一为"完整反馈流"，不再用分数决定是否有反馈。
 * 此函数仅表示"是否需要重练"，不再代表"是否有资格看建议"。
 */
export function getReviewBranch(fluencyScore: number): 'replay' | 'retry' {
  // 兼容旧签名：仅凭分数无法得知逐句状态，这里保留历史阈值语义。
  // 新代码请用 buildReviewPlan(outcome).needsRetry。
  return fluencyScore >= 60 ? 'replay' : 'retry'
}

export type { LearningOutcome }
