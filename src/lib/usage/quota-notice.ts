/**
 * 额度超额提示事件通道（L0，0014）。
 *
 * 边界（评审 HIGH-4 / ARCH-036③）：这里只做「事件分发」，不持有可变的跨页 UI 状态。
 * 状态由 QuotaNoticeHost（Provider，挂在 AppShell）用 React state 持有并通过显式订阅渲染；
 * 任何 L0/L1 模块只能通过 emitQuotaExceeded 发事件，不能直接改 UI。
 */
import type { QuotaDimension } from '@/lib/usage/dimensions'

export type QuotaNoticeDimension = QuotaDimension

type Listener = (dimension: QuotaNoticeDimension) => void

const listeners = new Set<Listener>()

export function subscribeQuotaNotice(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function emitQuotaExceeded(dimension: QuotaNoticeDimension): void {
  for (const listener of listeners) {
    try {
      listener(dimension)
    } catch (error) {
      // 单个订阅者异常不影响其它订阅者；保留日志（ARCH-019 不留空 catch）
      console.warn('[quota-notice] listener failed:', error)
    }
  }
}

export const QUOTA_DIMENSION_LABEL: Record<QuotaNoticeDimension, string> = {
  llmTokens: 'LLM',
  ttsChars: 'TTS',
  asrSeconds: '语音',
}
