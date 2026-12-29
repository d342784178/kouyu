import { describe, it, expect } from 'vitest'
import {
  buildJudgeMessages,
  composeReasoning,
  isVerbatimEvidence,
  parseJudgeOutput,
} from '@/lib/scene-learning/practice-judge'
import { practiceT } from '../../helpers/catalog-translator'

const INPUT = {
  purpose: '表达座位偏好，请求坐在靠窗位置',
  requiredSlots: ['seating_preference', 'position'],
  slotTruth: { seating_preference: 'sit', position: 'window' },
  acceptedResponses: ['We would like to sit by the window.', 'Could we sit by the window, please?'],
  userAnswer: 'Can we sit near the window, please?',
  speakerText: 'Do you have a seating preference?',
}


describe('buildJudgeMessages 的 payload', () => {
  const base = { purpose: '问路', requiredSlots: ['place'], slotTruth: { place: 'train station' }, acceptedResponses: ['Where is the train station?'], userAnswer: 'Where is the train station?' }
  const payloadOf = (input: any) => {
    const content = buildJudgeMessages(input)[1].content as string
    const json = content.slice(content.indexOf('\n') + 1, content.indexOf('\n\n只输出'))
    return JSON.parse(json)
  }
  it('没有对方台词时不发 speakerText（学习者先开口属正常，不能读成对方没说话）', () => {
    const p1 = payloadOf({ ...base })
    expect('speakerText' in p1).toBe(false)
    expect(p1.purpose).toBe('问路')
    expect(payloadOf({ ...base, speakerText: '   ' })).not.toHaveProperty('speakerText')
    expect(payloadOf({ ...base, speakerText: 'You look lost.' }).speakerText).toBe('You look lost.')
  })
})
describe('practice-judge 输出契约', () => {
  it('SYSTEM 禁止自由文本理由，并说明理由由程序拼装', () => {
    const [system, user] = buildJudgeMessages(INPUT)
    expect(system.content).toContain('不要写自由文本理由')
    // 反例要留在 prompt 里：模型看过这个例子才不会退回旧写法
    expect(system.content).toContain('near 而不是 ready')
    // 只抄一个事实词（London. / two）不能算完成交际动作
    expect(system.content).toContain('不算完成动作')
    expect(system.content).toContain('动作完成')
    expect(user.content).toContain('"evidence"')
    expect(user.content).not.toContain('"reasoning"')
  })

  it('user 消息带齐判定所需输入', () => {
    const [, user] = buildJudgeMessages(INPUT)
    expect(user.content).toContain('Do you have a seating preference?')
    expect(user.content).toContain('Can we sit near the window, please?')
    expect(user.content).toContain('seating_preference')
  })

  it('解析 evidence；缺失或非字符串的槽位被丢弃', () => {
    const out = parseJudgeOutput(
      JSON.stringify({
        completed: true,
        missingSlots: [],
        evidence: { seating_preference: 'sit near the window', position: '   ', bad: 42 },
      })
    )
    expect(out.evaluated).toBe(true)
    expect(out.completed).toBe(true)
    expect(out.evidence).toEqual({ seating_preference: 'sit near the window' })
  })

  it('没有 completed 字段时 evaluated=false（不能当成答错）', () => {
    const out = parseJudgeOutput('{"missingSlots":[]}')
    expect(out.evaluated).toBe(false)
    expect(out.completed).toBe(false)
    expect(out.evidence).toEqual({})
  })

  it('容忍代码块包裹与前言', () => {
    const out = parseJudgeOutput(
      '判定如下：\n```json\n{"completed": false, "missingSlots": ["position"], "evidence": {}}\n```'
    )
    expect(out.evaluated).toBe(true)
    expect(out.missingSlots).toEqual(['position'])
  })
})

describe('practice-judge 证据校验', () => {
  it('原话子串通过，大小写与空白不影响', () => {
    expect(isVerbatimEvidence('sit near the window', INPUT.userAnswer)).toBe(true)
    expect(isVerbatimEvidence('  Sit   Near the Window ', INPUT.userAnswer)).toBe(true)
  })

  it('模型改写过的「证据」不算数', () => {
    // 这是原先缺陷的形态：模型给出一个学习者没说过的对比项
    expect(isVerbatimEvidence('ready', INPUT.userAnswer)).toBe(false)
    expect(isVerbatimEvidence('sit by the window', INPUT.userAnswer)).toBe(false)
  })
})

describe('practice-judge 理由拼装', () => {
  it('完成时给肯定，不回引原话', () => {
    const text = composeReasoning({
      completed: true,
      requiredSlots: INPUT.requiredSlots,
      missingSlots: [],
      evidence: { seating_preference: 'sit near the window', position: 'window' },
      userAnswer: INPUT.userAnswer,
    }, practiceT.zh)
    expect(text).toBe('这一题要说的信息都传达到位了。')
    // 拼装结果里不可能出现语料外的词——这是结构性保证
    expect(text).not.toContain('ready')
  })

  it('未完成时说明还缺什么，认不出的槽位只说条数', () => {
    const text = composeReasoning({
      completed: false,
      requiredSlots: INPUT.requiredSlots,
      missingSlots: ['position'],
      evidence: { seating_preference: 'sit' },
      userAnswer: INPUT.userAnswer,
    }, practiceT.zh)
    // seating_preference 不在词表里，只能说条数，不能把实现词画到屏幕上
    expect(text).not.toContain('seating_preference')
    expect(text).toContain('还缺')
  })

  it('词表收录的槽位用中文名', () => {
    const text = composeReasoning({
      completed: false,
      requiredSlots: ['seat_type', 'name'],
      missingSlots: ['name'],
      evidence: { seat_type: 'window' },
      userAnswer: 'I would like a window seat.',
    }, practiceT.zh)
    expect(text).toContain('预订姓名')
    expect(text).toContain('座位偏好')
    expect(text).not.toContain('name')
  })

  it('未完成且无可用证据时直接指出缺口', () => {
    const text = composeReasoning({
      completed: false,
      requiredSlots: ['seat_type', 'position'],
      missingSlots: [],
      evidence: {},
      userAnswer: INPUT.userAnswer,
    }, practiceT.zh)
    // 两个槽位词表都收录了，就都说出来——比「等两项信息」更具体。
    expect(text).toBe('还缺座位偏好、位置，再试一次。')
  })

  it('词表认不出的槽位只报条数，绝不输出标识符', () => {
    const text = composeReasoning({
      completed: false,
      requiredSlots: ['mystery_slot', 'unknown_thing'],
      missingSlots: [],
      evidence: {},
      userAnswer: INPUT.userAnswer,
    }, practiceT.zh)
    expect(text).toBe('还缺2项信息，再试一次。')
    expect(text).not.toContain('mystery_slot')
  })
})
