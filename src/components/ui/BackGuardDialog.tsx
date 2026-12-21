'use client'

import { AnimatePresence, motion } from 'framer-motion'

/**
 * 学习阶段的后退确认框（纯呈现件）。
 *
 * 只回答一件事：浏览器后退会离开当前阶段，而二级导航已不在第一页——要不要真的走。
 * 是否拦截、何时拦截由 `useBackGuard` 决定，这里不持业务状态、不发请求。
 */
export interface BackGuardDialogProps {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
  title?: string
  description?: string
  cancelLabel?: string
  confirmLabel?: string
}

export default function BackGuardDialog({
  open,
  onCancel,
  onConfirm,
  title = '返回上一阶段？',
  description = '当前进度不会保留，确定返回吗？',
  cancelLabel = '继续学习',
  confirmLabel = '返回',
}: BackGuardDialogProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={onCancel}
          data-back-guard-overlay
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-[340px] rounded-[20px] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            data-back-guard-dialog
          >
            <h2 className="text-[17px] font-bold leading-snug text-[#16233A]">{title}</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[#5A6474]">{description}</p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                data-back-guard-cancel
                className="h-12 flex-1 rounded-[15px] bg-[#F4F6FA] text-[15px] font-semibold text-[#34425A] transition-colors hover:bg-[#EDF0F6]"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                data-back-guard-confirm
                className="h-12 flex-1 rounded-[15px] text-[15px] font-semibold text-white transition-opacity hover:opacity-95"
                style={{ background: 'linear-gradient(135deg, #4F7CF0, #6366F1)', boxShadow: '0 8px 18px rgba(79,124,240,.22)' }}
              >
                {confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
