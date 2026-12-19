import { describe, it, expect } from 'vitest'
import { buildPracticeContent } from '@/lib/scene-learning/practice-content'

const scene = { name: '餐厅', description: '在餐厅点餐' }

const qa = [
  { dialogueMode: 'user_responds', triggerText: 'Are you ready to order?', triggerSpeakerRole: '服务员' },
  { dialogueMode: 'user_responds', triggerText: 'Anything to drink?', triggerSpeakerRole: '服务员' },
  { dialogueMode: 'user_asks', triggerText: 'Could I have the bill?', triggerSpeakerRole: '服务员' },
]

describe('buildPracticeContent', () => {
  it('AI 角色取出现最多的那个，学习者取下一个', () => {
    const c = buildPracticeContent(scene, [{ name: '点餐' }], qa)
    expect(c.roles[0].name).toBe('服务员')
    expect(c.roles[0].suggest).toBe(false)
    expect(c.roles[1].suggest).toBe(true)
  })

  it('只有一个角色时学习者角色退回「你」，不重复对方人设', () => {
    const c = buildPracticeContent(scene, [{ name: '点餐' }], [qa[0]])
    expect(c.roles[1].name).toBe('你')
  })

  it('开场白取学习者主动提问的第一句，没有就留空而不是编一句', () => {
    expect(buildPracticeContent(scene, [{ name: '点餐' }], qa).suggested_opening).toBe('Could I have the bill?')
    expect(buildPracticeContent(scene, [{ name: '点餐' }], [qa[0]]).suggested_opening).toBe('')
  })

  it('核心表达来自 qa_pairs.vocabulary 汇总参数，按去重后的顺序取，最多 8 个', () => {
    const words = ['a', 'b', 'a', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((w) => ({
      word: w,
      meaning: w,
      level: 'basic' as const,
    }))
    const c = buildPracticeContent(scene, [{ name: '点餐' }], qa, words)
    expect(c.analysis).toContain('a / b / c / d / e / f / g / h')
    expect(c.analysis).not.toContain(' / i')
  })

  it('不传词汇时不编造核心表达', () => {
    const c = buildPracticeContent(scene, [{ name: '点餐' }], qa)
    expect(c.analysis).not.toContain('核心表达')
  })

  it('场景名与环节列表进入 topic 与 scenario_context', () => {
    const c = buildPracticeContent(scene, [{ name: '点餐' }, { name: '结账' }], qa)
    expect(c.topic).toBe('餐厅')
    expect(c.scenario_context).toContain('点餐、结账')
    expect(c.description).toBe('在餐厅点餐')
  })
})
