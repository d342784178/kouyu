/**
 * 单轮流式编排的契约：
 *  1. 每收到 delta 就回调累积全文；
 *  2. 分段音频按播放顺序透传（由 createNarration 交给合成侧）；
 *  3. 拿到 done 返回 parseDone 结果，且 done 全文为准；
 *  4. abort 不抛错，返回 null，并收掉朗读；
 *  5. 只有 delta 没有 done 视为失败（半截文本不能当完整回复）。
 */
import { describe, it, expect, vi } from 'vitest'
import {
  runChatStreamTurn,
  createTextOnlyNarration,
  resolveNarration,
} from '@/lib/chat/useChatStreamTurn'
import type { Narration } from '@/lib/scene-learning/streaming-narration'

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(encoder.encode(chunk))
      c.close()
    },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

function fakeNarration(): Narration & { pushed: string[]; aborted: boolean } {
  const pushed: string[] = []
  const state = { pushed, aborted: false }
  return {
    push: (chunk: string) => { pushed.push(chunk) },
    finish: async () => {},
    abort: () => { state.aborted = true },
    isAborted: () => state.aborted,
    get aborted() { return state.aborted },
  } as Narration & { pushed: string[]; aborted: boolean }
}

const parseDone = (data: { message: string }) => ({
  text: data.message,
  complete: false,
})

describe('runChatStreamTurn', () => {
  it('done 到达时以 done 全文为定稿，并返回 parseDone 结果', async () => {
    const texts: string[] = []
    const narration = createTextOnlyNarration((full) => texts.push(full))
    const signal = new AbortController().signal
    const { result } = await runChatStreamTurn<{ message: string }>({
      request: async () => sseResponse([
        'event: delta\ndata: Hel\n\n',
        'event: delta\ndata: lo.\n\n',
        'event: done\ndata: {"message":"Hello."}\n\n',
      ]),
      narration,
      onText: (full) => texts.push(full),
      parseDone,
      signal,
    })
    // text-only 流水线逐字累积（'Hel'），done 到达时把定稿再上屏一次（'Hello.'）。
    // 顺序与次数都必须稳定：上屏多一次是响应式渲染，少一次就是"最后半句没出来"。
    expect(texts).toEqual(['Hel', 'Hello.', 'Hello.'])
    expect(result?.text).toBe('Hello.')
  })

  it('分段音频经 createNarration 交给合成侧，按播放顺序透传到 onSegments', () => {
    const segments: string[][] = []
    const seenText: string[] = []
    const narration = fakeNarration()
    const resolved = resolveNarration<{ message: string }>({
      narration: null,
      // 真实实现是 startStreaming(onText, { onSegments, owner })：
      // 合成侧每落位一段就回调一次，这里模拟并发落位后的最终清单。
      createNarration: (onText, onSegments) => {
        onSegments(['/s1.mp3'])
        onSegments(['/s1.mp3', '/s2.mp3'])
        onText('full text')
        return narration
      },
      onText: (full) => seenText.push(full),
      onSegments: (urls) => segments.push([...urls]),
    })
    expect(resolved.created).toBe(true)
    expect(resolved.narration).toBe(narration)
    expect(seenText).toEqual(['full text'])
    expect(segments).toEqual([['/s1.mp3'], ['/s1.mp3', '/s2.mp3']])
  })

  it('已有 narration 实例时不再建新的，也不接管它的生命周期', () => {
    const narration = fakeNarration()
    const resolved = resolveNarration<{ message: string }>({
      narration,
      createNarration: () => { throw new Error('should not be called') },
      onText: () => {},
    })
    expect(resolved).toEqual({ narration, created: false })
  })

  it('abort 时不抛错、不产出结论，并收掉朗读', async () => {
    const controller = new AbortController()
    const narration = fakeNarration()
    const response = sseResponse([
      'event: delta\ndata: partial\n\n',
      'event: done\ndata: {"message":"never reached"}\n\n',
    ])
    const task = runChatStreamTurn<{ message: string }>({
      request: async () => response,
      narration,
      onText: () => {},
      parseDone,
      signal: controller.signal,
    })
    controller.abort()
    const { result, aborted } = await task
    expect(aborted).toBe(true)
    expect(result).toBeNull()
    expect(narration.aborted).toBe(true)
  })

  it('中止发生在 fetch 阶段时也不抛错（AbortError 不是失败）', async () => {
    const controller = new AbortController()
    const narration = fakeNarration()
    const task = runChatStreamTurn<{ message: string }>({
      request: async (signal) => {
        controller.abort()
        throw Object.assign(new Error('aborted'), { name: 'AbortError', signal })
      },
      narration,
      onText: () => {},
      parseDone,
      signal: controller.signal,
    })
    const { result, aborted } = await task
    expect(aborted).toBe(true)
    expect(result).toBeNull()
    expect(narration.aborted).toBe(true)
  })

  it('非中止的请求失败仍然抛错，由页面决定怎么展示', async () => {
    const signal = new AbortController().signal
    await expect(runChatStreamTurn<{ message: string }>({
      request: async () => { throw new Error('网络错误') },
      narration: fakeNarration(),
      onText: () => {},
      parseDone,
      signal,
    })).rejects.toThrow('网络错误')
  })

  it('只有 delta 没有 done → 抛错（半截文本不能当完整回复）', async () => {
    const signal = new AbortController().signal
    await expect(runChatStreamTurn<{ message: string }>({
      request: async () => sseResponse(['event: delta\ndata: half\n\n']),
      narration: createTextOnlyNarration(() => {}),
      onText: () => {},
      parseDone,
      signal,
    })).rejects.toThrow('未收到有效的回复')
  })

  it('SSE error 事件 → 以服务端文案抛错，不静默吞掉', async () => {
    const signal = new AbortController().signal
    await expect(runChatStreamTurn<{ message: string }>({
      request: async () => sseResponse(['event: error\ndata: {"message":"模型超时"}\n\n']),
      narration: createTextOnlyNarration(() => {}),
      onText: () => {},
      parseDone,
      signal,
    })).rejects.toThrow('模型超时')
  })
})
