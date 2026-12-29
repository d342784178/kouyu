import { describe, it, expect } from 'vitest'
import {
  buildRubric, isGoalAchieved, nextUncovered, coverageToResults, isTurnsExhausted, DEFAULT_MAX_TURNS,
  acceptCoverage, isPureAcknowledgement, verifyCoverageEvidence,
} from '@/lib/scene-learning/dialogue'
import type { QAPair } from '@/types'

const makeQA = (
  id: string,
  cn: string,
  followUps: unknown[] = [],
  opts: { mode?: 'user_responds' | 'user_asks'; trigger?: string; usageNote?: string | null; alternatives?: unknown[]; learningGoal?: string | null } = {}
): QAPair => ({
  id,
  triggerText: opts.trigger || id + '-en',
  triggerTextCn: cn,
  dialogueMode: opts.mode || 'user_responds',
  triggerSpeakerRole: 'staff',
  followUps,
  vocabulary: [],
  alternatives: opts.alternatives ?? [],
  learnRequirement: 'speak_followup',
  scenarioHint: null,
  scenarioHintCn: null,
  usageNote: opts.usageNote === undefined ? null : opts.usageNote,
  learningGoal: opts.learningGoal ?? null,
  audioUrl: null,
  order: 1,
  subSceneId: 's',
  createdAt: '',
  updatedAt: '',
} as QAPair)

describe('dialogue 目标驱动引擎', () => {
  const qas = [makeQA('q1', '办入住'), makeQA('q2', '问设施')]

  it('QA_Pair 降级为量规：goal 只读 canonical learningGoal，不用中文展示字段', () => {
    const rubric = buildRubric([makeQA('q1', '办入住', [{ text: 'Check in, please.' }], { usageNote: '用户需办理入住', learningGoal: 'Check in to the hotel.' })])
    expect(rubric[0].goal).toBe('Check in to the hotel.')
    expect(rubric[0].referenceExpressions).toEqual(['Check in, please.'])
    expect(rubric[0].id).toBe('q1')
  })

  it('目标达成 = 所有功能点被覆盖（顺序无关）', () => {
    const rubric = buildRubric(qas)
    expect(isGoalAchieved([], rubric)).toBe(false)
    expect(isGoalAchieved(['q1'], rubric)).toBe(false)
    expect(isGoalAchieved(['q2', 'q1'], rubric)).toBe(true)
  })

  it('下一聚焦点 = 第一个未覆盖项', () => {
    const rubric = buildRubric(qas)
    expect(nextUncovered([], rubric)?.id).toBe('q1')
    expect(nextUncovered(['q1'], rubric)?.id).toBe('q2')
    expect(nextUncovered(['q1', 'q2'], rubric)).toBeUndefined()
  })

  it('覆盖记录翻译为结果：fluent / prompted / failed', () => {
    const rubric = buildRubric([makeQA('q1', 'a'), makeQA('q2', 'b'), makeQA('q3', 'c')])
    expect(coverageToResults(rubric, new Set(['q1']), new Set(['q2']))).toEqual([
      { qaId: 'q1', status: 'fluent' },
      { qaId: 'q2', status: 'prompted' },
      { qaId: 'q3', status: 'failed' },
    ])
  })

  it('轮次耗尽判断', () => {
    expect(isTurnsExhausted(DEFAULT_MAX_TURNS - 1, DEFAULT_MAX_TURNS)).toBe(false)
    expect(isTurnsExhausted(DEFAULT_MAX_TURNS, DEFAULT_MAX_TURNS)).toBe(true)
  })

  // ---- 话语归属：user_responds（对方先说，学生回应）----
  it('user_responds 新语义：alternatives 是学生台词，followUps 是对方听到回答后的反应', () => {
    const qa = makeQA('q1', '您有预订吗？',
      [{ text: 'Sure, here are the keys.', text_cn: '好的，这是房卡。' }],
      {
        trigger: 'Welcome! Do you have a reservation?',
        alternatives: [{ text: 'Yes, a table for two under Smith.', text_cn: '有的，史密斯订的两人桌。', level: 'natural' }],
      })
    const [item] = buildRubric([qa])
    expect(item.aiPrompt).toBe('Welcome! Do you have a reservation?')
    expect(item.expectedExpressions).toEqual(['Yes, a table for two under Smith.'])
    expect(item.referenceExpressions).toEqual(['Yes, a table for two under Smith.'])
    expect(item.aiResponseHints).toEqual(['Sure, here are the keys.'])
  })

  it('user_responds 旧数据：alternatives 为空时回退 followUps 作为学生台词', () => {
    const qa = makeQA('q1', '您有预订吗？', [{ text: 'Yes, under Smith.' }], { trigger: 'Welcome! Do you have a reservation?' })
    const [item] = buildRubric([qa])
    expect(item.expectedExpressions).toEqual(['Yes, under Smith.'])
    expect(item.referenceExpressions).toEqual(['Yes, under Smith.'])
    // 旧数据的 followUps 是学习者应答，不是对方反应；不能喂给 AI 当下一句
    expect(item.aiResponseHints).toBeUndefined()
  })

  it('user_responds 的 goal 只取 canonical learningGoal，不取 alternative 中文兜底', () => {
    const qa = makeQA('q1', '欢迎！您有预订吗？',
      [{ text: 'Sure, here are the keys.', text_cn: '好的，这是房卡。' }],
      {
        trigger: 'Welcome! Do you have a reservation?',
        usageNote: '服务员欢迎客人并询问预订',
        learningGoal: 'Reserve a table for two under Smith.',
        alternatives: [{ text: 'Yes, a table for two under Smith.', text_cn: '有的，史密斯订的两人桌。', level: 'natural' }],
      })
    const [item] = buildRubric([qa])
    expect(item.goal).toBe('Reserve a table for two under Smith.')
  })

  it('goal 是学生视角的 canonical，不依赖中文 usageNote 或服务员台词', () => {
    const qa = makeQA('q1', '欢迎！您有预订吗？', [{ text: 'Yes, under Smith.', text_cn: '有的，预订名是史密斯。' }],
      { usageNote: '用户需根据实际情况回应是否预订', learningGoal: 'Respond whether you have a reservation.' })
    const [item] = buildRubric([qa])
    expect(item.goal).toBe('Respond whether you have a reservation.')
    expect(item.goal).not.toBe('欢迎！您有预订吗？')
  })

  it('中文 usageNote 即使像服务员视角也不会污染 canonical goal', () => {
    const qa = makeQA('q1', '欢迎！您有预订吗？', [{ text: 'Thank you, we will be ready soon.', text_cn: '谢谢，我们很快就好。' }],
      { usageNote: '服务员离开时的礼貌用语', learningGoal: 'Thank the staff politely.' })
    const [item] = buildRubric([qa])
    expect(item.goal).toBe('Thank the staff politely.')
    expect(item.goal).not.toMatch(/[\u4e00-\u9fff]/)
  })

  // ---- 话语归属：user_asks（学生先说，对方回应）----
  it('user_asks：triggerText 是学生主动台词，AI 不先说（防止角色反转）', () => {
    const qa = makeQA('q1', '你们有什么推荐的吗？',
      [{ text: 'Our signature dish is grilled salmon.' }],
      { mode: 'user_asks', trigger: 'What do you recommend?', usageNote: '用户主动询问推荐菜品', learningGoal: 'Ask for a dish recommendation.' })
    const [item] = buildRubric([qa])
    // 学生主动说 triggerText
    expect(item.expectedExpressions).toEqual(['What do you recommend?'])
    expect(item.referenceExpressions).toEqual(['What do you recommend?'])
    // AI 不先开口
    expect(item.aiPrompt).toBeUndefined()
    // AI 回应参考 = followUps
    expect(item.aiResponseHints).toEqual(['Our signature dish is grilled salmon.'])
    // 目标仍是学生视角
    expect(item.goal).toBe('Ask for a dish recommendation.')
  })

  it('user_asks：alternatives 不替代 trigger 作为学生主台词，followUps 仍是对方回答', () => {
    const qa = makeQA('q1', '你们有什么推荐的吗？',
      [{ text: 'Our signature dish is grilled salmon.' }],
      {
        mode: 'user_asks',
        trigger: 'What do you recommend?',
        alternatives: [{ text: 'What would you suggest?', text_cn: '你会推荐什么？', level: 'natural' }],
      })
    const [item] = buildRubric([qa])
    expect(item.expectedExpressions).toEqual(['What do you recommend?'])
    expect(item.aiResponseHints).toEqual(['Our signature dish is grilled salmon.'])
  })

  it('user_asks 即使 learnRequirement=speak_followup 也按 mode 判定话语归属', () => {
    // 数据里有 22 处这种标注矛盾，必须以 dialogueMode 为准
    const qa = makeQA('q1', '用户询问续借次数',
      [{ text: 'You can renew it once.', text_cn: '可以续借一次。' }],
      { mode: 'user_asks', trigger: 'How many times can I renew this book?' })
    const [item] = buildRubric([qa])
    expect(item.expectedExpressions).toEqual(['How many times can I renew this book?'])
    expect(item.aiResponseHints).toEqual(['You can renew it once.'])
    expect(item.aiPrompt).toBeUndefined()
  })

  it('user_asks 的 goal 不因中文 trigger 译文变化而变化', () => {
    const qa = makeQA('q1', '询问天气',
      [{ text: 'It is sunny today.', text_cn: '今天是晴天。' }],
      { mode: 'user_asks', trigger: "What's the weather like?", usageNote: '馆员根据天气给出回答', learningGoal: 'Ask what the weather is like.' })
    const [item] = buildRubric([qa])
    expect(item.goal).toBe('Ask what the weather is like.')
    expect(item.goal).not.toContain('馆员')
  })
})

describe('覆盖判定：只认"说出了信息"的原话证据', () => {
  it('纯应答句不算覆盖：ok / thank you / sounds good', () => {
    expect(isPureAcknowledgement('ok thank you.')).toBe(true)
    expect(isPureAcknowledgement('Sure, got it!')).toBe(true)
    expect(isPureAcknowledgement('yes')).toBe(true)
    // 含新信息的不算纯应答
    expect(isPureAcknowledgement('yes, under Smith for two nights')).toBe(false)
  })

  it('证据必须能在学习者原话里逐字找到（忽略大小写/标点）', () => {
    const msg = 'Hi, I have a reservation under the name Smith.'
    expect(verifyCoverageEvidence(msg, 'under the name Smith')).toBe('under the name Smith')
    expect(verifyCoverageEvidence(msg, 'UNDER THE NAME SMITH')).toBe('UNDER THE NAME SMITH')
    // 模型自己编的句子 → 不算
    expect(verifyCoverageEvidence(msg, 'I booked a standard room under Li')).toBeNull()
    expect(verifyCoverageEvidence(msg, 'sm')).toBeNull()
    expect(verifyCoverageEvidence(msg, '')).toBeNull()
  })

  it('acceptCoverage：合法证据计入，应答句/无证据/非法 id/重复全部丢弃', () => {
    const validIds = new Set(['q1', 'q2', 'q3'])
    const r = acceptCoverage({
      existingIds: ['q3'],
      candidates: [
        { qaId: 'q1', evidence: 'under the name Smith' },
        { qaId: 'q2', evidence: 'I want a refund' },   // 原话里没有 → 编的证据
        { qaId: 'q9', evidence: 'under the name Smith' }, // 非法 id
        { qaId: 'q3', evidence: 'under the name Smith' }, // 已覆盖
        'q2',                                            // 无证据的裸 id
      ],
      userMessage: 'Hi, I have a reservation under the name Smith.',
      validIds,
      turn: 2,
    })
    expect(r.added).toEqual([{ qaId: 'q1', evidence: 'under the name Smith', turn: 2 }])
    expect(r.rejected).toBe(4)
    expect(r.allCoveredIds.sort()).toEqual(['q1', 'q3'])
  })

  it('acceptCoverage：纯应答句一律不产生新覆盖', () => {
    const r = acceptCoverage({
      existingIds: [],
      candidates: [{ qaId: 'q1', evidence: 'ok thank you' }],
      userMessage: 'ok thank you',
      validIds: new Set(['q1']),
      turn: 3,
    })
    expect(r.added).toEqual([])
    expect(r.rejected).toBe(1)
    expect(r.allCoveredIds).toEqual([])
  })
})
