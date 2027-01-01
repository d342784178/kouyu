import { Link } from '@/i18n/navigation'
import type { ReactNode } from 'react'
import Icon from './Icon'

/**
 * 区段标题：衬线标题 + 右侧读数或「更多」。
 *
 * 之前每页各写一遍 `font-semibold text-gray-800` + 右侧蓝色文字链，
 * 层级主要靠颜色而不是字号，这也是整套界面「像通用后台」的原因之一。
 */

export interface SectionHeadProps {
  title: string
  /**
   * 标题档位：`lg` 索引页区段（21px/400 衬线，原型 `.group-head h2`），
   * `sm` 场景列表分类（17px/650 衬线，原型 `.scene-body .group-head h2`）。
   * 两个屏的字重差 250，混用会让场景列表的分类看起来「虚」。
   */
  size?: 'lg' | 'md' | 'sm'
  /** 右侧读数（「3 个主题」「0 / 6」），只读 */
  meta?: ReactNode
  /** 右侧跳转链接（「更多」） */
  link?: { label: string; href: string }
  className?: string
}

export default function SectionHead({ title, size = 'lg', meta, link, className }: SectionHeadProps) {
  return (
    <div
      className={['mb-2 flex items-baseline justify-between gap-3', className]
        .filter(Boolean)
        .join(' ')}
    >
      <h2 className={size === 'sm' ? 'h-section-sm' : size === 'md' ? 'h-section-md' : 'h-section'}>{title}</h2>
      {meta ? <span className="text-[10.5px] text-[var(--tertiary)]">{meta}</span> : null}
      {link ? (
        <Link
          href={link.href}
          className="inline-flex items-center gap-0.5 text-[10.5px] text-muted transition-colors hover:text-ink"
        >
          {link.label}
          <Icon name="chevron-right" size={11} strokeWidth={2} />
        </Link>
      ) : null}
    </div>
  )
}
