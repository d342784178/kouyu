'use client'

import { Link } from '@/i18n/navigation'
import type { ReactNode } from 'react'

/**
 * 墨色胶囊：一个区域里唯一的「下一步」。
 *
 * 约束（来自 Dawn 语法）：一屏最多一个实心墨胶囊，其余动作是纸面圆钮或文字链。
 * 因此这里不提供 primary / secondary 之类的色调开关——需要第二种按钮时，
 * 用 CircleButton（圆形图标动作）或文字链，而不是再造一个彩色主按钮。
 */

export interface InkPillProps {
  children: ReactNode
  onClick?: () => void
  /** 给了 href 就渲染成路由链接（同一套外观，避免页面各写一份 Link 包裹） */
  href?: string
  type?: 'button' | 'submit'
  size?: 'md' | 'sm' | 'xs'
  /** 压在照片上时用玻璃质感（主题详情「继续学习」） */
  glass?: boolean
  wide?: boolean
  disabled?: boolean
  className?: string
}

export default function InkPill({
  children,
  onClick,
  href,
  type = 'button',
  size = 'md',
  glass,
  wide,
  disabled,
  className,
}: InkPillProps) {
  const cls = [
    'ink-pill',
    size === 'sm' ? 'ink-pill--sm' : '',
    size === 'xs' ? 'ink-pill--xs' : '',
    glass ? 'ink-pill--glass' : '',
    wide ? 'ink-pill--wide' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  if (href) {
    if (disabled) {
      return (
        <span aria-disabled="true" className={cls + ' pointer-events-none opacity-45'}>
          {children}
        </span>
      )
    }
    return (
      <Link href={href} className={cls} onClick={onClick}>
        {children}
      </Link>
    )
  }

  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  )
}
