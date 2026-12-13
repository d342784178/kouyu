/**
 * 难度归一化的边界测试。
 *
 * 为什么值得单独钉一条：难度是**从 URL / HTTP body 进来**的外部输入，
 * 而下游（TTS 语速配置、/api/open-test/speech 校验）只认三档。
 * 一旦某个入口用 `as DifficultyLevel` 强转，"未知值"就会伪装成合法类型，
 * 一路带到 TTS 才被 400 打回，最终表现成"整段朗读没有声音、界面毫无提示"。
 * 所以归一函数必须在边界处对任何垃圾输入都给出三档之一。
 */
import { describe, it, expect } from 'vitest'
import { normalizeDifficultyLevel } from '@/lib/conversation/difficulty-classifier'

describe('normalizeDifficultyLevel', () => {
  it('合法三档原样返回', () => {
    expect(normalizeDifficultyLevel('easy')).toBe('easy')
    expect(normalizeDifficultyLevel('medium')).toBe('medium')
    expect(normalizeDifficultyLevel('hard')).toBe('hard')
  })

  it('旧链接里的 beginner 归一为默认档 medium（正是那次 TTS 全 400 的来源）', () => {
    expect(normalizeDifficultyLevel('beginner')).toBe('medium')
  })

  it('大小写与空格不被猜成合法值，一律落默认档', () => {
    expect(normalizeDifficultyLevel('EASY')).toBe('medium')
    expect(normalizeDifficultyLevel(' easy ')).toBe('medium')
  })

  it('缺失输入（null / undefined / 空串）落默认档，而不是 undefined 泄到下游', () => {
    expect(normalizeDifficultyLevel(null)).toBe('medium')
    expect(normalizeDifficultyLevel(undefined)).toBe('medium')
    expect(normalizeDifficultyLevel('')).toBe('medium')
  })

  it('非字符串输入（数字 / 对象）同样落默认档', () => {
    expect(normalizeDifficultyLevel(1)).toBe('medium')
    expect(normalizeDifficultyLevel({ level: 'hard' })).toBe('medium')
  })
})
