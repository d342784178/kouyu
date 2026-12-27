'use client'

import type { ReactNode } from 'react'
import BackButton from './BackButton'

/**
 * 二级页页头：返回圆钮 + 居中两行标题（眉标 + 衬线标题）+ 右侧动作位。
 *
 * 三列定宽（44 / 1fr / 44）是为了标题真正居中：让标题跟着左右内容自动偏移，
 * 在不同页面会一行左一行右地抖。右侧没有动作时也占位，保持列宽。
 */

export interface TopBarProps {
  /** 返回按钮的行为，由页面决定去哪 */
  onBack?: () => void
  backLabel?: string
  /** 标题上方一行小字（场景名 / 阶段名） */
  kicker?: string
  title?: string
  /** 右侧动作（设置圆钮、筛选圆钮） */
  trailing?: ReactNode
  className?: string
  /** 允许调用方标记页头（例如学习流程统一页头契约），不改变视觉 */
  [dataAttr: `data-${string}`]: string | undefined
}

export default function TopBar({
  onBack,
  backLabel,
  kicker,
  title,
  trailing,
  className,
  ...rest
}: TopBarProps) {
  return (
    <div
      {...rest}
      className={[
        'relative z-[2] grid grid-cols-[44px_1fr_44px] items-center gap-2 px-4 pb-0.5 pt-2.5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="flex items-center">
        {onBack ? <BackButton onClick={onBack} label={backLabel} /> : null}
      </div>
      <div className="min-w-0 text-center">
        {kicker ? (
          <p className="truncate text-[10px] tracking-[0.02em] text-muted">{kicker}</p>
        ) : null}
        {title ? (
          <p className="serif mt-0.5 truncate text-[17px] leading-[1.15] tracking-[-0.2px] text-ink">
            {title}
          </p>
        ) : null}
      </div>
      <div className="flex items-center justify-end">{trailing}</div>
    </div>
  )
}
