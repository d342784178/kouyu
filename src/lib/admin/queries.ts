/**
 * 管理后台用量查询（L0 纯服务端，0012）。
 *
 * 所有聚合都在 SQL 里按索引完成，不把整张事件表拉进内存；
 * 参数白名单校验，不接受任意列名/排序表达式（P-10）。
 */
import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userUsageEvents, users } from '@/lib/db/schema'
import { getUsageWriteFailures } from '@/lib/usage/context'
import { currentMonthRange } from '@/lib/usage/quota'

export interface AdminOverview {
  days: number
  calls: number
  llmTokens: number
  ttsChars: number
  audioSeconds: number
  activeUsers: number
  usageWriteFailures: { count: number; lastError: string }
}

export interface AdminUserRow {
  id: string
  name: string
  email: string | null
  role: string
  banned: boolean
  banReason: string | null
  monthlyQuota: number | null
  monthCalls: number
  createdAt: string | null
  lastUsageAt: string | null
  calls: number
  llmTokens: number
  ttsChars: number
  audioSeconds: number
}

export interface AdminUserList {
  users: AdminUserRow[]
  total: number
  page: number
  pageSize: number
}

const VALID_SORTS = ['calls', 'tokens', 'recent'] as const
export type AdminUserSort = (typeof VALID_SORTS)[number]

export function parseDays(raw: string | null): number | null {
  if (raw === null || raw === '') return 30
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 365) return null
  return n
}

export function parseSort(raw: string | null): AdminUserSort | null {
  if (raw === null || raw === '') return 'calls'
  return (VALID_SORTS as readonly string[]).includes(raw) ? (raw as AdminUserSort) : null
}

export function parsePage(raw: string | null): number | null {
  if (raw === null || raw === '') return 1
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 10000) return null
  return n
}

function sinceDays(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000)
}

export async function getAdminOverview(days: number): Promise<AdminOverview> {
  const since = sinceDays(days)
  const [row] = await db
    .select({
      calls: sql<number>`count(*)::int`,
      llmTokens: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'llm' and ${userUsageEvents.unit} = 'tokens' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`,
      ttsChars: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'tts' and ${userUsageEvents.unit} = 'chars' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`,
      audioSeconds: sql<number>`coalesce(sum(case when ${userUsageEvents.unit} = 'seconds' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`,
      activeUsers: sql<number>`count(distinct ${userUsageEvents.userId})::int`,
    })
    .from(userUsageEvents)
    .where(gte(userUsageEvents.createdAt, since))
  return {
    days,
    calls: Number(row?.calls ?? 0),
    llmTokens: Number(row?.llmTokens ?? 0),
    ttsChars: Number(row?.ttsChars ?? 0),
    audioSeconds: Number(row?.audioSeconds ?? 0),
    activeUsers: Number(row?.activeUsers ?? 0),
    usageWriteFailures: getUsageWriteFailures(),
  }
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

export async function getAdminUsers(options: {
  q?: string
  status?: string
  sort?: AdminUserSort
  page: number
  pageSize: number
  days: number
  monthStart?: Date
  monthEnd?: Date
}): Promise<AdminUserList> {
  const { q = '', status = 'all', sort = 'calls', page, pageSize, days } = options
  const since = sinceDays(days)
  const month = options.monthStart && options.monthEnd
    ? { start: options.monthStart, end: options.monthEnd }
    : currentMonthRange()
  const where: SQL[] = [gte(userUsageEvents.createdAt, since)]

  const conditions: SQL[] = []
  if (q.trim()) {
    const pattern = `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`
    conditions.push(sql`(${users.email} ilike ${pattern} escape '\\' or ${users.name} ilike ${pattern} escape '\\')`)
  }
  if (status === 'banned') conditions.push(eq(users.banned, true))
  else if (status === 'active') conditions.push(eq(users.banned, false))
  else if (status !== 'all') return { users: [], total: 0, page, pageSize }

  // 子查询里的聚合列已用 alias 命名，ORDER BY 必须用 SQL 别名而非 TS 属性名
  const orderBy =
    sort === 'tokens'
      ? sql`llm_tokens desc, calls desc`
      : sort === 'recent'
        ? sql`last_usage_at desc nulls last, calls desc`
        : sql`calls desc, llm_tokens desc`

  const agg = db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      banned: users.banned,
      banReason: users.banReason,
      monthlyQuota: users.monthlyQuota,
      monthCalls: sql<number>`count(case when ${userUsageEvents.createdAt} >= ${month.start} and ${userUsageEvents.createdAt} < ${month.end} then 1 end)::int`.as('month_calls'),
      createdAt: users.createdAt,
      lastUsageAt: sql<Date | null>`max(${userUsageEvents.createdAt})`.as('last_usage_at'),
      calls: sql<number>`count(${userUsageEvents.id})::int`.as('calls'),
      llmTokens: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'llm' and ${userUsageEvents.unit} = 'tokens' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('llm_tokens'),
      ttsChars: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'tts' and ${userUsageEvents.unit} = 'chars' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('tts_chars'),
      audioSeconds: sql<number>`coalesce(sum(case when ${userUsageEvents.unit} = 'seconds' then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('audio_seconds'),
    })
    .from(users)
    .leftJoin(userUsageEvents, and(eq(users.id, userUsageEvents.userId), ...where))
    .groupBy(users.id)
    .as('agg')

  const filtered = db.select().from(agg).where(conditions.length ? and(...conditions) : undefined)
  const filteredSub = filtered.as('f')
  const [totalRow] = await db.select({ total: sql<number>`count(*)::int` }).from(filteredSub)
  const rows = await db
    .select()
    .from(filteredSub)
    .orderBy(orderBy)
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  return {
    users: rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      email: r.email ? String(r.email) : null,
      role: String(r.role),
      banned: Boolean(r.banned),
      banReason: r.banReason ? String(r.banReason) : null,
      monthlyQuota: r.monthlyQuota === null || r.monthlyQuota === undefined ? null : Number(r.monthlyQuota),
      monthCalls: Number(r.monthCalls),
      createdAt: toIso(r.createdAt),
      lastUsageAt: toIso(r.lastUsageAt),
      calls: Number(r.calls),
      llmTokens: Number(r.llmTokens),
      ttsChars: Number(r.ttsChars),
      audioSeconds: Number(r.audioSeconds),
    })),
    total: Number(totalRow?.total ?? 0),
    page,
    pageSize,
  }
}
