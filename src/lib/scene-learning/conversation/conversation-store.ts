import type { PronunciationAssessmentResult, UtteranceAnalysis } from '@/types'
import {
  createMessageSessionStore,
  type MessageSessionStore,
  type RemovedTurn as RemovedTurnOf,
} from '@/lib/chat/message-session'

/**
 * ConversationStore —— 自主练习会话的消息/轮次真源。
 *
 * v1.34 起，消息序列与轮次的不变量由通用内核 `lib/chat/message-session.ts` 承担；
 * 本文件是它面向「content 模型」的特化：字段叫 content，API 与改造前逐字一致。
 * AI 对话页不经过本文件，直接用 `createMessageSessionStore<UiMessage>` 建会话——
 * 两条链路共用同一套写入协议（append/patch/removeFromTurn/轮次派生），
 * 但各自保留自己的消息形状，不再需要一张 content ↔ text 的转换表。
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
export type RemovedTurn = RemovedTurnOf<ConversationMessage>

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
  /**
   * 原子移除「第 turnIndex 轮（1 起）及之后」的全部内容：一次 commit、一次 emit，
   * round 由剩余消息重算。turnIndex 越界返回 null 且不 emit。
   *
   * 这是**唯一**的截断入口（内核同名方法）：预览与执行不能再各算一次「最后一轮」。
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

export function createConversationStore(init?: ConversationStoreInit): ConversationStore {
  // 非法上限（0 / NaN / 负数）回落到默认 7 轮，而不是把闸门关掉。
  const requestedMax = init?.maxRounds
  // 注意先判 > 0 再取整：0.5 若先 trunc 成 0，内核会把它当非法值回落成 Infinity，
  // 上限反而消失。归一化只在这一处做，内核只负责「有限值即上限」。
  const maxRounds = typeof requestedMax === 'number' && Number.isFinite(requestedMax) && requestedMax > 0
    ? Math.max(1, Math.trunc(requestedMax))
    : DEFAULT_MAX_ROUNDS
  const session: MessageSessionStore<ConversationMessage> = createMessageSessionStore<ConversationMessage>({
    messages: init?.messages,
    maxRounds,
  })

  return {
    snapshot: session.snapshot,
    historyForLLM: () =>
      session
        .snapshot()
        .messages.filter((message) => message.content.trim().length > 0)
        .map((message) => ({ role: message.role, content: message.content })),
    roundForRequest: () => Math.max(1, session.snapshot().round),
    appendUser: session.appendUser,
    appendAssistant: session.appendAssistant,
    patch: session.patch,
    subscribe: session.subscribe,
    reset: session.reset,
    removeFromTurn: session.removeFromTurn,
  }
}
