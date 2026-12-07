/**
 * SSE（Server-Sent Events）流解析器。
 *
 * 第一性原理：SSE 是「以空行分隔事件、以 data:/event: 行描述事件」的文本协议。
 * HTTP chunk 会在任意位置切断文本，所以解析必须是有状态的：
 * 累积 buffer → 提取完整事件 → 保留残片等下一个 chunk。
 *
 * 实现策略：把 \r\n 和 \r 统一归一化为 \n，然后按 \n\n 切事件。
 * 抽成纯函数便于用「人为切碎的 chunk」做单测。
 */

export interface SSEEvent {
  event: string
  data: string
}

export interface SSEParseResult {
  events: SSEEvent[]
  rest: string
}

/**
 * 纯函数：把新 chunk 追加到 buffer 后，解析出所有完整事件。
 * 完整事件 = 以空行（\n\n）结尾的一组字段行。
 */
export function parseSSEChunk(buffer: string, chunk: string): SSEParseResult {
  const text = (buffer + chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const events: SSEEvent[] = []
  let cursor = 0

  while (cursor < text.length) {
    const boundary = text.indexOf('\n\n', cursor)
    if (boundary < 0) break
    const block = text.slice(cursor, boundary)
    cursor = boundary + 2
    const event = parseEventBlock(block)
    if (event) events.push(event)
  }

  return { events, rest: text.slice(cursor) }
}

function parseEventBlock(block: string): SSEEvent | null {
  const lines = block.split('\n')
  let event = 'message'
  const dataLines: string[] = []
  for (const line of lines) {
    if (!line) continue
    if (line.startsWith(':')) continue // 注释/心跳
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''))
    }
  }
  if (dataLines.length === 0) return null
  return { event, data: dataLines.join('\n') }
}

/** 把 ReadableStream<Uint8Array> 读成 SSE 事件回调。 */
export async function readSSEStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  // 卸载/中止时释放 reader 锁并取消底层流，避免继续读取与回调。
  const abortHandler = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', abortHandler, { once: true })
  try {
  while (true) {
    if (signal?.aborted) break
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const { events, rest } = parseSSEChunk(buffer, '')
    buffer = rest
    for (const e of events) onEvent(e)
  }
  // 冲刷 TextDecoder：尾部被切断的多字节字符（中文标点等）不能丢。
  buffer += decoder.decode()
  if (buffer.trim()) {
    const final = parseEventBlock(buffer)
    if (final) onEvent(final)
  }
  } finally {
    signal?.removeEventListener('abort', abortHandler)
  }
}

export function parseEventData<T = unknown>(data: string): T | null {
  try { return JSON.parse(data) as T } catch { return null }
}
