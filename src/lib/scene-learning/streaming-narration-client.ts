'use client'

/**
 * 流式朗读客户端。
 *
 * 第一性原理：客户端只做三件事——读 SSE 文本流、喂给流水线、回调页面。
 * 流水线（切句/合成/播放）已在 createNarration 编排好，这里只处理 React 生命周期。
 */
import { readSSEStream, parseEventData } from './sse-client'
import { handleQuotaResponse } from '@/lib/auth/client-guard'
import type { Narration } from './streaming-narration'

export interface StreamCallbacks<T = { message: string; isEnd: boolean; isComplete?: boolean; round?: number }> {
  /** 流结束，拿到最终结果与元数据（结构由调用方决定）。 */
  onDone: (result: T) => void
  onError?: (message: string) => void
}

/** 从任意 SSE fetch Response 读流并驱动朗读流水线。 */
export async function runStreamingNarration<T = { message: string; isEnd: boolean; isComplete?: boolean; round?: number }>(
  response: Response,
  callbacks: StreamCallbacks<T>,
  narration: Narration,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.ok || !response.body) {
    // 0014：SSE 入口 403 可能是额度用尽；先读 JSON 发提示，再走原有失败分支
    const quotaExceeded = await handleQuotaResponse(response)
    callbacks.onError?.(quotaExceeded ? '本月额度已用完' : '流式请求失败')
    return
  }
  try {
    await readSSEStream(response.body, (event) => {
      if (event.event === 'delta') {
        // 契约：所有 SSE 端点的 delta 都是原始文本（sendText），逐字喂给打字机与切句器。
        narration.push(event.data)
      } else if (event.event === 'done') {
        const data = parseEventData<T>(event.data)
        if (data) callbacks.onDone(data)
      } else if (event.event === 'error') {
        const data = parseEventData<{ message: string }>(event.data)
        callbacks.onError?.(data?.message || '生成失败')
      }
    }, signal)
    if (signal?.aborted) { narration.abort(); return }
    await narration.finish()
  } catch (err) {
    callbacks.onError?.(err instanceof Error ? err.message : '流式读取失败')
  }
}
