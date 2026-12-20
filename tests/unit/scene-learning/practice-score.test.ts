import { describe, it, expect } from 'vitest'
import { derivePracticeScore, MIN_PASS_RATE, nextQuestionIndex } from '@/lib/scene-learning/practice-score'

describe('derivePracticeScore', () => {
  it('分母永远是总题数，不是已答数', () => {
    // 这正是修复前练习页的口径：passed/answered 会给出 100%
    const s = derivePracticeScore({ total: 4, attempted: 2, passed: 2 })
    expect(s.passRate).toBe(0.5)
    expect(s.passPercent).toBe(50)
    // 同一份数据在两种口径下必须是同一个结论
    expect(s.passed).toBe(2)
    expect(s.total).toBe(4)
  })

  it('补练没通过的题之后，通过率不会因为分母缩小而被抬高', () => {
    // 4 题答对 2 题 -> 补练未通过的 2 题，其中答对 1 题
    const before = derivePracticeScore({ total: 4, attempted: 4, passed: 2 })
    const after = derivePracticeScore({ total: 4, attempted: 4, passed: 3 })
    expect(before.passPercent).toBe(50)
    expect(after.passPercent).toBe(75)
    expect(after.gateOpen).toBe(true)
  })

  it('跳过算练过但不算通过', () => {
    const s = derivePracticeScore({ total: 3, attempted: 3, passed: 1 })
    expect(s.state).toBe('active')
    expect(s.remaining).toBe(2)
    expect(s.gateOpen).toBe(false)
  })

  it('全对是 done，一道没练是 todo，练过没全对是 active', () => {
    expect(derivePracticeScore({ total: 2, attempted: 2, passed: 2 }).state).toBe('done')
    expect(derivePracticeScore({ total: 2, attempted: 0, passed: 0 }).state).toBe('todo')
    expect(derivePracticeScore({ total: 2, attempted: 1, passed: 0 }).state).toBe('active')
  })

  it('没有题目时不开闸，也不会算出 NaN', () => {
    const s = derivePracticeScore({ total: 0, attempted: 0, passed: 0 })
    expect(s.passRate).toBe(0)
    expect(Number.isNaN(s.passRate)).toBe(false)
    // 分母为 0 就放行，等于把"没内容"当成"已完成"
    expect(s.gateOpen).toBe(false)
    expect(s.state).toBe('todo')
  })

  it('脏数据不会算出超过 100% 或负数', () => {
    const s = derivePracticeScore({ total: 2, attempted: 9, passed: 9 })
    expect(s.attempted).toBe(2)
    expect(s.passed).toBe(2)
    expect(s.passPercent).toBe(100)
    const n = derivePracticeScore({ total: 2, attempted: -1, passed: -3 })
    expect(n.attempted).toBe(0)
    expect(n.passed).toBe(0)
  })

  it('门槛就是 MIN_PASS_RATE，边界值放行', () => {
    // 10 题答对 7 题 = 恰好 70%
    expect(derivePracticeScore({ total: 10, attempted: 10, passed: 7 }).gateOpen).toBe(MIN_PASS_RATE <= 0.7)
    expect(derivePracticeScore({ total: 10, attempted: 10, passed: 6 }).gateOpen).toBe(false)
  })

  // 浏览器实测：快速连点「下一题」会让下标越过队列长度，而完成标志仍是 false，
  // 练习页两个分支都不渲染，整屏空白。完成态由下标派生后，夹紧上限是唯一防线。
  it('答题推进夹紧在队列长度，连点不会越界', () => {
    expect(nextQuestionIndex(0, 4)).toBe(1)
    expect(nextQuestionIndex(3, 4)).toBe(4)
    // 已走完时再推进仍停在上限——这正是「已完成」的判据
    expect(nextQuestionIndex(4, 4)).toBe(4)
    expect(nextQuestionIndex(99, 4)).toBe(4)
  })

  it('空队列推进后停在 0，不会变成负数', () => {
    expect(nextQuestionIndex(0, 0)).toBe(0)
    expect(nextQuestionIndex(-5, 0)).toBe(0)
  })
})
