'use client'

export interface Crumb {
  label: string
  onClick?: () => void
}

/** 统一层级导航：非当前级灰色、当前级深色加粗，可点击级带 hover */
export default function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <div className="flex items-center text-sm text-gray-500 min-w-0">
      {items.map((item, i) => {
        const isLast = i === items.length - 1
        const clickable = !!item.onClick && !isLast
        return (
          <span key={i} className="flex items-center min-w-0">
            {i > 0 && <span className="mx-1.5 text-gray-300 shrink-0">/</span>}
            {clickable ? (
              <button type="button" onClick={item.onClick} className="truncate hover:text-[var(--ember)] transition-colors">{item.label}</button>
            ) : (
              <span className={`truncate ${isLast ? 'font-semibold text-gray-800' : ''}`}>{item.label}</span>
            )}
          </span>
        )
      })}
    </div>
  )
}