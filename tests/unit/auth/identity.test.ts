import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}))

vi.mock('@/lib/auth/server', () => ({
  auth: {
    api: {
      getSession: (...args: unknown[]) => mocks.getSession(...args),
    },
  },
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}))

import { getCurrentUser, getOptionalCurrentUser } from '@/lib/vocab/server/identity'
import { UnauthorizedError } from '@/lib/auth/errors'

describe('身份解析（identity）：会话是唯一真源，未登录不回退 local-default', () => {
  beforeEach(() => {
    mocks.getSession.mockReset()
  })

  it('无会话：可选身份为 null，强制身份抛 UnauthorizedError（不返回任何默认用户）', async () => {
    mocks.getSession.mockResolvedValue(null)
    await expect(getOptionalCurrentUser()).resolves.toBeNull()
    await expect(getCurrentUser()).rejects.toBeInstanceOf(UnauthorizedError)
  })

  it('有会话：返回会话用户；name 为空时回退 email', async () => {
    mocks.getSession.mockResolvedValueOnce({
      user: { id: 'u-1', name: 'Alice', email: 'alice@example.com' },
    })
    await expect(getCurrentUser()).resolves.toEqual({ id: 'u-1', name: 'Alice' })

    mocks.getSession.mockResolvedValueOnce({
      user: { id: 'u-2', name: '  ', email: 'bob@example.com' },
    })
    await expect(getCurrentUser()).resolves.toEqual({ id: 'u-2', name: 'bob@example.com' })
  })

  it('会话对象缺少 user.id 视为未登录', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: '', name: 'ghost', email: 'g@example.com' } })
    await expect(getOptionalCurrentUser()).resolves.toBeNull()
  })
})
