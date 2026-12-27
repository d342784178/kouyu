'use client'

import type { MouseEvent, ReactNode } from 'react'

/**
 * 底部上抽屉的壳（原型各屏的筛选/分析/跟读抽屉）。
 *
 * 第一性原理：四个抽屉的内容与进出动画各异，但「遮罩点外面关、面板点内部不穿透、
 * 底部圆角纸面、限宽 430」是同一条空间契约。把这四个不变量抽成常量与两个薄壳，
 * 用 framer-motion 的页面仍可保留自己的弹簧动画，不再各抄一份圆角/遮罩/宽度。
 */
/** 抽屉遮罩色唯一真源：普通透明黑，不用品牌橙褐色（那会把整个背景染橙） */
export const BOTTOM_SHEET_SCRIM_CLASS = 'bg-black/40'

export const BOTTOM_SHEET_OVERLAY_CLASS =
  'fixed inset-0 z-50 flex items-end ' + BOTTOM_SHEET_SCRIM_CLASS

export const BOTTOM_SHEET_PANEL_BASE_CLASS =
  'mx-auto w-full max-w-[430px] rounded-t-[24px] shadow-float'

export const BOTTOM_SHEET_PANEL_CLASS = BOTTOM_SHEET_PANEL_BASE_CLASS + ' bg-[var(--card)]'

export function BottomSheetOverlay({
  onClose,
  className = '',
  children,
}: {
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  return (
    <div className={BOTTOM_SHEET_OVERLAY_CLASS + (className ? ' ' + className : '')} onClick={onClose}>
      {children}
    </div>
  )
}

export function BottomSheetPanel({
  className = '',
  children,
  onClick,
}: {
  className?: string
  children: ReactNode
  onClick?: (e: MouseEvent<HTMLDivElement>) => void
}) {
  return (
    <div
      className={BOTTOM_SHEET_PANEL_CLASS + (className ? ' ' + className : '')}
      onClick={onClick ?? ((e) => e.stopPropagation())}
    >
      {children}
    </div>
  )
}

export default function BottomSheet({
  onClose,
  overlayClassName = '',
  panelClassName = '',
  children,
}: {
  onClose: () => void
  overlayClassName?: string
  panelClassName?: string
  children: ReactNode
}) {
  return (
    <BottomSheetOverlay onClose={onClose} className={overlayClassName}>
      <BottomSheetPanel className={panelClassName}>{children}</BottomSheetPanel>
    </BottomSheetOverlay>
  )
}
