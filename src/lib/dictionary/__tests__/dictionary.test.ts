import { describe, expect, it, vi, afterEach } from 'vitest'
import { translate } from '../translate'
import { groupEntries, emptySnapshot } from '../snapshot'
import { isCategoryKey, isDictionaryType, isSceneDifficultyKey } from '../types'
import type { DictionaryEntry, DictionaryMap, DictionarySnapshot } from '../types'

function entry(partial: Partial<DictionaryEntry> & Pick<DictionaryEntry, 'type' | 'key'>): DictionaryEntry {
  return { label: '', sortOrder: 0, extra: {}, ...partial }
}

function snapshotOf(entries: DictionaryEntry[]): DictionarySnapshot {
  return groupEntries(entries)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('translate 回退链', () => {
  const snap = snapshotOf([
    entry({ type: 'scene-category', key: 'travel', label: '出国旅行', sortOrder: 1 }),
    entry({ type: 'scene-category', key: 'food', label: '日常餐饮', sortOrder: 2 }),
    entry({ type: 'scene-difficulty', key: 'beginner', label: '初级', sortOrder: 1 }),
  ])

  it('returns the localized label resolved by the data layer', () => {
    expect(translate(snap, 'scene-category', 'travel')).toBe('出国旅行')
  })

  it('does not maintain a second zh/en fallback in the pure translator', () => {
    expect(translate(snap, 'scene-category', 'travel', 'en')).toBe('出国旅行')
    const englishSnap = snapshotOf([entry({ type: 'scene-category', key: 'travel', label: 'Travel Abroad' })])
    expect(translate(englishSnap, 'scene-category', 'travel', 'en')).toBe('Travel Abroad')
  })

  it('缺失 key 返回 key 本身并告警，不返回空串', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(translate(snap, 'scene-category', 'unknown')).toBe('unknown')
    expect(warn).toHaveBeenCalled()
  })

  it('zh 与 en 都为空时回落 key 并告警', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s = snapshotOf([entry({ type: 'scene-category', key: 'shop', label: '' })])
    expect(translate(s, 'scene-category', 'shop')).toBe('shop')
    expect(warn).toHaveBeenCalled()
  })

  it('空字符串 key 原样返回空串（不是字典缺失）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(translate(snap, 'scene-category', '')).toBe('')
    expect(warn).not.toHaveBeenCalled()
  })

  it('整个字典为空（服务端预取失败）时返回 key 并告警', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(translate(emptySnapshot(), 'scene-difficulty', 'beginner')).toBe('beginner')
    expect(warn).toHaveBeenCalled()
  })
})

describe('groupEntries', () => {
  it('按 type 归并并保持条目顺序（tab 顺序来自 sort_order）', () => {
    const snap = groupEntries([
      entry({ type: 'scene-category', key: 'travel', label: '出国旅行', sortOrder: 1 }),
      entry({ type: 'scene-category', key: 'food', label: '日常餐饮', sortOrder: 2 }),
    ])
    expect(Object.keys(snap['scene-category'])).toEqual(['travel', 'food'])
    expect(snap['scene-difficulty']).toEqual({})
    expect(Object.values(snap['scene-category'] as DictionaryMap)[0].label).toBe('出国旅行')
  })
})

describe('白名单校验', () => {
  it('字典类型只认两个白名单值', () => {
    expect(isDictionaryType('scene-category')).toBe(true)
    expect(isDictionaryType('scene-difficulty')).toBe(true)
    expect(isDictionaryType('difficulty')).toBe(false)
    expect(isDictionaryType(null)).toBe(false)
  })

  it('分类 key 白名单', () => {
    expect(isCategoryKey('travel')).toBe(true)
    expect(isCategoryKey('旅行')).toBe(false)
  })

  it('场景难度 key 白名单（与语音 easy/medium/hard 不同域）', () => {
    expect(isSceneDifficultyKey('beginner')).toBe(true)
    expect(isSceneDifficultyKey('easy')).toBe(false)
  })
})
