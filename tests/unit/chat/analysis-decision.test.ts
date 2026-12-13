/**
 * 单句分析的幂等闸门：三个分支必须彼此互斥且覆盖全部情形。
 * 这里是"重复计费"的唯一防线，页面不再各自判断。
 */
import { describe, it, expect } from 'vitest'
import { decideAnalysis, hasUsableAnalysis, mergeMessagePatch } from '@/lib/chat/useTurnAnalysis'
import { buildPayloadForMessage } from '@/lib/scene-learning/utterance-context'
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

/**
 * 状态映射、弹层入口、报告过滤都问这个函数。
 * 它一旦把 evaluated === false 当成"有结论"，气泡就会停在 ?，
 * 而 decideAnalysis 又认为该重试——两处口径就漂了。
 */
describe('hasUsableAnalysis 唯一可用判据', () => {
  it('没有对象不可用', () => {
    expect(hasUsableAnalysis(undefined)).toBe(false)
    expect(hasUsableAnalysis(null)).toBe(false)
  })

  it('evaluated === false 不可用（模型这次没判出来）', () => {
    expect(hasUsableAnalysis(analysis(false))).toBe(false)
  })

  it('evaluated === true 可用', () => {
    expect(hasUsableAnalysis(analysis(true))).toBe(true)
  })

  it('与 decideAnalysis 自洽：不可用即该请求', () => {
    expect(hasUsableAnalysis(analysis(false))).toBe(false)
    expect(decideAnalysis({ role: 'user', utteranceAnalysis: analysis(false) })).toBe('analyze')
  })
})

/**
 * 锁住「自动分析取上下文」的时序缺陷：
 * patchMessage 只写 React state，messagesRef 下一次 effect 才更新；
 * 紧接 patch 触发分析时若不显式合成快照，aiResponse 会是空占位。
 */
describe('mergeMessagePatch 让 aiResponse 拿到最终 AI 文本', () => {
  const base = [
    { id: 'u1', role: 'user' as const, text: 'Give me a room.' },
    { id: 'a1', role: 'assistant' as const, text: '' },
  ]
  // buildPayloadForMessage 吃的是 content 字段（分析视图叫 text）。
  const toPayloadMessages = (views: typeof base) =>
    views.map((m) => ({ id: m.id, role: m.role, content: m.text }))

  it('显式 patch 后，aiResponse 等于这条回复的最终文本', () => {
    const snapshot = mergeMessagePatch(base, { id: 'a1', text: 'Sorry, could you say that again?' })
    const payload = buildPayloadForMessage({
      messages: toPayloadMessages(snapshot),
      targetId: 'u1',
      context: { sceneContext: 'hotel' },
    })
    expect(payload?.aiResponse).toBe('Sorry, could you say that again?')
  })

  it('不 patch 时 aiResponse 是空占位——这正是要避免的旧行为', () => {
    const payload = buildPayloadForMessage({
      messages: toPayloadMessages(base),
      targetId: 'u1',
      context: { sceneContext: 'hotel' },
    })
    expect(payload?.aiResponse).toBe('')
  })
})
