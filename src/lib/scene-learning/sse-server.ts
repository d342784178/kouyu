/**
 * SSE 响应构造器（服务端）。
 *
 * 第一性原理：SSE 响应的本质就是一个 ReadableStream，按 SSE 协议编码事件。
 * 把「事件对象 → SSE 文本帧」和「ReadableStream 组装」抽出来，
 * 让每个 API 路由只负责「产出什么事件」，不重复写流控制代码。
 */

export interface SSEWriter {
  /** 发送一个事件（data 会被 JSON 序列化）。 */
  send: (event: string, data: unknown) => void
  /** 发送原始文本事件（用于 LLM token 流，避免 JSON 转义开销）。 */
  sendText: (event: string, text: string) => void
}

/** 构造一个带 heartbeat 的 SSE 响应。 */
export function createSSEResponse(
  run: (write: SSEWriter) => Promise<void>,
  options: { heartbeatMs?: number } = {},
): Response {
  const encoder = new TextEncoder()
  const heartbeat = options.heartbeatMs ?? 15000

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const write = (frame: string) => {
        if (!closed) controller.enqueue(encoder.encode(frame))
      }
      const writer: SSEWriter = {
        send: (event, data) => write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'),
        sendText: (event, text) => write('event: ' + event + '\ndata: ' + text + '\n\n'),
      }
      const timer = heartbeat > 0
        ? setInterval(() => write(': heartbeat\n\n'), heartbeat)
        : null
      try {
        await run(writer)
      } catch (err) {
        console.error('[SSE] 流处理失败:', err)
        writer.send('error', { message: err instanceof Error ? err.message : '流处理失败' })
      } finally {
        if (timer) clearInterval(timer)
        closed = true
        controller.close()
      }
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
