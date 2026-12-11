/**
 * 撤销上一轮：L0 纯函数。
 *
 * 第一性原理：撤销不是「把数组少一条」，而是把「最后一轮」这个事实从消息真源里
 * 原子地切出来，再让所有派生量从剩余真源重建。切分只认角色的最后一条 user，
 * 不认展示序号、不认文本——文本相同的两轮仍然是两轮。
 *
 * 本文件不碰 React、不碰 store、不发请求，页面与能力层共用同一份判定。
 */
import type { TurnResult, UiMessage } from './types'
import type { CoverageTurnDraft } from './coverage-ledger'

export interface TurnPair {
  user: UiMessage
  /** 最后一条用户消息之后的第一条 assistant；流式失败留下空文本也算一条。 */
  assistant?: UiMessage
}

export interface SplitLastTurn {
  /** 保留的部分（含开场白与更早轮次）。 */
  remaining: UiMessage[]
  turn: TurnPair
  /** 从最后一个 user 起到数组末尾的全部消息，按原顺序。 */
  removed: UiMessage[]
}

/**
 * 每条用户消息 → 它的轮次号（1 起）。两条链路都用它把气泡映射到「第几轮」，
 * 避免各自写一遍计数循环后对「失败轮算不算一轮」产生分歧（算，用户开口就是一轮）。
 */
export function buildTurnIndex(messages: readonly UiMessage[]): Map<string, number> {
  const map = new Map<string, number>()
  let turn = 0
  for (const message of messages) {
    if (message.role === 'user') {
      turn += 1
      map.set(message.id, turn)
    }
  }
  return map
}

/** 会话里一共有几轮（用户发言即一轮，含失败/中止轮）。 */
export function countUserTurns(messages: readonly UiMessage[]): number {
  let count = 0
  for (const message of messages) {
    if (message.role === 'user') count += 1
  }
  return count
}

/**
 * 找到第 turnIndex 轮（1 起）的 user 消息在数组中的位置。
 *
 * 为什么按「第几条 user 消息」定位而不是按消息 id：轮次是会话的结构事实，
 * id 是渲染层的事实；前端刚插入、尚未落库的那一轮也必须能被撤销。
 */
function userIndexAtTurn(messages: readonly UiMessage[], turnIndex: number): number {
  if (!Number.isInteger(turnIndex) || turnIndex < 1) return -1
  let seen = 0
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].role === 'user') {
      seen += 1
      if (seen === turnIndex) return i
    }
  }
  return -1
}

/** 第 turnIndex 轮（1 起）的 user + 它的 assistant；不存在返回 null。 */
export function findTurnAt(messages: readonly UiMessage[], turnIndex: number): TurnPair | null {
  const index = userIndexAtTurn(messages, turnIndex)
  if (index < 0) return null
  const user = messages[index]
  const nextUserIndex = userIndexAtTurn(messages, turnIndex + 1)
  const end = nextUserIndex < 0 ? messages.length : nextUserIndex
  const assistant = messages.slice(index + 1, end).find((m) => m.role === 'assistant')
  return assistant ? { user, assistant } : { user }
}

/**
 * 从第 turnIndex 轮（1 起）起截断：remaining 保留前 turnIndex−1 轮，
 * removed 是这一轮及之后的全部消息。
 *
 * 语义就是产品要的「回到第 N 轮开始」——第 N 轮之后的轮次必然一起消失，
 * 因为它们的 AI 回复是在「第 N 轮已经发生」的前提下生成的，留下就是断链历史。
 */
export function splitAtTurn(
  messages: readonly UiMessage[],
  turnIndex: number,
): SplitLastTurn | null {
  const index = userIndexAtTurn(messages, turnIndex)
  if (index < 0) return null
  const turn = findTurnAt(messages, turnIndex)!
  return {
    remaining: messages.slice(0, index),
    turn,
    removed: messages.slice(index),
  }
}

/** 找到最后一轮；没有 user 消息返回 null。 */
export function findLastTurn(messages: readonly UiMessage[]): TurnPair | null {
  let userIndex = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      userIndex = i
      break
    }
  }
  if (userIndex < 0) return null
  const user = messages[userIndex]
  const assistant = messages.slice(userIndex + 1).find((m) => m.role === 'assistant')
  return assistant ? { user, assistant } : { user }
}

/**
 * 原子切分：成功时 remaining 与 removed 互斥且并集等于原数组。
 * 尾部若有多个 assistant（异常形态），全部计入 removed，不留下孤儿。
 */
export function splitLastTurn(messages: readonly UiMessage[]): SplitLastTurn | null {
  let userIndex = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      userIndex = i
      break
    }
  }
  if (userIndex < 0) return null
  const turn = findLastTurn(messages)!
  return {
    remaining: messages.slice(0, userIndex),
    turn,
    removed: messages.slice(userIndex),
  }
}

/** 按 Unicode 码点截断，默认 60；不截半个 emoji / 代理对。 */
export function truncateByCodePoints(text: string, maxCodePoints = 60): string {
  const points = Array.from(text)
  if (points.length <= maxCodePoints) return text
  return points.slice(0, maxCodePoints).join('')
}

/**
 * assistant 缺失或空文本时的占位文案（单一常量）。
 *
 * 它出现在四处：确认弹层预览、撤销 Toast 的预览、两页快照的 assistantText。
 * 复制四份字面量的话，改一个字就会让「弹层说 A、Toast 说 B」——用户会以为
 * 撤销到的不是同一轮。凡是需要它，都从这里取。
 */
export const EMPTY_ASSISTANT_TEXT = '（无回复）'

/** 确认弹层预览；assistant 缺失或空文本时返回占位文案。 */
export function previewUndoTurn(
  turn: TurnPair,
  maxCodePoints = 60,
): { userText: string; assistantText: string } {
  const assistantText = turn.assistant?.text.trim()
    ? truncateByCodePoints(turn.assistant.text, maxCodePoints)
    : EMPTY_ASSISTANT_TEXT
  return {
    userText: truncateByCodePoints(turn.user.text, maxCodePoints),
    assistantText,
  }
}

/** AudioInputBar 草稿回填令牌：token 单调递增，只有变化才覆盖。 */
export interface InputPrefill {
  token: number
  text: string
  /** true = 聚焦并置光标到末尾；语音模式回填传 false，避免强制弹键盘。 */
  focus?: boolean
}

export interface UndoSnapshot {
  /** 被撤销轮次在账本中的序号（1 起，包含 failed/aborted；不等于成功轮数）。 */
  turnIndex: number
  /**
   * 这一次一共删掉几轮（含 turnIndex 本身）。撤销最后一轮时恒为 1；
   * Toast 文案靠它说明「撤了 3 轮」而不是笼统的「撤销上一轮」——
   * 删了 3 轮却只说「上一轮」，用户会以为另外两轮是别的原因没的。
   */
  removedTurnCount: number
  userMessageId: string
  assistantMessageId?: string
  /** 回填输入框的完整原话（不是截断预览）。 */
  userText: string
  assistantText: string
  /** 被移除的全部消息 id，供作废分析/译文。 */
  removedMessageIds: string[]
  /** 语音缓冲定位键：AI=userMessageId；practice=userText（转写文本）。 */
  captureKey: string
  captureScope: 'message_id' | 'transcript'
  hadRecording: boolean
  hadAnalysis: boolean
  hadAudio: boolean
}

/**
 * 撤销的「提交」原语：把真源切到 remaining，失败则切回 original，并保证
 * 无论回写成败都会调用 onRollback（恢复账本等）。
 *
 * 为什么把它抽到 L0 而不是留在页面里：这是「两处状态必须同源」的原子性本身，
 * 不是页面差异。之前写成普通顺序语句时，第二段 setMessages 抛错会直接跳过
 * 账本恢复，留下「消息 N / 账本 N-1」——入口永久 inconsistent、轮次永久少一轮，
 * 且没有任何界面能自愈。这里用 finally 把「恢复账本」变成不可跳过的义务。
 *
 * 返回 false 表示已回滚（调用方应放弃本次撤销，且不得再做 cleanup）。
 */
export function swapMessagesWithRollback<T>(
  remaining: readonly T[],
  original: readonly T[],
  write: (next: readonly T[]) => void,
  onRollback: () => void,
  onError: (stage: 'apply' | 'rollback', err: unknown) => void,
): boolean {
  try {
    write(remaining)
    return true
  } catch (err) {
    onError('apply', err)
    try {
      write(original)
    } catch (rollbackErr) {
      onError('rollback', rollbackErr)
    } finally {
      onRollback()
    }
    return false
  }
}

export type UndoBlockReason =
  | 'loading'
  | 'opening_only'
  | 'recording'
  | 'generating'
  | 'call_active'
  | 'report_locked'
  | 'undoing'
  | 'inconsistent'

export interface UndoAvailability {
  /** false 时入口不渲染（report_locked / loading / 不可用形态）。 */
  visible: boolean
  enabled: boolean
  reason?: UndoBlockReason
}

export interface UndoAvailabilityInput {
  loading: boolean
  hasUserTurn: boolean
  generating: boolean
  recording: boolean
  recognizing?: boolean
  callActive: boolean
  reportLocked: boolean
  undoing: boolean
  /** 消息最后一轮与账本最后一条不一致（内部异常）；true 时不可撤销。 */
  inconsistent?: boolean
}

/**
 * 判定顺序即优先级：report_locked → loading → undoing → generating → recording →
 * call_active → inconsistent → opening_only → enabled。
 */
export function resolveUndoAvailability(input: UndoAvailabilityInput): UndoAvailability {
  if (input.reportLocked) return { visible: false, enabled: false, reason: 'report_locked' }
  if (input.loading) return { visible: false, enabled: false, reason: 'loading' }
  if (input.undoing) return { visible: true, enabled: false, reason: 'undoing' }
  if (input.generating) return { visible: true, enabled: false, reason: 'generating' }
  if (input.recording || input.recognizing) {
    return { visible: true, enabled: false, reason: 'recording' }
  }
  if (input.callActive) return { visible: true, enabled: false, reason: 'call_active' }
  if (input.inconsistent) return { visible: true, enabled: false, reason: 'inconsistent' }
  if (!input.hasUserTurn) return { visible: true, enabled: false, reason: 'opening_only' }
  return { visible: true, enabled: true }
}

export type SubmitMode = 'normal' | 'regenerate'

export type TurnRunStatus = 'ok' | 'failed' | 'aborted'

export interface TurnRunOutcome {
  status: TurnRunStatus
  userMessageId: string
  assistantMessageId: string
  result?: TurnResult
  /**
   * 本轮最终 assistant 文本（M21 路线 B）：ok=result.text，
   * failed+normal=FALLBACK_LINE，failed+regenerate/aborted=''（不分析）。
   */
  assistantText: string
  /** 由 runTurn 计算好的账本草稿；调用方决定是否 commit。 */
  coverageDraft?: CoverageTurnDraft
}
