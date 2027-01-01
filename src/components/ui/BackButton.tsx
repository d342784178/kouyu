'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import CircleButton from './CircleButton'
import Icon from './Icon'

/**
 * 页面返回按钮：左上角纸面圆钮。
 *
 * 第一性原理：它不含任何业务语义——只接收一个 onClick，去哪由页面决定。
 * 之前 4 个页面各写一份同样的 svg + class 字符串，代价已经出现了：
 * TopicDetailClient 那一份悄悄少了 shadow / border，从代码上看
 * 分不清是漏写还是故意的变体。视觉只在这里定义一次，页面只声明行为。
 */

export interface BackButtonProps {
  onClick: () => void
  /** 无障碍标签，默认「返回」 */
  label?: string
  /**
   * 尺寸，两档且都来自原型：
   * - `md`（44，原型 `.circle`）：场景列表 / 主题详情 / 大纲 / 短语库 / 复习册 / 我的，页头圆钮
   * - `sm`（34，原型 `.rail-crumb .circle.sm`）：学习流程内的面包屑行（示范/精学/练习/AI 对话）
   * 默认取 `md`——页头是常见情形；流程内几屏显式传 `sm`，不许在页面里用 className 改尺寸。
   */
  size?: 'md' | 'sm'
  /** 仅在确实需要变体时追加（例如深色底上的反色按钮）；不要为了「差不多」而覆盖 */
  className?: string
}

export default function BackButton({ onClick, label: labelProp, size = 'md', className }: BackButtonProps) { const __t = useAutoT();
  const label = labelProp ?? __t("a_11d024154013")
  return (
    <CircleButton ariaLabel={label} onClick={onClick} size={size} className={className}>
      {/* 原型：.circle .ic 20px（md），.rail-crumb .circle.sm .ic 15px（sm），均 1.55 / --ink */}
      <Icon name="chevron-left" size={size === 'sm' ? 15 : 20} />
    </CircleButton>
  )
}
