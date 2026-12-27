import type { ReactNode } from 'react'

/**
 * 索引页大标题（首页 / 场景学习 / 短语库 / 复习册 / 我的）。
 *
 * 中文标题用衬线、字号拉到 31px，是 Dawn 与「通用后台」最大的分水岭：
 * 层级靠字号，而不是靠加粗和彩色底。
 */

export interface PageHeadProps {
  title: string
  /**
   * 标题字号档位。索引页（场景学习 / 短语库 / 复习册 / 我的）用 .h-index 31px；
   * 首页那一行是「日期」，原型给它单独一档 29px（.h-date）——两者差 2px，
   * 混用会让首页标题比其它索引页更抢，手工对齐过一次就别再靠记忆。
   */
  titleSize?: 'index' | 'date'
  /** 标题上方的一行小字（问候语 / 眉标） */
  kicker?: ReactNode
  sub?: string
  /** 右上角动作位（头像、筛选圆钮） */
  trailing?: ReactNode
  className?: string
}

export default function PageHead({
  title,
  titleSize = 'index',
  kicker,
  sub,
  trailing,
  className,
}: PageHeadProps) {
  return (
    <header className={['relative px-5 pt-3.5', className].filter(Boolean).join(' ')}>
      {kicker ? <p className="text-[12px] leading-4 text-muted">{kicker}</p> : null}
      <h1
        className={[titleSize === 'date' ? 'h-date' : 'h-index', kicker ? 'mt-[3px]' : '']
          .filter(Boolean)
          .join(' ')}
      >
        {title}
      </h1>
      {sub ? <p className="mt-1.5 text-[12px] leading-[1.5] text-muted">{sub}</p> : null}
      {trailing ? <div className="absolute right-5 top-5">{trailing}</div> : null}
    </header>
  )
}
