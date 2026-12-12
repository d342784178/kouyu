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
 * 结构：createReplyIntentStore 是纯逻辑工厂（请求实现可注入，node 环境直接测），
 * useReplyIntent 只是 React 薄绑定（useSyncExternalStore 订阅整数版本号）。
 * 仓库没有 hook 渲染测试的先例，fail-closed 这类时序约束必须钉在纯逻辑层。
 * 订阅模式出处：src/lib/scene-learning/conversation/use-conversation-store.ts:14-19。
 */
import { useMemo, useRef, useSyncExternalStore } from 'react'
import type { RawReplyIntent, ReplyIntent, ReplyIntentRequest } from './reply-intent'

export type ReplyIntentDecision = 'fetch' | 'reuse' | 'wait'

/**
 * 幂等三分支：已有结论复用、在途等待、否则请求。
 * 只问 cached 与 inflight 两件事——作废代号（epoch）只拦"晚到写回"，
 * 不是"作废后禁止再请求"：把它当第四支会误杀撤销后的重试。
 */
export function decideReplyIntent(state: {
  cached?: ReplyIntent
  inflight?: boolean
}): ReplyIntentDecision {
  if (state.cached) return 'reuse'
  if (state.inflight) return 'wait'
  return 'fetch'
}

async function defaultRequest(request: ReplyIntentRequest): Promise<RawReplyIntent> {
  const res = await fetch('/api/reply-intent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!res.ok) throw new Error('reply-intent failed: ' + res.status)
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
  const request = options.request ?? defaultRequest
  const cache = new Map<string, ReplyIntent>()
  const inflight = new Map<string, Promise<ReplyIntent | null>>()
  const failed = new Set<string>()
  /**
   * 每个 id 的「请求代号」。作废是**这一次请求**的属性，不是这个 id 的属性。
   *
   * 用 Set<id> 记作废有个隐蔽的坑：forget('m1') 之后又 analyze('m1')，为了让新请求
   * 能写回就必须把标记清掉——可这一清，**旧的那次在途请求也重新获得写回权**。
   * 旧响应晚到就覆盖掉新结论（用户看到的是撤销前那条的摘要）。
   * 代号把两者分开：每次 analyze / forget 都 +1，写回前只认自己那一次的代号。
   */
  const epoch = new Map<string, number>()
  const bumpEpoch = (id: string): number => {
    const next = (epoch.get(id) ?? 0) + 1
    epoch.set(id, next)
    return next
  }
  const listeners = new Set<() => void>()
  let version = 0

  const notify = (): void => {
    version += 1
    for (const listener of Array.from(listeners)) listener()
  }

  const analyze = async (
    messageId: string,
    requestPayload: ReplyIntentRequest,
  ): Promise<ReplyIntent | null> => {
    const decision = decideReplyIntent({
      cached: cache.get(messageId),
      inflight: inflight.has(messageId),
    })
    if (decision === 'reuse') return cache.get(messageId) ?? null
    if (decision === 'wait') return inflight.get(messageId) ?? null

    // 新请求接管该 id：占一个新代号，此前所有在途响应就此失效（不需要清任何标记）。
    const myEpoch = bumpEpoch(messageId)
    failed.delete(messageId)

    const pending = (async (): Promise<ReplyIntent | null> => {
      try {
        const raw = await request(requestPayload)
        // 代号变了 = 这次请求已被撤销或被更新的请求接管：结果不写回、也不返回。
        if (epoch.get(messageId) !== myEpoch) return null
        // 原文从请求体回填，不从页面再传一份：译文是模型对**这段文字**产的，
        // 两处各取一次就会出现「原句是 A、译文在说 B」的错配。
        const intent: ReplyIntent = { id: messageId, sourceText: requestPayload.aiText, ...raw }
        cache.set(messageId, intent)
        return intent
      } catch (err) {
        console.warn('[useReplyIntent] 意图分析失败:', err)
        // 失败不进缓存，但记失败态驱动按钮黄 !（失败态唯一真源在 store，页面不自建）。
        if (epoch.get(messageId) === myEpoch) failed.add(messageId)
        return null
      }
    })()

    inflight.set(messageId, pending)
    notify()
    // 清理挂在 set 之后：请求若同步抛错，async 体会在 set 前就走完，那样会留下一个已结算的死条目。
    void pending.finally(() => {
      if (inflight.get(messageId) === pending) inflight.delete(messageId)
      notify()
    })
    return pending
  }

  const get = (messageId: string): ReplyIntent | null => cache.get(messageId) ?? null
  const isLoading = (messageId: string): boolean => inflight.has(messageId)
  const isFailed = (messageId: string): boolean => failed.has(messageId)

  const forget = (ids: readonly string[]): void => {
    if (ids.length === 0) return
    for (const id of ids) {
      cache.delete(id)
      failed.delete(id)
      bumpEpoch(id)
      // 在途条目也要摘掉：留着它，被撤销的 id 在请求 settle 前 isLoading 仍为 true，
      // 且此时再 analyze 同一条会走 decideReplyIntent 的 'wait' 分支，拿到那个
      // 注定返回 null 的旧 promise——界面表现为「点了没反应」，要等旧请求自己结束。
      // 旧 promise 的 finally 用 inflight.get(id) === pending 判等，摘掉后不会误删新条目。
      inflight.delete(id)
    }
    notify()
  }

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const snapshot = (): number => version

  return { analyze, get, isLoading, isFailed, forget, subscribe, snapshot }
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
