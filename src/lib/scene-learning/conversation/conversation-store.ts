import type { PronunciationAssessmentResult, UtteranceAnalysis } from '@/types'

/**
 * ConversationStore —— 一次练习会话的唯一消息/轮次真源。
 *
 * 第一性原理：
 *  - 文本输入与语音通话只是两种输入形态，消息与轮次不能各存一份；
 *  - UI 通过 useSyncExternalStore 订阅，快照引用必须稳定到下一次变更；
 *  - 所有写入（append/patch/round/reset）同步提交并通知，读侧永远拿到最新值。
 *  - 本模块不依赖 React/DOM，可在页面、适配器、单测中复用。
 */

export interface ConversationMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  audioUrl?: string
  /** 流式朗读切句后的分段录音（按播放顺序）；重听时按序播，不再重新合成。 */
  audioUrls?: string[]
  /** 发音评估（仅用户语音消息有）；与页面 Message 结构保持一致。 */
  pronunciationAssessment?: PronunciationAssessmentResult
  /** 本轮录音地址；评估落地时挂上，点击分析时用于"听自己"。 */
  recordingUrl?: string
  /** 单句即时分析（表达 / 语义 / 发音）。 */
  utteranceAnalysis?: UtteranceAnalysis
  isAnalyzing?: boolean
}

export interface ConversationSnapshot {
  messages: ConversationMessage[]
  /** 已完成的用户轮次；开场白不计轮。 */
  round: number
  maxRounds: number
}

/** 一次原子撤销的结果：用户消息、assistant、尾部异常消息与前后轮次。 */
export interface RemovedTurn {
  user: ConversationMessage
  assistant?: ConversationMessage
  /** 从最后一个 user 到数组末尾的全部消息，按原顺序。 */
  removed: ConversationMessage[]
  roundBefore: number
  roundAfter: number
}

/** append 入参：id/timestamp 可省略，role 由方法决定。 */
export type ConversationMessageInput = Omit<ConversationMessage, 'id' | 'timestamp'> & {
  id?: string
  timestamp?: number
}

export interface ConversationStore {
  snapshot(): ConversationSnapshot
  historyForLLM(): Array<{ role: 'user' | 'assistant'; content: string }>
  /**
   * 本次请求应携带的轮次。
   *
   * 不变量：用户发言即计一轮（与通话层 D4-A 同一口径），所以调用方必须在
   * 「写入用户消息」时同步 incrementRound，再发请求。此时 state.round 就是
   * 本轮序号，直接返回，不能再 +1——否则服务端会以为少了一轮，
   * 7 轮上限会提前一轮触发（只能聊 6 轮）。
   */
  roundForRequest(): number
  appendUser(message: ConversationMessageInput): ConversationMessage
  appendAssistant(message: ConversationMessageInput): ConversationMessage
  patch(id: string, patch: Partial<ConversationMessage>): void
  subscribe(callback: () => void): () => void
  reset(init?: { messages?: ConversationMessage[]; maxRounds?: number }): void

  /** 只读查看最后一轮，供确认弹层预览；不修改状态、不通知订阅者。 */
  peekLastTurn(): { user: ConversationMessage; assistant?: ConversationMessage } | null
  /** 原子移除最后一轮；无 user 返回 null 且不 emit。 */
  removeLastTurn(): RemovedTurn | null
  /**
   * 原子移除「第 turnIndex 轮（1 起）及之后」的全部内容：store 侧不变量与
   * removeLastTurn 完全相同（一次 commit、一次 emit，round 由剩余消息重算），
   * 差别只在截断点。turnIndex 越界返回 null 且不 emit。
   */
  removeFromTurn(turnIndex: number): RemovedTurn | null
}

export const DEFAULT_MAX_ROUNDS = 7

export interface ConversationStoreInit {
  messages?: ConversationMessage[]
  /** 兼容旧调用方传入；round 实际从 messages 派生，此字段被忽略。 */
  round?: number
  maxRounds?: number
}

function createMessageId(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  return `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/**
 * round 不是可写状态，而是 messages 的派生量：数 user 发言条数。
 * 这样 setRound/incrementRound/patch({role}) 都不可能绕过不变量——
 * 唯一能改变轮次的入口就是 appendUser（它唯一能增加 user 消息）。
 */
function countUserRounds(messages: ConversationMessage[]): number {
  return messages.reduce((n, m) => n + (m.role === 'user' ? 1 : 0), 0)
}

function normalize(init: ConversationStoreInit | undefined, fallbackMaxRounds: number): ConversationSnapshot {
  const maxRounds = Number.isFinite(init?.maxRounds) && (init!.maxRounds as number) > 0
    ? Math.trunc(init!.maxRounds as number)
    : fallbackMaxRounds
  const messages = [...(init?.messages ?? [])]
  return { messages, round: Math.min(countUserRounds(messages), maxRounds), maxRounds }
}

export function createConversationStore(init?: ConversationStoreInit): ConversationStore {
  let state = normalize(init, DEFAULT_MAX_ROUNDS)
  const listeners = new Set<() => void>()

  const emit = (): void => {
    for (const listener of listeners) listener()
  }

  const commit = (next: ConversationSnapshot): void => {
    state = next
    emit()
  }

  const append = (
    role: ConversationMessage['role'],
    input: ConversationMessageInput,
  ): ConversationMessage => {
    const message: ConversationMessage = {
      ...input,
      role,
      id: input.id ?? createMessageId(),
      timestamp: input.timestamp ?? Date.now(),
    }
    // 不变量 1：round ≡ 用户发言条数（且夹在 [0, maxRounds]）。
    // 计轮写在 appendUser 内部，而不是交给每个调用方——调用方漏调一次，
    // round 就会与实际发言脱节，闸门（round >= maxRounds）随之失效，
    // 第 8 句就会被收录（E2E 7.8 复现的正是这个脱节）。
    //
    // 不变量 2：上限是写入侧的硬约束，不是渲染侧的好意。第 maxRounds+1 条
    // 用户发言直接抛错，任何 UI 分支漏判都无法把它写进会话（报告因此不会
    // 出现 7/7 却 8 条发言）。
    if (role === 'user' && state.round >= state.maxRounds) {
      throw new RangeError('ConversationStore.appendUser: 已达到轮次上限，拒绝收录新发言')
    }
    const nextRound = Math.min(countUserRounds([...state.messages, message]), state.maxRounds)
    commit({ ...state, messages: [...state.messages, message], round: nextRound })
    return message
  }

  return {
    snapshot: () => state,

    historyForLLM: () =>
      state.messages
        .filter((message) => message.content.trim().length > 0)
        .map((message) => ({ role: message.role, content: message.content })),

    roundForRequest: () => Math.max(1, state.round),

    appendUser: (message) => append('user', message),
    appendAssistant: (message) => append('assistant', message),

    patch: (id, patch) => {
      const index = state.messages.findIndex((message) => message.id === id)
      if (index < 0) return
      const current = state.messages[index]
      // 身份与角色是消息的不变量，不允许补丁改写（否则 round ≡ 用户发言数
      // 会被 patch({role}) 绕过；id 改写会让历史引用失效）。
      const { id: _ignoredId, role: _ignoredRole, ...allowed } = patch as Partial<ConversationMessage>
      const nextMessage: ConversationMessage = { ...current, ...allowed }
      if (
        nextMessage.id === current.id &&
        nextMessage.role === current.role &&
        Object.keys(allowed).every((key) =>
          Object.is(
            (nextMessage as unknown as Record<string, unknown>)[key],
            (current as unknown as Record<string, unknown>)[key],
          ),
        )
      ) return
      const messages = state.messages.slice()
      messages[index] = nextMessage
      commit({ ...state, messages, round: Math.min(countUserRounds(messages), state.maxRounds) })
    },

    subscribe: (callback) => {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },

    reset: (nextInit) => {
      commit(normalize(nextInit, state.maxRounds))
    },

    peekLastTurn: () => {
      let userIndex = -1
      for (let i = state.messages.length - 1; i >= 0; i -= 1) {
        if (state.messages[i].role === 'user') {
          userIndex = i
          break
        }
      }
      if (userIndex < 0) return null
      const user = state.messages[userIndex]
      const assistant = state.messages
        .slice(userIndex + 1)
        .find((message) => message.role === 'assistant')
      return assistant ? { user, assistant } : { user }
    },

    /**
     * 原子移除最后一轮：一次 commit、一次通知。
     * round 由剩余消息条数重算，因此「撤销后 appendUser 重新可用」无需单独解锁。
     */
    removeLastTurn: () => {
      let userIndex = -1
      for (let i = state.messages.length - 1; i >= 0; i -= 1) {
        if (state.messages[i].role === 'user') {
          userIndex = i
          break
        }
      }
      // 只有开场白：不 commit、不 emit，保证 useSyncExternalStore 快照稳定。
      if (userIndex < 0) return null
      const removed = state.messages.slice(userIndex)
      const remaining = state.messages.slice(0, userIndex)
      const roundBefore = state.round
      const roundAfter = Math.min(countUserRounds(remaining), state.maxRounds)
      const user = removed.find((message) => message.role === 'user')!
      const assistant = removed.find((message) => message.role === 'assistant')
      commit({ ...state, messages: remaining, round: roundAfter })
      return { user, assistant, removed, roundBefore, roundAfter }
    },

    /**
     * 多轮截断：语义与 removeLastTurn 一致，只是截断点由 turnIndex 指定。
     * 复用同一套「round 由剩余消息重算」的派生规则，因此不存在「撤销后轮次没退」。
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
      const roundAfter = Math.min(countUserRounds(remaining), state.maxRounds)
      const user = removed.find((message) => message.role === 'user')!
      const assistant = removed.find((message) => message.role === 'assistant')
      commit({ ...state, messages: remaining, round: roundAfter })
      return { user, assistant, removed, roundBefore, roundAfter }
    },
  }
}
