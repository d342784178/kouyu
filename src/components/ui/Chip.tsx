'use client'

import type { ReactNode } from 'react'

/**
 * 标签 / 筛选 chip。
 *
 * 给了 onClick 就是可点的筛选（短语库、复习册的分类），否则是只读标签
 * （场景类别、难度）。选中态统一用墨色实心 chip，而不是蓝色浅底——
 * Dawn 里「选中」和「主行动」是同一个墨色，颜色语义只有两档。
 */

export interface ChipProps {
  children: ReactNode
  /** 稳定的 DOM id（筛选 tab / 标签供测试或锚点定位） */
  id?: string
  onClick?: () => void
  /** 选中态：墨色实心 */
  active?: boolean
  /** 强制指定外观（不参与筛选语义时的强调 label） */
  tone?: 'default' | 'ink' | 'paper' | 'ember' | 'done'
  /** 尺寸：`md` 28h/11（列表筛选），`sm` 24h/10（hero 上那三枚） */
  size?: 'md' | 'sm'
  className?: string
}

export default function Chip({ id, children, onClick, active, tone = 'default', size = 'md', className }: ChipProps) {
  const finalTone = active ? 'ink' : tone
  const cls = [
    'chip',
    size === 'sm' ? 'chip--sm' : '',
    finalTone === 'ink' ? 'chip--ink' : '',
    finalTone === 'paper' ? 'chip--paper' : '',
    finalTone === 'ember' ? 'chip--ember' : '',
    finalTone === 'done' ? 'chip--done' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  if (!onClick) {
    return <span id={id} className={cls}>{children}</span>
  }

  return (
    <button id={id} type="button" onClick={onClick} aria-pressed={active} className={cls}>
      {children}
    </button>
  )
}
