/**
 * 付费用量账本写入（L0，0012）。
 *
 * 身份来源：同步在路由 handler 入口处捕获 `userId`（见 recordUsage 的 userId 参数），
 * 不依赖 AsyncLocalStorage 跨越 Azure SDK 回调 / ReadableStream / setTimeout 的边界——
 * 那些回调不继承 Node 的 ALS store，隐式上下文会静默丢账（P-18）。
 *
 * 写入必须 await：Vercel Serverless 在响应返回后立即冻结实例，fire-and-forget 会丢事件。
 * 写入失败不打断主请求，但必须留下可观测计数（usage_write_failures），
 * 不能只 console.error 掩盖账本漏洞（ARCH-019）。
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 仅用于同一次同步 HTTP 调用链上的隐式身份透传（callLLM / generateSpeech 不改签名）。
 * 原生 SDK 回调与 ReadableStream 回调不继承 ALS，那些位置必须显式传 userId（见 recordUsage）。
 */
const usageUser = new AsyncLocalStorage<string>()

export function withUsageUser<T>(userId: string, fn: () => Promise<T> | T): Promise<T> | T {
  return usageUser.run(userId, fn)
}

export function getUsageUserId(): string | undefined {
  return usageUser.getStore()
}

export type UsageCapability = 'llm' | 'tts' | 'asr' | 'pronunciation'
export type UsageUnit = 'tokens' | 'tokens_est' | 'chars' | 'seconds' | 'calls'
export type UsageStatus = 'success' | 'error' | 'aborted'

export interface UsageEvent {
  userId: string
  capability: UsageCapability
  unit: UsageUnit
  quantity: number
  route: string
  provider?: string | null
  model?: string | null
  status?: UsageStatus
}

/** 计入额度的维度归属统一复用 quota.ts（P-15：不再维护第二份映射；pronunciation → asrSeconds）。 */
import { capabilityOfDimension, quotaDimensionOf } from '@/lib/usage/quota'

/** 进程内可见的写账失败计数；/api/admin/overview 会把它读出来，便于发现漏记。 */
const failures = { count: 0, lastError: '' as string }

export function getUsageWriteFailures(): { count: number; lastError: string } {
  return { ...failures }
}

export async function recordUsage(event: Omit<UsageEvent, 'userId'> & { userId?: string }): Promise<void> {
  const userId = event.userId ?? getUsageUserId()
  if (!userId) {
    failures.count += 1
    failures.lastError = 'missing usage userId'
    console.error('[usage] 写入失败: 缺少 userId', { capability: event.capability, route: event.route })
    return
  }
  const quantity = Number.isFinite(event.quantity) ? Math.max(0, event.quantity) : 1
  try {
    // 延迟 import db：单元测试常在未设置 DATABASE_URL 的情况下加载 llm.ts / api-guard.ts，
    // 顶层 import 会让 neon('') 在模块加载期直接抛错（P-18）。
    const { db } = await import('@/lib/db')
    const { userUsageEvents } = await import('@/lib/db/schema')
    await db.insert(userUsageEvents).values({
      userId,
      capability: event.capability,
      unit: event.unit,
      quantity,
      route: event.route,
      provider: event.provider ?? null,
      model: event.model ?? null,
      status: event.status ?? 'success',
    })
  } catch (error) {
    failures.count += 1
    failures.lastError = error instanceof Error ? error.message : String(error)
    console.error('[usage] 写入失败:', {
      userId,
      capability: event.capability,
      route: event.route,
      error: failures.lastError,
    })
    return
  }
  await consumeGrantsIfAny(userId, event.capability, event.unit, quantity)
}

/**
 * 账本落成功后扣临时额度（先过期先用，评审 v2 §4）。
 * 失败方向是 fail-open 少拦（remaining 虚高），不阻断、不回滚账本。
 */
async function consumeGrantsIfAny(
  userId: string,
  capability: UsageCapability,
  unit: UsageUnit,
  quantity: number,
): Promise<void> {
  if (quantity <= 0) return
  // 账本事件（capability+unit）归到额度维度；tokens_est / calls 不计额度也不扣 grants（HC-001）
  const dimension = quotaDimensionOf(capability, unit)
  if (!dimension) return
  const grantCapability = capabilityOfDimension(dimension)
  try {
    const { consumeGrants } = await import('./grants')
    await consumeGrants(userId, grantCapability, quantity)
  } catch (error) {
    failures.count += 1
    failures.lastError = error instanceof Error ? error.message : String(error)
    console.error('[usage] grants 扣减失败（fail-open 少拦）:', {
      userId,
      capability,
      quantity,
      error: failures.lastError,
    })
  }
}

/** 将音频 PCM 字节数换算为秒数；sampleRate 必须有限且为正，长度上限 60s 防脏数据。 */
export function audioSecondsFromPcm(byteLength: number, sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(byteLength) || byteLength <= 0) {
    return 0
  }
  return Math.min(byteLength / (sampleRate * 2), 60)
}
