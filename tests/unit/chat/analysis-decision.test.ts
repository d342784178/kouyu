/**
 * 单句分析的幂等闸门：三个分支必须彼此互斥且覆盖全部情形。
 * 这里是"重复计费"的唯一防线，页面不再各自判断。
 */
import { describe, it, expect } from 'vitest'
import { decideAnalysis } from '@/lib/chat/useTurnAnalysis'
import type { UtteranceAnalysis } from '@/types'

function analysis(evaluated: boolean): UtteranceAnalysis {
  return {
    id: 'utt_1',
    userText: 'Give me a room.',
    semanticPass: evaluated,
    expression: { alternatives: [] },
    evaluated,
    status: evaluated ? 'warn' : 'unknown',
  }
}

describe('decideAnalysis 幂等三分支', () => {
  it('没有任何结论 → 应当请求', () => {
    expect(decideAnalysis({ role: 'user' })).toBe('analyze')
  })

  it('已有真实结论（evaluated !== false）→ 直接复用，不再请求', () => {
    expect(decideAnalysis({ role: 'user', utteranceAnalysis: analysis(true) })).toBe('reuse')
  })

  it('上次 evaluated === false（没算出来）→ 允许重试', () => {
    expect(decideAnalysis({ role: 'user', utteranceAnalysis: analysis(false) })).toBe('analyze')
  })

  it('AI 的台词不参与点评：请求它等于买一个必然为空的结论', () => {
    expect(decideAnalysis({ role: 'assistant' })).toBe('skip')
  })
})
