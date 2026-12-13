/**
 * 按消息 id 缓存的译文状态机（L0）。
 *
 * 第一性原理：译文属于"这一条消息"，不属于"第 N 行"。用数组下标做键，
 * 消息列表一变（插入系统提示、流式占位落地）译文就会串到别的气泡上——
 * 学生看到的是"这句话的中文"，实际上是上一句的翻译。
 *
 * 三条行为约定，缺一条都会变成可观察的缺陷：
 *  - 按 id 缓存：同一条消息只翻译一次，重复点开不再请求；
 *  - 再点收起：缓存仍在，只是不展示（toggle），所以收起重开不重新请求；
 *  - 失败不写缓存并返回 false：把失败当成"翻译好了"会让气泡显示空译文，
 *    而重试本来可以成功。
 *
 * 缓存 / 在途 / 失败 / 作废这四件事由 message-resource.ts 统一维护；本文件只加
 * 「哪些 id 正在展示」这一层纯界面态。放在 L0 是为了能在 node 单测里钉住时序
 * （仓库没有 hook 渲染测试的先例）。
 */
import { createMessageResourceStore } from './message-resource'

export interface TranslationStore {
  /** 取译文（有缓存直接返回并展示，没有就请求）。 */
  translate(text: string, id: string): Promise<string | null>
  /** 显示/收起这条的译文。返回操作后是否正在展示。 */
  toggle(text: string, id: string): Promise<boolean>
  /** 缓存中的译文（不区分是否展示）。 */
  get(id: string): string | null
  /** 这条当前是否在展示译文。 */
  isVisible(id: string): boolean
  /** 正在翻译的消息 id。 */
  isLoading(id: string): boolean
  /** 当前在途的第一条（界面同一时刻只画一个转圈）。 */
  loadingId(): string | null
  /** 正在展示的译文，按消息 id。 */
  visible(): Record<string, string>
  /** 删除这些 id 的缓存与可见态；在途请求晚到不得写回。 */
  forget(ids: readonly string[]): void
  subscribe(listener: () => void): () => void
  /** 整数版本号快照：状态没变时是同一个数字，React 才不会多渲染。 */
  snapshot(): number
}

export interface CreateTranslationStoreOptions {
  /** 翻译接口；默认由 useTranslation 注入 POST /api/translate，单测直接注入假实现。 */
  request: (text: string) => Promise<string>
}

export function createTranslationStore(options: CreateTranslationStoreOptions): TranslationStore {
  const resource = createMessageResourceStore<string, string>({ request: options.request })
  /** 当前正在展示的 id 集合。收起只删这里，不删 resource 缓存。 */
  const shown = new Set<string>()
  const listeners = new Set<() => void>()
  let version = 0

  const bump = (): void => {
    version += 1
    for (const listener of Array.from(listeners)) listener()
  }
  // resource 的状态变化（开始 / 结算 / 作废）同样要驱动界面重渲染。
  // store 与 hook 同生命周期，订阅不需要在别处解除。
  resource.subscribe(bump)

  const show = (id: string): void => {
    if (shown.has(id)) return
    shown.add(id)
    bump()
  }

  const translate = async (text: string, id: string): Promise<string | null> => {
    const cached = resource.get(id)
    if (cached !== null) {
      show(id)
      return cached
    }
    if (!text.trim()) return null
    const value = await resource.load(id, text)
    // null = 请求失败，或这条已被 forget（晚到写回被作废）：都不能让它变可见。
    if (value === null) return null
    show(id)
    return value
  }

  const toggle = async (text: string, id: string): Promise<boolean> => {
    // 已展示 → 收起：只改可见性，缓存保留。
    if (shown.has(id)) {
      shown.delete(id)
      bump()
      return false
    }
    const value = await translate(text, id)
    return value !== null
  }

  const isVisible = (id: string): boolean => shown.has(id)
  const isLoading = (id: string): boolean => resource.isLoading(id)
  // 取最后进入在途的那条：并发翻译两条时，用户最后点的那条才是他要看反馈的。
  // Map 保持插入顺序，forget 后再 load 会重新排到末尾，符合"最新点击"语义。
  const loadingId = (): string | null => {
    const ids = resource.loadingIds()
    return ids.length > 0 ? ids[ids.length - 1] : null
  }
  const get = (id: string): string | null => resource.get(id)

  const visible = (): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const id of shown) {
      const value = resource.get(id)
      if (value !== null) out[id] = value
    }
    return out
  }

  const forget = (ids: readonly string[]): void => {
    if (ids.length === 0) return
    resource.forget(ids)
    let changed = false
    for (const id of ids) {
      if (shown.delete(id)) changed = true
    }
    // resource.forget 已经 bump 过一次；这里只在可见态真的变了时再通知。
    if (changed) bump()
  }

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const snapshot = (): number => version

  return {
    translate,
    toggle,
    get,
    isVisible,
    isLoading,
    loadingId,
    visible,
    forget,
    subscribe,
    snapshot,
  }
}
