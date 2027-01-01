'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import type { ReactNode } from 'react'
import { Pause, Play, Languages, Lightbulb } from 'lucide-react'
import { ChatBubble, type ChatTone } from '@/components/chat/ChatBubble'
import type { ReplayState, UiMessage } from '@/lib/chat/types'
import MessageAction from '@/components/chat/MessageAction'
import type { AnalysisState } from './UserMessage'

/**
 * 一条 AI 回复（L2 语义组件）。
 *
 * 第一性原理：AI 消息的外观与可用动作在两条链路上是同一件事——
 * 谁说的、说了什么、能不能重听、能不能翻译。差异只有"页面额外还想挂什么"，
 * 那部分用 actions 插槽表达，而不是在组件里加 isPractice / hasVoiceCall 之类的布尔。
 *
 * 组件只接三类输入：
 *   1. 已经算好的消息数据（UiMessage）；
 *   2. 已经算好的状态（replayState / translating / isStreaming）；
 *   3. 动作回调（onReplay / onTranslate）。
 * 它自己不做第三件事之外的任何事：不 new Audio、不发翻译请求、不持译文缓存。
 * 一旦它自己发请求，"同一句被连点两次就扣两次费"这类问题就会各自修一次。
 */

/*
 * 这里刻意不解析"播分段还是现合成"。
 *
 * 「一段回复被切句后天然是多段 mp3，重听时必须按序播现成分段、只有没有现成音频才现合成」
 * 是一条与播放器 owner 绑定的机制规则，它已经在 L1 的 useMessageReplay.selectReplaySource 里。
 * 若在语义层再写一份，两份迟早会漂移——表现是"自主练习播到第 3 段、AI 对话又从第 1 段重播"，
 * 而这种偏差只有用户听得出来。所以 L2 只表达"用户点了重听"，播什么由页面交给 L1 决定。
 */

export interface AiMessageProps {
  message: UiMessage
  /**
   * 这条回复仍在流式输出。
   *
   * 只影响光标与"空占位不渲染"这一条：打字机由 L1（useChatStreamTurn）驱动，
   * 组件拿到多少字就画多少字，自己再补一层动画会让两套节奏互相抢。
   */
  isStreaming?: boolean
  /** 用户点了重听。播什么（现成分段 / 文本现合成）由页面交给 useMessageReplay 决定。 */
  onReplay?: (message: UiMessage) => void
  replayState?: ReplayState
  onTranslate?: (message: UiMessage) => void
  /** 已拿到的译文；undefined 表示未翻译（而不是"翻译成空"）。 */
  translation?: string
  translating?: boolean
  /**
   * 分析这条回复的意图（翻译的下游：翻译说"对方说了什么"，
   * 分析说"对方想要什么、我怎么接"）。undefined = 这条不给入口
   * （流式生成中 / 开场白），与 ActiveChatView 传 undefined 的既有约定同型。
   */
  onAnalyzeIntent?: (message: UiMessage) => void
  /** 意图分析的四值状态：复用单句分析的 AnalysisState，不定义第二份。 */
  intentState?: AnalysisState
  /** 页面额外要挂的动作（AI 对话的目标/提示相关操作等） */
  actions?: ReactNode
  /** 覆盖说话人名字（如角色扮演里的对方身份） */
  label?: string
  /** 正文渲染插槽（可点词）；不传则渲染纯文本，行为与改造前一致 */
  renderText?: (text: string) => ReactNode
}

export default function AiMessage({
  message,
  isStreaming = false,
  onReplay,
  replayState = 'idle',
  onTranslate,
  translation,
  translating = false,
  onAnalyzeIntent,
  intentState = 'idle',
  actions,
  label,
  renderText,
}: AiMessageProps) { const __t = useAutoT();
  const hasText = message.text.trim() !== ''

  /**
   * 流式占位不渲染气泡。
   *
   * 页面会先插入一条空内容的 AI 消息作为打字机容器，此时屏幕上已有的"正在输入"
   * 由 TypingBubble 表达；这里若照常画一个空气泡，用户会同时看到两个对话框。
   * 判定用 isStreaming 与内容是否为空**同时**成立，避免把用户手动发的空串也吞掉。
   */
  if (!hasText && (isStreaming || message.streaming)) return null

  // 语气必须透传：goal/hint 气泡的边框、底色与角标都挂在 tone 上，
  // 组件若自己归一成 default，AI 对话的目标卡与提示语会退化成普通白气泡。
  const tone: ChatTone = message.tone ?? 'default'

  const replaying = replayState === 'playing'
  const replayLoading = replayState === 'loading'
  const translated = translation !== undefined

  /**
   * 重听门槛是"这条消息说过话"，不是"有没有现成音频"。
   *
   * 开场白由 initiate 直接给 audioUrl 所以一直有按钮；后续回复走句子级 TTS，
   * 音频按段记在 audioUrls 上。按音频存在与否判断，会出现"已经在播却按钮消失"。
   * 有 text 就说明能播（没有现成分段时由页面用 text 现合成）。
   */
  const replayAction = onReplay && hasText ? (
    <MessageAction
      ariaLabel={replaying ? __t("a_281acf09bb1e") : replayLoading ? __t("a_d9a2b56125ec") : __t("a_9ff1e4e0c6d5")}
      onClick={() => onReplay(message)}
      loading={replayLoading}
      active={replaying}
      size="sm"
      tone="audio"
    >
      {replaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
    </MessageAction>
  ) : null

  const translateAction = onTranslate ? (
    <MessageAction
      ariaLabel={translated ? __t("a_7c4e49fecccb") : __t("a_82d91fea2e99")}
      onClick={() => onTranslate(message)}
      loading={translating}
      active={translated}
      size="sm"
      tone={translated ? 'primary' : 'neutral'}
    >
      <Languages className="h-3.5 w-3.5" />
    </MessageAction>
  ) : null

  /**
   * 💡 意图分析入口。三态由页面算好传进来：组件不发请求、不持结论
   * （L2 硬边界，message/index.ts:9-14）。requesting 走 MessageAction 的
   * loading——它会 disabled，这是防连点的物理闸。
   */
  const intentAction = onAnalyzeIntent ? (
    <MessageAction
      ariaLabel={
        intentState === 'ready'
          ? __t("a_f7cebbaef1f9")
          : intentState === 'failed'
            ? __t("a_72e5e0ad283f")
            : intentState === 'requesting'
              ? __t("a_361a43b7007b")
              : __t("a_49a06fdffc46")
      }
      onClick={() => onAnalyzeIntent(message)}
      loading={intentState === 'requesting'}
      size="sm"
      tone={intentState === 'ready' ? 'primary' : intentState === 'failed' ? 'warn' : 'neutral'}
      testId="reply-intent-trigger"
    >
      {intentState === 'failed' ? (
        // 失败用 ! 字形 + 黄色调：与"分析没拿到"区分开，点一次即重试。
        <span className="text-xs font-bold">!</span>
      ) : (
        <Lightbulb className="h-3.5 w-3.5" />
      )}
    </MessageAction>
  ) : null

  return (
    <ChatBubble
      role="assistant"
      text={message.text}
      tone={tone}
      label={label}
      renderText={renderText}
      actions={
        // intentAction 必须并入渲染条件：否则没有翻译/重听/附加动作的气泡上 💡 不渲染。
        replayAction || translateAction || intentAction || actions ? (
          <>
            {actions}
            {intentAction}
            {translateAction}
            {replayAction}
          </>
        ) : undefined
      }
      trailing={
        // 流式光标：只表达"还在写"，与正文同一行盒（走 trailing），
        // 不参与布局高度，避免整屏在首个 delta 时跳动。
        isStreaming ? (
          <span
            aria-hidden="true"
            className="ml-1 relative top-[1px] inline-block h-3.5 w-1 rounded-[2px] bg-ember/55 align-baseline animate-caret motion-reduce:animate-none"
          />
        ) : undefined
      }
    >
      {translated && (
        // 译文展开在气泡内部：它是这句话的一部分，不是一条独立消息。
        // 挂到气泡外会被下一次渲染当作新消息插进来，滚动位置随之跳动。
        <div className="mt-2.5 pt-2.5 border-t border-gray-200/70 text-[13px] leading-relaxed text-[var(--muted)]">
          {translation}
        </div>
      )}
    </ChatBubble>
  )
}

export { AiMessage }
