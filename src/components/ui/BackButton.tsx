'use client'

/**
 * 页面返回按钮：左上角圆形玻璃按钮。
 *
 * 第一性原理：它不含任何业务语义——只接收一个 onClick，去哪由页面决定。
 * 之前 4 个页面各写一份同样的 svg + class 字符串，代价已经出现了：
 * TopicDetailClient 那一份悄悄少了 shadow-sm / border / hover，从代码上看
 * 分不清是漏写还是故意的变体。视觉只在这里定义一次，页面只声明行为。
 */

export interface BackButtonProps {
  onClick: () => void
  /** 无障碍标签，默认「返回」 */
  label?: string
  /** 仅在确实需要变体时追加（例如深色底上的反色按钮）；不要为了「差不多」而覆盖 */
  className?: string
}

const BASE =
  'w-10 h-10 flex items-center justify-center rounded-full bg-white shadow-sm border border-gray-100 text-gray-600 hover:bg-gray-50 transition-colors'

export default function BackButton({ onClick, label = '返回', className }: BackButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={className ? BASE + ' ' + className : BASE}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m15 18-6-6 6-6" />
      </svg>
    </button>
  )
}
