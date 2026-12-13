import { describe, expect, it } from 'vitest'
import { createGenerationGuard } from '@/lib/vocab/book-guard'

describe('createGenerationGuard', () => {
  it('每次 bump 递增，首个代数为 1', () => {
    const g = createGenerationGuard()
    expect(g.bump('a')).toBe(1)
    expect(g.bump('a')).toBe(2)
  })

  it('不同 key 的代数互不影响', () => {
    const g = createGenerationGuard()
    const a = g.bump('a')
    g.bump('b')
    expect(g.isCurrent('a', a)).toBe(true)
  })

  it('bump 之后旧代数失效（add 响应晚到被丢弃）', () => {
    const g = createGenerationGuard()
    const addGen = g.bump('sw')
    const removeGen = g.bump('sw')
    expect(g.isCurrent('sw', addGen)).toBe(false)
    expect(g.isCurrent('sw', removeGen)).toBe(true)
  })

  it('从未 bump 过的 key：只有代数 0 才算当前', () => {
    const g = createGenerationGuard()
    expect(g.isCurrent('never', 0)).toBe(true)
    expect(g.isCurrent('never', 1)).toBe(false)
  })

  it('reset 后全部代数归零', () => {
    const g = createGenerationGuard()
    const gen = g.bump('a')
    g.reset()
    expect(g.isCurrent('a', gen)).toBe(false)
    expect(g.bump('a')).toBe(1)
  })
})
