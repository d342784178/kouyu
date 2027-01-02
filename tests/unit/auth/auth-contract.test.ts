import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  countRows: vi.fn(async () => 0),
  grantCapacity: vi.fn(async () => 0),
  quotaQueryThrows: false,
}))

vi.mock('@/lib/vocab/server/identity', () => ({
  getCurrentUser: (...args: unknown[]) => mocks.getCurrentUser(...args),
}))

vi.mock('@/lib/db/index', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => {
          if (mocks.quotaQueryThrows) return Promise.reject(new Error('db down'))
          return Promise.resolve([{ used: mocks.countRows(), capacity: mocks.grantCapacity() }])
        },
      }),
    }),
  },
}))

import { withAuth } from '@/lib/auth/api-guard'
import { emailLocaleFromRequest } from '@/lib/auth/email'
import { QuotaExceededError, UnauthorizedError } from '@/lib/auth/errors'
import { isSafeNextPath, loginPath, sanitizeNextPath } from '@/lib/auth/next-path'
import { getServerT } from '@/i18n/messages'

describe('登录回跳路径策略（next-path）', () => {
  it('只接受站内相对路径，拒绝开放重定向形态', () => {
    expect(isSafeNextPath('/zh/scene/s1/sub/x1/learn')).toBe(true)
    expect(isSafeNextPath('/')).toBe(true)
    expect(isSafeNextPath('/zh/scene/s1/sub/x1/learn?retry=a')).toBe(true)
    expect(isSafeNextPath('//evil.example.com')).toBe(false)
    expect(isSafeNextPath('https://evil.example.com')).toBe(false)
    expect(isSafeNextPath('/\\evil.example.com')).toBe(false)
    expect(isSafeNextPath('/%2f%2fevil.example.com')).toBe(false)
    expect(isSafeNextPath('/%5cevil')).toBe(false)
    // ASCII 控制字符（tab/newline/CR）：浏览器 URL 解析会剥离它们，裸字符串检查会被绕过
    expect(isSafeNextPath('/\t/evil.example.com')).toBe(false)
    expect(isSafeNextPath('/%09/evil.example.com')).toBe(false)
    expect(isSafeNextPath('/%0a/evil.example.com')).toBe(false)
    expect(isSafeNextPath('/\r\n/evil.example.com')).toBe(false)
    // 双重编码的斜杠
    expect(isSafeNextPath('/%252f%252fevil.example.com')).toBe(false)
    // 自身/接口路径：登录页回跳到自己会形成套娃循环，/api 不是页面
    expect(isSafeNextPath('/zh/login')).toBe(false)
    expect(isSafeNextPath('/en/login?next=/en')).toBe(false)
    expect(isSafeNextPath('/login')).toBe(false)
    expect(isSafeNextPath('/api/auth/get-session')).toBe(false)
    expect(isSafeNextPath('')).toBe(false)
    expect(isSafeNextPath(null)).toBe(false)
    expect(isSafeNextPath(123)).toBe(false)
    expect(isSafeNextPath('/' + 'a'.repeat(600))).toBe(false)
  })

  it('sanitize 回退到默认值，loginPath 携带 locale 编码 next', () => {
    expect(sanitizeNextPath('https://evil.example.com', '/zh')).toBe('/zh')
    expect(sanitizeNextPath('/zh/scene/a/sub/b/learn', '/zh')).toBe('/zh/scene/a/sub/b/learn')
    expect(loginPath('zh', '/zh/scene/a/sub/b/learn')).toBe(
      '/zh/login?next=%2Fzh%2Fscene%2Fa%2Fsub%2Fb%2Flearn',
    )
    expect(loginPath('en', '//evil.example.com')).toBe('/en/login?next=%2Fen')
  })
})

describe('个人数据 API 鉴权包装（withAuth）', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset()
    mocks.countRows.mockReset()
    mocks.countRows.mockReturnValue(0)
    mocks.grantCapacity.mockReset()
    mocks.grantCapacity.mockReturnValue(0)
    mocks.quotaQueryThrows = false
  })

  it('未登录返回 401 UNAUTHORIZED（本地化 + no-store），不执行 handler', async () => {
    mocks.getCurrentUser.mockRejectedValue(new UnauthorizedError())
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/vocab/book?locale=zh'), undefined)

    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ error: '请先登录', code: 'UNAUTHORIZED' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('已登录把 userId 传给 handler，并透传 params', async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-1', name: 'Alice', role: 'user', banned: false,
      quotaLlmTokens: null, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    let seenUser: unknown
    let seenContext: unknown
    const route = withAuth<{ params: { sw: string } }>(async (_request, user, context) => {
      seenUser = user
      seenContext = context
      return NextResponse.json({ ok: true })
    })

    const response = await route(new NextRequest('http://localhost/api/vocab/book/apple?locale=en'), {
      params: { sw: 'apple' },
    })

    expect(response.status).toBe(200)
    expect(seenUser).toEqual({
      id: 'u-1', name: 'Alice', role: 'user', banned: false,
      quotaLlmTokens: null, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    expect(seenContext).toEqual({ params: { sw: 'apple' } })
  })

  it('非鉴权异常继续上抛，不伪装成 401', async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error('db down'))
    const route = withAuth(async () => NextResponse.json({ ok: true }))
    await expect(route(new NextRequest('http://localhost/api/vocab/book?locale=en'), undefined)).rejects.toThrow('db down')
  })

  it('额度耗尽时付费接口返回 403 QUOTA_EXCEEDED，并带维度 details', async () => {
    mocks.countRows.mockReturnValue(3)
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: 3, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/translate?locale=zh'), undefined)

    expect(response.status).toBe(403)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toEqual({
      error: '本月LLM额度已用完，请联系管理员',
      code: 'QUOTA_EXCEEDED',
      details: { dimension: 'llmTokens', used: 3, limit: 3, grants: 0 },
    })
    expect(handler).not.toHaveBeenCalled()
  })

  it('临时额度参与判定：limit 1000 + grant 100，used 1050 放行、1100 拦', async () => {
    mocks.grantCapacity.mockReturnValue(100)
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: 1000, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    mocks.countRows.mockReturnValue(1050)
    const allowed = await route(new NextRequest('http://localhost/api/translate?locale=zh'), undefined)
    expect(allowed.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)

    mocks.countRows.mockReturnValue(1100)
    const blocked = await route(new NextRequest('http://localhost/api/translate?locale=zh'), undefined)
    expect(blocked.status).toBe(403)
    expect(await blocked.json()).toEqual({
      error: '本月LLM额度已用完，请联系管理员',
      code: 'QUOTA_EXCEEDED',
      details: { dimension: 'llmTokens', used: 1100, limit: 1000, grants: 100 },
    })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('额度耗尽时非付费接口仍可访问', async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: 0, quotaTtsChars: 0, quotaAsrSeconds: 0,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/vocab/book?locale=zh'), undefined)

    expect(response.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('额度为 null 的维度直接放行且不查库', async () => {
    mocks.quotaQueryThrows = true
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: null, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/translate?locale=zh'), undefined)

    expect(response.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('混合路由涉及多维度：仅 TTS 超额也会被拦', async () => {
    // countRows 同时被 monthUsed 与 grantsAvailable 的桩命中；tts 的 limit 设为 0 → used(0) >= 0 触发
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: 1000, quotaTtsChars: 0, quotaAsrSeconds: null,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/open-test/chat?locale=zh'), undefined)

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: '本月TTS额度已用完，请联系管理员',
      code: 'QUOTA_EXCEEDED',
      details: { dimension: 'ttsChars', used: 0, limit: 0, grants: 0 },
    })
    expect(handler).not.toHaveBeenCalled()
  })

  it('额度查询失败时 fail-closed 返回 503 QUOTA_CHECK_UNAVAILABLE', async () => {
    mocks.quotaQueryThrows = true
    mocks.getCurrentUser.mockResolvedValue({
      id: 'u-q', name: 'Quota', role: 'user', banned: false,
      quotaLlmTokens: 10, quotaTtsChars: null, quotaAsrSeconds: null,
    })
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const route = withAuth(handler)

    const response = await route(new NextRequest('http://localhost/api/translate?locale=zh'), undefined)

    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ error: '额度校验暂时不可用，请稍后重试', code: 'QUOTA_CHECK_UNAVAILABLE' })
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('auth 消息目录', () => {
  it('en/zh 可读，未翻译 locale 回退英文', async () => {
    const en = await getServerT('en', 'auth')
    const zh = await getServerT('zh', 'auth')
    const de = await getServerT('de', 'auth')
    expect(en('login.title')).toBe('Sign in to start learning')
    expect(zh('login.title')).toBe('登录后开始学习')
    expect(de('login.title')).toBe('Sign in to start learning')
    expect(zh('otp.text', { code: '123456' })).toContain('123456')
  })

  it('邮件语言解析：畸形 NEXT_LOCALE cookie 不抛错，回退 Accept-Language/默认 en', () => {
    const malformed = new Request('http://localhost/auth', {
      headers: { cookie: 'NEXT_LOCALE=%E0%A4%A', 'accept-language': 'zh-CN,zh;q=0.9' },
    })
    expect(emailLocaleFromRequest(malformed)).toBe('zh')
    const fallback = new Request('http://localhost/auth', {
      headers: { cookie: 'NEXT_LOCALE=%E0%A4%A' },
    })
    expect(emailLocaleFromRequest(fallback)).toBe('en')
    const valid = new Request('http://localhost/auth', { headers: { cookie: 'NEXT_LOCALE=zh' } })
    expect(emailLocaleFromRequest(valid)).toBe('zh')
  })
})

describe('API 层登录拦截覆盖率', () => {
  // 只有这些目录/内容读取端点允许匿名访问；其余路由都必须经 withAuth。
  const PUBLIC_ROUTES = new Set([
    'audio/route.ts',
    'audio/proxy/route.ts',
    'auth/[...all]/route.ts',
    'dictionaries/route.ts',
    'phrases/route.ts',
    'phrases/[id]/route.ts',
    'scenes/route.ts',
    'scenes/[id]/route.ts',
    'topics/route.ts',
    'topics/[id]/route.ts',
    'vocab/lookup/route.ts',
  ])

  function walkRoutes(dir: string): string[] {
    const out: string[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = `${dir}/${entry.name}`
      if (entry.isDirectory()) out.push(...walkRoutes(abs))
      else if (entry.isFile() && entry.name === 'route.ts') out.push(abs.replaceAll('\\', '/'))
    }
    return out
  }

  const routes = walkRoutes('src/app/api')
  const relRoutes = routes.map((abs) => abs.slice('src/app/api/'.length))

  it('公开白名单全部真实存在且与路由目录一致', () => {
    expect(relRoutes.filter((rel) => PUBLIC_ROUTES.has(rel)).sort()).toEqual([...PUBLIC_ROUTES].sort())
  })

  it('除公开白名单外，所有 API 路由入口都接 withAuth（防新增路由漏加登录校验）', () => {
    const missing = relRoutes.filter((rel) => {
      if (PUBLIC_ROUTES.has(rel)) return false
      const src = fs.readFileSync(`src/app/api/${rel}`, 'utf8')
      const missingImport =
        !src.includes("from '@/lib/auth/api-guard'") || !/withAuth\s*[<(]/.test(src)
      // 同文件多方法（如 POST 已包、GET 未包）不能只看 withAuth 是否出现：
      // 任何还保留 `export async function METHOD` 的路由都视为漏包
      const unwrappedMethod = /export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(src)
      return missingImport || unwrappedMethod
    })
    expect(missing).toEqual([])
  })
})

describe('0011 auth 迁移合同', () => {
  const up = fs.readFileSync('drizzle/0011_auth.sql', 'utf8')
  const down = fs.readFileSync('drizzle/0011_auth.down.sql', 'utf8')

  it('up：补齐 users 列、建 auth 表与限流表、is_default 退位，全部幂等', () => {
    expect(up).toContain('ADD COLUMN IF NOT EXISTS "email"')
    expect(up).toContain('ADD COLUMN IF NOT EXISTS "email_verified"')
    expect(up).toContain('ADD COLUMN IF NOT EXISTS "image"')
    expect(up).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique"')
    for (const table of ['auth_sessions', 'auth_accounts', 'auth_verifications', 'auth_rate_limits']) {
      expect(up).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
    }
    expect(up).toContain('"last_request" bigint NOT NULL')
    expect(up).toContain(`UPDATE "users" SET "is_default" = false`)
  })

  it('down：删掉全部 auth 表与 users 新列并恢复 is_default', () => {
    for (const table of ['auth_sessions', 'auth_accounts', 'auth_verifications', 'auth_rate_limits']) {
      expect(down).toContain(`DROP TABLE IF EXISTS "${table}"`)
    }
    expect(down).toContain('DROP COLUMN IF EXISTS "email"')
    expect(down).toContain(`SET "is_default" = true`)
  })
})
