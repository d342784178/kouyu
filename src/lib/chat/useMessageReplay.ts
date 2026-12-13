'use client'

/**
 * 一条 AI 消息的重听。
 *
 * 第一性原理：重听问的是"这条回复原来是什么声音"，不是"再念一遍这段文字"。
 * 流式朗读时这句话已经被切句合成过，那些 mp3 是既成事实；按文本重新合成
 * 既重复支付合成费，又可能因为切句边界不同、音色语速参数变化而听起来不一样。
 *
 * 所以来源选择必须是一条有优先级的规则，而不是调用方各自判断：
 *   1. audioUrls（按播放顺序的分段）→ 直接按序播，不合成；
 *   2. audioUrl（单段，开场白由 initiate 接口给出）→ 同样是现成录音，直接播；
 *   3. 只有 text → 现合成兜底。
 *
 * 选择规则抽成纯函数，是为了让"会不会重复计费"这件事可以被单测钉死——
 * 它是这个 Hook 唯一真正容易出错的地方。
 */
import { useCallback, useRef, useState } from 'react'
import type { ReplayState } from '@/lib/chat/types'

export type ReplaySource =
  | { kind: 'sequence'; urls: string[] }
  | { kind: 'text'; text: string }

/** 重听所需的最小消息视图：只读音频字段与正文。 */
export interface ReplayableMessage {
  text: string
  audioUrl?: string
  audioUrls?: string[]
}

/** 重听入参：只要 id + 音频字段 + 正文。UiMessage 天然满足。 */
export type ReplayTarget = ReplayableMessage & { id: string }

/**
 * 选重听来源。
 *
 * 注意 urls 一定是"按播放顺序"的：分段清单由合成侧按 seq 落位后过滤，
 * 这里不再排序——重排等于替合成侧猜语义（并发完成顺序 ≠ 播放顺序）。
 */
export function selectReplaySource(message: ReplayableMessage): ReplaySource {
  const segments = (message.audioUrls ?? []).filter(Boolean)
  if (segments.length > 0) return { kind: 'sequence', urls: segments }
  // 单段音频也是已付款的合成结果（开场白走 initiate 直接给），
  // 把它当 text 处理会为了同一句话再合成一次。
  if (message.audioUrl) return { kind: 'sequence', urls: [message.audioUrl] }
  return { kind: 'text', text: message.text }
}

/**
 * 一条消息的重听按钮状态。
 *
 * 页面各自写 `playingId === id ? 'playing' : loadingId === id ? 'loading' : 'idle'`
 * 时，优先级只能靠记忆保证；收成函数后，两页与共享渲染器是同一份判定。
 */
export function resolveReplayState(
  messageId: string,
  playingId: string | null | undefined,
  loadingId: string | null | undefined,
): ReplayState {
  if (playingId === messageId) return 'playing'
  if (loadingId === messageId) return 'loading'
  return 'idle'
}

export interface UseMessageReplayOptions {
  /** 按序播放一组现成音频；owner 用于界面上的"这条在播"与再次点击暂停。 */
  playSequence: (urls: readonly string[], owner: string) => void
  /** 文本现合成并播放。 */
  speak: (text: string, owner: string) => Promise<void> | void
}

export interface MessageReplay {
  replay: (message: ReplayTarget) => Promise<void>
  /** 正在播 / 正在合成的消息 id，供按钮显示状态。 */
  playingId: string | null
  loadingId: string | null
}

export function useMessageReplay(options: UseMessageReplayOptions): MessageReplay {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [loadingId, setLoadingId] = useState<string | null>(null)

  const replay = useCallback(async (message: ReplayTarget): Promise<void> => {
    const source = selectReplaySource(message)
    if (source.kind === 'sequence') {
      // 现成音频的播放态由播放器（owner）负责，这里不设 loading：
      // 设了会让按钮先转圈再出声，而实际上它应该立刻开始播。
      setPlayingId(message.id)
      optionsRef.current.playSequence(source.urls, message.id)
      return
    }
    if (!source.text.trim()) return
    setLoadingId(message.id)
    try {
      await optionsRef.current.speak(source.text, message.id)
      setPlayingId(message.id)
    } catch (err) {
      console.warn('[useMessageReplay] 朗读失败:', err)
    } finally {
      setLoadingId((cur) => (cur === message.id ? null : cur))
    }
  }, [])

  return { replay, playingId, loadingId }
}
