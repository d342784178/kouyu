/**
 * sse-server.ts 单元测试
 * 覆盖：事件编码、多事件、错误事件、心跳、响应头。
 */
import { describe, it, expect } from 'vitest'
import { createSSEResponse } from '@/lib/scene-learning/sse-server'

async function readResponse(res: Response): Promise<string> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  return text
}

describe('createSSEResponse', () => {
  it('正确设置 SSE 响应头', () => {
    const res = createSSEResponse(async () => {}, { heartbeatMs: 0 })
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    expect(res.headers.get('cache-control')).toContain('no-cache')
  })

  it('编码 JSON 事件与文本事件', async () => {
    const res = createSSEResponse(async (w) => {
      w.send('delta', { text: 'hi' })
      w.sendText('raw', 'token')
    }, { heartbeatMs: 0 })
    const text = await readResponse(res)
    expect(text).toContain('event: delta\ndata: {"text":"hi"}\n\n')
    expect(text).toContain('event: raw\ndata: token\n\n')
  })

  it('run 抛错时发送 error 事件而非中断', async () => {
    const res = createSSEResponse(async () => { throw new Error('boom') }, { heartbeatMs: 0 })
    const text = await readResponse(res)
    expect(text).toContain('event: error')
    expect(text).toContain('boom')
  })

  it('心跳关闭时不注入注释', async () => {
    const res = createSSEResponse(async (w) => { w.send('x', {}) }, { heartbeatMs: 0 })
    const text = await readResponse(res)
    expect(text).not.toContain('heartbeat')
  })
})
