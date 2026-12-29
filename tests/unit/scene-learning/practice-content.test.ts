import { describe, it, expect } from 'vitest'
import { buildPracticeContent } from '@/lib/scene-learning/practice-content'
import { practiceT } from '../../helpers/catalog-translator'

const buildZh = (scene: any, subScenes: any[], qaPairs: any[], vocabulary: any[] = []) =>
  buildPracticeContent(scene, subScenes, qaPairs, vocabulary, practiceT.zh)

const scene = { name: '餐厅', description: '在餐厅点餐' }

const qa = [
  { dialogueMode: 'user_responds', triggerText: 'Are you ready to order?', triggerSpeakerRole: '服务员' },
  { dialogueMode: 'user_responds', triggerText: 'Anything to drink?', triggerSpeakerRole: '服务员' },
  { dialogueMode: 'user_asks', triggerText: 'Could I have the bill?', triggerSpeakerRole: '服务员' },
]

describe('buildPracticeContent', () => {
  it('AI 角色取出现最多的那个，学习者取下一个', () => {
    const c = buildZh(scene, [{ name: '点餐' }], qa)
    expect(c.roles[0].name).toBe('服务员')
    expect(c.roles[0].suggest).toBe(false)
    expect(c.roles[1].suggest).toBe(true)
  })

  it('只有一个角色时学习者角色退回「你」，不重复对方人设', () => {
    const c = buildZh(scene, [{ name: '点餐' }], [qa[0]])
    expect(c.roles[1].name).toBe('你')
  })

  it('开场白取学习者主动提问的第一句，没有就留空而不是编一句', () => {
    expect(buildZh(scene, [{ name: '点餐' }], qa).suggested_opening).toBe('Could I have the bill?')
    expect(buildZh(scene, [{ name: '点餐' }], [qa[0]]).suggested_opening).toBe('')
  })

  it('核心表达来自 qa_pairs.vocabulary 汇总参数，按去重后的顺序取，最多 8 个', () => {
    const words = ['a', 'b', 'a', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((w) => ({
      word: w,
      meaning: w,
      level: 'basic' as const,
    }))
    const c = buildZh(scene, [{ name: '点餐' }], qa, words)
    expect(c.analysis).toContain('a / b / c / d / e / f / g / h')
    expect(c.analysis).not.toContain(' / i')
  })

  it('不传词汇时不编造核心表达', () => {
    const c = buildZh(scene, [{ name: '点餐' }], qa)
    expect(c.analysis).not.toContain('核心表达')
  })

  it('场景名与环节列表进入 topic 与 scenario_context', () => {
    const c = buildZh(scene, [{ name: '点餐' }, { name: '结账' }], qa)
    expect(c.topic).toBe('餐厅')
    expect(c.scenario_context).toContain('点餐、结账')
    expect(c.description).toBe('在餐厅点餐')
  })

  it('英文界面下，由程序拼接的角色说明与场景分析也使用英文，不回落到中文模板', () => {
    const enScene = { name: 'Ordering at a Café', description: 'Order a drink at the counter.' }
    const enQa = [
      { dialogueMode: 'user_responds', triggerText: 'What can I get for you?', triggerSpeakerRole: 'barista' },
      { dialogueMode: 'user_asks', triggerText: 'Could I get that iced?', triggerSpeakerRole: 'customer' },
    ]
    const c = buildPracticeContent(
      enScene,
      [{ name: 'Greet & Order' }, { name: 'Confirm Details' }],
      enQa,
      [{ word: 'iced', meaning: '加冰的', level: 'basic' }],
      practiceT.en,
    )
    expect(c.analysis).toContain('2 stages: Greet & Order, Confirm Details.')
    expect(c.analysis).toContain('Key expressions: iced.')
    expect(c.scenario_context).toContain('Greet & Order, Confirm Details.')
    expect(c.roles[0].description).toContain('barista')
    expect(c.roles[1].description).toContain('You')
    expect([c.analysis, c.scenario_context, ...c.roles.map((r) => r.description)].join(' ')).not.toMatch(/[\u4e00-\u9fff]/)
    // 主动提问的目标句是英语口语内容，不能因为界面改英文而被翻译或丢掉。
    expect(c.suggested_opening).toBe('Could I get that iced?')
  })
})
