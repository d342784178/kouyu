/**
 * TurnRunner 适配器（P4）：`POST /api/open-test/continue` 的 SSE 客户端。
 *
 * 第一性原理：一次 LLM 回合 = 一个可取消的 HTTP 流。业务只关心
 * delta / done(isEnd) / error 三件事；协议解析是既有的（parseSSEChunk），
 * 这里不重写解析器，只把「Response 流 → TurnEvent 异步迭代器」桥接起来。
 *
 * abort 语义：signal 中止时必须立刻取消 reader 并断开 fetch，
 * 否则客户端挂断后上游 LLM 继续生成并计费（见 sse-server 的 P5 前置缺陷）。
 */
import { parseSSEChunk, parseEventData } from '../../sse-client'
import { handleQuotaResponse } from '@/lib/auth/client-guard'
import type { TurnEvent, TurnRunner } from '../ports'

export interface ContinueRequestConfig {
  scene?: string
  difficultyLevel: string
  aiRole?: string
  userRole?: string
  dialogueGoal?: string
  sceneId?: string
  testId?: string
  maxRounds?: number
  /** 当前轮次；给函数时每次 run 读取（由 PracticeTurn 计数驱动）。 */
  round?: number | (() => number)
}

export interface HttpTurnRunnerOptions {
  /** 默认 /api/open-test/continue。 */
  endpoint?: string
  /**
   * 请求参数。给函数时每次 run 重新求值，便于 round 随业务回合变化。
   */
  request: ContinueRequestConfig | (() => ContinueRequestConfig)
  /** done 事件到达时回调（isEnd 由服务端字段决定，C4 语义：业务是否结束）。 */
  onDone?: (isEnd: boolean) => void
  fetchImpl?: typeof fetch
}

export class HttpTurnRunner implements TurnRunner {
  private readonly endpoint: string
  private readonly options: HttpTurnRunnerOptions
  private readonly fetchImpl: typeof fetch

  constructor(options: HttpTurnRunnerOptions) {
    this.options = options
    this.endpoint = options.endpoint ?? '/api/open-test/continue'
    // 绑定全局，避免调用方把 fetch 解构后 this 丢失（浏览器实现要求 window 上下文）。
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  }

  async *run(
    input: {
      text: string
      history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    },
    signal: AbortSignal,
  ): AsyncIterable<TurnEvent> {
    if (signal.aborted) return

    const config = typeof this.options.request === 'function'
      ? this.options.request()
      : this.options.request

    const conversation = input.history
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }))
    const last = conversation[conversation.length - 1]
    if (!last || last.role !== 'user' || last.content !== input.text) {
      conversation.push({ role: 'user', content: input.text })
    }

    let response: Response
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sceneId: config.sceneId,
          testId: config.testId,
          conversation,
          round: resolveRound(config.round),
          maxRounds: config.maxRounds,
          scene: config.scene,
          aiRole: config.aiRole,
          userRole: config.userRole,
          dialogueGoal: config.dialogueGoal,
          difficultyLevel: config.difficultyLevel,
        }),
        signal,
      })
    } catch (error) {
      if (signal.aborted) return
      yield { type: 'error', error: toError(error, '对话请求失败') }
      return
    }

    if (!response.ok || !response.body) {
      // 0014：SSE 入口 403 可能是额度用尽；先读 JSON 发提示，再走原有失败分支
      const quotaExceeded = await handleQuotaResponse(response)
      yield {
        type: 'error',
        error: new Error(quotaExceeded ? '本月额度已用完' : '流式请求失败 (' + response.status + ')'),
      }
      return
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    // reader.cancel 会同时让 fetch 流断开；signal 触发时立即执行，不等待下一个 read。
    const onAbort = (): void => { void reader.cancel().catch(() => {}) }
    signal.addEventListener('abort', onAbort, { once: true })

    let buffer = ''
    try {
      while (!signal.aborted) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await reader.read()
        } catch (error) {
          if (signal.aborted) return
          yield { type: 'error', error: toError(error, '读取回复流失败') }
          return
        }
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        const parsed = parseSSEChunk(buffer, '')
        buffer = parsed.rest

        for (const event of parsed.events) {
          if (signal.aborted) return
          if (event.event === 'delta') {
            yield { type: 'delta', text: event.data }
            continue
          }
          if (event.event === 'error') {
            const data = parseEventData<{ message?: string }>(event.data)
            yield { type: 'error', error: new Error(data?.message || '回复生成失败') }
            return
          }
          if (event.event === 'done') {
            const data = parseEventData<{ isEnd?: boolean }>(event.data)
            const isEnd = data?.isEnd === true
            this.options.onDone?.(isEnd)
            yield { type: 'done', isEnd }
            return
          }
        }
      }

      if (!signal.aborted) {
        // 连接正常结束但没收到 done：半截文本不能当完整回复。
        yield { type: 'error', error: new Error('未收到有效回复') }
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      // 任何提前退出（done/error/abort/消费者 return）都必须取消流，
      // 否则服务端会继续生成没人读的回复。
      try { await reader.cancel() } catch { /* 流已关闭 */ }
      try { reader.releaseLock() } catch { /* 已释放 */ }
    }
  }
}

function resolveRound(round: ContinueRequestConfig['round']): number | undefined {
  if (typeof round === 'function') return round()
  return round
}

function toError(value: unknown, fallback: string): Error {
  return value instanceof Error ? value : new Error(typeof value === 'string' ? value : fallback)
}
