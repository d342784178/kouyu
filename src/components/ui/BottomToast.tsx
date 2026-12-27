'use client'

import type { ReactNode } from 'react'

/**
 * 贴底提示：撤销窗口与一次性操作反馈共用同一套壳。
 *
 * 两种贴底位移对应全局空间契约（见 globals.css 的 --bottom-reserve）：
 * - `dock`：学习/对话页底部动作区上方 96px，单行墨色圆角条；
 * - `nav`：索引页底部导航上方，胶囊形，可带一个「撤销」动作。
 */
export interface BottomToastProps {
  message: string
  placement?: 'dock' | 'nav'
  /** 右侧动作（如「撤销」） */
  action?: ReactNode
  /** 点整条即收起（一次性提示） */
  onClick?: () => void
  testId?: string
}

export default function BottomToast({
  message,
  placement = 'dock',
  action,
  onClick,
  testId,
}: BottomToastProps) {
  const shell =
    placement === 'dock'
      ? 'bottom-24 z-40 mx-auto w-[calc(100%-2rem)] max-w-[398px] rounded-[14px] px-3 py-2.5 text-center text-[11.5px] leading-[1.5]'
      : 'bottom-above-nav z-[60] mx-auto flex w-full max-w-[430px] items-center justify-center px-5'
  const content = action ? (
    <div className="flex flex-1 items-center justify-between gap-3 rounded-full bg-[var(--ink)] px-4 py-2.5 shadow-paper">
      <span className="text-[12px] text-[var(--on-ink)]">{message}</span>
      {action}
    </div>
  ) : onClick ? (
    <button
      type="button"
      role="status"
      onClick={onClick}
      className="pointer-events-auto rounded-full bg-[var(--ink)] px-4 py-2.5 text-[12px] text-[var(--on-ink)] shadow-paper"
    >
      {message}
    </button>
  ) : (
    <div className="rounded-[14px] bg-[var(--ink)] px-3 py-2.5 text-[var(--on-ink)] shadow-float">{message}</div>
  )

  return (
    <div
      data-testid={testId}
      className={
        'fixed inset-x-0 ' + shell + (placement === 'nav' ? ' pointer-events-none' : '')
      }
    >
      {content}
    </div>
  )
}
