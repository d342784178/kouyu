import type { CSSProperties, ReactNode } from 'react'

/**
 * 时间刻度：细刻度铺满 + 每段一根主刻度 + 余烬指针标「现在」。
 *
 * 为什么不用进度环：环只能表达百分比，而学习是「一段有章节的路」。
 * 刻度能同时回答三个问题——总共几段、走到第几段、现在在哪。
 * 首页章节头与场景大纲 hero 共用这一个组件，读数口径才不会
 * 一处分母写 6、另一处分母写 5。
 */

export interface TimeScaleProps {
  /** 总段数（本场景环节数） */
  total: number
  /** 已完成段数 */
  done: number
  /** 左读数（「本场景 0 / 6」这类，由页面给文案） */
  left: ReactNode
  /** 右读数（「还剩 6 节」） */
  right?: ReactNode
  /**
   * 读数档位。原型两处口径不同：首页 `.ruler-labels` 是 11.5px / `<b>` 12px；
   * 场景大纲的 `.hero-ruler` 压到 10px / `<b>` 10.5px。规则取自原型，不是随手缩放。
   */
  size?: 'md' | 'sm'
  /** 读数行压在刻度之下的排版（原型场景大纲 .hero-ruler） */
  labelsPosition?: 'above' | 'below'
  className?: string
}

export default function TimeScale({
  total,
  done,
  left,
  right,
  size = 'md',
  labelsPosition = 'above',
  className,
}: TimeScaleProps) {
  const safeTotal = Math.max(total, 1)
  const ratio = Math.min(Math.max(done / safeTotal, 0), 1)
  // 主刻度按段数均分；段数超过 12 时主刻度会挤成一团，退化成只有细刻度
  const majorStep = safeTotal <= 12 ? 100 / safeTotal : null
  // 细刻度必须是主刻度的整数分之一，否则两套 repeating-linear-gradient 会错拍：
  // 每段 8 等分，大刻度与小刻度在 0、majorStep、2*majorStep… 严格重合。
  const scaleVars = majorStep
    ? ({
        '--tl-major-step': `${majorStep}%`,
        '--tl-minor-step': `${majorStep / 8}%`,
      } as CSSProperties)
    : undefined

  return (
    <div
      className={(labelsPosition === 'below' ? 'flex flex-col ' : '') + (className ?? '')}
      style={scaleVars}
    >
      <div className={labelsPosition === 'below' ? 'order-2 mt-[6px] flex items-baseline justify-between gap-3' : 'flex items-baseline justify-between gap-3'}>
        <span
          className={
            size === 'sm'
              ? 'num text-[10px] text-[#6B6359] [&_b]:text-[10.5px] [&_b]:font-semibold [&_b]:text-ink'
              : 'num text-[11.5px] text-[var(--muted)] [&_b]:text-[12px] [&_b]:font-semibold [&_b]:text-ink'
          }
        >
          {left}
        </span>
        {right ? (
          <span className={size === 'sm' ? 'num text-[10px] text-[#6B6359]' : 'num text-[11.5px] text-[var(--muted)]'}>
            {right}
          </span>
        ) : null}
      </div>
      <div className={labelsPosition === 'below' ? 'order-1 tl-scale' : 'tl-scale'} aria-hidden>
        {majorStep ? <span className="tl-majors" /> : null}
        <span className="tl-mark" style={{ left: `${ratio * 100}%` }} />
      </div>
    </div>
  )
}
