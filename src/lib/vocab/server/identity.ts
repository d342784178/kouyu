/**
 * 当前用户身份（服务端唯一真源）。
 *
 * 第一性原理：身份的判据必须是「库里有一条记录」，而不是「请求带了个字符串」。
 * 之前用 httpOnly cookie 里的 deviceId 当身份，它同时有三种问题：
 * ① 能被本人重设（httpOnly 只挡读，不挡写）；② 猜不到不等于不存在伪造路径；
 * ③ 没有任何一条记录证明这个 id 曾经存在——查不到「它是谁」。
 *
 * 一期没有登录入口，身份是 users 表里 `is_default = true` 的默认用户；
 * 0011_auth 接入登录后改为解析 Better Auth 会话（cookie 签名 + auth_sessions 表），
 * 调用方（repo 与路由）仍只认 `CurrentUser.id`，业务代码无需变化。
 *
 * 关键约束：未登录时 **绝不回退 `local-default`**。回退会让游客写入共享桶，
 * 所有未登录用户的复习册/答题记录混在一起（P-18 失败显式、P-15 单一真源）。
 * 浏览类页面用 `getOptionalCurrentUser()`；个人数据入口用 `getCurrentUser()`，
 * 无会话抛 `UnauthorizedError`，由 `withAuth` 统一转成 401 `UNAUTHORIZED`。
 *
 * 不做模块级缓存：登录态是跨会话可变业务状态，缓存会让登出/切换账号后读到旧身份
 * （P-05 例外明确排除会话身份）。
 */
import { headers } from 'next/headers'
import { auth } from '@/lib/auth/server'
import { DisabledUserError, UnauthorizedError } from '@/lib/auth/errors'

export interface CurrentUser {
  id: string
  name: string
  role: string
  banned: boolean
  /** 0014：三维月度额度；null = 不限 */
  quotaLlmTokens: number | null
  quotaTtsChars: number | null
  quotaAsrSeconds: number | null
}

/**
 * 取当前登录用户，未登录或被禁用返回 null。
 *
 * 用于允许游客浏览的页面（如场景大纲、登录页）：禁用用户按「无有效身份」渲染，
 * 不能在这里抛异常，否则公开页与登录页会直接 500。
 * 注意 Better Auth 1.3.34 的 getSession 本身不检查 banned，必须显式读 session.user.banned。
 */
export async function getOptionalCurrentUser(): Promise<CurrentUser | null> {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return null
  const id = session.user.id
  if (!id) return null
  const u = session.user as typeof session.user & {
    banned?: boolean | null
    role?: string | null
    quotaLlmTokens?: number | null
    quotaTtsChars?: number | null
    quotaAsrSeconds?: number | null
  }
  if (u.banned === true) return null
  const name = u.name?.trim() || u.email || id
  return {
    id: String(id),
    name,
    role: u.role || 'user',
    banned: false,
    quotaLlmTokens: u.quotaLlmTokens ?? null,
    quotaTtsChars: u.quotaTtsChars ?? null,
    quotaAsrSeconds: u.quotaAsrSeconds ?? null,
  }
}

/**
 * 取当前登录用户；未登录抛 `UnauthorizedError`，被禁用抛 `DisabledUserError`。
 *
 * 不返回兜底 id：静默兜底会让请求写到一条共享/不存在的用户上，
 * 表现为「登录了但数据串号」或「收藏了但列表空」，错误日志里什么也看不到。
 * 区分 401/403 的依据：会话是否真实存在且 user.banned=true（见 identity.test.ts）。
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user?.id) throw new UnauthorizedError()
  const u = session.user as typeof session.user & {
    banned?: boolean | null
    role?: string | null
    quotaLlmTokens?: number | null
    quotaTtsChars?: number | null
    quotaAsrSeconds?: number | null
  }
  if (u.banned === true) throw new DisabledUserError()
  const name = u.name?.trim() || u.email || u.id
  return {
    id: String(u.id),
    name,
    role: u.role || 'user',
    banned: false,
    quotaLlmTokens: u.quotaLlmTokens ?? null,
    quotaTtsChars: u.quotaTtsChars ?? null,
    quotaAsrSeconds: u.quotaAsrSeconds ?? null,
  }
}
