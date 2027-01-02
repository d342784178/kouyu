/**
 * 用户自然月三维付费额度（L0，0014，替换 0013 单列次数口径）。
 *
 * 口径（v2 方案 §1/§3，可执行三行语义）：
 *   limit === null  → 直接放行，跳过该维度全部额度查询（null = 不限，grants 无意义）
 *   limit !== null  → 判 used >= limit + grantsCapacity → 403 QUOTA_EXCEEDED
 *   admin           → 不受限
 *
 * 判定容量 = 月度上限 + 未过期 active grants 的**发放总量**（Σamount）。
 * 不能用 Σremaining：used 已包含被 grants 抵扣的用量，再用 remaining 会双重计算（评审 BLOCKER）。
 *
 * 维度与账本单位的映射：
 *   llmTokens  ← capability='llm' unit='tokens'
 *   ttsChars   ← capability='tts' unit='chars'
 *   asrSeconds ← capability IN ('asr','pronunciation') unit='seconds'（shadowing 记 pronunciation）
 *
 * tokens_est / calls 行不参与额度（HC-001：provider 不返流式 usage 时估算只展示）。
 */
import { and, eq, gte, inArray, lt, sum } from 'drizzle-orm'
import type { QuotaDimension } from './dimensions'

export class QuotaExceededError extends Error {
  readonly code = 'QUOTA_EXCEEDED'
  constructor(readonly detail: QuotaExceededDetail) {
    super(`Quota exceeded: ${detail.dimension}`)
    this.name = 'QuotaExceededError'
  }
  get dimension(): QuotaDimension {
    return this.detail.dimension
  }
}

export class QuotaCheckUnavailableError extends Error {
  readonly code = 'QUOTA_CHECK_UNAVAILABLE'
  constructor(message = 'Quota check unavailable') {
    super(message)
    this.name = 'QuotaCheckUnavailableError'
  }
}

export type { QuotaDimension }

export interface QuotaExceededDetail {
  dimension: QuotaDimension
  used: number
  limit: number
  grants: number
}

/** 精确付费路由 → 涉及的额度维度（混合路由返回多个，全部未超额才放行）。 */
const EXACT_PAID_ROUTES: Record<string, QuotaDimension[]> = {
  '/api/expression-alternatives': ['llmTokens'],
  '/api/fill-blank/evaluate': ['llmTokens'],
  '/api/fill-blank/evaluate-pattern': ['llmTokens'],
  '/api/guided-roleplay/evaluate': ['llmTokens'],
  '/api/open-test/analyze': ['llmTokens'],
  '/api/open-test/chat': ['llmTokens', 'ttsChars'],
  '/api/open-test/continue': ['llmTokens'],
  '/api/open-test/conversation-analysis': ['llmTokens'],
  '/api/open-test/initiate': ['llmTokens', 'ttsChars'],
  '/api/open-test/speech': ['ttsChars'],
  // warmup：不落账，但按 tts 维度拦截（防 ttsChars=0 绕过；评审 MEDIUM-2）
  '/api/open-test/speech/warmup': ['ttsChars'],
  '/api/practice/attempt': ['llmTokens'],
  '/api/reply-intent': ['llmTokens'],
  '/api/shadowing/evaluate': ['asrSeconds'],
  '/api/speech/pronunciation-assessment': ['asrSeconds'],
  '/api/speech/recognize': ['asrSeconds'],
  '/api/sub-scenes/evaluate-speaking': ['llmTokens'],
  '/api/test/role-play': ['llmTokens'],
  '/api/translate': ['llmTokens'],
  '/api/utterance-analysis': ['llmTokens'],
  '/api/vocab/explain': ['llmTokens'],
}

/** 含动态段的付费路由（精确正则，绝不按前缀放行整个子目录）。 */
const DYNAMIC_PAID_ROUTES: Array<{ pattern: RegExp; dimensions: QuotaDimension[] }> = [
  { pattern: /^\/api\/sub-scenes\/[^/]+\/ai-dialogue\/?$/, dimensions: ['llmTokens', 'ttsChars'] },
  { pattern: /^\/api\/sub-scenes\/[^/]+\/review\/?$/, dimensions: ['llmTokens'] },
  { pattern: /^\/api\/sub-scenes\/[^/]+\/speaking-practice\/?$/, dimensions: ['llmTokens'] },
]

export function dimensionsOf(pathname: string): QuotaDimension[] | null {
  const exact = EXACT_PAID_ROUTES[pathname]
  if (exact) return exact
  for (const route of DYNAMIC_PAID_ROUTES) {
    if (route.pattern.test(pathname)) return route.dimensions
  }
  return null
}

export function isPaidApiPath(pathname: string): boolean {
  return dimensionsOf(pathname) !== null
}

/** users 上的额度列：null = 不限；0 = 禁止该维度。 */
export interface QuotaLimits {
  quotaLlmTokens: number | null
  quotaTtsChars: number | null
  quotaAsrSeconds: number | null
}

export function monthlyLimit(limits: QuotaLimits, dimension: QuotaDimension): number | null {
  if (dimension === 'llmTokens') return limits.quotaLlmTokens ?? null
  if (dimension === 'ttsChars') return limits.quotaTtsChars ?? null
  return limits.quotaAsrSeconds ?? null
}

/** 维度 → 账本 (capability, unit) 映射；asrSeconds 聚合两个 capability。 */
const DIMENSION_MATCHERS: Record<QuotaDimension, Array<{ capability: string; unit: string }>> = {
  llmTokens: [{ capability: 'llm', unit: 'tokens' }],
  ttsChars: [{ capability: 'tts', unit: 'chars' }],
  asrSeconds: [
    { capability: 'asr', unit: 'seconds' },
    { capability: 'pronunciation', unit: 'seconds' },
  ],
}

export function quotaMatchersOf(dimension: QuotaDimension): Array<{ capability: string; unit: string }> {
  return DIMENSION_MATCHERS[dimension]
}

/** 账本事件（capability + unit）归到哪个额度维度；不计额度的（tokens_est/calls）返回 null。 */
export function quotaDimensionOf(capability: string, unit: string): QuotaDimension | null {
  for (const dimension of Object.keys(DIMENSION_MATCHERS) as QuotaDimension[]) {
    if (DIMENSION_MATCHERS[dimension].some((m) => m.capability === capability && m.unit === unit)) {
      return dimension
    }
  }
  return null
}

/** 自然月起止时刻（UTC 自然月，与账本 created_at 口径一致）。 */
export function currentMonthRange(now: Date = new Date()): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  }
}

export type QuotaValueInput = number | null | undefined | string
export type QuotaValueResult = number | null | 'invalid'

/** null/undefined/空串 = 不限；0–1000000 整数通过；其余拒绝。 */
export function parseQuotaValue(raw: QuotaValueInput): QuotaValueResult {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return 'invalid'
  if (raw < 0 || raw > 1_000_000) return 'invalid'
  return raw
}

const db = async () => (await import('@/lib/db')).db
const schema = async () => await import('@/lib/db/schema')

/**
 * 本维度本月已用量（只计计入额度的 unit；tokens_est / calls 不参与）。
 * DB 失败 → QuotaCheckUnavailableError（fail-closed，由 withAuth 转 503）。
 */
export async function monthUsed(userId: string, dimension: QuotaDimension): Promise<number> {
  const { start, end } = currentMonthRange()
  const matchers = DIMENSION_MATCHERS[dimension]
  try {
    const { userUsageEvents } = await schema()
    const [row] = await (await db())
      .select({ used: sum(userUsageEvents.quantity) })
      .from(userUsageEvents)
      .where(
        and(
          eq(userUsageEvents.userId, userId),
          inArray(
            userUsageEvents.capability,
            matchers.map((m) => m.capability),
          ),
          inArray(
            userUsageEvents.unit,
            matchers.map((m) => m.unit),
          ),
          gte(userUsageEvents.createdAt, start),
          lt(userUsageEvents.createdAt, end),
        ),
      )
    return Number(row?.used ?? 0)
  } catch (error) {
    throw new QuotaCheckUnavailableError(error instanceof Error ? error.message : String(error))
  }
}

/** 供 api-guard 调用的 grants 容量（维度 → capability 映射 + fail-closed 包装）。 */
export async function grantsCapacityForDimension(
  userId: string,
  dimension: QuotaDimension,
): Promise<number> {
  try {
    const { grantsCapacity } = await import('./grants')
    return await grantsCapacity(userId, capabilityOfDimension(dimension))
  } catch (error) {
    throw new QuotaCheckUnavailableError(error instanceof Error ? error.message : String(error))
  }
}

export function capabilityOfDimension(dimension: QuotaDimension): 'llm' | 'tts' | 'asr' {
  return dimension === 'llmTokens' ? 'llm' : dimension === 'ttsChars' ? 'tts' : 'asr'
}
