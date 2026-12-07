import { describe, it, expect } from 'vitest'
import { normalizeEvaluationResult, evaluationFromLLMText } from '@/lib/scene-learning/evaluation'

describe('evaluation 统一评估契约', () => {
  it('统一三种字段名 pass / isCorrect / passed', () => {
    expect(normalizeEvaluationResult({ pass: true }).passed).toBe(true)
    expect(normalizeEvaluationResult({ isCorrect: true }).passed).toBe(true)
    expect(normalizeEvaluationResult({ passed: true }).passed).toBe(true)
    expect(normalizeEvaluationResult({}).passed).toBe(false)
  })

  it('无发音数据时绝不编造 pronunciation 维度（消灭假发音反馈）', () => {
    const r = normalizeEvaluationResult({ pass: true, feedback: '很好' })
    expect(r.dimensions.pronunciation).toBeUndefined()
    expect(r.score).toBe(Math.round((r.dimensions.meaning + r.dimensions.expression) / 2))
    expect(r.evidence.source).toBe('llm')
  })

  it('只有显式给出发音分数时才带发音维度', () => {
    const r = normalizeEvaluationResult({ passed: true, dimensions: { meaning: 90, expression: 80, pronunciation: 70 } })
    expect(r.dimensions.pronunciation).toBe(70)
    expect(r.score).toBe(80)
  })

  it('从表达分析推导维度：correct + natural', () => {
    const r = normalizeEvaluationResult({ pass: true, expression: { correct: true, natural: true, betterExpression: 'Nice one.' } })
    expect(r.dimensions.expression).toBe(100)
    expect(r.feedback.betterExpression).toBe('Nice one.')
  })

  it('feedback 字段被归一化为 issue（兼容旧 evaluate-speaking）', () => {
    const r = normalizeEvaluationResult({ isCorrect: false, feedback: '意思不太对' })
    expect(r.feedback.issue).toBe('意思不太对')
  })

  it('alternatives 只保留非空 expression，最多 4 条', () => {
    const r = normalizeEvaluationResult({ pass: true, alternatives: [
      { expression: 'A', scenario: 's1' }, { expression: '', scenario: 'x' },
      { expression: 'B' }, { expression: 'C' }, { expression: 'D' }, { expression: 'E' },
    ] })
    expect(r.feedback.alternatives).toHaveLength(4)
    expect(r.feedback.alternatives?.[0].expression).toBe('A')
  })

  it('evaluationFromLLMText 用括号配平解析器接收文本', () => {
    const extractor = (t: string) => {
      try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)) } catch { return null }
    }
    const r = evaluationFromLLMText('思考中...{"isCorrect":true,"feedback":"ok"}', extractor)
    expect(r.passed).toBe(true)
    expect(r.evidence.raw).toContain('思考中')
  })

  it('分数始终钳制在 0-100', () => {
    const r = normalizeEvaluationResult({ dimensions: { meaning: 500, expression: -20 } })
    expect(r.dimensions.meaning).toBe(100)
    expect(r.dimensions.expression).toBe(0)
  })

  it('空响应/解析失败必须标记为未评估，而不是"评估为差"', () => {
    const empty = normalizeEvaluationResult(null)
    expect(empty.evaluated).toBe(false)
    expect(empty.passed).toBe(false)
    expect(empty.feedback.issue).toBeUndefined()
    expect(empty.feedback.betterExpression).toBeUndefined()
    expect(empty.detail.grammarCorrect).toBeUndefined()

    const blank = normalizeEvaluationResult({})
    expect(blank.evaluated).toBe(false)
  })

  it('显式传入 evaluated=false 时即使结构有字段也视为未评估', () => {
    const r = normalizeEvaluationResult({ pass: true }, { evaluated: false })
    expect(r.evaluated).toBe(false)
    expect(r.dimensions.expression).toBe(0)
  })

  it('显式判定写入 detail，未给出时保持 undefined（不伪造红绿标签）', () => {
    const explicit = normalizeEvaluationResult({
      pass: false,
      expression: { correct: false, natural: undefined, issue: '时态错误' },
    })
    expect(explicit.evaluated).toBe(true)
    expect(explicit.detail.grammarCorrect).toBe(false)
    expect(explicit.detail.natural).toBeUndefined()

    const dimsOnly = normalizeEvaluationResult({ passed: true, dimensions: { meaning: 90, expression: 80 } })
    expect(dimsOnly.detail.grammarCorrect).toBeUndefined()
    expect(dimsOnly.detail.natural).toBeUndefined()
  })
})
