'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useMemo, useRef, type ReactNode } from 'react'
import type { UiMessage } from '@/lib/chat/types'
import { useAutoScroll } from '@/lib/chat/useAutoScroll'
import { TypingBubble, InterimBubble } from '@/components/chat/ChatBubble'
import {
  EMPTY_FLOW_CONTRIBUTIONS,
  resolveFlowContributions,
  type DialogueFlowContribution,
} from './flow-contributions'

/**
 * 消息区（L3 组合容器）。
 *
 * 第一性原理：两页的"消息列表"曾经各写一份，于是各自的坑各修一次——
 * 一处忘了 data-generating 导致 E2E 抓到半句话，另一处忘了"占位气泡与打字指示互斥"
 * 导致同一条回复出现两个对话框。这些都不是业务规则，而是消息区的固有语义：
 *
 *   1. 空列表要有一句空态提示；
 *   2. 流式期间"已插入但还没有字"的占位气泡不占视觉，改由打字指示表达（互斥）；
 *   3. 识别中的草稿气泡与已定稿消息同区显示，但样式不同；
 *   4. 回复生成中要有机器可读信号（data-generating），不能让观察者去猜视觉。
 *
 * 所以这些判断收在这里，页面只需给"怎么画一条消息"和"有没有在流式"。
 *
 * 边界：不持业务状态、不发请求、不碰播放。单条消息长什么样由 renderMessage 决定
 * （L2 的 AiMessage/UserMessage），这里只负责列表、顺序、占位与滚动锚点。
 */
export interface ChatSurfaceProps {
  messages: readonly UiMessage[]
  /** 单条消息的渲染器：由上层注入 AiMessage / UserMessage */
  renderMessage: (message: UiMessage) => ReactNode
  /** 是否正在生成回复：驱动 data-generating 与打字指示 */
  isStreaming?: boolean
  /** 语音识别中的临时文本；有值且 isCapturing 时显示草稿气泡 */
  interimTranscript?: string
  /** 草稿里已定稿的字符数（UTF-16）；缺省时气泡退回本地启发式。 */
  interimConfirmedChars?: number
  /** 录音中或收尾识别中：草稿气泡的显示条件之一 */
  isCapturing?: boolean
  /** 空态文案（各页措辞不同，但"空列表要说话"这一点相同） */
  emptyHint?: string
  /** 列表末尾的补充内容：完成卡片、总结卡等 */
  footerSlot?: ReactNode
  /** 会话快照：贡献项据此派生显示/内容，不新增卡片状态。 */
  flowSnapshot?: unknown
  /** 消息流末尾的插件贡献；按 order 排序后渲染。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  flowContributions?: readonly DialogueFlowContribution<any>[]
  className?: string
}

export default function ChatSurface({
  messages,
  renderMessage,
  isStreaming = false,
  interimTranscript,
  interimConfirmedChars,
  isCapturing = false,
  emptyHint: emptyHintProp,
  footerSlot,
  flowSnapshot,
  flowContributions,
  className = '',
}: ChatSurfaceProps) { const __t = useAutoT();
  const emptyHint = emptyHintProp ?? __t("a_b9d0b46c6708")
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  /**
   * 自动滚到底：由消息区自己驱动，不交给页面。
   *
   * 判据是"谁拥有滚动宿主"：只有这里知道列表挂在一个 overflow-y-auto 容器上
   * （而不是 window），所以 container:true 只在这里成立。若让页面各自调用，
   * 两页就会各传一次宿主参数——那正是改造前"一个用 scrollTop 一个用 scrollIntoView"
   * 的由来；而 Hook 一旦要求调用方声明宿主，它就不可能再被无脑复用。
   */
  useAutoScroll(scrollRef, [messages, isStreaming, interimTranscript], {
    container: true,
    observeRef: contentRef,
  })

  const contributions = useMemo(() => {
    if (!flowContributions || flowContributions.length === 0 || flowSnapshot === undefined) {
      return EMPTY_FLOW_CONTRIBUTIONS
    }
    return resolveFlowContributions(flowContributions, flowSnapshot)
  }, [flowContributions, flowSnapshot])

  /**
   * 占位判定：assistant 消息已插入但还没有任何文字。
   *
   * 它是"回复即将出现"的唯一标志，也用于让打字指示让位——两者同时出现就是
   * 用户看到的"两个对话框"。这里按内容而不是按 id 判断，是因为逐字更新期间
   * 同一个 id 会从空变有字，状态必须跟着内容走。
   */
  const hasEmptyAssistant = messages.some(
    (message) => message.role === 'assistant' && message.text.trim() === '',
  )

  return (
    <div
      ref={scrollRef}
      // data-generating：「这一轮回复还没结束」的机器可读信号。
      // E2E 曾经靠"三个跳动圆点是否消失"推断，而圆点在首个 delta 到达时就消失，
      // 推断立刻失真、快照抓到半句话。状态既然由本组件掌握，就该显式暴露。
      data-generating={isStreaming ? 'true' : 'false'}
      // data-testid：消息区的几何位置本身就是契约——上方若有块级元素挤进来，
      // 消息区会整体下移。E2E 用它证明「目标清单改成浮层后没有推挤消息区」。
      data-testid="chat-surface"
      className={'flex-1 overflow-y-auto py-6 min-h-0 ' + className}
    >
      <div ref={contentRef} className="min-h-full space-y-5" data-flow-content>
        {messages.length === 0 ? (
          <div className="flex items-center justify-center h-full min-h-[8rem] text-[var(--muted)] text-sm">
            {emptyHint}
          </div>
        ) : (
          <>
            {messages.map((message) => {
              // 流式占位不渲染：真正的"正在输入"由下方 TypingBubble 表达。
              if (message.role === 'assistant' && message.text.trim() === '') return null
              return <div key={message.id}>{renderMessage(message)}</div>
            })}

            {/* 草稿气泡：录音中与收尾识别中都显示。
                收尾那 1.6s 里 recording 已变 false，若只按录音态判断，
                文字会在"刚说完"的瞬间消失，看起来像这一轮被丢掉。 */}
            {isCapturing && interimTranscript && (
              <InterimBubble text={interimTranscript} confirmedChars={interimConfirmedChars} />
            )}

            {contributions.map((item) => (
              <div
                key={item.id}
                data-flow-contribution={item.id}
                data-flow-content-key={item.contentKey}
              >
                {item.render()}
              </div>
            ))}

            {footerSlot}
          </>
        )}

        {/* 打字指示只代表「回复还没开始到字」：占位存在且仍为空时显示。 */}
        {isStreaming && hasEmptyAssistant && <TypingBubble />}
      </div>
    </div>
  )
}
