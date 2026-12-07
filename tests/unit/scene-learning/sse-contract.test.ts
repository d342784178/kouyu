/**
 * SSE 协议契约测试（回归 S1）。
 *
 * 第一性原理：服务端 createSSEResponse 与客户端 runStreamingNarration 必须形成闭环。
 * 之前两个 AI 端点对 delta 用了两种编码（原始文本 / JSON），单测各测各的漏掉了；
 * 这里直接把真实 sse-server 的输出喂给真实 sse-client，堵住这类接线错。
 */
import { describe, it, expect, vi } from 'vitest'
import { createSSEResponse } from '@/lib/scene-learning/sse-server'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'
import type { Narration } from '@/lib/scene-learning/streaming-narration'

/** 模拟两个 API 端点共用的 delta 发送方式：sendText = 原始文本。 */
function endpointResponse(deltas: string[], donePayload: unknown): Response {
  return createSSEResponse(async (write) => {
    for (const d of deltas) write.sendText('delta', d)
    write.send('done', donePayload)
  }, { heartbeatMs: 0 })
}

async function run(deltas: string[], donePayload: unknown) {
  const pushed: string[] = []
  const narration: Narration = {
    push: (chunk) => pushed.push(chunk),
    finish: vi.fn(async () => {}),
    abort: vi.fn(),
    isAborted: () => false,
  }
  const onDone = vi.fn()
  await runStreamingNarration(endpointResponse(deltas, donePayload), { onDone }, narration)
  return { pushed, onDone, narration }
}

describe('SSE 端到端契约：服务端 → 客户端', () => {
  it('delta 用 sendText 发送时，客户端收到原始文本而非 JSON 字符串', async () => {
    const { pushed, onDone } = await run(['Of', ' course', '.'], { message: 'Of course.', isEnd: false })
    expect(pushed).toEqual(['Of', ' course', '.'])
    // 关键断言：不能出现 {"text":"Of"} 这种 JSON 字面串
    expect(pushed.join('')).toBe('Of course.')
    expect(onDone).toHaveBeenCalledWith({ message: 'Of course.', isEnd: false })
  })

  it('done 用 send（JSON）发送时，客户端能解析成对象', async () => {
    const payload = { aiMessage: 'Hello.', isComplete: true, coveredQaIds: ['q1'] }
    const { onDone } = await run(['Hel', 'lo.'], payload)
    expect(onDone).toHaveBeenCalledWith(payload)
  })
})
