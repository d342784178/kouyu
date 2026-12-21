/**
 * 学习流程浏览器历史协议（`__studyView` / `__studyBackGuard`）的纯函数契约。
 *
 * 这层协议被三个阶段的页面共用：阶段间推进写 `__studyView`，后退守卫写哨兵标记。
 * Next.js 会把自己的 `__NA` / 路由树字段合并进同一条 state，所以每个函数都必须
 * 在「保留外部字段」的前提下读写自己的命名空间，不能整体覆盖。
 */
import { describe, expect, it } from 'vitest'
import {
  BACK_GUARD_KEY,
  STUDY_VIEW_KEY,
  hasBackGuard,
  readBackGuardMark,
  readStudyView,
  withBackGuard,
  withStudyView,
  withoutBackGuard,
} from '@/lib/scene-learning/study-history'

const NEXT_STATE = {
  __NA: true,
  __PRIVATE_NEXTJS_INTERNALS_TREE: [{ children: ['x'] }],
}

describe('useStudyView 协议', () => {
  it('读取合法的视图值，非法值与缺失一律返回 null', () => {
    expect(readStudyView({ [STUDY_VIEW_KEY]: 'dialogue' })).toBe('dialogue')
    expect(readStudyView({ [STUDY_VIEW_KEY]: 'review' })).toBe('review')
    expect(readStudyView({ [STUDY_VIEW_KEY]: 'practice' })).toBe('practice')
    expect(readStudyView({ [STUDY_VIEW_KEY]: 'unknown' })).toBeNull()
    expect(readStudyView({ [STUDY_VIEW_KEY]: 3 })).toBeNull()
    expect(readStudyView(null)).toBeNull()
    expect(readStudyView('string')).toBeNull()
    expect(readStudyView([])).toBeNull()
  })

  it('写入时保留 Next.js 内部字段，且不同条目互不共享引用', () => {
    const base = { ...NEXT_STATE }
    const next = withStudyView(base, 'dialogue')
    expect(next).toMatchObject(NEXT_STATE)
    expect(next[STUDY_VIEW_KEY]).toBe('dialogue')
    expect(base).not.toHaveProperty(STUDY_VIEW_KEY)

    const chained = withStudyView(withStudyView(base, 'practice'), 'review')
    expect(chained[STUDY_VIEW_KEY]).toBe('review')
    expect(readStudyView(chained)).toBe('review')
  })

  it('允许以 null 为底，写入后成为可读的普通对象', () => {
    const next = withStudyView(null, 'practice')
    expect(readStudyView(next)).toBe('practice')
    expect(withStudyView(undefined, 'review')).toEqual({ [STUDY_VIEW_KEY]: 'review' })
  })
})

describe('useBackGuard 哨兵协议', () => {
  const AT = '/scene/s1/sub/sub1/learn?retry=a,b'

  it('哨兵标记按页面 URL 精确匹配', () => {
    const state = withBackGuard({ ...NEXT_STATE }, AT)
    expect(readBackGuardMark(state)).toEqual({ at: AT })
    expect(hasBackGuard(state, AT)).toBe(true)
    expect(hasBackGuard(state, '/scene/s1/sub/sub1/learn')).toBe(false)
    expect(hasBackGuard({ ...NEXT_STATE }, AT)).toBe(false)
    expect(hasBackGuard(null, AT)).toBe(false)
  })

  it('残留的哨兵值形状不对时视为没有守卫', () => {
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: { at: 42 } })).toBeNull()
    expect(readBackGuardMark({ [BACK_GUARD_KEY]: 'x' })).toBeNull()
  })

  it('剥离哨兵时同时保留视图与 Next.js 字段，且不改原对象', () => {
    const state = withStudyView(withBackGuard({ ...NEXT_STATE }, AT), 'dialogue')
    const stripped = withoutBackGuard(state)
    expect(stripped).not.toHaveProperty(BACK_GUARD_KEY)
    expect(stripped[STUDY_VIEW_KEY]).toBe('dialogue')
    expect(stripped).toMatchObject(NEXT_STATE)
    expect(state).toHaveProperty(BACK_GUARD_KEY)
    expect(withoutBackGuard(null)).toEqual({})
  })

  it('哨兵与视图两个命名空间互不覆盖', () => {
    const guarded = withBackGuard(withStudyView(null, 'review'), AT)
    expect(readStudyView(guarded)).toBe('review')
    expect(hasBackGuard(guarded, AT)).toBe(true)
    expect(readStudyView(withBackGuard({ [STUDY_VIEW_KEY]: 'practice' }, AT))).toBe('practice')
  })
})
