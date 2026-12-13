/**
 * src/lib/scene-learning/utterance.ts 单元测试
 * 覆盖：单句即时分析辅助函数
 * - normalizeForCompare 文本归一化
 * - wordOverlapRatio 词级重合率
 * - pickPronunciationReference 对齐基准选择（自对齐 vs 目标句）
 * - MIN_PCM_BYTES_FOR_ASSESSMENT 极短音频阈值
 */

import { describe, it, expect } from 'vitest'
import {
  normalizeForCompare,
  wordOverlapRatio,
  pickPronunciationReference,
  MIN_PCM_BYTES_FOR_ASSESSMENT,
} from '@/lib/scene-learning/utterance'

describe('normalizeForCompare', () => {
  it('小写化并去除标点', () => {
    expect(normalizeForCompare('Hello, World!')).toBe('hello world')
  })

  it('合并多余空白', () => {
    expect(normalizeForCompare('  I   want   coffee  ')).toBe('i want coffee')
  })

  it('处理中文标点与破折号', () => {
    expect(normalizeForCompare('Hot—please.')).toBe('hot please')
  })
})

describe('wordOverlapRatio', () => {
  it('完全相同为 1', () => {
    expect(wordOverlapRatio('I want coffee', 'I want coffee')).toBe(1)
  })

  it('完全不同为 0', () => {
    expect(wordOverlapRatio('tea please', 'good morning')).toBe(0)
  })

  it('部分重合按比例', () => {
    // 共有 2 词相同，最大长度 4 => 0.5
    expect(wordOverlapRatio('I want hot tea', 'I want cold juice')).toBeCloseTo(0.5)
  })

  it('标点与大小写不影响结果', () => {
    expect(wordOverlapRatio('I Want Coffee!', 'i want coffee')).toBe(1)
  })

  it('空字符串返回 0', () => {
    expect(wordOverlapRatio('', 'hello')).toBe(0)
  })
})

describe('pickPronunciationReference', () => {
  it('高度重合时选用目标句（跟读型）', () => {
    const result = pickPronunciationReference('I would like a hot coffee', [
      'I would like a hot coffee',
      'Something else',
    ])
    expect(result.basis).toBe('target')
    expect(result.text).toBe('I would like a hot coffee')
  })

  it('自由回答时基于用户自己识别的文本（自对齐）', () => {
    const result = pickPronunciationReference('Could I get a large latte please', [
      'Hot coffee please',
    ])
    expect(result.basis).toBe('self')
    expect(result.text).toBe('Could I get a large latte please')
  })

  it('无参考句时自对齐', () => {
    const result = pickPronunciationReference('Any free answer', [])
    expect(result.basis).toBe('self')
    expect(result.text).toBe('Any free answer')
  })

  it('多候选中选重合度最高者', () => {
    const result = pickPronunciationReference('a hot coffee please', [
      'cold tea',
      'a hot coffee please',
    ])
    expect(result.basis).toBe('target')
    expect(result.text).toBe('a hot coffee please')
  })
})

describe('MIN_PCM_BYTES_FOR_ASSESSMENT', () => {
  it('极短音频阈值为 10KB', () => {
    expect(MIN_PCM_BYTES_FOR_ASSESSMENT).toBe(10 * 1024)
  })
})
