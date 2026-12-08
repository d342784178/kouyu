/**
 * SSE 响应构造器（服务端）。
 *
 * 第一性原理：SSE 响应就是一个 ReadableStream，按 SSE 协议编码事件。
 * 但它有一条容易被忽略的出口：客户端随时可能断开。断开后如果还继续：
 *  1. 往已关闭的 controller enqueue → 抛错，且会打断 run 的 finally；
 *  2. 上游 LLM 继续生成 → 没人消费、继续计费。
 * 所以本文件把「写入」「取消」「关闭」收敛到唯一出口：
 *  - 所有写入先检查 closed，并在 try/catch 中失败即关闭；
 *  - cancel（客户端断开）与 options.signal（request.signal）都触发同一个
 *    AbortController，run 通过第二个参数拿到 signal 去中止上游；
 *  - close() 幂等，且是唯一关闭 controller 的地方。
 */
export interface SSEWriter {
  /** 发送一个事件（data 会被 JSON 序列化）。 */
  send: (event: string, data: unknown) => void
  /** 发送原始文本事件（用于 LLM token 流，避免 JSON 转义开销）。 */
  sendText: (event: string, text: string) => void
}

export interface SSEResponseOptions {
  heartbeatMs?: number
  /** 外部取消信号（Next.js 的 request.signal）。中止时停止上游并关闭流。 */
  signal?: AbortSignal
}

/** 构造一个带 heartbeat 的 SSE 响应。 */
export function createSSEResponse(
  run: (write: SSEWriter, signal: AbortSignal) => Promise<void>,
  options: SSEResponseOptions = {},
): Response {
  const encoder = new TextEncoder()
  const heartbeat = options.heartbeatMs ?? 15000
  const abort = new AbortController()
  const external = options.signal

  const abortAll = (): void => {
    if (!abort.signal.aborted) abort.abort()
  }
  const onExternalAbort = (): void => abortAll()
  if (external) {
    if (external.aborted) abortAll()
    else external.addEventListener('abort', onExternalAbort, { once: true })
  }
  const detach = (): void => {
    external?.removeEventListener('abort', onExternalAbort)
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const close = (): void => {
        if (closed) return
        closed = true
        try { controller.close() } catch { /* 已关闭 */ }
      }
      const write = (frame: string): void => {
        if (closed || abort.signal.aborted) return
        try {
          controller.enqueue(encoder.encode(frame))
        } catch {
          // enqueue 失败 = 流已不可写（客户端断开）；统一走关闭出口。
          close()
        }
      }
      const writer: SSEWriter = {
        send: (event, data) => write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'),
        sendText: (event, text) => write('event: ' + event + '\ndata: ' + text + '\n\n'),
      }
      const timer = heartbeat > 0
        ? setInterval(() => write(': heartbeat\n\n'), heartbeat)
        : null

      try {
        await run(writer, abort.signal)
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error('[SSE] 流处理失败:', err)
          writer.send('error', { message: err instanceof Error ? err.message : '流处理失败' })
        }
      } finally {
        if (timer) clearInterval(timer)
        close()
        detach()
      }
    },
    cancel() {
      // 客户端断开：先中止上游，再释放监听。流的关闭由 start 的 finally 完成。
      abortAll()
      detach()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
