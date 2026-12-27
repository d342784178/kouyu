'use client'

import type { ReactNode } from 'react'

/**
 * 动作条上的单个按钮（L2 最小单元）。
 *
 * 第一性原理：两个页面的动作按钮曾经各写一份手写 class + aria，结果是
 * 同一个「重听」在一处是 28px 圆形、在另一处是带文字的胶囊，读屏软件在一处
 * 有名字、在另一处只有 title。按钮的差异只有「语义色调」与「当前状态」，
 * 所以把这些收敛成一个单元：外壳、尺寸、三态、无障碍名只定义一次。
 *
 * 三态（契约）：
 *   · loading   —— 请求/合成就绪中，必须挡住重复点击（否则重复计费）；
 *   · disabled  —— 当前不可用，视觉降透明度但仍留在无障碍树里；
 *   · active    —— 该动作正在进行（正在播放、译文已展开），需要视觉高亮；
 * 三者互不替代：loading 是"正在做"，active 是"已经是这个状态"。
 *
 * 边界：不持状态、不发请求、不认识消息对象。它只知道"我有一个名字、一种色调、三种状态"。
 */

export type MessageActionTone = 'neutral' | 'primary' | 'pass' | 'warn' | 'audio' | 'paper'

const TONE_CLASS: Record<MessageActionTone, string> = {
  neutral: 'shadow-paper bg-[var(--chip)] text-[var(--muted)] hover:bg-[var(--hairline)]',
  primary: 'bg-[var(--ember)] text-white',
  pass: 'bg-green-100 text-green-600 border border-green-200',
  warn: 'bg-amber-100 text-amber-600 border border-amber-200',
  // 原型里气泡下方的动作钮是「纸面圆钮」：卡色底 + 发丝边 + 次级墨色图标，没有彩色底
  // （`.bubble-actions .circle`）。所以 audio 与 paper 同款，区别只在语义名。
  audio: 'border border-[var(--hairline)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--chip)] shadow-none',
  paper: 'border border-[var(--hairline)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--chip)] shadow-none',
}

export interface MessageActionProps {
  /**
   * 无障碍名：图标按钮的唯一可读文本。
   * 必填而不是可选——只有图标的按钮缺了它，在无障碍树上等于不存在，
   * 而 title 只做悬停提示，读屏软件与自动化都不读它。
   */
  ariaLabel: string
  onClick?: () => void
  tone?: MessageActionTone
  disabled?: boolean
  loading?: boolean
  /** 尺寸：md 为 28px（默认），sm 为 26px（气泡动作条，对齐原型 `.bubble-actions .circle`） */
  size?: 'md' | 'sm'
  /** 该动作已处于生效状态（正在播放 / 译文已展开） */
  active?: boolean
  /** 可见文字；不传则渲染成只有图标的圆形按钮 */
  label?: string
  /** 悬停提示，缺省用 ariaLabel */
  title?: string
  /**
   * 测试锚点：透传给 button 的 data-testid。
   * 只服务 E2E 选择器（aria-label 会随状态变化，testid 不会），不是业务状态。
   */
  testId?: string
  className?: string
  children?: ReactNode
}

export default function MessageAction({
  ariaLabel,
  onClick,
  tone = 'neutral',
  disabled,
  loading,
  size = 'md',
  active,
  label,
  title,
  testId,
  className = '',
  children,
}: MessageActionProps) {
  // 有文字时用胶囊（文字本身已被读到，图标只是辅助）；纯图标时用固定圆形，
  // 保证两页的动作条纵向居中对齐、间距一致。
  const shape = label
    ? 'h-7 px-2.5 gap-1 rounded-full text-xs font-medium'
    : size === 'sm'
      ? 'w-[26px] h-[26px] rounded-full'
      : 'w-7 h-7 rounded-full'
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      data-testid={testId}
      aria-pressed={active === undefined ? undefined : active}
      title={title || ariaLabel}
      onClick={onClick}
      disabled={disabled || loading}
      className={
        // active 不额外叠视觉：它表达"这个动作已经生效"（正在播放 / 译文已展开），
        // 而这件事已经由 tone 的配色说清楚了。再叠一圈 ring 会让改造前后的截图对不上，
        // 而本次抽取的验收条件之一是"截图对比无视觉差异"——语义态不该顺手改外观。
        shape +
        ' flex items-center justify-center transition-colors disabled:opacity-50 ' +
        TONE_CLASS[tone] +
        (className ? ' ' + className : '')
      }
    >
      {loading ? (
        <span className="w-3 h-3 border-2 border-gray-300 border-t-current rounded-full animate-spin" />
      ) : (
        <>
          {children}
          {label && <span>{label}</span>}
        </>
      )}
    </button>
  )
}

export { MessageAction }
