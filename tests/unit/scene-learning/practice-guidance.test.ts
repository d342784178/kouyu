import { describe, expect, it } from 'vitest'
import {
  SLOT_KEY,
  humanizeJudgeText,
  knownSlotLabels,
  roleFacts,
  scaffoldSlotLabel,
  slotLabel,
  slotLabelForLearner,
} from '@/lib/scene-learning/practice-guidance'
import { practiceT } from '../../helpers/catalog-translator'

const zh = practiceT.zh
const en = practiceT.en

describe('practice-guidance（翻译器注入，无 locale 分支）', () => {
  it('把内部槽位名翻译成调用方目录语言', () => {
    expect(slotLabel('seat_type', zh)).toBe('座位偏好')
    expect(slotLabel('number', zh)).toBe('用餐人数')
    expect(slotLabel('seat_type', en)).toBe('Seat preference')
    expect(slotLabel('unknown_slot', zh)).toBe('unknown_slot')
    expect(Object.keys(SLOT_KEY)).toContain('name')
    expect(Object.keys(SLOT_KEY)).toContain('first_item')
    expect(Object.keys(SLOT_KEY).length).toBe(78)
  })

  it('角色卡只列有真值的事实，标签来自注入目录', () => {
    expect(roleFacts(['name', 'number'], { name: 'Smith', number: 'two' }, zh)).toEqual([
      { slot: 'name', label: '预订姓名', value: 'Smith' },
      { slot: 'number', label: '用餐人数', value: 'two' },
    ])
    expect(roleFacts(['name'], { name: 'Smith' }, en)[0].label).toBe('Name on the booking')
  })

  it('清洗判定理由里的实现词，不改写语义', () => {
    expect(humanizeJudgeText('你与 slotTruth 中的信息一致，但缺 layer 槽位', zh)).toBe('你与场景信息一致，但缺 layer 信息')
    expect(humanizeJudgeText('与 slotTruth 一致；requiredSlots / missingSlots / 槽位', en)).toBe(
      '与the scenario details一致；required details / missing details / detail',
    )
    expect(humanizeJudgeText('Say the whole sentence.', en)).toBe('Say the whole sentence.')
    expect(humanizeJudgeText('', zh)).toBe('')
  })

  it('未知槽位按位置给出本地化名称，绝不泄漏标识符', () => {
    expect(scaffoldSlotLabel('number', 0, undefined, zh)).toBe('用餐人数')
    expect(scaffoldSlotLabel('count', 0, undefined, zh)).toBe('数量')
    expect(scaffoldSlotLabel('reference_object', 2, undefined, zh)).toBe('参照物')
    expect(scaffoldSlotLabel('mystery_slot', 1, undefined, zh)).toBe('第 2 个空')
    expect(scaffoldSlotLabel('mystery_slot', 1, undefined, en)).toBe('Blank 2')
  })

  it('结果页标题只带目录收录的槽位，未收录的整条丢弃', () => {
    expect(knownSlotLabels(['number', 'count'], undefined, zh)).toEqual(['用餐人数', '数量'])
    expect(knownSlotLabels(['mystery_slot', 'another_unknown'], undefined, zh)).toEqual([])
    expect(knownSlotLabels(['seating_preference', 'position'], undefined, zh)).toEqual(['座位偏好', '位置'])
    expect(knownSlotLabels(['dish'], undefined, en)).toEqual(['Dish'])
  })

  it('多义槽位 side/position 按真值判语境：方向不能说成配菜', () => {
    expect(slotLabelForLearner('side', undefined, zh)).toBe('配菜')
    expect(slotLabelForLearner('side', 'on the right', zh)).toBe('哪一侧')
    expect(slotLabelForLearner('side', 'right', en)).toBe('Which side')
    expect(slotLabelForLearner('side', 'onion rings', zh)).toBe('配菜')
    expect(roleFacts(['side'], { side: 'on the right' }, zh)[0].label).toBe('哪一侧')
    expect(roleFacts(['side'], { side: 'onion rings' }, zh)[0].label).toBe('配菜')
    expect(knownSlotLabels(['side'], { side: 'on the right' }, en)).toEqual(['Which side'])
    expect(scaffoldSlotLabel('side', 1, 'on the right', zh)).toBe('哪一侧')
  })

  it('泄漏回归：任何情况下都不返回原始标识符', () => {
    for (const slot of ['mystery_slot', 'unknown_thing', 'zzz_placeholder']) {
      expect(knownSlotLabels([slot], undefined, zh)).toEqual([])
      expect(scaffoldSlotLabel(slot, 0, undefined, zh)).not.toContain(slot)
      expect(slotLabelForLearner(slot, undefined, zh)).toBe('这一项')
      expect(slotLabelForLearner(slot, undefined, en)).toBe('this detail')
    }
  })

  it('第三语言只传翻译器即可工作，缺失英文兜底由目录合并负责', () => {
    const pseudo = (key: string) => ({
      'slots.seatPreference': 'مقعد',
      'slots.whichSide': 'أي جهة',
      'slots.blankN': 'فراغ {index}',
    } as Record<string, string>)[key] ?? en(key)
    expect(slotLabel('seat_type', pseudo)).toBe('مقعد')
    expect(slotLabelForLearner('side', 'right', pseudo)).toBe('أي جهة')
    expect(scaffoldSlotLabel('mystery_slot', 1, undefined, pseudo)).toBe('فراغ {index}')
  })
})
