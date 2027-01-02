import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeGrant {
  id: string
  remaining: number
}

const state = vi.hoisted(() => ({
  grants: [] as FakeGrant[],
  selectCount: 0,
}))

vi.mock('@/lib/db', () => {
  const whereResult = (rows: unknown[], ordered?: unknown[]) => {
    const p = Promise.resolve(rows)
    return {
      then: p.then.bind(p),
      orderBy: async () => ordered ?? rows,
    }
  }
  return {
    db: {
      select: () => {
        state.selectCount += 1
        const call = state.selectCount
        return {
          from: () => ({
            where: () => {
              if (call === 1) return whereResult(state.grants)
              // 重读当前操作的一笔余额（简化：取第一笔）
              const g = state.grants[0]
              return whereResult([{ remaining: g ? g.remaining : 0 }])
            },
          }),
        }
      },
      update: () => ({
        set: () => ({
          where: () => ({
            returning: async () => [{ left: 0 }],
          }),
        }),
      }),
    },
  }
})

import { consumeGrants } from '@/lib/usage/grants'

describe('临时额度扣减（grants）：不扣成负值、take<=0 早退', () => {
  beforeEach(() => {
    state.grants = []
    state.selectCount = 0
  })

  it('take <= 0 早退，不触发查询', async () => {
    state.grants = [{ id: 'g1', remaining: 10 }]
    expect(await consumeGrants('u1', 'llm', 0)).toBe(0)
    expect(state.selectCount).toBe(0)
  })

  it('单笔 grant 余额充足时扣减 take 量', async () => {
    state.grants = [{ id: 'g1', remaining: 100 }]
    const consumed = await consumeGrants('u1', 'llm', 12)
    expect(consumed).toBe(12)
  })

  it('grant 余额不足时按剩余量扣减，不为负', async () => {
    state.grants = [{ id: 'g1', remaining: 5 }]
    const consumed = await consumeGrants('u1', 'llm', 12)
    expect(consumed).toBe(5)
  })
})
