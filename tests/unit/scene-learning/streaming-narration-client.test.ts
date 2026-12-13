/**
 * streaming-narration-client.ts 单元测试
 * 用构造的 SSE Response 验证事件分发。
 */
import { describe, it, expect, vi } from 'vitest'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(encoder.encode(e))
      c.close()
    },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

describe('runStreamingNarration', () => {
  it('分发 delta 到流水线，done 到回调', async () => {
    const pushed: string[] = []
    const narration = {
      push: (s: string) => pushed.push(s),
      finish: vi.fn(async () => {}),
      abort: vi.fn(),
      isAborted: () => false,
    } as any
    const onDone = vi.fn()
    const res = sseResponse([
      'event: delta\ndata: Hel\n\n',
      'event: delta\ndata: lo.\n\n',
      'event: done\ndata: {"message":"Hello.","isEnd":false}\n\n',
    ])
    await runStreamingNarration(res, { onDone }, narration)
    expect(pushed).toEqual(['Hel', 'lo.'])
    expect(narration.finish).toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledWith({ message: 'Hello.', isEnd: false })
  })

  it('error 事件走 onError', async () => {
    const onError = vi.fn()
    const narration = { push: vi.fn(), finish: vi.fn(async () => {}), abort: vi.fn(), isAborted: () => false } as any
    const res = sseResponse(['event: error\ndata: {"message":"boom"}\n\n'])
    await runStreamingNarration(res, { onDone: vi.fn(), onError }, narration)
    expect(onError).toHaveBeenCalledWith('boom')
  })

  it('非 ok 响应直接报错', async () => {
    const onError = vi.fn()
    const narration = { push: vi.fn(), finish: vi.fn(), abort: vi.fn(), isAborted: () => false } as any
    await runStreamingNarration(new Response('err', { status: 500 }), { onDone: vi.fn(), onError }, narration)
    expect(onError).toHaveBeenCalled()
  })
})
