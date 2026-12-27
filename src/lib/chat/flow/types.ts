/**
 * 对话流内核的纯类型契约（L0）。
 *
 * 第一性原理：消息顺序、用户轮次、覆盖账本、引导卡曾经分散在多份「真源」里，
 * 撤销或晚到回调只修其中一份，其他份就会与消息流错位。这里把共同语言固定下来：
 * 内核独占消息与轮次，插件只在「已提交的一轮」或「按轮截断」两个事件上
 * 从旧状态同步推导新状态。没有异步副作用，就没有第二套完成时序。
 */
import type { UiMessage } from '../types'

export type FlowTurnOutcome = 'success' | 'failed' | 'aborted'
export type FlowTurnFailure = 'transport' | 'no_result' | 'aborted'
export type FlowPhase = 'idle' | 'requesting' | 'streaming' | 'aborting'

export interface CommittedTurn {
  turnId: string
  /** 1 起，等于该轮在 turns 中的位置；也是插件事件里的 turnSeq。 */
  seq: number
  userMessageId: string
  assistantMessageId?: string
  outcome: FlowTurnOutcome
  failure?: FlowTurnFailure
  committedAt: number
}

export interface ActiveTurn {
  turnId: string
  epoch: number
  userMessageId: string
  assistantMessageId: string
  phase: Exclude<FlowPhase, 'idle'>
}

export interface PluginHealthFailure {
  status: 'failed'
  message: string
}

export interface PluginHealthOk {
  status: 'ok'
}

export type PluginHealth = PluginHealthOk | PluginHealthFailure

export interface DialogueFlowSnapshot<TSlices> {
  phase: FlowPhase
  /** 每次接受一轮或撤销成功都 +1；旧 epoch 的句柄不能写入。 */
  epoch: number
  messages: readonly UiMessage[]
  turns: readonly CommittedTurn[]
  activeTurn: ActiveTurn | null
  slices: Readonly<TSlices>
  health: Readonly<Record<string, PluginHealth>>
}

export interface ActiveTurnHandle {
  turnId: string
  epoch: number
}

export interface BeginTurnInput {
  userText: string
}

export interface AssistantDraftPatch {
  text?: string
  tone?: UiMessage['tone']
  audioUrls?: string[]
  streaming?: boolean
}

/**
 * 消息级注解白名单（分析、发音、录音地址）：只改既有消息的派生注解，不触发插件事件。
 *
 * 正文、角色、流式状态与音频列表属于对话流事务，只能走 beginTurn / patchAssistantDraft /
 * commitTurn；把这些字段排除在类型之外，避免晚到的消息级回调绕过活跃回合校验改写正文。
 */
export interface MessageAnnotationPatch {
  utteranceAnalysis?: UiMessage['utteranceAnalysis']
  isAnalyzing?: boolean
  recordingUrl?: UiMessage['recordingUrl']
  pronunciationAssessment?: UiMessage['pronunciationAssessment']
}

export interface CommitTurnInput<TData> {
  handle: ActiveTurnHandle
  outcome: FlowTurnOutcome
  /** success 必须非空；failed/aborted 恒为 null。 */
  data: TData | null
  failure?: FlowTurnFailure
  assistantText: string
  assistantPatch?: Pick<UiMessage, 'tone' | 'audioUrls'>
}

export interface FlowAuditContext {
  turnId: string | null
  turnSeq: number | null
  flowEpoch: number
}

export type DialogueFlowEvent<TData> =
  | {
      type: 'turn/committed'
      turn: CommittedTurn
      userMessageText: string
      /** 只有 success 携带协议数据；failed/aborted 为 null。 */
      data: TData | null
    }
  | {
      type: 'turns/truncated'
      keepThroughSeq: number
      removedTurnIds: readonly string[]
    }

export interface DialogueFlowPlugin<TSlice, TData> {
  id: string
  /** 数字越小越先执行；同值按注册先后。 */
  order: number
  createInitialState: () => TSlice
  reduce: (
    state: TSlice,
    event: DialogueFlowEvent<TData>,
    context: FlowAuditContext,
  ) => TSlice
}

export interface UndoFlowResult {
  turnIndex: number
  removedTurnCount: number
  removedMessageIds: string[]
  removedTurnIds: string[]
}
