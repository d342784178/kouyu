/**
 * 消息级异步资源的通用宿主（L0）。
 *
 * 第一性原理：译文、意图分析、语法分析……都是「某条消息上的一次异步读取」，
 * 它们共享同一组不变量：按消息 id 缓存、在途去重、失败可重试、撤销后 fail-closed。
 * 这组不变量写 N 遍就一定有 N 份细微差异——这里只写一遍，能力层只声明
 * 「请求什么、结果怎么变成缓存值」。
 *
 * 为什么不放 React：晚到写回这类时序约束必须能在 node 单测里直接跑，
 * 仓库没有 hook 渲染测试的先例（见 useReplyIntent 头注释）。
 */

export type MessageResourceDecision = 'fetch' | 'reuse' | 'wait'
export type MessageResourceStatus = 'idle' | 'loading' | 'ready' | 'failed'

/**
 * 幂等三分支：已有结论复用、在途等待、否则请求。
 * 只看 cached 与 inflight 两件事——作废代号只拦「晚到写回」，
 * 不是「作废后禁止再请求」：把它当第四支会误杀撤销后的重试。
 */
export function decideMessageResource(state: {
  cached?: unknown
  inflight?: boolean
}): MessageResourceDecision {
  if (state.cached !== undefined && state.cached !== null) return 'reuse'
  if (state.inflight) return 'wait'
  return 'fetch'
}

export interface MessageResourceStore<P, V> {
  /** 取结论：缓存复用 / 在途等待 / 新请求。失败返回 null 并置失败态。 */
  load(id: string, payload: P): Promise<V | null>
  get(id: string): V | null
  status(id: string): MessageResourceStatus
  isLoading(id: string): boolean
  isFailed(id: string): boolean
  /** 当前在途的 id；调用方据此表达「哪一条正在加载」。 */
  loadingIds(): string[]
  /** 删除这些 id 的结论与失败态；在途请求晚到不得写回。 */
  forget(ids: readonly string[]): void
  subscribe(listener: () => void): () => void
  /** 整数版本号快照：只在状态变化时递增；返回新对象会把 React 打进无限重渲染。 */
  snapshot(): number
}

export interface CreateMessageResourceOptions<P, R, V> {
  /** 真正的请求实现（网络、解析都在这里）。id 一并传入，便于按消息取上下文。 */
  request: (payload: P, id: string) => Promise<R>
  /** 把响应变成缓存值（例如补上 id / 回填请求里的原句）。默认恒等。 */
  map?: (raw: R, id: string, payload: P) => V
  /** 失败上报；不抛错——失败态由 store 统一维护。 */
  onError?: (error: unknown, id: string) => void
}

export function createMessageResourceStore<P, R, V = R>(
  options: CreateMessageResourceOptions<P, R, V>,
): MessageResourceStore<P, V> {
  const { request, map, onError } = options
  const cache = new Map<string, V>()
  const inflight = new Map<string, Promise<V | null>>()
  const failed = new Set<string>()
  /**
   * 每个 id 的「请求代号」。作废是**这一次请求**的属性，不是这个 id 的属性。
   *
   * 用 Set<id> 记作废有个隐蔽的坑：forget('m1') 之后又 load('m1')，为了让新请求
   * 能写回就必须把标记清掉——可这一清，**旧的那次在途请求也重新获得写回权**。
   * 旧响应晚到就覆盖掉新结论（用户看到的是撤销前那条的摘要）。
   * 代号把两者分开：每次 load / forget 都 +1，写回前只认自己那一次的代号。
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

  const load = async (id: string, payload: P): Promise<V | null> => {
    const decision = decideMessageResource({ cached: cache.get(id), inflight: inflight.has(id) })
    if (decision === 'reuse') return cache.get(id) ?? null
    if (decision === 'wait') return inflight.get(id) ?? null

    // 新请求接管该 id：占一个新代号，此前所有在途响应就此失效（不需要清任何标记）。
    const myEpoch = bumpEpoch(id)
    failed.delete(id)

    const pending = (async (): Promise<V | null> => {
      try {
        const raw = await request(payload, id)
        // 代号变了 = 这次请求已被撤销或被更新的请求接管：结果不写回、也不返回。
        if (epoch.get(id) !== myEpoch) return null
        // 未提供 map 时缓存值就是原始响应（此时 R 与 V 同型）。
        // payload 一并交给 map：有些结论必须从请求体回填原句（例如意图分析的译文
        // 是模型对**这段文字**产的，页面再传一份就会出现「原句 A、译文说 B」的错配）。
        const value: V = map ? map(raw, id, payload) : (raw as unknown as V)
        cache.set(id, value)
        return value
      } catch (err) {
        // 已被撤销/被新请求接管的失败不上报：晚到请求的错误与当前界面无关，
        // 上报只会变成日志噪声（将来接埋点还会污染失败率）。
        // 失败不进缓存，但记失败态驱动按钮黄 !（失败态唯一真源在 store）。
        if (epoch.get(id) !== myEpoch) return null
        onError?.(err, id)
        failed.add(id)
        return null
      }
    })()

    inflight.set(id, pending)
    notify()
    // 清理挂在 set 之后：请求若同步抛错，async 体会在 set 前就走完，那样会留下一个已结算的死条目。
    void pending.finally(() => {
      if (inflight.get(id) === pending) inflight.delete(id)
      notify()
    })
    return pending
  }

  const get = (id: string): V | null => cache.get(id) ?? null
  const isLoading = (id: string): boolean => inflight.has(id)
  const isFailed = (id: string): boolean => failed.has(id)
  const loadingIds = (): string[] => Array.from(inflight.keys())

  const status = (id: string): MessageResourceStatus => {
    if (inflight.has(id)) return 'loading'
    if (cache.has(id)) return 'ready'
    if (failed.has(id)) return 'failed'
    return 'idle'
  }

  const forget = (ids: readonly string[]): void => {
    if (ids.length === 0) return
    for (const id of ids) {
      cache.delete(id)
      failed.delete(id)
      bumpEpoch(id)
      // 在途条目也要摘掉：留着它，被撤销的 id 在请求 settle 前 isLoading 仍为 true，
      // 且此时再 load 同一条会走 'wait' 分支，拿到那个注定返回 null 的旧 promise——
      // 界面表现为「点了没反应」，要等旧请求自己结束。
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

  return { load, get, status, isLoading, isFailed, loadingIds, forget, subscribe, snapshot }
}