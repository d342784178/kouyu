import { describe, expect, it } from 'vitest'
import { deriveSubSceneState, pickContinueTarget } from '@/lib/scene-learning/scene-progress'

const base = { id: 's1', order: 1, name: '环节一', lastAttemptAt: null as string | null }

describe('deriveSubSceneState', () => {
  it('没有题目算未开始', () => {
    expect(deriveSubSceneState(null)).toBe('todo')
    expect(deriveSubSceneState({ total: 0, attempted: 0, passed: 0 })).toBe('todo')
  })

  it('有题目但没练过算未开始', () => {
    expect(deriveSubSceneState({ total: 4, attempted: 0, passed: 0 })).toBe('todo')
  })

  it('练过但没全对算进行中', () => {
    expect(deriveSubSceneState({ total: 4, attempted: 2, passed: 1 })).toBe('active')
  })

  it('全题通过算已完成（重做多出的作答不影响）', () => {
    expect(deriveSubSceneState({ total: 4, attempted: 4, passed: 4 })).toBe('done')
    expect(deriveSubSceneState({ total: 4, attempted: 6, passed: 4 })).toBe('done')
  })
})

describe('pickContinueTarget', () => {
  it('优先最近练过但没练完的环节', () => {
    const target = pickContinueTarget([
      { ...base, id: 's1', order: 1, practice: { total: 4, attempted: 4, passed: 4 }, lastAttemptAt: '2026-12-13T10:00:00.000Z' },
      { ...base, id: 's2', order: 2, practice: { total: 4, attempted: 1, passed: 1 }, lastAttemptAt: '2026-12-12T10:00:00.000Z' },
      { ...base, id: 's3', order: 3, practice: { total: 4, attempted: 2, passed: 2 }, lastAttemptAt: '2026-12-13T11:00:00.000Z' },
    ])
    expect(target?.id).toBe('s3')
  })

  it('都没练过时回到第一个未完成环节', () => {
    const target = pickContinueTarget([
      { ...base, id: 's1', order: 1, practice: { total: 4, attempted: 4, passed: 4 }, lastAttemptAt: '2026-12-13T10:00:00.000Z' },
      { ...base, id: 's2', order: 2, practice: { total: 4, attempted: 0, passed: 0 }, lastAttemptAt: null },
      { ...base, id: 's3', order: 3, practice: { total: 4, attempted: 0, passed: 0 }, lastAttemptAt: null },
    ])
    expect(target?.id).toBe('s2')
  })

  it('忽略没有题目的环节', () => {
    const target = pickContinueTarget([
      { ...base, id: 's1', order: 1, practice: null, lastAttemptAt: '2026-12-13T10:00:00.000Z' },
      { ...base, id: 's2', order: 2, practice: { total: 4, attempted: 0, passed: 0 }, lastAttemptAt: null },
    ])
    expect(target?.id).toBe('s2')
  })

  it('已完成的环节不算候选，全部完成返回 null', () => {
    expect(pickContinueTarget([
      { ...base, id: 's1', order: 1, practice: { total: 4, attempted: 4, passed: 4 }, lastAttemptAt: '2026-12-13T10:00:00.000Z' },
    ])).toBeNull()
  })
})
