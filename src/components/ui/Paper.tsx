import type { ElementType, ReactNode } from 'react'

/**
 * 纸面容器：全站「一块内容」的唯一外观。
 *
 * Dawn 的层级靠发丝线与留白，不靠彩色浅底和重投影，所以卡片只有一种：
 * 奶油白纸面 + 20/24px 圆角 + 一档极淡投影。改造前
 * `bg-[var(--card)] rounded-2xl shadow-paper border border-gray-100` 这段字符串在 20 多个
 * 文件里出现过，冷暖、圆角、投影各不相同。
 */

export interface PaperProps {
  children: ReactNode
  as?: ElementType
  /** sm = 内边距 12px，md = 15px，none = 自己排（列表容器用这个） */
  pad?: 'sm' | 'md' | 'none'
  /** lg 用于页面级 hero / 详情头，圆角 24px */
  size?: 'md' | 'lg'
  className?: string
}

const PAD: Record<NonNullable<PaperProps['pad']>, string> = {
  sm: 'p-3',
  md: 'p-[15px]',
  none: '',
}

export default function Paper({
  children,
  as: Tag = 'section',
  pad = 'md',
  size = 'md',
  className,
}: PaperProps) {
  return (
    <Tag
      className={['paper', size === 'lg' ? 'paper-lg' : '', PAD[pad], className]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </Tag>
  )
}
