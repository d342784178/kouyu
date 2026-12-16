import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'

// 检查器真源：正式生成脚本导出的 v4 修复版 check()
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { check } = require('../../../prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs') as {
  check: (obj: unknown, t: unknown) => string[]
}

const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'v4', name), 'utf8'))

// 任务规格取自正式 spec；这里只需要驱动 check() 的类型/moves/qa
const spec = JSON.parse(readFileSync(path.join(__dirname, '..', '..', '..', 'prepare', 'scene-v4', 'data', 'sub-scenes-v4', 'specs', 'travel_055.spec.json'), 'utf8'))
const taskOf = (key: string) => spec.subScenes.find((t: { key: string }) => t.key === key)

describe('v4 子场景生成检查器', () => {
  it('通过两个已人工审读的 golden 产物（INITIATING + RESPONDING）', () => {
    expect(check(fixture('travel_055_sub_1.json'), taskOf('travel_055_sub_1'))).toEqual([])
    expect(check(fixture('travel_055_sub_5.json'), taskOf('travel_055_sub_5'))).toEqual([])
  })

  it('捕获 polite 仅靠 please 凑数（根因修复的回归点）', () => {
    const obj = fixture('travel_055_sub_5.json')
    const responses = obj.subScene.communicationMoves[0].acceptedResponses
    responses[1] = { text: 'Please let me say thank you for the directions.', register: 'polite' }
    const errs = check(obj, taskOf('travel_055_sub_5'))
    expect(errs.some(e => e.includes('polite 仅靠 please 凑数'))).toBe(true)
  })

  it('捕获 INITIATING partnerPrompts 未承接原语料的具体信息', () => {
    const obj = fixture('travel_055_sub_1.json')
    for (const m of obj.subScene.communicationMoves) {
      m.partnerPrompts = [
        { text: 'Yes?', style: 'full' },
        { text: 'What is it?', style: 'reduced' },
        { text: 'Can I help you?', style: 'reordered' }
      ]
    }
    const errs = check(obj, taskOf('travel_055_sub_1'))
    expect(errs.some(e => e.includes('partnerPrompts 整体未承接原语料'))).toBe(true)
  })

  it('动作 id 与顺序必须与 spec 严格一致', () => {
    const obj = fixture('travel_055_sub_1.json')
    obj.subScene.communicationMoves.reverse()
    const errs = check(obj, taskOf('travel_055_sub_1'))
    expect(errs.some(e => e.includes('动作 id/顺序'))).toBe(true)
  })

  it('捕获超过 12 词的回答与 B1+ 表达', () => {
    const obj = fixture('travel_055_sub_5.json')
    obj.subScene.communicationMoves[0].acceptedResponses[0].text =
      'I would appreciate it if you could tell me how to get there, thank you.'
    const errs = check(obj, taskOf('travel_055_sub_5'))
    expect(errs.some(e => e.includes('超过 12 词'))).toBe(true)
    expect(errs.some(e => e.includes('B1+ 结构'))).toBe(true)
  })
});
