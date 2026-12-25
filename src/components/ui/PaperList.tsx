import type { ReactNode } from 'react'

/**
 * 发丝线列表容器：圆角裁切 + 行间 1px 线。
 *
 * 行本身由页面写（场景行 / 环节行 / 设置行结构不同），这里只负责
 * 「同一个列表里相邻两行之间的那条线」——它是全站最容易漂移的细节：
 * 改造前有的用 border-b、有的用 divide-y，最后一行常常多一条线。
 * `.rows > * + *` 只在内侧画线，首尾永远干净。
 */

export interface PaperListProps {
  children: ReactNode
  className?: string
}

export default function PaperList({ children, className }: PaperListProps) {
  return (
    <div className={['paper rows overflow-hidden', className].filter(Boolean).join(' ')}>
      {children}
    </div>
  )
}
