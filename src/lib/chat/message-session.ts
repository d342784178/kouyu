/**
 * 消息会话内核（L0）：一次会话的消息序列 + 轮次。
 *
 * 第一性原理：两条对话链路真正共用的不是「消息字段」，而是**写入协议**——
 * 追加用户/助手消息、按 id 打补丁、按用户轮次原子截断、轮次从消息派生。
 * 字段形状（content / text、tone、streaming）是各链路自己的事，用泛型 M 表达。
 *
 * 因此这里不 import React，也不认识 content/text；`conversation-store.ts`
 * 是它面向「content 模型」的特化，AI 对话页则直接以 UiMessage 为 M 建会话。
 * 两页共用同一份「轮次 ≡ 用户发言条数」「上限在写入侧拦截」「撤销一次 commit」
 * 的不变量，而不是各自再实现一遍。
 */

export interface ChatMessageLike {
  id: string
  role: 'user' | 'assistant'
  timestamp?: number
}

export interface MessageSessionSnapshot<M> {
  messages: M[]
  /** 已完成的用户轮次；开场白不计轮。 */
  round: number
  /** 写死上限（有限值）；Infinity 表示这条链路不按轮次拦截（由页面自己的完成条件管）。 */
  maxRounds: number
}

/** 一次原子撤销的结果：用户消息、assistant、尾部异常消息与前后轮次。 */
export interface RemovedTurn<M> {
  user: M
  assistant?: M
  /** 从最后一个 user 到数组末尾的全部消息，按原顺序。 */
  removed: M[]
  roundBefore: number
  roundAfter: number
}

/**
 * append 入参：id/timestamp 可省略，role **不在入参里**——它由 appendUser /
 * appendAssistant 决定，类型上不给出「可以自己指定角色」的错觉。
 */
export type MessageSessionInput<M> = Omit<M, 'id' | 'role' | 'timestamp'> & {
  id?: string
  timestamp?: number
}

export interface MessageSessionStore<M extends ChatMessageLike> {
  snapshot(): MessageSessionSnapshot<M>
  appendUser(input: MessageSessionInput<M>): M
  appendAssistant(input: MessageSessionInput<M>): M
  patch(id: string, patch: Partial<Omit<M, 'id' | 'role'>>): void
  subscribe(callback: () => void): () => void
  /** createId 只在创建时生效，reset 不接受它（换 id 策略应新建会话）。 */
  reset(init?: Omit<MessageSessionInit<M>, 'createId'>): void
  /**
   * 原子移除「第 turnIndex 轮（1 起）及之后」的全部内容：一次 commit、一次 emit，
   * round 由剩余消息重算。turnIndex 越界返回 null 且不 emit。
   * 这是**唯一**的截断入口（见 conversation-store 的同名说明）。
   */
  removeFromTurn(turnIndex: number): RemovedTurn<M> | null
}

export interface MessageSessionInit<M> {
  messages?: M[]
  /** 省略 = 不按轮次拦截（round 仍如实计数）。 */
  maxRounds?: number
  createId?: () => string
}

function defaultCreateId(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  return `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function countUserRounds<M extends ChatMessageLike>(messages: readonly M[]): number {
  return messages.reduce((n, m) => n + (m.role === 'user' ? 1 : 0), 0)
}

/** 写入侧的唯一消息构造：id/timestamp 可省略，role 由调用点明确给出。 */
export function createChatMessage<M extends ChatMessageLike>(
  role: M['role'],
  input: MessageSessionInput<M>,
  createId: () => string = defaultCreateId,
): M {
  return {
    ...input,
    role,
    id: input.id ?? createId(),
    timestamp: input.timestamp ?? Date.now(),
  } as unknown as M
}

/**
 * 不可变补丁原语：id/role 永不改写；消息不存在或值完全未变时返回 changed:false。
 * 会话 store 与对话流内核都走这里，避免两处对「无变化不通知」产生分歧。
 */
export function patchMessageList<M extends ChatMessageLike>(
  messages: readonly M[],
  id: string,
  patch: Partial<Omit<M, 'id' | 'role'>>,
): { messages: M[]; changed: boolean } {
  const index = messages.findIndex((message) => message.id === id)
  if (index < 0) return { messages: messages as M[], changed: false }
  const current = messages[index]
  const { id: _ignoredId, role: _ignoredRole, ...allowed } = patch as Partial<M>
  const nextMessage = { ...current, ...allowed } as M
  if (
    nextMessage.id === current.id &&
    nextMessage.role === current.role &&
    Object.keys(allowed).every((key) =>
      Object.is(
        (nextMessage as unknown as Record<string, unknown>)[key],
        (current as unknown as Record<string, unknown>)[key],
      ),
    )
  ) return { messages: messages as M[], changed: false }
  const next = (messages as M[]).slice()
  next[index] = nextMessage
  return { messages: next, changed: true }
}

function normalize<M extends ChatMessageLike>(
  init: MessageSessionInit<M> | undefined,
  fallbackMaxRounds: number,
): MessageSessionSnapshot<M> {
  const requested = init?.maxRounds
  const maxRounds = typeof requested === 'number' && Number.isFinite(requested) && requested > 0
    ? Math.trunc(requested)
    : fallbackMaxRounds
  const messages = [...(init?.messages ?? [])]
  const count = countUserRounds(messages)
  return { messages, round: Number.isFinite(maxRounds) ? Math.min(count, maxRounds) : count, maxRounds }
}

export function createMessageSessionStore<M extends ChatMessageLike>(
  init?: MessageSessionInit<M>,
): MessageSessionStore<M> {
  let state = normalize(init, Number.POSITIVE_INFINITY)
  const createId = init?.createId ?? defaultCreateId
  const listeners = new Set<() => void>()

  const emit = (): void => {
    for (const listener of listeners) listener()
  }

  const commit = (next: MessageSessionSnapshot<M>): void => {
    state = next
    emit()
  }

  const append = (role: M['role'], input: MessageSessionInput<M>): M => {
    // 不变量 1：round ≡ 用户发言条数（有限上限时夹在 [0, maxRounds]）。
    // 计轮写在 appendUser 内部，而不是交给每个调用方——调用方漏调一次，
    // round 就会与实际发言脱节，闸门随之失效。
    //
    // 不变量 2：上限是写入侧的硬约束，不是渲染侧的好意。第 maxRounds+1 条
    // 用户发言直接抛错，任何 UI 分支漏判都无法把它写进会话。
    if (role === 'user' && Number.isFinite(state.maxRounds) && state.round >= state.maxRounds) {
      throw new RangeError('MessageSessionStore.appendUser: 已达到轮次上限，拒绝收录新发言')
    }
    const message = createChatMessage<M>(role, input, createId)
    const messages = [...state.messages, message]
    const count = countUserRounds(messages)
    const round = Number.isFinite(state.maxRounds) ? Math.min(count, state.maxRounds) : count
    commit({ ...state, messages, round })
    return message
  }

  return {
    snapshot: () => state,

    appendUser: (input) => append('user', input),
    appendAssistant: (input) => append('assistant', input),

    patch: (id, patch) => {
      // 身份与角色是消息的不变量，不允许补丁改写（否则 round ≡ 用户发言数
      // 会被 patch({role}) 绕过；id 改写会让历史引用失效）。
      const patched = patchMessageList(state.messages, id, patch)
      if (!patched.changed) return
      const messages = patched.messages
      const count = countUserRounds(messages)
      const round = Number.isFinite(state.maxRounds) ? Math.min(count, state.maxRounds) : count
      commit({ ...state, messages, round })
    },

    subscribe: (callback) => {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },

    reset: (nextInit) => {
      // 缺省 maxRounds = 保持当前值（不是退回 Infinity）：reset 只换消息，不改闸门。
      commit(normalize(nextInit ?? { messages: [] }, state.maxRounds))
    },

    /**
     * 截断到第 turnIndex 轮之前：一次 commit、一次通知。
     * round 由剩余消息重算，因此「撤销后 appendUser 重新可用」无需单独解锁。
     */
    removeFromTurn: (turnIndex) => {
      if (!Number.isInteger(turnIndex) || turnIndex < 1) return null
      let seen = 0
      let userIndex = -1
      for (let i = 0; i < state.messages.length; i += 1) {
        if (state.messages[i].role === 'user') {
          seen += 1
          if (seen === turnIndex) {
            userIndex = i
            break
          }
        }
      }
      if (userIndex < 0) return null
      const removed = state.messages.slice(userIndex)
      const remaining = state.messages.slice(0, userIndex)
      const roundBefore = state.round
      const count = countUserRounds(remaining)
      const roundAfter = Number.isFinite(state.maxRounds) ? Math.min(count, state.maxRounds) : count
      const user = removed.find((message) => message.role === 'user')!
      const assistant = removed.find((message) => message.role === 'assistant')
      commit({ ...state, messages: remaining, round: roundAfter })
      return { user, assistant, removed, roundBefore, roundAfter }
    },
  }
}
