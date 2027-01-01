import { describe, expect, it } from 'vitest'
import { filterBookItems, RECENT_WINDOW_MS } from '@/lib/vocab/book-filter'
import type { VocabBookItem } from '@/lib/vocab/types'

const NOW = Date.parse('2026-12-12T00:00:00.000Z')

function item(over: Partial<VocabBookItem> = {}): VocabBookItem {
  return {
    sw: 'reservation',
    word: 'reservation',
    phonetic: 'ˌrezəˈveɪʃn',
    meaning: 'n. 预订\n保留',
    isIelts: false,
    sceneId: null,
    sceneName: null,
    sentence: null,
    createdAt: new Date(NOW - 1000).toISOString(),
    ...over,
  }
}

describe('filterBookItems', () => {
  it('默认全量返回，不改变顺序', () => {
    const items = [item({ sw: 'a', word: 'a' }), item({ sw: 'b', word: 'b' })]
    expect(filterBookItems(items, { now: NOW }).map((i) => i.sw)).toEqual(['a', 'b'])
  })

  it('ielts 筛选只留雅思词', () => {
    const items = [item({ sw: 'a', isIelts: true }), item({ sw: 'b', isIelts: false })]
    expect(filterBookItems(items, { filter: 'ielts', now: NOW }).map((i) => i.sw)).toEqual(['a'])
  })

  it('recent 只留窗口内的词', () => {
    const items = [
      item({ sw: 'fresh', createdAt: new Date(NOW - 1000).toISOString() }),
      item({ sw: 'stale', createdAt: new Date(NOW - RECENT_WINDOW_MS - 1000).toISOString() }),
    ]
    expect(filterBookItems(items, { filter: 'recent', now: NOW }).map((i) => i.sw)).toEqual(['fresh'])
  })

  it('createdAt 解析失败时不把条目藏起来', () => {
    const items = [item({ sw: 'broken', createdAt: 'not-a-date' })]
    expect(filterBookItems(items, { filter: 'recent', now: NOW }).map((i) => i.sw)).toEqual(['broken'])
  })

  it('搜索匹配词形，忽略大小写', () => {
    const items = [item({ sw: 'reservation', word: 'reservation' }), item({ sw: 'menu', word: 'menu' })]
    expect(filterBookItems(items, { q: 'RESERV', now: NOW }).map((i) => i.sw)).toEqual(['reservation'])
  })

  it('搜索也匹配当前语言释义（含第二条释义）', () => {
    const items = [item({ sw: 'reservation' }), item({ sw: 'menu', word: 'menu', meaning: 'n. 菜单' })]
    expect(filterBookItems(items, { q: '菜单', now: NOW }).map((i) => i.sw)).toEqual(['menu'])
    expect(filterBookItems(items, { q: '保留', now: NOW }).map((i) => i.sw)).toEqual(['reservation'])
  })

  it('translation 为 null 时不抛错', () => {
    const items = [item({ meaning: null })]
    expect(() => filterBookItems(items, { q: 'x', now: NOW })).not.toThrow()
  })

  it('空白查询等于不筛', () => {
    const items = [item({ sw: 'a' }), item({ sw: 'b' })]
    expect(filterBookItems(items, { q: '   ', now: NOW })).toHaveLength(2)
  })

  it('筛选与搜索同时生效', () => {
    const items = [
      item({ sw: 'a', word: 'apple', isIelts: true }),
      item({ sw: 'b', word: 'apricot', isIelts: false }),
    ]
    expect(filterBookItems(items, { filter: 'ielts', q: 'ap', now: NOW }).map((i) => i.sw)).toEqual(['a'])
  })
})
