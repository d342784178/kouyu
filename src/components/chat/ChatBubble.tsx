'use client'

import type { ReactNode } from 'react'
import { motion } from 'framer-motion'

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
  default: 'bg-white border border-gray-100 text-[#1F2937]',
  hint: 'bg-[#FFF8EE] border border-[#F59E0B]/20 text-[#92400E]',
  goal: 'bg-[#E8F5E9] border border-[#4CAF50]/20 text-[#1B5E20]',
  interim: 'bg-gray-100 border border-dashed border-gray-300 text-gray-500',
}

const USER_CLASS = 'bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] text-white'

export interface ChatBubbleProps {
  role: 'ai' | 'user'
  text: string
  /** 语义色调：普通 / 提示 / 目标 / 识别中占位 */
  tone?: ChatTone
  /** 气泡下方的动作按钮，与气泡同侧对齐 */
  actions?: ReactNode
  /** 气泡内额外内容（如译文），渲染在正文下方 */
  children?: ReactNode
  /** 覆盖说话人名字（默认 AI 助手 / 我） */
  label?: string
}

/** 气泡外壳：只负责容器、圆角、阴影、对齐与说话人标签 */
export function BubbleShell({
  side,
  tone = 'default',
  surface = 'tone',
  label,
  actions,
  children,
}: {
  side: 'left' | 'right'
  tone?: ChatTone
  /** 气泡表面：tone 用语义色调，user 用品牌渐变（学习者自己的话） */
  surface?: 'tone' | 'user'
  label?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const isAI = side === 'left'
  const surfaceClass = surface === 'user' ? USER_CLASS : TONE_CLASS[tone]
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={'flex items-start ' + (isAI ? 'justify-start' : 'justify-end')}
    >
      <div className="max-w-[80%] min-w-0">
        <div className={'text-[10px] mb-1.5 ' + (isAI ? 'text-gray-500' : 'text-right text-gray-500')}>
          {label || (isAI ? 'AI 助手' : '我')}
        </div>
        <div className={'px-4 py-3 rounded-2xl text-sm leading-relaxed shadow-md break-words ' + surfaceClass}>
          {children}
        </div>
        {actions && (
          <div className={'flex items-center gap-1.5 mt-1.5 flex-wrap ' + (isAI ? 'justify-start' : 'justify-end')}>
            {actions}
          </div>
        )}
      </div>
    </motion.div>
  )
}

export function ChatBubble({ role, text, tone = 'default', actions, children, label }: ChatBubbleProps) {
  const isAI = role === 'ai'
  return (
    <BubbleShell
      side={isAI ? 'left' : 'right'}
      tone={tone}
      surface={isAI ? 'tone' : 'user'}
      label={label}
      actions={actions}
    >
      {isAI && tone === 'goal' && <span className="text-xs text-[#4CAF50] font-medium block mb-1.5">🎯 对话目标</span>}
      {isAI && tone === 'hint' && <span className="text-xs text-[#F59E0B] font-medium block mb-1.5">💡 提示</span>}
      <div className="leading-relaxed whitespace-pre-wrap">{text}</div>
      {children}
    </BubbleShell>
  )
}

/** 打字指示：与 AI 气泡同外壳，内容只有三个跳动圆点（不出现任何文字） */
export function TypingBubble({ label }: { label?: string }) {
  return (
    <BubbleShell side="left" label={label}>
      <div className="flex items-center gap-1 py-1">
        <span className="w-1.5 h-1.5 rounded-full bg-[#4F7CF0] animate-bounce" style={{ animationDelay: '0ms' }} />
        <span className="w-1.5 h-1.5 rounded-full bg-[#4F7CF0] animate-bounce" style={{ animationDelay: '120ms' }} />
        <span className="w-1.5 h-1.5 rounded-full bg-[#4F7CF0] animate-bounce" style={{ animationDelay: '240ms' }} />
      </div>
    </BubbleShell>
  )
}

/** 语音识别中的临时气泡：同一外壳，虚线灰底表示"还没定稿" */
export function InterimBubble({ text, label = '识别中...' }: { text: string; label?: string }) {
  return (
    <BubbleShell side="right" tone="interim" label={label}>
      <p className="leading-relaxed whitespace-pre-wrap">{text}</p>
    </BubbleShell>
  )
}

export type ChatActionTone = 'neutral' | 'primary' | 'pass' | 'warn' | 'audio'

const ACTION_TONE: Record<ChatActionTone, string> = {
  neutral: 'bg-gray-50 text-gray-500 hover:bg-gray-100',
  primary: 'bg-[#4F7CF0] text-white',
  pass: 'bg-green-100 text-green-600 border border-green-200',
  warn: 'bg-amber-100 text-amber-600 border border-amber-200',
  audio: 'bg-blue-50 text-[#4F7CF0] hover:bg-blue-100',
}

/**
 * 气泡动作条上的圆形按钮。
 * ariaLabel 必填：这些按钮只有图标，读屏软件需要文字才知道它是什么。
 */
export function ChatActionButton({
  ariaLabel,
  onClick,
  tone = 'neutral',
  disabled,
  loading,
  title,
  children,
}: {
  ariaLabel: string
  onClick: () => void
  tone?: ChatActionTone
  disabled?: boolean
  loading?: boolean
  title?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title || ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className={'w-7 h-7 rounded-full flex items-center justify-center shadow-sm transition-colors disabled:opacity-50 ' + ACTION_TONE[tone]}
    >
      {loading ? <span className="w-3 h-3 border-2 border-gray-300 border-t-current rounded-full animate-spin" /> : children}
    </button>
  )
}
