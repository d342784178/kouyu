import { describe, expect, it } from 'vitest'
import { resolveWordView } from '@/lib/vocab/view'
import type { LocalizedWordEntry } from '@/lib/vocab/types'

function entry(id: string): LocalizedWordEntry {
  return {
    id,
    word: id,
    type: 'word',
    phonetic: null,
    phoneticUs: null,
    meaning: `n. ${id} 的释义`,
    definition: null,
    examples: [],
    frequency: 0,
    bnc: 0,
    tags: [],
    isIelts: false,
    collins: null,
    oxford: false,
    exchange: null,
    source: 'ecdict',
  }
}

/** 用一个 Map 造缓存读函数：值 undefined 表示没查过，null 表示查过但没有 */
function cache(entries: Record<string, LocalizedWordEntry | null | undefined>) {
  return (key: string) => entries[key]
}

const base = { word: 'well-known', key: 'wellknown', fallbackKeys: ['well', 'known'] as const }

describe('resolveWordView', () => {
  it('主键命中时直接 ready，不标 fallbackFrom', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: [...base.fallbackKeys],
      get: cache({ wellknown: entry('wellknown') }),
      failedKeys: new Set(),
    })
    expect(view.status).toBe('ready')
    if (view.status !== 'ready') throw new Error('unreachable')
    expect(view.entry.id).toBe('wellknown')
    expect(view.fallbackFrom).toBeUndefined()
  })

  it('主键查无时按回退链命中，并标注 fallbackFrom', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: [...base.fallbackKeys],
      get: cache({ wellknown: null, well: entry('well'), known: entry('known') }),
      failedKeys: new Set(),
    })
    expect(view.status).toBe('ready')
    if (view.status !== 'ready') throw new Error('unreachable')
    expect(view.entry.id).toBe('well')
    expect(view.fallbackFrom).toBe('well')
  })

  it('主键仍在途时是 loading，不是 notfound', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: [],
      get: cache({}),
      failedKeys: new Set(),
    })
    expect(view.status).toBe('loading')
  })

  it('回退键在途、主键失败时仍是 loading（别提前给重试按钮）', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: ['well'],
      get: cache({}),
      failedKeys: new Set(['wellknown']),
    })
    expect(view.status).toBe('loading')
  })

  it('主键与回退键都查过且都没有时才 notfound', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: ['well', 'known'],
      get: cache({ wellknown: null, well: null, known: null }),
      failedKeys: new Set(),
    })
    expect(view.status).toBe('notfound')
  })

  it('全部失败时是 error（可重试）', () => {
    const view = resolveWordView({
      ...base,
      fallbackKeys: ['well'],
      get: cache({}),
      failedKeys: new Set(['wellknown', 'well']),
    })
    expect(view.status).toBe('error')
  })

  it('回退键里的空串被跳过', () => {
    const view = resolveWordView({
      word: "don't",
      key: 'dont',
      fallbackKeys: ['', 'do', 'not'],
      get: cache({ dont: null, do: entry('do') }),
      failedKeys: new Set(),
    })
    expect(view.status).toBe('ready')
    if (view.status !== 'ready') throw new Error('unreachable')
    expect(view.fallbackFrom).toBe('do')
  })
})
