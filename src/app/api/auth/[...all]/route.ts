import { toNextJsHandler } from 'better-auth/next-js'
import { auth } from '@/lib/auth/server'

export const dynamic = 'force-dynamic'

/** Better Auth 全部认证端点（/api/auth/*）：邮箱 OTP、Google OAuth 回调、会话查询/登出等 */
export const { GET, POST } = toNextJsHandler(auth)
