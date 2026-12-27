import type { ReactNode } from 'react'
import Paper from './Paper'

/**
 * 空态 / 失败态：图标 + 结论 + 说明 + 可选动作。
 *
 * 收成一个组件是因为「加载失败」在 4 个页面里被写过 4 遍，文案与重试按钮的
 * 位置各不相同；失败态是用户唯一能自救的地方，值得统一。
 */

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  desc?: string
  action?: ReactNode
  className?: string
}

export default function EmptyState({ icon, title, desc, action, className }: EmptyStateProps) {
  return (
    <Paper
      pad="none"
      className={['px-6 py-10 text-center', className].filter(Boolean).join(' ')}
    >
      {icon ? (
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[16px] bg-chip text-muted">
          {icon}
        </div>
      ) : null}
      <p className="text-[14px] font-medium text-ink">{title}</p>
      {desc ? <p className="mt-1.5 text-[12px] text-muted">{desc}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </Paper>
  )
}
