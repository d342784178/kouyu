import { betterAuth, APIError } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { admin } from 'better-auth/plugins/admin'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { emailLocaleFromRequest, sendOtpEmail } from './email'

/**
 * Better Auth 服务端实例（L0，仅服务端）。
 *
 * 一期支持：邮箱 OTP（注册即登录）+ Google OAuth；明确禁用密码登录。
 * 微信 provider Better Auth 已内置，二期加环境变量与 socialProviders 注册即可，
 * 本期不写分支（P-16/P-20）。
 *
 * 数据库映射（实测 1.3.34 drizzle adapter）：
 *   - 适配器用 `options.<model>.modelName` 解析出 SQL 模型名，
 *     再以该名作为 key 查 `config.schema[modelName]`；
 *   - 所以 `schema` 必须显式提供 `users / auth_sessions / auth_accounts /
 *     auth_verifications / auth_rate_limits` 五个 key，不能只靠 `...schema` 展开。
 *
 * 为什么不用 `cookieCache`：启用后 `getSession` 走签名 cookie 快路径，
 * 登出/撤销后旧 cookie 仍会被当成有效会话（1.3.34 源码行为）；会话以库为准。
 */

const googleClientId = process.env.GOOGLE_CLIENT_ID
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET

/**
 * 密钥必须显式校验（P-18 fail-closed）：
 * Better Auth 1.3.34 在 secret 缺失时回退内置 DEFAULT_SECRET，生产环境只打一条 error 日志，
 * cookie 签名/状态校验会退回公开已知密钥。这里在运行期强制要求生产配置 ≥32 字符随机串；
 * 构建期（next build 静态收集路由模块）跳过，避免无密钥的本地/CI 构建被静态收集阻断。
 */
function resolveAuthSecret(): string | undefined {
  const secret = process.env.BETTER_AUTH_SECRET
  const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build'
  // 构建期只做路由模块静态收集，不处理真实请求；用占位密钥避免 Better Auth
  // 在构建日志里刷「default secret」错误。真正请求运行时仍走下面的严格校验。
  if (isBuildPhase) {
    return secret && secret.length >= 32 ? secret : 'build-phase-placeholder-secret-32-chars'
  }
  if (secret) {
    if (secret.length < 32) {
      throw new Error('BETTER_AUTH_SECRET 长度不足：至少 32 字符（可用 openssl rand -base64 32 生成）')
    }
    return secret
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BETTER_AUTH_SECRET 未配置：生产环境必须设置至少 32 字符的随机密钥')
  }
  return undefined
}

const defaultTrustedOrigins = [
  'https://oral-english.site',
  'https://coordinationtrainer.cc',
  'http://localhost:3000',
]

function resolveBaseURL(): string | undefined {
  if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://localhost:3000'
}

function resolveTrustedOrigins(): string[] {
  const base = resolveBaseURL()
  const extra = (process.env.AUTH_TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  return Array.from(new Set([base, ...defaultTrustedOrigins, ...extra].filter(Boolean) as string[]))
}

const authSchema = {
  ...schema,
  users: schema.users,
  auth_sessions: schema.authSessions,
  auth_accounts: schema.authAccounts,
  auth_verifications: schema.authVerifications,
  auth_rate_limits: schema.authRateLimits,
}

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'pg', schema: authSchema }),
  basePath: '/api/auth',
  baseURL: resolveBaseURL(),
  secret: resolveAuthSecret(),
  trustedOrigins: resolveTrustedOrigins(),
  emailAndPassword: { enabled: false },
  user: {
    modelName: 'users',
    // Better Auth 只输出 schema 中声明的字段；0014 的三维额度列必须在此声明，
    // 否则 getSession 返回的 user 上没有 quota_*，withAuth 的额度拦截会失效。
    // input:false 保证客户端无法自行改额度（提权防护）。
    additionalFields: {
      quotaLlmTokens: { type: 'number', required: false, defaultValue: null, input: false },
      quotaTtsChars: { type: 'number', required: false, defaultValue: null, input: false },
      quotaAsrSeconds: { type: 'number', required: false, defaultValue: null, input: false },
    },
  },
  session: {
    modelName: 'auth_sessions',
    expiresIn: 60 * 60 * 24 * 30,
  },
  account: { modelName: 'auth_accounts' },
  verification: { modelName: 'auth_verifications' },
  socialProviders:
    googleClientId && googleClientSecret
      ? { google: { clientId: googleClientId, clientSecret: googleClientSecret } }
      : {},
  databaseHooks: {
    user: {
      create: {
        // 实测 1.3.34 邮箱 OTP 注册传入 name: ''；落库前补邮箱前缀，避免全是空名字
        before: async (user) => ({
          data: {
            ...user,
            name: user.name?.trim() || user.email.split('@')[0] || user.email,
          },
        }),
      },
    },
  },
  plugins: [
    // 0012：复用 admin 插件的 role/banned 与 banUser/unbanUser（清会话 + 阻止再登录）。
    // HTTP 层的 /api/auth/admin/* 在 src/app/api/auth/[...all]/route.ts 全部阻断，
    // 只允许服务端 auth.api.banUser / unbanUser 调用，避免暴露 set-role/impersonate 等端点。
    admin({
      defaultRole: 'user',
      defaultBanReason: '管理员禁用',
      bannedUserMessage: '账号已被禁用',
    }),
    emailOTP({
      otpLength: 6,
      expiresIn: 300,
      allowedAttempts: 3,
      storeOTP: 'hashed',
      async sendVerificationOTP({ email, otp, type }, request) {
        if (type !== 'sign-in') {
          throw new APIError('BAD_REQUEST', { message: '仅支持登录验证码' })
        }
        await sendOtpEmail({
          to: email,
          otp,
          locale: emailLocaleFromRequest(request),
        })
      },
    }),
  ],
  rateLimit: {
    enabled: true,
    // 必须落库：Vercel 多实例 + 冷启动下默认内存存储每个实例各算各的，限额可被轮换实例绕过
    storage: 'database',
    modelName: 'auth_rate_limits',
    window: 10,
    max: 100,
    customRules: {
      '/email-otp/send-verification-otp': { window: 60, max: 5 },
    },
  },
})

/** 是否已配置 Google OAuth（登录页据此决定是否展示 Google 按钮） */
export const googleAuthEnabled = Boolean(googleClientId && googleClientSecret)
