/**
 * 学习流程后退守卫 state 协议（`__studyBackGuard`）的纯函数契约。
 *
 * 拆分页面后一级导航换 URL 由浏览器自己压历史，业务层只剩这一份
 * history.state 命名空间：同 URL 哨兵标记。Next.js 会把自己的 `__NA` /
 * 路由树字段合并进同一条 state，所以每个函数都必须在「保留外部字段」的前提下
 * 读写自己的命名空间，不能整体覆盖。
 */
import { describe, expect, it } from 'vitest'
import {
  BACK_GUARD_KEY,
  hasBackGuard,
  readBackGuardMark,
  withBackGuard,
} from '@/lib/scene-learning/study-back-guard'

const NEXT_STATE = {
  __NA: true,
  __PRIVATE_NEXTJS_INTERNALS_TREE: [{ children: ['x'] }],
}

describe('后退守卫哨兵协议', () => {
  const AT = '/scene/s1/sub/sub1/learn?retry=a,b'

  it('哨兵标记按页面 URL 精确匹配', () => {
    const state = withBackGuard({ ...NEXT_STATE }, AT, 3)
    expect(readBackGuardMark(state)).toEqual({ at: AT, base: 3 })
    expect(hasBackGuard(state, AT)).toBe(true)
    expect(hasBackGuard(state, '/scene/s1/sub/sub1/learn')).toBe(false)
    expect(hasBackGuard({ ...NEXT_STATE }, AT)).toBe(false)
    expect(hasBackGuard(null, AT)).toBe(false)
  })

  it('base 是哨兵下方的历史条目数（压哨兵后 length - 1）；缺省 / 非法值不写入但仍可读作旧哨兵', () => {
    expect(readBackGuardMark(withBackGuard(null, AT, 1))).toEqual({ at: AT, base: 1 })
    expect(readBackGuardMark(withBackGuard(null, AT))).toEqual({ at: AT })
    expect(readBackGuardMark(withBackGuard(null, AT, 0))).toEqual({ at: AT })
    expect(readBackGuardMark(withBackGuard(null, AT, Number.NaN))).toEqual({ at: AT })
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: { at: AT, base: 4 } })).toEqual({ at: AT, base: 4 })
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: { at: AT, base: '1' } })).toEqual({ at: AT })
  })

  it('写入时保留 Next.js 内部字段与任意额外字段，且不改原对象', () => {
    const base = { ...NEXT_STATE }
    const next = withBackGuard(base, AT, 2)
    expect(next).toMatchObject(NEXT_STATE)
    expect(next[BACK_GUARD_KEY]).toEqual({ at: AT, base: 2 })
    expect(base).not.toHaveProperty(BACK_GUARD_KEY)
    expect(withBackGuard({ ...NEXT_STATE, other: 1 }, AT)).toMatchObject({ other: 1, ...NEXT_STATE })
  })

  it('以 null / 非对象为底时写入后仍是可读的普通对象', () => {
    expect(withBackGuard(null, AT)).toEqual({ [BACK_GUARD_KEY]: { at: AT } })
    expect(withBackGuard('bad', AT)).toEqual({ [BACK_GUARD_KEY]: { at: AT } })
    expect(withBackGuard([1, 2], AT)).toEqual({ [BACK_GUARD_KEY]: { at: AT } })
    expect(hasBackGuard(withBackGuard(null, AT), AT)).toBe(true)
  })

  it('残留的哨兵值形状不对时视为没有守卫', () => {
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: { at: 42 } })).toBeNull()
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: 'x' })).toBeNull()
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: null })).toBeNull()
    expect(readBackGuardMark([])).toBeNull()
  })
})
