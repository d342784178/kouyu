'use client'

import type { ReactNode } from 'react'

/**
 * 纸面圆钮：返回、播放、次要动作。圆形按钮只有这一个外观。
 *
 * ariaLabel 必填：这些按钮大多只有图标，缺了它读屏用户点不到。
 * 加必填比写一段注释有效。
 */

export interface CircleButtonProps {
  children: ReactNode
  ariaLabel: string
  onClick?: () => void
  size?: 'md' | 'sm' | 'xs'
  /** ink = 墨色实心（录音球、当前项），默认纸面 */
  tone?: 'paper' | 'ink'
  disabled?: boolean
  className?: string
}

export default function CircleButton({
  children,
  ariaLabel,
  onClick,
  size = 'md',
  tone = 'paper',
  disabled,
  className,
}: CircleButtonProps) {
  const cls = [
    'circle-btn',
    size === 'sm' ? 'circle-btn--sm' : size === 'xs' ? 'circle-btn--xs' : '',
    tone === 'ink' ? 'circle-btn--ink' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      disabled={disabled}
      className={cls}
    >
      {children}
    </button>
  )
}
