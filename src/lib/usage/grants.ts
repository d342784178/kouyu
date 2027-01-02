/**
 * 临时额度发放与扣减（L0，0014 P1）。
 *
 * 一条 grant = 一笔发放（amount），remaining 为派生余额（真源：user_usage_events 账本）。
 * 扣减顺序「先过期先用」（expires_at 升序、同过期按 created_at 升序）——与 Stripe Credit Grants 一致。
 *
 * 失败方向（评审 HIGH-3 修正）：扣减失败 → remaining 虚高 → fail-open → 少拦（不是多拦）。
 * 单条 UPDATE 带 remaining >= takeHere 条件原子扣；命中 0 行（并发）时重读余额继续，不扣 take。
 */
import { and, eq, gt, gte, isNull, or, sql, sum } from 'drizzle-orm'

export type GrantCapability = 'llm' | 'tts' | 'asr'

const db = async () => (await import('@/lib/db')).db
const schema = async () => await import('@/lib/db/schema')

/**
 * 未过期 active grants 的容量合计（Σamount，**不是** Σremaining）。
 * 判定公式是 used >= limit + capacity，used 已包含 grant 抵扣过的用量，
 * 用 remaining 会双重扣减导致容量恒为 0/一半（评审 BLOCKER）。
 * DB 失败由调用方（quota.ts）包成 QuotaCheckUnavailableError。
 */
export async function grantsCapacity(userId: string, capability: GrantCapability): Promise<number> {
  const { userQuotaGrants } = await schema()
  const [row] = await (await db())
    .select({ capacity: sum(userQuotaGrants.amount) })
    .from(userQuotaGrants)
    .where(
      and(
        eq(userQuotaGrants.userId, userId),
        eq(userQuotaGrants.capability, capability),
        eq(userQuotaGrants.status, 'active'),
        or(isNull(userQuotaGrants.expiresAt), sql`${userQuotaGrants.expiresAt} > now()`),
      ),
    )
  return Number(row?.capacity ?? 0)
}

/**
 * 按「先过期先用」扣减 grants。返回实际扣掉的总量（可能小于 take）。
 * 只在 recordUsage 成功落账后调用；失败不抛、不回滚账本（fail-open 少拦）。
 */
export async function consumeGrants(
  userId: string,
  capability: GrantCapability,
  take: number,
): Promise<number> {
  if (take <= 0) return 0
  const { userQuotaGrants } = await schema()
  const d = await (await db())
  const grants = await d
    .select({ id: userQuotaGrants.id, remaining: userQuotaGrants.remaining })
    .from(userQuotaGrants)
    .where(
      and(
        eq(userQuotaGrants.userId, userId),
        eq(userQuotaGrants.capability, capability),
        eq(userQuotaGrants.status, 'active'),
        gt(userQuotaGrants.remaining, 0),
        or(isNull(userQuotaGrants.expiresAt), sql`${userQuotaGrants.expiresAt} > now()`),
      ),
    )
    .orderBy(sql`${userQuotaGrants.expiresAt} asc nulls last`, userQuotaGrants.createdAt)

  let remaining = take
  let consumed = 0
  for (const grant of grants) {
    if (remaining <= 0) break
    // 并发下 remaining 可能已被其他请求扣减：以最新值为准，重读一次
    const [fresh] = await d
      .select({ remaining: userQuotaGrants.remaining })
      .from(userQuotaGrants)
      .where(eq(userQuotaGrants.id, grant.id))
    const takeHere = Math.min(remaining, fresh?.remaining ?? 0)
    if (takeHere <= 0) continue
    const updated = await d
      .update(userQuotaGrants)
      .set({ remaining: sql`${userQuotaGrants.remaining} - ${takeHere}` })
      .where(and(eq(userQuotaGrants.id, grant.id), gte(userQuotaGrants.remaining, takeHere)))
      .returning({ left: userQuotaGrants.remaining })
    if (!updated.length) continue // 0 行 = 被并发抢先，不扣 take，继续下一笔
    consumed += takeHere
    remaining -= takeHere
  }
  return consumed
}

export interface GrantInput {
  userId: string
  capability: GrantCapability
  amount: number
  expiresAtDays: number | null
  reason: string | null
  createdBy: string
}

export interface GrantResult {
  ok: boolean
  grantId?: string
  error?: 'INVALID_AMOUNT' | 'INVALID_EXPIRY' | 'INVALID_CAPABILITY'
}

const VALID_GRANT_CAPABILITIES: GrantCapability[] = ['llm', 'tts', 'asr']

/** 发放校验 + 写入（管理后台 POST /api/admin/users/[id]/grants 用）。 */
export async function createGrant(input: GrantInput): Promise<GrantResult> {
  if (!VALID_GRANT_CAPABILITIES.includes(input.capability)) return { ok: false, error: 'INVALID_CAPABILITY' }
  if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > 1_000_000) {
    return { ok: false, error: 'INVALID_AMOUNT' }
  }
  if (
    input.expiresAtDays !== null &&
    (!Number.isInteger(input.expiresAtDays) || input.expiresAtDays < 1 || input.expiresAtDays > 365)
  ) {
    return { ok: false, error: 'INVALID_EXPIRY' }
  }
  const { userQuotaGrants } = await schema()
  const grantId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
  await (await db()).insert(userQuotaGrants).values({
    id: grantId,
    userId: input.userId,
    capability: input.capability,
    amount: input.amount,
    remaining: input.amount,
    reason: input.reason,
    expiresAt:
      input.expiresAtDays === null
        ? null
        : new Date(Date.now() + input.expiresAtDays * 24 * 60 * 60 * 1000),
    status: 'active',
    createdBy: input.createdBy,
  })
  return { ok: true, grantId }
}

/** 作废未用部分（软删，可审计）。返回作废的 remaining 量；grant 不存在/已作废返回 null。 */
export async function voidGrant(grantId: string, adminId: string): Promise<number | null> {
  const { userQuotaGrants } = await schema()
  const d = await (await db())
  const [grant] = await d
    .select({ id: userQuotaGrants.id, status: userQuotaGrants.status, remaining: userQuotaGrants.remaining })
    .from(userQuotaGrants)
    .where(eq(userQuotaGrants.id, grantId))
  if (!grant || grant.status !== 'active') return null
  await d
    .update(userQuotaGrants)
    .set({ status: 'void', remaining: 0, reason: sql`coalesce(${userQuotaGrants.reason}, '') || ' [voided by ' || ${adminId} || ']'` })
    .where(eq(userQuotaGrants.id, grantId))
  return grant.remaining
}
