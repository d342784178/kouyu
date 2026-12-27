'use client'

/**
 * 目标驱动一轮对话的编排 Hook（L1）。
 *
 * 第一性原理：页面只回答「用户说了什么、何时开始」，内核独占消息与轮次的写入。
 * 本 Hook 把「组装请求 → 流式草稿 → done 规范化 → 一次 commitTurn」串起来；
 * 失败、缺 done、畸形 done 都落成一条失败轮，abort 落成中止轮，晚到结果由
 * 内核的 turnId + epoch 拒绝。页面因此不再维护流式目标 ref 与覆盖草稿双写。
 */
import { useCallback, useRef } from 'react'
import type { DialogueRubricItem } from '@/types'
import type { Narration } from '@/lib/scene-learning/streaming-narration'
import type { TurnResult } from './types'
import { goalDialogueTransport, type GoalDialogueDone } from './transports'
import { useChatStreamTurn } from './useChatStreamTurn'
import type { DialogueFlowRuntime } from './flow/runtime'
import type { DialogueFlowSnapshot, ActiveTurnHandle } from './flow/types'
import type { GoalFlowSlices } from './flow/plugins/goal-guidance'
import { normalizeGoalDone, type GoalTurnData } from './flow/goal-turn-data'
import { selectCoverage } from './flow/plugins/coverage'

export const GOAL_TURN_FALLBACK_LINE = 'Sorry, could you say that again?'

export interface GoalTurnBeginInfo extends ActiveTurnHandle {
  userMessageId: string
  assistantMessageId: string
}

export interface GoalTurnSubmitOutcome {
  status: 'ok' | 'failed' | 'aborted'
  turnId: string
  userMessageId: string
  assistantMessageId: string
  assistantText: string
  result?: TurnResult
}

export interface GoalDialogueFlowBinding {
  snapshot: DialogueFlowSnapshot<GoalFlowSlices>
  getSnapshot: DialogueFlowRuntime<GoalFlowSlices, GoalTurnData>['getSnapshot']
  beginTurn: DialogueFlowRuntime<GoalFlowSlices, GoalTurnData>['beginTurn']
  patchAssistantDraft: DialogueFlowRuntime<GoalFlowSlices, GoalTurnData>['patchAssistantDraft']
  abortTurn: DialogueFlowRuntime<GoalFlowSlices, GoalTurnData>['abortTurn']
  commitTurn: DialogueFlowRuntime<GoalFlowSlices, GoalTurnData>['commitTurn']
}

export interface UseGoalDialogueTurnOptions {
  flow: GoalDialogueFlowBinding
  subSceneId: string
  sceneGoal: string
  rubric: DialogueRubricItem[]
  maxTurns: number
  createNarration: (
    onText: (fullText: string) => void,
    onSegments: (urls: readonly string[]) => void,
    ownerId?: string,
  ) => Narration
  /** 用户轮次被内核接受后同步回调（语音消息在这里绑定录音键）。 */
  onBegin?: (info: GoalTurnBeginInfo) => void
}

export interface GoalDialogueTurn {
  /** 返回 null 表示本轮未开始或提交时已失效（例如撤销/旧 handle）。 */
  submit: (text: string) => Promise<GoalTurnSubmitOutcome | null>
  abort: () => void
  isStreaming: boolean
}

export function useGoalDialogueTurn(options: UseGoalDialogueTurnOptions): GoalDialogueTurn {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const transportRef = useRef<ReturnType<typeof goalDialogueTransport> | null>(null)
  const rawDoneRef = useRef<GoalDialogueDone | null>(null)
  const handleRef = useRef<ActiveTurnHandle | null>(null)
  const assistantIdRef = useRef<string | null>(null)

  const streamTurn = useChatStreamTurn<GoalDialogueDone>({
    request: (signal) => {
      const transport = transportRef.current
      if (!transport) return Promise.reject(new Error('未收到有效的回复'))
      return transport.request(signal)
    },
    createNarration: (onText, onSegments) =>
      optionsRef.current.createNarration(
        onText,
        onSegments,
        assistantIdRef.current ?? undefined,
      ),
    onText: (fullText) => {
      const handle = handleRef.current
      if (!handle) return
      optionsRef.current.flow.patchAssistantDraft(handle, { text: fullText })
    },
    onSegments: (urls) => {
      const handle = handleRef.current
      if (!handle) return
      optionsRef.current.flow.patchAssistantDraft(handle, { audioUrls: [...urls] })
    },
    parseDone: (data) => {
      rawDoneRef.current = data
      const transport = transportRef.current
      if (!transport) throw new Error('未收到有效的回复')
      return transport.parseDone(data)
    },
  })

  const runStream = streamTurn.run
  const abortStream = streamTurn.abort

  const submit = useCallback(async (text: string): Promise<GoalTurnSubmitOutcome | null> => {
    const trimmed = text.trim()
    if (!trimmed) return null
    const flow = optionsRef.current.flow
    const before = flow.getSnapshot()
    const ledger = selectCoverage(before)
    const coveredQaIds = [...new Set([...ledger.derived.once, ...ledger.derived.afterHint])]
    const history = before.messages.map((message) => ({
      role: message.role,
      text: message.text,
    }))

    const transport = goalDialogueTransport({
      subSceneId: optionsRef.current.subSceneId,
      userMessage: trimmed,
      history,
      sceneGoal: optionsRef.current.sceneGoal,
      rubric: optionsRef.current.rubric,
      coveredQaIds,
      turnCount: ledger.derived.turnCount,
      maxTurns: optionsRef.current.maxTurns,
    })
    // 先让内核接受本轮，再写本轮专属 refs：beginTurn 被拒（已有活跃回合等）时
    // 不能覆盖在途请求的 transport / 原始 done，否则正在跑的那一轮会解析错数据。
    const begun = flow.beginTurn({ userText: trimmed })
    if (!begun) return null
    const handle: ActiveTurnHandle = { turnId: begun.turnId, epoch: begun.epoch }
    handleRef.current = handle
    assistantIdRef.current = begun.assistantMessageId
    transportRef.current = transport
    rawDoneRef.current = null

    const base = {
      turnId: begun.turnId,
      userMessageId: begun.userMessageId,
      assistantMessageId: begun.assistantMessageId,
    }

    const isAborting = (): boolean => {
      const active = optionsRef.current.flow.getSnapshot().activeTurn
      return active !== null && active.turnId === handle.turnId && active.phase === 'aborting'
    }

    const commitAborted = (): GoalTurnSubmitOutcome | null => {
      const currentFlow = optionsRef.current.flow
      const active = currentFlow.getSnapshot().activeTurn
      if (active && active.turnId === handle.turnId && active.phase !== 'aborting') {
        currentFlow.abortTurn(handle)
      }
      const committed = currentFlow.commitTurn({
        handle,
        outcome: 'aborted',
        data: null,
        failure: 'aborted',
        assistantText: '',
      })
      if (!committed) return null
      return { ...base, status: 'aborted', assistantText: '' }
    }

    try {
      // onBegin（如绑定录音键）也在 try 内：回调抛错不能把已激活的回合永久留在 requesting。
      optionsRef.current.onBegin?.({
        turnId: begun.turnId,
        epoch: begun.epoch,
        userMessageId: begun.userMessageId,
        assistantMessageId: begun.assistantMessageId,
      })
      const result = await runStream()
      if (result === null) {
        return commitAborted()
      }
      if (isAborting()) {
        return commitAborted()
      }

      const rawDone = rawDoneRef.current
      if (!rawDone) {
        const committed = flow.commitTurn({
          handle,
          outcome: 'failed',
          data: null,
          failure: 'no_result',
          assistantText: GOAL_TURN_FALLBACK_LINE,
          assistantPatch: { tone: 'hint' },
        })
        if (!committed) return null
        return {
          ...base,
          status: 'failed',
          assistantText: GOAL_TURN_FALLBACK_LINE,
        }
      }

      let data: GoalTurnData
      try {
        const { text: _text, ...normalized } = normalizeGoalDone(rawDone)
        data = normalized
      } catch {
        const committed = flow.commitTurn({
          handle,
          outcome: 'failed',
          data: null,
          failure: 'no_result',
          assistantText: GOAL_TURN_FALLBACK_LINE,
          assistantPatch: { tone: 'hint' },
        })
        if (!committed) return null
        return {
          ...base,
          status: 'failed',
          assistantText: GOAL_TURN_FALLBACK_LINE,
        }
      }

      const committed = flow.commitTurn({
        handle,
        outcome: 'success',
        data,
        assistantText: result.text,
      })
      if (!committed) return null
      return {
        ...base,
        status: 'ok',
        assistantText: result.text,
        result,
      }
    } catch (error) {
      if (isAborting()) {
        return commitAborted()
      }
      console.error('[useGoalDialogueTurn] 本轮失败:', error)
      const invalidDone = rawDoneRef.current !== null
      const missingDone = error instanceof Error && error.message === '未收到有效的回复'
      const failure = invalidDone || missingDone ? 'no_result' : 'transport'
      const committed = flow.commitTurn({
        handle,
        outcome: 'failed',
        data: null,
        failure,
        assistantText: GOAL_TURN_FALLBACK_LINE,
        assistantPatch: { tone: 'hint' },
      })
      if (!committed) return null
      return {
        ...base,
        status: 'failed',
        assistantText: GOAL_TURN_FALLBACK_LINE,
      }
    } finally {
      if (handleRef.current === handle) handleRef.current = null
      if (assistantIdRef.current === begun.assistantMessageId) assistantIdRef.current = null
      if (transportRef.current === transport) transportRef.current = null
      rawDoneRef.current = null
    }
  }, [runStream])

  const abort = useCallback(() => {
    const handle = handleRef.current
    if (handle) optionsRef.current.flow.abortTurn(handle)
    abortStream()
  }, [abortStream])

  return { submit, abort, isStreaming: streamTurn.isStreaming }
}
