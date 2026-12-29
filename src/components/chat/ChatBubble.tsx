'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { splitDraftTail } from '@/lib/chat/draft-reveal'
import { useDraftReveal } from '@/lib/chat/useDraftReveal'

/**
 * 对话气泡的公共件。
 *
 * 第一性原理：两种练习（AI 对话 / 自主练习）里的"一条消息"是同一个东西——
 * 谁说的、说了什么、能对它做什么动作。差异只有语义色调与动作集合。
 * 所以外壳、圆角、阴影、对齐、动作条位置只定义一次；
 * 任何"看起来要一致"的地方都必须组合这里，而不是各写一份 class 字符串。
 */

export type ChatTone = 'default' | 'hint' | 'goal' | 'interim'

const TONE_CLASS: Record<ChatTone, string> = {
  default: 'bg-[var(--card)] border border-[var(--hairline)] text-[var(--ink)]',
  hint: 'bg-[var(--peach-tint)] border border-[var(--peach-soft)] text-[var(--ember-ink)]',
  /* 目标卡不做绿底：绿色在本项目里等于「判定通过」，拿它当背景会让目标读成一枚成绩 */
  goal: 'bg-[var(--card)] border border-[var(--hairline)] border-l-2 border-l-[var(--ember)] text-[var(--text-body)]',
  interim: 'bg-[var(--chip)] border border-dashed border-[var(--line-strong)] text-[var(--muted)]',
}

/* 「我」的气泡是墨，不是品牌渐变：渐变会把每一条用户发言变成强调色，
 * 一屏对话里出现四五块橙底，余烬橙就再也标不动「现在」了。 */
const USER_CLASS = 'bubble-me'
/** 对方气泡：纸面 + 左下收角 7px（原型 .bubble.partner） */
const PARTNER_TAIL = 'bubble-partner'

export interface ChatBubbleProps {
  /**
   * 说话人。取值与 UiMessage.role 完全一致（'assistant' | 'user'）。
   *
   * 为什么不再是 'ai' | 'user'：这是全仓最后一个还在用 'ai' 做角色词汇的地方，
   * 于是每个调用点都得写一次 `role === 'assistant' ? 'ai' : 'user'` 的翻译。
   * 一次翻译就是一次可能漏改的映射，而且它让「两套角色命名」看起来仍然合法。
   * 词汇与能力层对齐后，调用方直接透传 message.role，不再有中间层。
   */
  role: 'assistant' | 'user'
  text: string
  /** 语义色调：普通 / 提示 / 目标 / 识别中占位 */
  tone?: ChatTone
  /** 气泡下方的动作按钮，与气泡同侧对齐 */
  actions?: ReactNode
  /** 气泡内额外内容（如译文），渲染在正文下方 */
  children?: ReactNode
  /**
   * 正文流末尾的 inline 内容（流式光标）。
   *
   * 必须和正文在同一个行盒里：放进 children 会落到正文块之后，单独占一行，
   * 看起来像气泡底部凭空多了一个字符。
   */
  trailing?: ReactNode
  /** 覆盖说话人名字（默认 AI 助手 / 我） */
  label?: string
  /**
   * 正文渲染插槽。
   *
   * 存在理由只有一个：让「正文可点词」不必改动气泡的其余部分。
   * 不传时行为与改造前完全一致；传了也只是替换正文那一段文本节点，
   * 外壳、色调、动作条、trailing 的位置都不动。
   */
  renderText?: (text: string) => ReactNode
}

/** 气泡外壳：只负责容器、圆角、阴影、对齐与说话人标签 */
export function BubbleShell({
  side,
  tone = 'default',
  surface = 'tone',
  label,
  actions,
  animateIn = true,
  children,
}: {
  side: 'left' | 'right'
  tone?: ChatTone
  /** 气泡表面：tone 用语义色调，user 用品牌渐变（学习者自己的话） */
  surface?: 'tone' | 'user'
  label?: string
  actions?: ReactNode
  /**
   * 是否做「淡入上浮」的入场动画。
   * 转录区的消息默认不做：消息一旦定稿就已经存在，让它从透明渐显会制造约 200ms 的
   * 「刚说的字没了、新的还没出来」空窗——语音草稿交接给正式消息时最明显。
   * 只有打字指示这类「即将出现」的占位才需要入场动画。
   */
  animateIn?: boolean
  children: ReactNode
}) { const __t = useAutoT();
  const isAI = side === 'left'
  const surfaceClass = surface === 'user' ? USER_CLASS : TONE_CLASS[tone]
  return (
    <motion.div
      initial={animateIn ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={'flex items-start ' + (isAI ? 'justify-start' : 'justify-end')}
    >
      <div className="max-w-[84%] min-w-0">
        <div className={'mb-1.5 text-[9.5px] tracking-[0.04em] ' + (isAI ? 'text-[var(--muted)]' : 'text-right text-[var(--muted)]')}>
          {label || (isAI ? __t("a_5341ec296262") : __t("a_34f201bc507e"))}
        </div>
        <div
          className={
            'break-words rounded-[18px] px-[13px] py-[10px] text-[15.5px] leading-[1.32] tracking-[-0.1px] serif ' +
            (surface === 'user' ? '' : 'shadow-paper ' + PARTNER_TAIL + ' ') +
            surfaceClass
          }
        >
          {children}
        </div>
        {actions && (
          <div className={'flex items-center gap-1.5 px-0.5 mt-1.5 flex-wrap ' + (isAI ? 'justify-start' : 'justify-end')}>
            {actions}
          </div>
        )}
      </div>
    </motion.div>
  )
}

export function ChatBubble({ role, text, tone = 'default', actions, children, trailing, label, renderText }: ChatBubbleProps) { const __t = useAutoT();
  const isAI = role === 'assistant'
  return (
    <BubbleShell
      side={isAI ? 'left' : 'right'}
      tone={tone}
      surface={isAI ? 'tone' : 'user'}
      label={label}
      actions={actions}
      animateIn={false}
    >
      {isAI && tone === 'goal' && (
        /* 原型 .goal-line：11px 的 target 图标 + 暖橙标题，等宽间距 4px。
           这一行是标签不是链接，所以不加下划线——下划线会读成点我 */
        <span className="mb-1.5 inline-flex items-center gap-1 font-sans text-[10.5px] font-[650] text-[var(--ember-ink)]">
          {/* 目标图标内联而不是引 @/components/ui/Icon：chat 内核不允许 import
              @/components/**（分层硬规则），而且 Icon 在模块顶层就展开 JSX，
              被单测加载时会撞上 "React is not defined"。11px 一个图形，内联最省事。 */}
          <svg viewBox="0 0 24 24" width={11} height={11} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="12" cy="12" r="8" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          {__t("a_34f7240da6e1")}</span>
      )}
      {isAI && tone === 'hint' && <span className="text-xs text-[var(--ember)] font-medium block mb-1.5">{__t("a_32eacc544e66")}</span>}
      <div className="leading-relaxed whitespace-pre-wrap">
        {renderText ? renderText(text) : text}
        {trailing}
      </div>
      {children}
    </BubbleShell>
  )
}

/** 打字指示：与 AI 气泡同外壳，内容只有三个跳动圆点（不出现任何文字） */
export function TypingBubble({ label }: { label?: string }) {
  return (
    <BubbleShell side="left" label={label}>
      <div className="flex items-center gap-1 py-1">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--faint)] animate-bounce" style={{ animationDelay: '0ms' }} />
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--faint)] animate-bounce" style={{ animationDelay: '120ms' }} />
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--faint)] animate-bounce" style={{ animationDelay: '240ms' }} />
      </div>
    </BubbleShell>
  )
}

/**
 * 草稿文本的呈现层：连续出字 + 尾部浮动。
 *
 * 节奏由 L1 的 useDraftReveal 驱动（rAF + 时间预算 + 后台 flush + reduce），
 * 这里只负责把「稳定前缀 / 未定稿尾词 / 光标」画出来。
 */
function DraftText({ text, confirmedChars }: { text: string; confirmedChars?: number }) {
  const shown = useDraftReveal(text, { confirmedChars })
  const [stable, tail] = splitDraftTail(shown, confirmedChars)
  return (
    <p className="leading-relaxed whitespace-pre-wrap break-words text-gray-900">
      {stable}
      {tail && <span className="text-gray-500">{tail}</span>}
      <span
        aria-hidden="true"
        className="ml-1 relative top-[1px] inline-block h-3.5 w-1 rounded-[2px] bg-gray-400/60 align-baseline animate-caret motion-reduce:animate-none"
      />
    </p>
  )
}

/** 语音识别中的临时气泡：同一外壳，虚线灰底表示"还没定稿" */
export function InterimBubble({
  text,
  label: labelProp,
  confirmedChars,
}: {
  text: string
  label?: string
  /** 已定稿的字符数（UTF-16）；不传则退回本地启发式。 */
  confirmedChars?: number
}) { const __t = useAutoT();
  const label = labelProp ?? __t("a_04f8cce1f193")
  return (
    <BubbleShell side="right" tone="interim" label={label} animateIn={false}>
      <DraftText text={text} confirmedChars={confirmedChars} />
    </BubbleShell>
  )
}
