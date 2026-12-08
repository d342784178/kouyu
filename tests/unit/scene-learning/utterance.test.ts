/**
 * src/lib/scene-learning/utterance.ts 单元测试
 * 覆盖：单句即时分析辅助函数
 * - normalizeForCompare 文本归一化
 * - wordOverlapRatio 词级重合率
 * - pickPronunciationReference 对齐基准选择（自对齐 vs 目标句）
 * - normalizeExpressionAnalysis 表达分析兜底
 * - MIN_PCM_BYTES_FOR_ASSESSMENT 极短音频阈值
 */

import { describe, it, expect } from 'vitest'
import {
  normalizeForCompare,
  wordOverlapRatio,
  pickPronunciationReference,
  normalizeExpressionAnalysis,
  MIN_PCM_BYTES_FOR_ASSESSMENT,
} from '@/lib/scene-learning/utterance'
import type { ExpressionAnalysis } from '@/types'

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

describe('normalizeExpressionAnalysis', () => {
  it('无数据时不伪造语法/地道判定', () => {
    const result = normalizeExpressionAnalysis(undefined)
    expect(result.correct).toBeUndefined()
    expect(result.natural).toBeUndefined()
    expect(result.alternatives).toEqual([])
  })

  it('保留完整表达分析含地道表达列表', () => {
    const raw: ExpressionAnalysis = {
      correct: true,
      natural: false,
      issue: '不够地道',
      betterExpression: 'I would like a coffee',
      explanation: '更礼貌',
      alternatives: [
        { expression: 'Can I get a coffee', scenario: '日常口语' },
      ],
    }
    const result = normalizeExpressionAnalysis(raw)
    expect(result).toEqual(raw)
  })

  it('透传语用层字段（该不该这么说）', () => {
    const raw: ExpressionAnalysis = {
      appropriate: false,
      pragmaticIssue: '对上级用了祈使句',
      pragmaticFix: 'Could you please send it over?',
      pragmaticExplanation: '请求上级办事需要留出拒绝余地',
    }
    const result = normalizeExpressionAnalysis(raw)
    expect(result.appropriate).toBe(false)
    expect(result.pragmaticFix).toBe('Could you please send it over?')
  })

  it('alternatives 非数组时兜底为空数组', () => {
    const raw = { correct: true, natural: true, alternatives: 'bad' } as unknown as ExpressionAnalysis
    const result = normalizeExpressionAnalysis(raw)
    expect(result.alternatives).toEqual([])
  })
})

describe('MIN_PCM_BYTES_FOR_ASSESSMENT', () => {
  it('极短音频阈值为 10KB', () => {
    expect(MIN_PCM_BYTES_FOR_ASSESSMENT).toBe(10 * 1024)
  })
})
