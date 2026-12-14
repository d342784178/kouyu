import { describe, expect, it } from 'vitest'
import {
  SLOT_LABEL,
  humanizeJudgeText,
  legalCandidates,
  roleFacts,
  slotLabel,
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
})
