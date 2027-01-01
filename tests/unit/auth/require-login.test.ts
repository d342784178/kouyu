import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getOptionalCurrentUser: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))

vi.mock('@/lib/vocab/server/identity', () => ({
  getOptionalCurrentUser: (...args: unknown[]) => mocks.getOptionalCurrentUser(...args),
}))

vi.mock('next/navigation', () => ({
  redirect: (url: string) => mocks.redirect(url),
}))

import { requireLoginOrRedirect } from '@/lib/auth/require-login'

describe('学习路由登录闸门（requireLoginOrRedirect）', () => {
  beforeEach(() => {
    mocks.getOptionalCurrentUser.mockReset()
    mocks.redirect.mockClear()
  })

  it('未登录：重定向到 /[locale]/login?next= 原学习路径', async () => {
    mocks.getOptionalCurrentUser.mockResolvedValue(null)
    await expect(
      requireLoginOrRedirect('zh', '/zh/scene/s1/sub/x1/learn'),
    ).rejects.toThrow('REDIRECT:/zh/login?next=%2Fzh%2Fscene%2Fs1%2Fsub%2Fx1%2Flearn')
  })

  it('已登录：放行，不重定向', async () => {
    mocks.getOptionalCurrentUser.mockResolvedValue({ id: 'u-1', name: 'Alice' })
    await expect(
      requireLoginOrRedirect('zh', '/zh/scene/s1/sub/x1/learn'),
    ).resolves.toBeUndefined()
    expect(mocks.redirect).not.toHaveBeenCalled()
  })

  it('非法 next 被兜底为该 locale 根路径', async () => {
    mocks.getOptionalCurrentUser.mockResolvedValue(null)
    await expect(requireLoginOrRedirect('en', '//evil.example.com')).rejects.toThrow(
      'REDIRECT:/en/login?next=%2Fen',
    )
  })
})
