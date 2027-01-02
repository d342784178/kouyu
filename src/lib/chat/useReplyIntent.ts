'use client'

/**
 * AI 回复意图分析（💡）的请求编排：按消息 id 缓存、在途去重、失败可重试。
 *
 * 第一性原理：意图分析是"这一条回复"的属性，不是"第 N 行"的属性。
 * 三条行为约定缺一条都会变成可观察的缺陷：
 *  - 按 id 缓存：同一条只算一次，重复点开不再请求（重复扣费）；
 *  - 失败不写缓存、只记失败态：失败写进缓存，重试就永远拿回那个失败；
 *  - forget 后晚到的响应不写回（fail-closed）：否则撤销掉的消息还会附着一份结论。
 *
 * 结构：时序逻辑（缓存 / 去重 / 失败 / 作废代号）在 message-resource.ts 的通用宿主里，
 * 这里只声明「请求怎么发、响应怎么变成 ReplyIntent」。createReplyIntentStore 保持
 * 同名导出，页面与既有单测的调用面不变。
 * 订阅模式出处：src/lib/scene-learning/conversation/use-conversation-store.ts:14-19。
 */
import { useMemo, useRef, useSyncExternalStore } from 'react'
import type { RawReplyIntent, ReplyIntent, ReplyIntentRequest } from './reply-intent'
import { createMessageResourceStore, decideMessageResource } from './message-resource'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

export type ReplyIntentDecision = 'fetch' | 'reuse' | 'wait'

/**
 * 幂等三分支：已有结论复用、在途等待、否则请求。
 * 与通用宿主同源（decideMessageResource），保留这个具名导出是为了让调用方
 * 读到「意图分析的三分支」这个业务语义，而不是去猜通用函数的含义。
 */
export function decideReplyIntent(state: {
  cached?: ReplyIntent
  inflight?: boolean
}): ReplyIntentDecision {
  return decideMessageResource(state)
}

async function defaultRequest(request: ReplyIntentRequest): Promise<RawReplyIntent> {
  const res = await fetch('/api/reply-intent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...request, locale: getClientLocale() }),
  })
  if (!res.ok) {
    if (await handleQuotaResponse(res)) throw new Error('reply-intent failed: quota exceeded')
    throw new Error('reply-intent failed: ' + res.status)
  }
  const data = (await res.json()) as RawReplyIntent
  if (!data || typeof data !== 'object' || !data.summary || !Array.isArray(data.angles)) {
    throw new Error('reply-intent failed: malformed body')
  }
  return data
}

export interface CreateReplyIntentStoreOptions {
  /** 请求实现；默认 POST /api/reply-intent。参数化是为了单测不依赖网络。 */
  request?: (request: ReplyIntentRequest) => Promise<RawReplyIntent>
}

export interface ReplyIntentStore {
  /** 取结论：缓存复用 / 在途等待 / 新请求。失败返回 null 并置失败态。 */
  analyze(messageId: string, request: ReplyIntentRequest): Promise<ReplyIntent | null>
  get(messageId: string): ReplyIntent | null
  isLoading(messageId: string): boolean
  isFailed(messageId: string): boolean
  /** 删除这些 id 的结论与失败态；在途请求晚到不得写回。 */
  forget(ids: readonly string[]): void
  subscribe(listener: () => void): () => void
  /** 整数版本号快照：只在状态变化时递增；返回新对象会把 React 打进无限重渲染。 */
  snapshot(): number
}

export function createReplyIntentStore(
  options: CreateReplyIntentStoreOptions = {},
): ReplyIntentStore {
  const resource = createMessageResourceStore<ReplyIntentRequest, RawReplyIntent, ReplyIntent>({
    request: options.request ?? defaultRequest,
    // id 是"这一条"的身份，响应里没有它；补在这里，上层拿到的结论天然可定位。
    // 原文从请求体回填，不从页面再传一份：译文是模型对**这段文字**产的，
    // 两处各取一次就会出现「原句是 A、译文在说 B」的错配。
    map: (raw, id, payload) => ({ id, sourceText: payload.aiText, ...raw }),
    onError: (err) => console.warn('[useReplyIntent] 意图分析失败:', err),
  })
  return {
    analyze: resource.load,
    get: resource.get,
    isLoading: resource.isLoading,
    isFailed: resource.isFailed,
    forget: resource.forget,
    subscribe: resource.subscribe,
    snapshot: resource.snapshot,
  }
}

export interface UseReplyIntentOptions {
  request?: (request: ReplyIntentRequest) => Promise<RawReplyIntent>
}

export interface ReplyIntentApi {
  analyze: (messageId: string, request: ReplyIntentRequest) => Promise<ReplyIntent | null>
  get: (messageId: string) => ReplyIntent | null
  isLoading: (messageId: string) => boolean
  isFailed: (messageId: string) => boolean
  forget: (ids: readonly string[]) => void
}

/** React 薄绑定：只订阅版本号触发重渲染，逻辑全在 store。 */
export function useReplyIntent(options: UseReplyIntentOptions = {}): ReplyIntentApi {
  // options 只在建 store 时读一次（store 是稳定单例）。用 ref 取最新值再建，
  // 而不是直接闭包首帧的 options：直接闭包会让「传了新的 request 却不生效」
  // 变成一个没有任何提示的哑弹。注意：建好之后换 request 仍然不生效，
  // 这是刻意的——中途换请求实现会让同一条消息一半旧一半新。
  const optionsRef = useRef(options)
  optionsRef.current = options
  const storeRef = useRef<ReplyIntentStore | null>(null)
  if (storeRef.current === null) {
    storeRef.current = createReplyIntentStore(optionsRef.current)
  }
  const store = storeRef.current
  // 快照是整数版本号：状态没变时是同一个数字，React 才不会多渲染。
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  void version
  // 返回对象必须稳定：页面会把它放进 effect 依赖数组（撤销后清理），每次渲染
  // 都给新对象等于让那个 effect 每渲染跑一遍。store 的六个方法本身是稳定引用，
  // 所以依赖只有 store。
  return useMemo(
    () => ({
      analyze: store.analyze,
      get: store.get,
      isLoading: store.isLoading,
      isFailed: store.isFailed,
      forget: store.forget,
    }),
    [store],
  )
}
