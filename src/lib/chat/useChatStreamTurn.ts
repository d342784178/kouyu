'use client'

/**
 * 单轮流式对话的能力层：一次请求 = 一次「文本流 → 打字机 → 分段朗读」。
 *
 * 第一性原理：两个对话页各自写了一遍同样的东西——建 AbortController、fetch、
 * 调 runStreamingNarration、把 delta 累加成全文、把 done 存进一个 resultBox、
 * 没拿到 done 就抛错。这五步与业务无关，却因为各写一份而在细节上分叉：
 * 一边 abort 后会 continue 到"未收到有效回复"的报错，另一边把半截文本当成完整回复。
 *
 * 分层方式：编排（runChatStreamTurn）是纯异步函数，生命周期（controller /
 * isStreaming / 卸载中止）属于 React。分开之后"中止不抛错""没有 done 就失败"
 * 这两条契约可以在 node 环境直接单测，不必挂载组件。
 *
 * 明确不做：不理解 isEnd 的业务含义、不判断轮次、不写消息、不弹错误提示。
 * 失败只抛错，展示方式由页面决定——能力层替页面决定"要不要静默"是越界。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'
import type { Narration } from '@/lib/scene-learning/streaming-narration'
import type { TurnResult } from './types'

export interface RunChatStreamTurnInput<TDone> {
  request: (signal: AbortSignal) => Promise<Response>
  narration: Narration
  onText: (fullText: string) => void
  parseDone: (data: TDone) => TurnResult
  signal: AbortSignal
  /** 解析 done 之前的上屏动作也走这里，便于调用方统一收口（默认 = onText(parseDone(done).text)）。 */
}

export interface RunChatStreamTurnResult<TDone> {
  /** 拿到 done 时的原始载荷；abort 时为 null。 */
  done: TDone | null
  /** 换算后的结论；abort 时为 null。 */
  result: TurnResult | null
  aborted: boolean
}

/**
 * 纯编排：跑一条流。
 *
 * 三条契约：
 *  1. delta 每到达一次就把累积全文交给 onText（打字机的唯一驱动口）；
 *  2. 拿到 done 时以 done 的全文为定稿再上屏一次（流末尾可能丢半个 chunk）；
 *  3. 被中止时收掉朗读并返回 aborted=true，不抛错——中止是用户意图，不是异常。
 *
 * 失败（请求失败、SSE error 事件、没有 done）一律抛 Error，由页面决定怎么展示。
 */
export async function runChatStreamTurn<TDone>(
  input: RunChatStreamTurnInput<TDone>,
): Promise<RunChatStreamTurnResult<TDone>> {
  const { request, narration, onText, parseDone, signal } = input
  const doneBox: { value: TDone | null } = { value: null }
  /** done 的换算结果只算一次：parseDone 是纯映射，但没有理由为同一份载荷算两遍。 */
  const resultBox: { value: TurnResult | null } = { value: null }
  const errorBox: { message: string | null } = { message: null }

  /**
   * 中止可能发生在 fetch 阶段：此时 fetch 会 reject AbortError。
   *
   * 契约要求"abort 不抛错"——中止是用户意图（关页面、挂断、点停止），
   * 把它变成异常会让调用方走到错误提示分支，用户看到"回复生成失败"。
   * 所以这里吞掉中止、只认真正的失败。
   */
  let response: Response
  try {
    response = await request(signal)
  } catch (err) {
    if (signal.aborted) {
      narration.abort()
      return { done: null, result: null, aborted: true }
    }
    throw err
  }

  await runStreamingNarration<TDone>(
    response,
    {
      onDone: (data) => {
        doneBox.value = data
        const result = parseDone(data)
        resultBox.value = result
        // done 里的全文是权威定稿：以它为准，而不是 delta 的累加值。
        onText(result.text)
      },
      onError: (message) => {
        errorBox.message = message
      },
    },
    narration,
    signal,
  )

  if (signal.aborted) {
    narration.abort()
    return { done: null, result: null, aborted: true }
  }

  if (!doneBox.value) {
    // 只有 delta 没有 done 不是"成功的回复"：半截文本会让对话带着残缺继续。
    throw new Error(errorBox.message || '未收到有效的回复')
  }
  return { done: doneBox.value, result: resultBox.value as TurnResult, aborted: false }
}

/**
 * 无朗读时的最小 Narration：把 delta 累加成全文。
 *
 * 复用它是为了让「有朗读」与「无朗读」走同一条读取路径（runStreamingNarration），
 * 而不是无朗读时另写一遍 SSE —— 那正是"两份解析、两套边界处理"的来源。
 */
export function createTextOnlyNarration(onText: (fullText: string) => void): Narration {
  let text = ''
  let aborted = false
  return {
    push: (chunk: string) => {
      if (aborted) return
      text += chunk
      onText(text)
    },
    finish: async () => {},
    abort: () => {
      aborted = true
    },
    isAborted: () => aborted,
  }
}

/**
 * 解析本次 run 使用的朗读流水线。
 *
 * 抽成纯函数是为了让"分段音频到底有没有被接住"可测：分段只在合成侧产生，
 * 所以 onSegments 必须交给 createNarration 的创建方（useVoicePractice.startStreaming），
 * 而不是 Hook 事后去收集——并发合成下完成顺序 ≠ 播放顺序，事后收集会串语序。
 */
export function resolveNarration<TDone>(
  options: Pick<
    ChatStreamTurnOptions<TDone>,
    'narration' | 'createNarration' | 'onText' | 'onSegments' | 'narrationOwnerId'
  >,
): { narration: Narration; created: boolean } {
  const { narration, createNarration, onText, onSegments } = options
  if (narration) return { narration, created: false }
  if (createNarration) {
    return {
      narration: createNarration(
        onText,
        (urls) => onSegments?.(urls),
        options.narrationOwnerId,
      ),
      created: true,
    }
  }
  return { narration: createTextOnlyNarration(onText), created: true }
}

export interface ChatStreamTurnOptions<TDone> {
  /** 发请求。信号由本 Hook 持有并传入，适配器不得自建 controller。 */
  request: (signal: AbortSignal) => Promise<Response>
  /**
   * 已经有实例的朗读流水线（例如提前 startStreaming 出来的）。
   * 与 createNarration 二选一；都不传表示这次不朗读，只上屏文字。
   */
  narration?: Narration | null
  /**
   * 朗读流水线工厂。用它可以真正接住分段音频：
   * 分段只在合成侧产生（切句 → 逐句合成 → 按 seq 落位），
   * 所以 Hook 必须把 onSegments 交给创建方，而不是事后去猜。
   *
   * 典型用法：`createNarration: (onText, onSegments) => startStreaming(onText, { onSegments, owner })`
   */
  createNarration?: (
    onText: (fullText: string) => void,
    onSegments: (urls: readonly string[]) => void,
    ownerId?: string,
  ) => Narration
  /** 透传给 createNarration 的消息归属 id（如本轮 assistant 占位 id）。 */
  narrationOwnerId?: string
  /** 每个 delta 到达时回调累积全文；也是打字机唯一的驱动口。 */
  onText: (fullText: string) => void
  /** 分段音频透传（按播放顺序）。需配合 createNarration 使用。 */
  onSegments?: (urls: readonly string[]) => void
  /** 解释 done 载荷。协议差异全部收敛在 transports.ts。 */
  parseDone: (data: TDone) => TurnResult
}

export interface ChatStreamTurn {
  /**
   * 跑一轮。
   * 返回本轮结论；被 abort 时返回 null（中止是用户意图，不是错误）。
   * 失败、或流里没有 done 事件时抛 Error。
   */
  run: () => Promise<TurnResult | null>
  /** 中止在途请求与朗读。可重复调用。 */
  abort: () => void
  isStreaming: boolean
}

export function useChatStreamTurn<TDone>(
  options: ChatStreamTurnOptions<TDone>,
): ChatStreamTurn {
  const [isStreaming, setIsStreaming] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  /** 本次 run 创建的流水线；abort 时必须一起收掉，否则会继续合成与播放。 */
  const narrationRef = useRef<Narration | null>(null)
  const mountedRef = useRef(true)
  /**
   * 选项放 ref：run 的身份必须稳定（页面会把它写进依赖数组），
   * 而 request/onText 每次渲染通常是新闭包；直接进依赖会让 run 每次都换身份，
   * 调用方 effect 跟着重复触发。
   */
  const optionsRef = useRef(options)
  optionsRef.current = options

  // 卸载时中止在途请求：切页后继续读流会继续合成、继续 setState。
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      abortRef.current = null
      narrationRef.current?.abort()
      narrationRef.current = null
    }
  }, [])

  const abort = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    // 只中止本次 run 创建的流水线；外部传入的实例由它的 owner 负责生命周期。
    narrationRef.current?.abort()
    narrationRef.current = null
    if (mountedRef.current) setIsStreaming(false)
  }, [])

  const run = useCallback(async (): Promise<TurnResult | null> => {
    const { request, narration, createNarration, onText, onSegments, parseDone, narrationOwnerId } =
      optionsRef.current
    // 同一轮只允许一条流：并发两条会让打字机互相覆盖，且 done 归属无法确定。
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setIsStreaming(true)

    // 外部传入的实例由它的 owner 管生命周期；自己创建的必须记下来，abort 时一起收。
    const { narration: activeNarration, created } = resolveNarration<TDone>({
      narration,
      createNarration,
      onText,
      onSegments,
      narrationOwnerId,
    })
    if (created) narrationRef.current = activeNarration

    try {
      const { result, aborted } = await runChatStreamTurn<TDone>({
        request,
        narration: activeNarration,
        onText,
        parseDone,
        signal: controller.signal,
      })
      return aborted ? null : result
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (narrationRef.current === activeNarration) narrationRef.current = null
      if (mountedRef.current) setIsStreaming(false)
    }
  }, [])

  return { run, abort, isStreaming }
}
