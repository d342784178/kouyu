import { describe, it, expect } from 'vitest'
import { buildSceneDemoDialogue, toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'

const subs = [
  { id: 's2', name: '出示证件', order: 2 },
  { id: 's1', name: '确认预订', order: 1 },
]

const qas = [
  {
    id: 'q2',
    subSceneId: 's2',
    dialogueMode: 'user_responds',
    triggerText: 'May I see your passport, please?',
    triggerTextCn: '可以看一下您的护照吗？',
    followUps: [{ text: 'Thank you.', text_cn: '谢谢。' }],
    alternatives: [{ text: 'Certainly, here it is.', text_cn: '当然，给您。', level: 'natural' }],
    order: 1,
  },
  {
    id: 'q1',
    subSceneId: 's1',
    dialogueMode: 'user_responds',
    triggerText: 'Do you have a reservation?',
    triggerTextCn: '您有预订吗？',
    followUps: [{ text: 'Yes, under Lee.', text_cn: '有，姓李。' }],
    order: 1,
  },
  {
    id: 'q3',
    subSceneId: 's1',
    dialogueMode: 'user_asks',
    triggerText: 'What time is breakfast?',
    triggerTextCn: '早餐几点？',
    followUps: [{ text: 'From seven to ten.', text_cn: '七点到十点。' }],
    order: 2,
  },
]

describe('buildSceneDemoDialogue', () => {
  it('按子场景 order 串联，user_responds 是对方先说；旧数据无 alternatives 回退 followUps', () => {
    const groups = buildSceneDemoDialogue(subs, qas as never)
    expect(groups.map((g) => g.subSceneName)).toEqual(['确认预订', '出示证件'])
    expect(groups[0].lines[0]).toMatchObject({ speaker: 'partner', en: 'Do you have a reservation?' })
    expect(groups[0].lines[1]).toMatchObject({ speaker: 'learner', en: 'Yes, under Lee.' })
  })

  it('user_responds 有 alternatives 时学习者说 alternatives[0]，而不是 followUps[0]', () => {
    const groups = buildSceneDemoDialogue(subs, qas as never)
    expect(groups[1].lines[1]).toMatchObject({ speaker: 'learner', en: 'Certainly, here it is.', cn: '当然，给您。' })
    expect(groups[1].lines.map((l) => l.en)).not.toContain('Thank you.')
  })

  it('user_asks 是学习者先说、对方回应', () => {
    const groups = buildSceneDemoDialogue(subs, qas as never)
    const askLines = groups[0].lines.slice(2)
    expect(askLines[0]).toMatchObject({ speaker: 'learner', en: 'What time is breakfast?' })
    expect(askLines[1]).toMatchObject({ speaker: 'partner', en: 'From seven to ten.' })
  })

  it('没有 followUps 且没有 alternatives 时不编造学习者台词', () => {
    const groups = buildSceneDemoDialogue(subs, [
      { id: 'x', subSceneId: 's1', dialogueMode: 'user_responds', triggerText: 'Hi', triggerTextCn: '嗨', followUps: [], alternatives: [], order: 1 },
    ] as never)
    expect(groups[0].lines).toHaveLength(1)
  })

  it('没有 qa 的子场景不出现在示范对话里', () => {
    const groups = buildSceneDemoDialogue([{ id: 's9', name: '空环节', order: 1 }], [] as never)
    expect(groups).toEqual([])
  })
})

describe('toSubSceneGoal', () => {
  it('第三人称旁白改成学习者视角', () => {
    expect(toSubSceneGoal('旅客向前台确认预订信息')).toBe('你向前台确认预订信息')
    expect(toSubSceneGoal('顾客在餐厅点餐')).toBe('你在餐厅点餐')
    expect(toSubSceneGoal('顾客入座后，服务员上前打招呼并提供菜单。')).toBe('你入座后，服务员上前打招呼并提供菜单。')
    expect(toSubSceneGoal('用餐结束，顾客礼貌请求结账并支付。')).toBe('用餐结束，你礼貌请求结账并支付。')
  })

  it('宾语位置的对方名词不被改写', () => {
    expect(toSubSceneGoal('为顾客提供菜单并介绍今日特价。')).toBe('为顾客提供菜单并介绍今日特价。')
  })

  it('已经是你视角的句子不动', () => {
    expect(toSubSceneGoal('向服务员询问推荐菜品')).toBe('向服务员询问推荐菜品')
  })

  it('空描述返回空字符串', () => {
    expect(toSubSceneGoal('')).toBe('')
  })
})
