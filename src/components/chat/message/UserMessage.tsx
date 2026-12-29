'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import type { ReactNode } from 'react'
import { Pause, Volume2 } from 'lucide-react'
import { ChatBubble } from '@/components/chat/ChatBubble'
import type { AnalysisState, UiMessage } from '@/lib/chat/types'
import MessageAction from '@/components/chat/MessageAction'

/**
 * 一条用户发言（L2 语义组件）。
 *
 * 第一性原理：用户消息能做的动作只有两件——看这句的分析、听自己的录音。
 * 两者都必须"随时可见"：分析按钮藏起来，学生会以为这句没得分析；
 * "没分析"和"分析了没问题"在界面上必须是两种不同表现。
 *
 * 分析有三种已算好的状态（analysisState），组件只负责画，不负责请求：
 *   · idle       —— 还没有结论，按钮显示 ?，点击交给页面决定是请求还是打开；
 *   · requesting —— 请求在途，挡住重复点击（重复点击=重复扣费）；
 *   · ready      —— 有结论，按 status 高亮：通过=✓绿，需改进=!黄；
 *   · failed     —— 失败必须说出来并可重试，否则学生只会反复点。
 *
 * 边界：不发网络请求、不建 Audio、不持分析缓存。录音地址来自消息或分析对象，
 * 播放实现由页面注入（speech-player），组件只表达"现在是不是在播"。
 */

/** 分析动作的四种状态定义在 L0（页面与动作控制器共用），这里只做语义层导出。 */
export type { AnalysisState } from '@/lib/chat/types'

export interface UserMessageProps {
  message: UiMessage
  /** 点击分析按钮。语义由页面决定（已有结论则打开，没有则请求），组件不区分。 */
  onOpenAnalysis?: (message: UiMessage) => void
  analysisState?: AnalysisState
  onPlayRecording?: (message: UiMessage) => void
  playingRecording?: boolean
  /** 页面额外要挂的动作 */
  actions?: ReactNode
  label?: string
  /** 正文渲染插槽（可点词）；不传则渲染纯文本，行为与改造前一致 */
  renderText?: (text: string) => ReactNode
}

export default function UserMessage({
  message,
  onOpenAnalysis,
  analysisState = 'idle',
  onPlayRecording,
  playingRecording = false,
  actions,
  label,
  renderText,
}: UserMessageProps) { const __t = useAutoT();
  const analysis = message.utteranceAnalysis

  /**
   * 录音地址有两个来源：消息自带的 recordingUrl（点击分析之前就该能听自己），
   * 以及分析结论里的 recordingUrl（老数据可能只挂在分析上）。
   * 没有录音（打字输入）时按钮不渲染——点了没声音比没有按钮更糟。
   */
  const recordingUrl = message.recordingUrl ?? analysis?.recordingUrl

  const requesting = analysisState === 'requesting' || message.isAnalyzing === true

  // 按钮的色调与字符由"已算好的结论状态"决定，不由组件自己判分。
  // 未评估（evaluated === false）必须显示 ? 而不是红绿：没有依据的判定比不判定更误导。
  const status = analysis?.status
  const readyTone = status === 'pass' ? 'pass' : status === 'warn' ? 'warn' : 'neutral'
  const readyGlyph = status === 'pass' ? '✓' : status === 'warn' ? '!' : '?'
  const readyLabel =
    status === 'pass' ? __t("a_e9a01212c3b5") : status === 'warn' ? __t("a_88e16aa77bf6") : __t("a_215f29f36022")
  const readyTitle =
    status === 'pass'
      ? __t("a_e9a01212c3b5")
      : status === 'warn'
        ? __t("a_1592be63bbd3")
        : __t("a_fb1164d6ea0d")

  const analysisAction = onOpenAnalysis ? (
    analysisState === 'failed' ? (
      // 失败态用带文字的按钮：只画一个黄色 ! 会被理解为"这句有问题"，
      // 与"分析没拿到"是两件完全不同的事。
      <MessageAction
        ariaLabel={__t("a_72e5e0ad283f")}
        label={__t("a_64a3a9d94e6a")}
        title={__t("a_31510539648c")}
        onClick={() => onOpenAnalysis(message)}
        tone="warn"
      />
    ) : (
      <MessageAction
        size="sm"
        ariaLabel={analysisState === 'ready' ? readyLabel : __t("a_47098b0dd140")}
        title={analysisState === 'ready' ? readyTitle : __t("a_2770cb6b01e5")}
        onClick={() => onOpenAnalysis(message)}
        loading={requesting}
        tone={analysisState === 'ready' ? readyTone : 'neutral'}
      >
        <span className="text-xs font-bold">{analysisState === 'ready' ? readyGlyph : '?'}</span>
      </MessageAction>
    )
  ) : null

  const recordingAction = onPlayRecording && recordingUrl ? (
    <MessageAction
      ariaLabel={playingRecording ? __t("a_e36058fecc3c") : __t("a_b68a42a66bd4")}
      onClick={() => onPlayRecording(message)}
      active={playingRecording}
      size="sm"
      tone={playingRecording ? 'primary' : 'neutral'}
    >
      {playingRecording ? <Pause className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
    </MessageAction>
  ) : null

  return (
    <ChatBubble
      role="user"
      text={message.text}
      label={label}
      renderText={renderText}
      actions={
        analysisAction || recordingAction || actions ? (
          <>
            {analysisAction}
            {recordingAction}
            {/* 页面挂的额外动作排在最后：分析/录音是这条消息的固有动作，
                扩展动作（如撤销）跟在它们之后，顺序在两条链路之间保持一致。 */}
            {actions}
          </>
        ) : undefined
      }
    />
  )
}

export { UserMessage }
