/**
 * 主题封面兜底链（唯一真源）。
 *
 * 链的顺序是契约的一部分：数据库 `cover_image` → 按 id 的策展图 → 分类兜底 → 默认图。
 * 顺序被改（例如把分类兜底提到 id 之前）不会在界面上立刻暴露，只会让「策展过图」的
 * 主题悄悄换成同类的另一张图，所以这里逐级钉住。
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_TOPIC_COVER, resolveTopicCover } from '@/lib/scene-learning/topic-cover'

describe('resolveTopicCover 四级兜底', () => {
  it('数据库有 cover_image 时优先用它（压过策展图）', () => {
    expect(
      resolveTopicCover({
        id: 'travel.airport',
        category: 'travel',
        coverImage: '/images/topics/custom.webp',
      }),
    ).toBe('/images/topics/custom.webp')
  })

  it('cover_image 为空串 / null 时落到按 id 的策展图', () => {
    const curated = '/images/scene-topics/travel.airport.webp'
    expect(resolveTopicCover({ id: 'travel.airport', category: 'travel', coverImage: '' })).toBe(curated)
    expect(resolveTopicCover({ id: 'travel.airport', category: 'travel', coverImage: '   ' })).toBe(curated)
    expect(resolveTopicCover({ id: 'travel.airport', category: 'travel', coverImage: null })).toBe(curated)
    expect(resolveTopicCover({ id: 'travel.airport', category: 'travel' })).toBe(curated)
  })

  it('未策展的新主题落到同类兜底图（不是默认图）', () => {
    expect(resolveTopicCover({ id: 'travel.railway', category: 'travel' })).toBe(
      '/images/scene-topics/travel.attraction.webp',
    )
    expect(resolveTopicCover({ id: 'food.breakfast', category: 'food' })).toBe(
      '/images/scene-topics/food.restaurant.webp',
    )
  })

  it('未知分类落到默认图', () => {
    expect(resolveTopicCover({ id: 'unknown.id', category: 'unknown' })).toBe(DEFAULT_TOPIC_COVER)
  })

  it('任何输入都返回非空地址（列表与详情不会出现无图卡片）', () => {
    const inputs = [
      { id: 'travel.airport', category: 'travel' },
      { id: 'travel.airport', category: 'travel', coverImage: '   ' },
      { id: '', category: '' },
    ]
    for (const input of inputs) {
      expect(resolveTopicCover(input).trim().length).toBeGreaterThan(0)
    }
  })
})
