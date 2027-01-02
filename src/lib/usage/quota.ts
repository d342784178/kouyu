/**
 * 用户自然月付费调用额度（L0，0013）。
 *
 * 口径：一条 user_usage_events 记录 = 一次付费调用，因此「本月调用数」直接对账本
 * count(*)，不引入第二份真源。monthly_quota = null 表示不限额（默认），0 表示禁止付费能力。
 * 拦截在 withAuth 入口统一完成，覆盖所有付费路由，避免逐个路由漏判（P-10 / P-15）。
 */
import { and, count, eq, gte, lt } from 'drizzle-orm'

export class QuotaCheckUnavailableError extends Error {
  readonly code = 'QUOTA_CHECK_UNAVAILABLE'
  constructor(message = 'Quota check unavailable') {
    super(message)
    this.name = 'QuotaCheckUnavailableError'
  }
}

/** 精确付费路由（与实际 route.ts 一一对应，非付费的目录/查词/个人数据不在此列）。 */
const EXACT_PAID_ROUTES = new Set([
  '/api/expression-alternatives',
  '/api/fill-blank/evaluate',
  '/api/fill-blank/evaluate-pattern',
  '/api/guided-roleplay/evaluate',
  '/api/open-test/analyze',
  '/api/open-test/chat',
  '/api/open-test/continue',
  '/api/open-test/conversation-analysis',
  '/api/open-test/initiate',
  '/api/open-test/speech',
  '/api/open-test/speech/warmup',
  '/api/practice/attempt',
  '/api/reply-intent',
  '/api/shadowing/evaluate',
  '/api/speech/pronunciation-assessment',
  '/api/speech/recognize',
  '/api/sub-scenes/evaluate-speaking',
  '/api/test/role-play',
  '/api/translate',
  '/api/utterance-analysis',
  '/api/vocab/explain',
])

/** 含动态段的付费路由：逐条编译为精确正则，绝不能按前缀放行整个子目录（会误伤免费读接口）。 */
const DYNAMIC_PAID_ROUTES: RegExp[] = [
  /^\/api\/sub-scenes\/[^/]+\/ai-dialogue\/?$/,
  /^\/api\/sub-scenes\/[^/]+\/review\/?$/,
  /^\/api\/sub-scenes\/[^/]+\/speaking-practice\/?$/,
]

export function isPaidApiPath(pathname: string): boolean {
  return EXACT_PAID_ROUTES.has(pathname) || DYNAMIC_PAID_ROUTES.some((re) => re.test(pathname))
}

/** 自然月起止时刻（本地 UTC 自然月，与 created_at timestamptz 口径一致）。 */
export function currentMonthRange(now: Date = new Date()): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  }
}

export function parseMonthlyQuota(raw: unknown): number | null | 'invalid' {
  if (raw === null || raw === '') return null
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return 'invalid'
  if (raw < 0 || raw > 1_000_000) return 'invalid'
  return raw
}

/**
 * 检查用户本月付费调用数是否已达额度。
 * 返回 true 表示应拒绝（403 QUOTA_EXCEEDED）。db 延迟 import 保证无 DATABASE_URL 的单测可加载本模块。
 */
export async function isMonthlyQuotaExceeded(userId: string, monthlyQuota: number | null): Promise<boolean> {
  if (monthlyQuota === null) return false
  const { db } = await import('@/lib/db')
  const { userUsageEvents } = await import('@/lib/db/schema')
  const { start, end } = currentMonthRange()
  try {
    const [row] = await db
      .select({ used: count() })
      .from(userUsageEvents)
      .where(
        and(
          eq(userUsageEvents.userId, userId),
          gte(userUsageEvents.createdAt, start),
          lt(userUsageEvents.createdAt, end),
        ),
      )
    return Number(row?.used ?? 0) >= monthlyQuota
  } catch (error) {
    // 额度无法核实时 fails-closed：抛专门错误由 withAuth 转 503，不能让 500 掩盖「额度状态未知」。
    throw new QuotaCheckUnavailableError(error instanceof Error ? error.message : String(error))
  }
}
