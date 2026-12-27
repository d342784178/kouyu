'use client'

import { createElement, type ReactNode } from 'react'
import type { UiMessage } from '@/lib/chat/types'
import type { MessageActionsApi } from '@/lib/chat/useMessageActions'
import { resolveReplayState } from '@/lib/chat/useMessageReplay'
import { AiMessage, UserMessage } from '@/components/chat/message'
import ChatSurface from './ChatSurface'
import type { DialogueFlowContribution } from './flow-contributions'

/**
 * 消息列表（L3）：把「一条 UiMessage 怎么接到气泡上」收成一份。
 *
 * 第一性原理：两页的消息列表曾各自写一份 renderMessage——角色分派、重听状态、
 * 动作属性包、页面额外动作、流式光标。它们不是业务差异，而是同一件事：
 *   · 重听状态优先级（playing > loading > idle）只能有一份；
 *   · 动作属性包由 useMessageActions 算好，页面只表达「额外挂什么」；
 *   · 流式光标只属于正在上屏的那一条。
 * 页面之间的差异全部经 props 表达（playingId / loadingId / userActions），
 * 不再各自重写一遍映射。
 *
 * 边界：不持状态、不发请求、不认识业务；只做 L2 组件与 L1 状态的装配。
 */
export interface MessageListProps {
  messages: readonly UiMessage[]
  /** 消息动作控制器（翻译 / 💡 / 分析 / 录音），两页同一份接口。 */
  actions: MessageActionsApi
  isStreaming?: boolean
  /**
   * 正在上屏的那条 id。非空即要求对应消息显示光标；不想显示就传 null /
   * undefined，不要指望 isStreaming 兜底（两条输入是合取关系）。
   */
  streamingId?: string | null
  /** 光标是否真的在输出（缺省 = isStreaming）；AI 页的 isProcessing 比流更早为真。 */
  streaming?: boolean
  /** 正在播 / 正在现合成的消息 id（重听按钮状态）。 */
  playingId?: string | null
  loadingId?: string | null
  onReplay: (message: UiMessage) => void
  /**
   * 用户消息额外要挂的动作（如撤销入口），按消息返回，没有就不给。
   * 只对 user 分支生效：AiMessage 没有 actions 插槽，AI 侧入口走 actions 控制器。
   */
  userActions?: (message: UiMessage) => ReactNode
  /**
   * 正文渲染插槽：按消息返回一个「文本 → 节点」的函数，返回 null 表示这条走纯文本。
   *
   * 为什么是「按消息返回函数」而不是「传一个全局函数」：切词必须知道是哪条消息——
   * 流式中的那条不能切（正文每帧都在变，切一次就是一次全句重算 + 一次预取），
   * 而判断「这条是不是流式中」只有列表层知道（streamingId）。页面只表达
   * 「这条要不要可点」，不用把 streamingId 再算一遍。
   */
  renderText?: (message: UiMessage) => ((text: string) => ReactNode) | null
  interimTranscript?: string
  interimConfirmedChars?: number
  isCapturing?: boolean
  emptyHint?: string
  footerSlot?: ReactNode
  flowSnapshot?: unknown
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  flowContributions?: readonly DialogueFlowContribution<any>[]
  className?: string
}

/** 渲染器入参：只描述装配，不描述布局。 */
export type MessageRenderersOptions = Omit<MessageListProps, 'messages' | 'interimTranscript' | 'interimConfirmedChars' | 'isCapturing' | 'emptyHint' | 'footerSlot' | 'flowSnapshot' | 'flowContributions' | 'className'>

export interface MessageRenderers {
  assistant: (message: UiMessage) => ReactNode
  user: (message: UiMessage) => ReactNode
}

/**
 * 角色分派 + 属性装配，独立成纯函数是为了能在 node 环境单测：
 * 「非目标消息不挂光标」「AI 分支不消费 userActions」这两条不变量
 * 若只存在于 JSX 里，就只能靠 E2E 证明。
 */
export function buildMessageRenderers(options: MessageRenderersOptions): MessageRenderers {
  const {
    actions,
    isStreaming = false,
    streamingId,
    streaming,
    playingId,
    loadingId,
    onReplay,
    userActions,
    renderText,
  } = options
  const cursorActive = streaming ?? isStreaming

  // 用 createElement 而不是 JSX：装配是纯函数，node 环境单测不依赖 JSX 运行时。
  return {
    assistant: (message) =>
      createElement(AiMessage, {
        message,
        isStreaming: Boolean(cursorActive && message.id === streamingId),
        onReplay,
        replayState: resolveReplayState(message.id, playingId, loadingId),
        ...actions.aiActionProps(message),
        renderText: renderText?.(message) ?? undefined,
      }),
    user: (message) =>
      createElement(UserMessage, {
        message,
        ...actions.userActionProps(message),
        actions: userActions?.(message),
        renderText: renderText?.(message) ?? undefined,
      }),
  }
}

export default function MessageList({
  messages,
  actions,
  isStreaming = false,
  streamingId,
  streaming,
  playingId,
  loadingId,
  onReplay,
  userActions,
  renderText,
  interimTranscript,
  interimConfirmedChars,
  isCapturing,
  emptyHint,
  footerSlot,
  flowSnapshot,
  flowContributions,
  className,
}: MessageListProps) {
  const renderers = buildMessageRenderers({
    actions,
    isStreaming,
    streamingId,
    streaming,
    playingId,
    loadingId,
    onReplay,
    userActions,
    renderText,
  })

  return (
    <ChatSurface
      className={className}
      messages={messages}
      isStreaming={isStreaming}
      interimTranscript={interimTranscript}
      interimConfirmedChars={interimConfirmedChars}
      isCapturing={isCapturing}
      emptyHint={emptyHint}
      footerSlot={footerSlot}
      flowSnapshot={flowSnapshot}
      flowContributions={flowContributions}
      renderMessage={(message: UiMessage) =>
        message.role === 'assistant' ? renderers.assistant(message) : renderers.user(message)
      }
    />
  )
}
