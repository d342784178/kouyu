/**
 * 回合点（原型 `.turn-dots`）：一排 16×3 的短条，走到第几轮就点亮第几条，
 * 右侧补一个「1 / 4」读数。
 *
 * 为什么不是进度条：对话的轮次是「离散的几步」，不是连续百分比——
 * 进度条会让人以为还剩 3/4 的路要走，而回合点是「第 1 句、第 2 句」的记账。
 *
 * 边界：只画，不持状态。第几轮、一共几轮由使用方算好传进来（轮次真源在
 * conversation-store / coverage 账本，组件不认识它们）。
 */
export default function TurnDots({
  current,
  total,
  /** `cumulative` = 点亮到当前（1..current）；`current` = 只点亮当前这一段 */
  mode = 'cumulative',
  className = '',
}: {
  /** 当前进行到第几轮，从 1 开始；超过 total 时按 total 显示 */
  current: number
  /** 总轮次 */
  total: number
  mode?: 'cumulative' | 'current'
  className?: string
}) {
  const safeTotal = Math.max(1, Math.min(total, 12))
  const safeCurrent = Math.max(1, Math.min(current, safeTotal))
  return (
    <div className={'flex items-center justify-center gap-[5px] ' + className}>
      {Array.from({ length: safeTotal }, (_, i) => (
        <i
          key={i}
          aria-hidden
          className={
            'block h-[3px] w-4 rounded-[2px] ' +
            ((mode === 'cumulative' ? i < safeCurrent : i === safeCurrent - 1)
              ? 'bg-[var(--ember)]'
              : 'bg-[var(--line-strong)]')
          }
        />
      ))}
      <span className="ml-[5px] text-[10.5px] tabular-nums text-[var(--faint)]">
        {safeCurrent} / {safeTotal}
      </span>
    </div>
  )
}
