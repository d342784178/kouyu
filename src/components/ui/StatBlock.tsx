import type { ReactNode } from 'react'

/**
 * 读数块：小标签 + 衬线大数字 + 单位 + 说明。
 *
 * 统计数字全站统一这一种排法（首页两格、我的三格、复习册三格），
 * 之前是各自 `text-2xl font-bold` + `text-xs text-gray-500`，字号档位互不相同。
 */

export interface StatBlockProps {
  label: string
  value: ReactNode
  unit?: string
  detail?: string
  className?: string
  /**
   * 数字档位：`md` 29px（首页两格，原型 .stat-figure），
   * `lg` 32px（我的/复习册三格，原型 .stat-trio .fig）。
   */
  size?: 'sm' | 'md' | 'lg'
}

export default function StatBlock({ label, value, unit, detail, className, size = 'md' }: StatBlockProps) {
  return (
    <div className={className}>
      <span
        className={
          size === 'sm'
            ? 'text-[10px] tracking-[0.02em] text-faint'
            : size === 'lg'
              ? 'text-[10.5px] tracking-[0.01em] text-muted'
              : 'text-[11.5px] tracking-[0.01em] text-muted'
        }
      >
        {label}
      </span>
      <b className={'serif num mt-1 block font-normal leading-[1.15] tracking-[-0.3px] text-ink ' + (size === 'lg' ? 'text-[32px]' : size === 'sm' ? 'text-[26px]' : 'text-[29px]')}>
        {value}
        {unit ? (
          <em className="ml-0.5 font-sans text-[11px] font-medium not-italic text-muted">{unit}</em>
        ) : null}
      </b>
      {detail ? <small className="mt-[4px] block text-[10px] text-faint">{detail}</small> : null}
    </div>
  )
}
