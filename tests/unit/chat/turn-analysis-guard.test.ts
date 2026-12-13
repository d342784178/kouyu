/** withAssistantText：同 tick 快照必须包含本轮最终 assistant 文本。 */
import { describe, it, expect } from 'vitest'
import { withAssistantText, type AnalysisMessageView } from '@/lib/chat/useTurnAnalysis'

const base: AnalysisMessageView[] = [
  { id: 'u1', role: 'user', text: 'hello' },
  { id: 'a1', role: 'assistant', text: '' },
]

describe('withAssistantText', () => {
  it('id 存在时原位替换文本，不改变顺序与其他消息', () => {
    const next = withAssistantText(base, 'a1', 'final reply')
    expect(next.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(next[1].text).toBe('final reply')
    expect(next[0]).toBe(base[0])
    expect(base[1].text).toBe('')
  })

  it('id 不存在时按原顺序追加', () => {
    const next = withAssistantText(base, 'a2', 'second')
    expect(next.map((m) => m.id)).toEqual(['u1', 'a1', 'a2'])
    expect(next[2]).toMatchObject({ role: 'assistant', text: 'second' })
  })

  it('文本相同返回原引用，避免无意义的新数组', () => {
    expect(withAssistantText(base, 'u1', 'hello')).toBe(base)
  })
})
