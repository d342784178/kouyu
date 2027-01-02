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
import { DisabledUserError, UnauthorizedError } from '@/lib/auth/errors'

const base = { role: 'user', banned: false, quotaLlmTokens: null, quotaTtsChars: null, quotaAsrSeconds: null }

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
    await expect(getCurrentUser()).resolves.toEqual({ ...base, id: 'u-1', name: 'Alice' })

    mocks.getSession.mockResolvedValueOnce({
      user: { id: 'u-2', name: '  ', email: 'bob@example.com' },
    })
    await expect(getCurrentUser()).resolves.toEqual({ ...base, id: 'u-2', name: 'bob@example.com' })
  })

  it('会话对象缺少 user.id 视为未登录', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: '', name: 'ghost', email: 'g@example.com' } })
    await expect(getOptionalCurrentUser()).resolves.toBeNull()
  })

  it('banned=true：可选身份按游客处理（公开页不 500），强制身份抛 DisabledUserError', async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: 'u-ban', name: 'Banned', email: 'b@example.com', banned: true, role: 'user' },
    })
    await expect(getOptionalCurrentUser()).resolves.toBeNull()
    await expect(getCurrentUser()).rejects.toBeInstanceOf(DisabledUserError)
  })

  it('admin 角色透出，供服务端 layout 与 withAdmin 校验', async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: 'u-admin', name: 'Admin', email: 'a@example.com', role: 'admin', banned: false },
    })
    await expect(getCurrentUser()).resolves.toEqual({ ...base, id: 'u-admin', name: 'Admin', role: 'admin' })
  })

  it('三维额度从会话透出', async () => {
    mocks.getSession.mockResolvedValue({
      user: {
        id: 'u-q',
        name: 'Quota',
        email: 'q@example.com',
        role: 'user',
        banned: false,
        quotaLlmTokens: 100000,
        quotaTtsChars: 5000,
        quotaAsrSeconds: 300,
      },
    })
    await expect(getCurrentUser()).resolves.toEqual({
      ...base,
      id: 'u-q',
      name: 'Quota',
      quotaLlmTokens: 100000,
      quotaTtsChars: 5000,
      quotaAsrSeconds: 300,
    })
  })
})
