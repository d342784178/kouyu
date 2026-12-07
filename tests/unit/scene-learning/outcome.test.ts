import { describe, it, expect } from 'vitest'
import {
  summarizeOutcome, buildReviewPlan, calculatePerformanceScore, STATUS_WEIGHT,
  type LearningOutcome, type QAPairResult,
} from '@/lib/scene-learning/outcome'

const results = (...statuses: ('fluent' | 'prompted' | 'failed')[]): QAPairResult[] =>
  statuses.map((status, i) => ({ qaId: 'q' + i, status }))

describe('outcome 单一真值模型', () => {
  it('权重定义符合第一性原理：一次通过 > 提示后通过 > 未通过', () => {
    expect(STATUS_WEIGHT.fluent).toBeGreaterThan(STATUS_WEIGHT.prompted)
    expect(STATUS_WEIGHT.prompted).toBeGreaterThan(STATUS_WEIGHT.failed)
    expect(STATUS_WEIGHT.failed).toBe(0)
  })

  it('表现分按权重加权，不是简单的 fluent 计数', () => {
    // 2 fluent + 1 prompted，mustSpeak=3 → (1+1+0.6)/3 = 86.67 → 87
    const o: LearningOutcome = { results: results('fluent', 'fluent', 'prompted'), mustSpeakCount: 3 }
    expect(calculatePerformanceScore(o)).toBe(87)
    const s = summarizeOutcome(o)
    expect(s.onePassRate).toBe(67)   // 2/3
    expect(s.promptedRate).toBe(33)  // 1/3
    expect(s.failedRate).toBe(0)
  })

  it('提示后通过不再算 0 分（旧口径的核心缺陷）', () => {
    const allPrompted: LearningOutcome = { results: results('prompted', 'prompted'), mustSpeakCount: 2 }
    expect(calculatePerformanceScore(allPrompted)).toBe(60)
    expect(summarizeOutcome(allPrompted).onePassRate).toBe(0)
  })

  it('无必说环节时视为满分', () => {
    expect(summarizeOutcome({ results: [], mustSpeakCount: 0 }).performanceScore).toBe(100)
  })

  it('复盘计划：低分学生同样拿到完整反馈（取消二元分支）', () => {
    const allFailed: LearningOutcome = { results: results('failed', 'failed', 'failed'), mustSpeakCount: 3 }
    const plan = buildReviewPlan(allFailed)
    expect(plan.summary.performanceScore).toBe(0)
    expect(plan.focusQaIds).toHaveLength(3)   // 全部进入重点反馈
    expect(plan.needsRetry).toBe(true)
    // 关键：即使 0 分，focus 列表非空 = 有反馈可给
  })

  it('复盘计划：全对的学生也能拿到 polish 建议', () => {
    const allFluent: LearningOutcome = { results: results('fluent', 'fluent'), mustSpeakCount: 2 }
    const plan = buildReviewPlan(allFluent)
    expect(plan.polishQaIds).toHaveLength(2)
    expect(plan.focusQaIds).toHaveLength(0)
    expect(plan.needsRetry).toBe(false)
  })

  it('focus = 非 fluent，polish = fluent，两者覆盖所有结果', () => {
    const o: LearningOutcome = { results: results('fluent', 'prompted', 'failed'), mustSpeakCount: 3 }
    const plan = buildReviewPlan(o)
    expect(plan.focusQaIds).toEqual(['q1', 'q2'])
    expect(plan.polishQaIds).toEqual(['q0'])
    expect(plan.focusQaIds.length + plan.polishQaIds.length).toBe(o.results.length)
  })
})
