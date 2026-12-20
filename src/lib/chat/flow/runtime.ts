/**
 * 对话流内核（L0）：消息 + 轮次 + 插件切片只有这一份真源。
 *
 * 第一性原理：撤销与晚到回调之所以容易出错，是因为「消息改了」和「覆盖账本改了」
 * 是两次独立提交，中间任何异常/重入都会留下半截状态。内核把每轮的成功、失败、
 * 中止都收敛成一次 commitTurn：先一次性算出全部插件的新切片，设置新快照，再
 * 只通知一次订阅者。撤销同理，turns/truncated 每个插件要么整体重算、要么健康
 * 隔离，最后原子替换消息与轮次。
 */
import type { UiMessage } from '../types'
import { createChatMessage, patchMessageList } from '../message-session'
import { splitAtTurn } from '../undo-turn'
import {
  createDialogueFlowRegistry,
  type DialogueFlowRegistry,
} from './registry'
import type {
  ActiveTurn,
  ActiveTurnHandle,
  AssistantDraftPatch,
  BeginTurnInput,
  CommitTurnInput,
  CommittedTurn,
  DialogueFlowEvent,
  DialogueFlowPlugin,
  DialogueFlowSnapshot,
  FlowAuditContext,
  FlowPhase,
  FlowTurnFailure,
  MessageAnnotationPatch,
  PluginHealth,
  UndoFlowResult,
} from './types'

export interface AppendAssistantMessageInput {
  text: string
  tone?: UiMessage['tone']
  timestamp?: number
}

export interface DialogueFlowRuntime<
  TSlices extends Record<string, unknown>,
  TData,
> {
  getSnapshot: () => DialogueFlowSnapshot<TSlices>
  subscribe: (listener: () => void) => () => void
  appendAssistantMessage: (input: AppendAssistantMessageInput) => UiMessage
  beginTurn: (input: BeginTurnInput) => (ActiveTurnHandle & {
    userMessageId: string
    assistantMessageId: string
  }) | null
  patchAssistantDraft: (handle: ActiveTurnHandle, patch: AssistantDraftPatch) => boolean
  /** 现有单句分析/录音/发音注解的补丁口：只改既有消息的白名单注解，不触发插件事件。 */
  patchMessage: (id: string, patch: MessageAnnotationPatch) => boolean
  abortTurn: (handle?: ActiveTurnHandle) => boolean
  commitTurn: (input: CommitTurnInput<TData>) => CommittedTurn | null
  undoFromTurn: (turnIndex: number) => UndoFlowResult | null
  dispose: () => void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 运行时与类型共同守卫注解白名单：任何越界键整包拒绝，不静默丢弃。 */
const MESSAGE_ANNOTATION_KEYS: ReadonlySet<string> = new Set([
  'utteranceAnalysis',
  'isAnalyzing',
  'recordingUrl',
  'pronunciationAssessment',
] satisfies ReadonlyArray<keyof MessageAnnotationPatch>)

function sanitizeAnnotationPatch(patch: MessageAnnotationPatch): Partial<UiMessage> | null {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return null
  const keys = Object.keys(patch)
  if (!keys.every((key) => MESSAGE_ANNOTATION_KEYS.has(key))) return null
  return patch as Partial<UiMessage>
}

function handleMatches(active: ActiveTurn | null, handle: ActiveTurnHandle): boolean {
  return active !== null && active.turnId === handle.turnId && active.epoch === handle.epoch
}

export function createDialogueFlow<
  TSlices extends Record<string, unknown>,
  TData = unknown,
>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugins: readonly DialogueFlowPlugin<any, TData>[],
): DialogueFlowRuntime<TSlices, TData> {
  const registry: DialogueFlowRegistry<TData> = createDialogueFlowRegistry(plugins)
  const initialSlices: Record<string, unknown> = {}
  const initialHealth: Record<string, PluginHealth> = {}
  const initialized: Array<[string, unknown]> = []
  for (const plugin of registry.plugins) {
    const slice = plugin.createInitialState()
    initialized.push([plugin.id, slice])
    initialSlices[plugin.id] = slice
    initialHealth[plugin.id] = { status: 'ok' }
  }

  let phase: FlowPhase = 'idle'
  let epoch = 0
  let messages: UiMessage[] = []
  let turns: CommittedTurn[] = []
  let activeTurn: ActiveTurn | null = null
  let slices: Record<string, unknown> = initialSlices
  let health: Record<string, PluginHealth> = initialHealth
  let turnCounter = 0
  const listeners = new Set<() => void>()

  let snapshot: DialogueFlowSnapshot<TSlices> = {
    phase,
    epoch,
    messages,
    turns,
    activeTurn,
    slices: slices as TSlices,
    health,
  }

  const publish = (): void => {
    snapshot = {
      phase,
      epoch,
      messages,
      turns,
      activeTurn,
      slices: slices as TSlices,
      health,
    }
    for (const listener of [...listeners]) {
      // 单个订阅者抛错不能阻断其他订阅者，也不能让已提交的状态回滚一半。
      try {
        listener()
      } catch (error) {
        console.error('[dialogue-flow] 订阅者回调失败:', error)
      }
    }
  }

  const logPluginFailure = (
    pluginId: string,
    event: DialogueFlowEvent<TData>,
    context: FlowAuditContext,
    error: unknown,
  ): void => {
    console.error('[dialogue-flow] plugin reduce failed', {
      pluginId,
      eventType: event.type,
      turnId: context.turnId,
      turnSeq: context.turnSeq,
      flowEpoch: context.flowEpoch,
      error: errorMessage(error),
    })
  }

  const runtime: DialogueFlowRuntime<TSlices, TData> = {
    getSnapshot: () => snapshot,

    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    appendAssistantMessage: (input) => {
      const message = createChatMessage<UiMessage>('assistant', {
        text: input.text,
        ...(input.tone !== undefined ? { tone: input.tone } : {}),
        ...(input.timestamp !== undefined ? { timestamp: input.timestamp } : {}),
      })
      messages = [...messages, message]
      publish()
      return message
    },

    beginTurn: (input) => {
      if (activeTurn !== null || phase !== 'idle') return null
      turnCounter += 1
      const turnId = `turn_${turnCounter}`
      const nextEpoch = epoch + 1
      const userMessage = createChatMessage<UiMessage>('user', { text: input.userText })
      const assistantMessage = createChatMessage<UiMessage>('assistant', {
        text: '',
        streaming: true,
      })
      epoch = nextEpoch
      messages = [...messages, userMessage, assistantMessage]
      activeTurn = {
        turnId,
        epoch: nextEpoch,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
        phase: 'requesting',
      }
      phase = 'requesting'
      publish()
      return {
        turnId,
        epoch: nextEpoch,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
      }
    },

    patchAssistantDraft: (handle, patch) => {
      if (!handleMatches(activeTurn, handle) || activeTurn === null) return false
      if (activeTurn.phase !== 'requesting' && activeTurn.phase !== 'streaming') return false
      const patched = patchMessageList(messages, activeTurn.assistantMessageId, patch)
      if (!patched.changed) return false
      messages = patched.messages
      if (activeTurn.phase === 'requesting') {
        activeTurn = { ...activeTurn, phase: 'streaming' }
        phase = 'streaming'
      }
      publish()
      return true
    },

    patchMessage: (id, patch) => {
      const safePatch = sanitizeAnnotationPatch(patch)
      if (!safePatch) return false
      const patched = patchMessageList(messages, id, safePatch)
      if (!patched.changed) return false
      messages = patched.messages
      publish()
      return true
    },

    abortTurn: (handle) => {
      if (activeTurn === null || phase === 'idle') return false
      if (handle && !handleMatches(activeTurn, handle)) return false
      if (activeTurn.phase === 'aborting' || phase === 'aborting') return false
      activeTurn = { ...activeTurn, phase: 'aborting' }
      phase = 'aborting'
      publish()
      return true
    },

    commitTurn: (input) => {
      if (activeTurn === null || !handleMatches(activeTurn, input.handle)) return null
      const current = activeTurn

      if (input.outcome === 'success') {
        if (input.data === null) return null
        if (current.phase !== 'requesting' && current.phase !== 'streaming') return null
      } else if (input.outcome === 'failed') {
        if (current.phase !== 'requesting' && current.phase !== 'streaming') return null
      } else if (input.outcome === 'aborted') {
        if (current.phase !== 'requesting' && current.phase !== 'streaming' && current.phase !== 'aborting') {
          return null
        }
      } else {
        return null
      }

      const finalPatch: Partial<UiMessage> = {
        text: input.assistantText,
        streaming: false,
      }
      if (input.assistantPatch?.tone !== undefined) finalPatch.tone = input.assistantPatch.tone
      if (input.assistantPatch?.audioUrls !== undefined) {
        finalPatch.audioUrls = [...input.assistantPatch.audioUrls]
      }
      const patched = patchMessageList(messages, current.assistantMessageId, finalPatch)
      messages = patched.changed ? patched.messages : messages

      const userMessage = messages.find((message) => message.id === current.userMessageId)
      const failure: FlowTurnFailure | undefined =
        input.outcome === 'success'
          ? undefined
          : input.outcome === 'aborted'
            ? 'aborted'
            : input.failure ?? 'transport'
      const turn: CommittedTurn = {
        turnId: current.turnId,
        seq: turns.length + 1,
        userMessageId: current.userMessageId,
        assistantMessageId: current.assistantMessageId,
        outcome: input.outcome,
        ...(failure !== undefined ? { failure } : {}),
        committedAt: Date.now(),
      }
      turns = [...turns, turn]

      const event: DialogueFlowEvent<TData> = {
        type: 'turn/committed',
        turn,
        userMessageText: userMessage?.text ?? '',
        data: input.outcome === 'success' ? input.data : null,
      }
      const context: FlowAuditContext = {
        turnId: turn.turnId,
        turnSeq: turn.seq,
        flowEpoch: epoch,
      }

      let nextSlices = slices
      let nextHealth = health
      for (const plugin of registry.plugins) {
        if (health[plugin.id]?.status === 'failed') continue
        try {
          const next = plugin.reduce(slices[plugin.id], event, context)
          if (nextSlices === slices) nextSlices = { ...slices }
          nextSlices[plugin.id] = next
        } catch (error) {
          nextHealth = {
            ...nextHealth,
            [plugin.id]: { status: 'failed', message: errorMessage(error) },
          }
          logPluginFailure(plugin.id, event, context, error)
        }
      }
      slices = nextSlices
      health = nextHealth
      activeTurn = null
      phase = 'idle'
      publish()
      return turn
    },

    undoFromTurn: (turnIndex) => {
      if (activeTurn !== null || phase !== 'idle') return null
      if (!Number.isInteger(turnIndex) || turnIndex < 1 || turnIndex > turns.length) return null
      const split = splitAtTurn(messages, turnIndex)
      if (!split) return null
      const target = turns[turnIndex - 1]
      if (!target || target.userMessageId !== split.turn.user.id) return null

      const removedTurns = turns.slice(turnIndex - 1)
      const nextEpoch = epoch + 1
      const event: DialogueFlowEvent<TData> = {
        type: 'turns/truncated',
        keepThroughSeq: turnIndex - 1,
        removedTurnIds: removedTurns.map((turn) => turn.turnId),
      }
      const context: FlowAuditContext = {
        turnId: null,
        turnSeq: null,
        flowEpoch: nextEpoch,
      }

      let nextSlices = slices
      let nextHealth = health
      for (const plugin of registry.plugins) {
        if (health[plugin.id]?.status === 'failed') continue
        const previous = slices[plugin.id]
        try {
          const next = plugin.reduce(previous, event, context)
          if (nextSlices === slices) nextSlices = { ...slices }
          nextSlices[plugin.id] = next
        } catch (error) {
          let reset: unknown
          try {
            reset = plugin.createInitialState()
          } catch {
            reset = previous
          }
          if (nextSlices === slices) nextSlices = { ...slices }
          nextSlices[plugin.id] = reset
          nextHealth = {
            ...nextHealth,
            [plugin.id]: { status: 'failed', message: errorMessage(error) },
          }
          logPluginFailure(plugin.id, event, context, error)
        }
      }

      const removedMessageIds = split.removed.map((message) => message.id)
      epoch = nextEpoch
      messages = split.remaining
      turns = turns.slice(0, turnIndex - 1)
      slices = nextSlices
      health = nextHealth
      publish()
      return {
        turnIndex,
        removedTurnCount: removedTurns.length,
        removedMessageIds,
        removedTurnIds: removedTurns.map((turn) => turn.turnId),
      }
    },

    dispose: () => {
      // 只释放订阅；React StrictMode 的 effect cleanup→setup 会复用同一个 runtime。
      listeners.clear()
    },
  }

  return runtime
}

/**
 * 诊断：提交轮次必须与消息流里的用户消息一一对应（seq 连续、id 对齐）。
 * 正常返回 null；不一致时返回可展示的原因。供页面禁用撤销与处理入口。
 */
export function diagnoseFlowAlignment<TSlices>(snapshot: {
  messages: readonly { id: string; role: string }[]
  turns: readonly { seq: number; userMessageId: string }[]
}): string | null {
  const userMessages = snapshot.messages.filter((message) => message.role === 'user')
  if (snapshot.turns.length !== userMessages.length) {
    return `已提交轮次 ${snapshot.turns.length} 与用户消息数 ${userMessages.length} 不一致`
  }
  for (let index = 0; index < snapshot.turns.length; index += 1) {
    const turn = snapshot.turns[index]
    if (turn.seq !== index + 1) {
      return `第 ${index + 1} 轮 seq 应为 ${index + 1}，实际为 ${turn.seq}`
    }
    if (turn.userMessageId !== userMessages[index].id) {
      return `第 ${index + 1} 轮 userMessageId 与用户消息不一致`
    }
  }
  return null
}
