import { describe, expect, it } from 'vitest'
import { parseCategoryFilter } from '../filter'
import { CATEGORY_KEYS } from '../types'

describe('parseCategoryFilter', () => {
  it('省略/空串/all 都表示不过滤', () => {
    expect(parseCategoryFilter(null)).toEqual({ ok: true, category: null })
    expect(parseCategoryFilter(undefined)).toEqual({ ok: true, category: null })
    expect(parseCategoryFilter('')).toEqual({ ok: true, category: null })
    expect(parseCategoryFilter('all')).toEqual({ ok: true, category: null })
  })

  it('字典里的全部 category key 都能通过', () => {
    for (const key of CATEGORY_KEYS) {
      expect(parseCategoryFilter(key)).toEqual({ ok: true, category: key })
    }
  })

  it('旧中文值与未知字符串不通过，原样带出供错误 details 使用', () => {
    for (const bad of ['全部', '日常', 'travel2', 'ALL']) {
      expect(parseCategoryFilter(bad)).toEqual({ ok: false, category: bad })
    }
  })
})
