/**
 * 管理后台用量查询（L0 纯服务端，0012）。
 *
 * 所有聚合都在 SQL 里按索引完成，不把整张事件表拉进内存；
 * 参数白名单校验，不接受任意列名/排序表达式（P-10）。
 */
import { and, desc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userQuotaGrants, userUsageEvents, users } from '@/lib/db/schema'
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
  quotaLlmTokens: number | null
  quotaTtsChars: number | null
  quotaAsrSeconds: number | null
  monthCalls: number
  /** 自然月三维已用（与拦截口径同源，用于与额度对比） */
  monthLlmTokens: number
  monthTtsChars: number
  monthAudioSeconds: number
  /** 未过期 active 临时额度容量（Σamount，与拦截同口径） */
  grantLlmTokens: number
  grantTtsChars: number
  grantAsrSeconds: number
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
      quotaLlmTokens: users.quotaLlmTokens,
      quotaTtsChars: users.quotaTtsChars,
      quotaAsrSeconds: users.quotaAsrSeconds,
      monthCalls: sql<number>`count(case when ${userUsageEvents.createdAt} >= ${month.start} and ${userUsageEvents.createdAt} < ${month.end} then 1 end)::int`.as('month_calls'),
      monthLlmTokens: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'llm' and ${userUsageEvents.unit} = 'tokens' and ${userUsageEvents.createdAt} >= ${month.start} and ${userUsageEvents.createdAt} < ${month.end} then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('month_llm_tokens'),
      monthTtsChars: sql<number>`coalesce(sum(case when ${userUsageEvents.capability} = 'tts' and ${userUsageEvents.unit} = 'chars' and ${userUsageEvents.createdAt} >= ${month.start} and ${userUsageEvents.createdAt} < ${month.end} then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('month_tts_chars'),
      monthAudioSeconds: sql<number>`coalesce(sum(case when ${userUsageEvents.unit} = 'seconds' and ${userUsageEvents.createdAt} >= ${month.start} and ${userUsageEvents.createdAt} < ${month.end} then ${userUsageEvents.quantity} else 0 end), 0)::bigint`.as('month_audio_seconds'),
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

  // 未过期 active grants 的容量合计（Σamount，与 withAuth 拦截同口径；评审 HIGH）
  const pageIds = rows.map((r) => String(r.id))
  const grantRows = pageIds.length
    ? await db
        .select({
          userId: userQuotaGrants.userId,
          capability: userQuotaGrants.capability,
          total: sql<number>`coalesce(sum(${userQuotaGrants.amount}), 0)::bigint`,
        })
        .from(userQuotaGrants)
        .where(
          and(
            inArray(userQuotaGrants.userId, pageIds),
            eq(userQuotaGrants.status, 'active'),
            sql`(${userQuotaGrants.expiresAt} is null or ${userQuotaGrants.expiresAt} > now())`,
          ),
        )
        .groupBy(userQuotaGrants.userId, userQuotaGrants.capability)
    : []
  const grantsByUser = new Map<string, { llm: number; tts: number; asr: number }>()
  for (const g of grantRows) {
    const entry = grantsByUser.get(g.userId) ?? { llm: 0, tts: 0, asr: 0 }
    if (g.capability === 'llm') entry.llm += Number(g.total)
    else if (g.capability === 'tts') entry.tts += Number(g.total)
    else if (g.capability === 'asr') entry.asr += Number(g.total)
    grantsByUser.set(g.userId, entry)
  }

  return {
    users: rows.map((r) => {
      const g = grantsByUser.get(String(r.id)) ?? { llm: 0, tts: 0, asr: 0 }
      return {
        id: String(r.id),
        name: String(r.name),
        email: r.email ? String(r.email) : null,
        role: String(r.role),
        banned: Boolean(r.banned),
        banReason: r.banReason ? String(r.banReason) : null,
        quotaLlmTokens: r.quotaLlmTokens === null || r.quotaLlmTokens === undefined ? null : Number(r.quotaLlmTokens),
        quotaTtsChars: r.quotaTtsChars === null || r.quotaTtsChars === undefined ? null : Number(r.quotaTtsChars),
        quotaAsrSeconds: r.quotaAsrSeconds === null || r.quotaAsrSeconds === undefined ? null : Number(r.quotaAsrSeconds),
        monthCalls: Number(r.monthCalls),
        monthLlmTokens: Number(r.monthLlmTokens),
        monthTtsChars: Number(r.monthTtsChars),
        monthAudioSeconds: Number(r.monthAudioSeconds),
        grantLlmTokens: g.llm,
        grantTtsChars: g.tts,
        grantAsrSeconds: g.asr,
        createdAt: toIso(r.createdAt),
        lastUsageAt: toIso(r.lastUsageAt),
        calls: Number(r.calls),
        llmTokens: Number(r.llmTokens),
        ttsChars: Number(r.ttsChars),
        audioSeconds: Number(r.audioSeconds),
      }
    }),
    total: Number(totalRow?.total ?? 0),
    page,
    pageSize,
  }
}
