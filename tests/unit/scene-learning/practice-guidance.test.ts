import { describe, expect, it } from 'vitest'
import {
  SLOT_LABEL,
  humanizeJudgeText,
  knownSlotLabels,
  legalCandidates,
  roleFacts,
  scaffoldSlotLabel,
  slotLabel,
  slotLabelForLearner,
} from '@/lib/scene-learning/practice-guidance'

describe('practice-guidance', () => {
  it('把内部槽位名翻译成学习者语言', () => {
    expect(slotLabel('seat_type')).toBe('座位偏好')
    expect(slotLabel('number')).toBe('用餐人数')
    expect(slotLabel('unknown_slot')).toBe('unknown_slot')
    expect(Object.keys(SLOT_LABEL)).toContain('name')
  })

  it('只保留与角色事实一致的候选词', () => {
    expect(legalCandidates('seat_type', ['window seat', 'booth', 'table inside'], { seat_type: 'window seat' })).toEqual(['window seat'])
    expect(legalCandidates('number', ['two', 'four', 'three'], { number: 'two' })).toEqual(['two'])
  })

  it('没有真值或没有匹配项时保留全部候选', () => {
    expect(legalCandidates('number', ['two', 'four'], {})).toEqual(['two', 'four'])
    expect(legalCandidates('number', ['two', 'four'], { number: 'five' })).toEqual(['two', 'four'])
  })

  it('角色卡只列有真值的事实，并带中文标签', () => {
    expect(roleFacts(['name', 'number'], { name: 'Smith', number: 'two' })).toEqual([
      { slot: 'name', label: '预订姓名', value: 'Smith' },
      { slot: 'number', label: '用餐人数', value: 'two' },
    ])
  })

  it('清洗判定理由里的实现词，不改写语义', () => {
    expect(humanizeJudgeText('你与 slotTruth 中的信息一致，但缺 layer 槽位')).toBe(
      '你与场景信息一致，但缺 layer 信息'
    )
    expect(humanizeJudgeText('')).toBe('')
  })

  // 浏览器实测（food.restaurant.1_sub_1 句型支架题）确认过：`count` 这类
  // 生成模型自由命名的槽位名会被直接画到屏幕上（「count · 还没选」）。
  // 界面层永远不该打印标识符本身。
  it('句型支架的空名：词表认识用中文名，不认识按位置说', () => {
    expect(scaffoldSlotLabel('number', 0)).toBe('用餐人数')
    expect(scaffoldSlotLabel('count', 0)).toBe('数量')
    expect(scaffoldSlotLabel('reference_object', 2)).toBe('参照物')
    // 完全未知的槽位名仍按位置说，绝不泄漏标识符
    expect(scaffoldSlotLabel('mystery_slot', 1)).toBe('第 2 个空')
  })

  it('结果页标题只带词表收录的槽位，未收录的整条丢弃', () => {
    expect(knownSlotLabels(['number', 'count'])).toEqual(['用餐人数', '数量'])
    expect(knownSlotLabels(['mystery_slot', 'another_unknown'])).toEqual([])
    expect(knownSlotLabels(['seating_preference', 'position'])).toEqual(['座位偏好', '位置'])
    expect(knownSlotLabels(['dish'])).toEqual(['菜品'])
  })

  it('多义槽位按真值判语境：side 是方向时不能说成「配菜」', () => {
    expect(slotLabelForLearner('side')).toBe('配菜')
    expect(slotLabelForLearner('side', 'on the right')).toBe('哪一侧')
    expect(slotLabelForLearner('side', 'right')).toBe('哪一侧')
    expect(slotLabelForLearner('side', 'onion rings')).toBe('配菜')
    expect(roleFacts(['side'], { side: 'on the right' })[0].label).toBe('哪一侧')
    expect(roleFacts(['side'], { side: 'onion rings' })[0].label).toBe('配菜')
    expect(knownSlotLabels(['side'], { side: 'on the right' })).toEqual(['哪一侧'])
    expect(scaffoldSlotLabel('side', 1, 'on the right')).toBe('哪一侧')
  })

  it('泄漏回归：任何情况下都不返回原始标识符', () => {
    // 用真正未收录的名字：已收录的槽位当然应该返回中文名
    const raw = ['mystery_slot', 'unknown_thing', 'zzz_placeholder']
    for (const slot of raw) {
      expect(knownSlotLabels([slot])).toEqual([])
      expect(scaffoldSlotLabel(slot, 0)).not.toContain(slot)
      expect(slotLabelForLearner(slot)).toBe('这一项')
    }
  })
})
