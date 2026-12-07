/**
 * 学习结果模型（单一真值来源）
 *
 * 第一性原理：一次对话练习完成后，唯一需要持久化的原始事实是
 * "每个必说环节最终处于什么状态"。表现分、通过率、复盘反馈、
 * 是否需要重练，全部都是这个原始事实的派生视图，不应各自存储。
 *
 * 旧实现把"表现分"这个标量同时当成"是否有资格拿到反馈"的开关，
 * 导致分数越低的学生越拿不到改进建议——与教学目的完全相反。
 * 本模块把"反馈可得性"从"分数"中彻底解耦：反馈永远存在，分数只描述表现。
 */

/** 单个 QA_Pair 的回应状态 */
export type QAPairResultStatus = 'fluent' | 'prompted' | 'failed'

/** 单个 QA_Pair 的回应结果 */
export interface QAPairResult {
  qaId: string
  status: QAPairResultStatus
}

/** 各状态在表现分中的权重 */
export const STATUS_WEIGHT: Record<QAPairResultStatus, number> = {
  fluent: 1,        // 一次说对
  prompted: 0.6,    // 看了提示才说对
  failed: 0,        // 没说对
}

/** 一次对话练习的原始结果（唯一需要保留的数据） */
export interface LearningOutcome {
  results: QAPairResult[]
  mustSpeakCount: number
}

/** 由原始结果派生的表现汇总 */
export interface PerformanceSummary {
  /** 表现分（0-100，按权重加权） */
  performanceScore: number
  /** 一次通过率（0-100，fluent 占比） */
  onePassRate: number
  /** 提示后通过率（0-100，prompted 占比） */
  promptedRate: number
  /** 未通过率（0-100） */
  failedRate: number
  fluentCount: number
  promptedCount: number
  failedCount: number
}

function countStatus(results: QAPairResult[], status: QAPairResultStatus): number {
  return results.filter((r) => r.status === status).length
}

/** 从原始结果派生全部表现指标 */
export function summarizeOutcome(outcome: LearningOutcome): PerformanceSummary {
  const { results, mustSpeakCount } = outcome
  if (mustSpeakCount <= 0) {
    return {
      performanceScore: 100, onePassRate: 100, promptedRate: 0, failedRate: 0,
      fluentCount: 0, promptedCount: 0, failedCount: 0,
    }
  }
  const fluentCount = countStatus(results, 'fluent')
  const promptedCount = countStatus(results, 'prompted')
  const failedCount = countStatus(results, 'failed')
  const weighted = results.reduce((sum, r) => sum + STATUS_WEIGHT[r.status], 0)
  const pct = (n: number) => Math.min(100, Math.max(0, Math.round((n / mustSpeakCount) * 100)))
  return {
    performanceScore: pct(weighted),
    onePassRate: pct(fluentCount),
    promptedRate: pct(promptedCount),
    failedRate: pct(failedCount),
    fluentCount, promptedCount, failedCount,
  }
}

/** 表现分 */
export function calculatePerformanceScore(outcome: LearningOutcome): number {
  return summarizeOutcome(outcome).performanceScore
}

/**
 * 复盘计划：所有学生都拿到完整反馈，差异只在"重点"不同。
 * 这是 P0-1 的核心——取消"低分无反馈"的二元分支。
 */
export interface ReviewPlan {
  summary: PerformanceSummary
  /** 需要重点重练的环节（failed + prompted） */
  focusQaIds: string[]
  /** 说得不错、可进一步打磨的环节（fluent） */
  polishQaIds: string[]
  /** 是否显示重练按钮：仅当存在未一次通过的环节 */
  needsRetry: boolean
}

export function buildReviewPlan(outcome: LearningOutcome): ReviewPlan {
  const summary = summarizeOutcome(outcome)
  const focusQaIds = outcome.results.filter((r) => r.status !== 'fluent').map((r) => r.qaId)
  const polishQaIds = outcome.results.filter((r) => r.status === 'fluent').map((r) => r.qaId)
  return {
    summary,
    focusQaIds,
    polishQaIds,
    needsRetry: focusQaIds.length > 0,
  }
}
