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
  title: string
  description: string
  cancelLabel: string
  confirmLabel: string
}

export default function BackGuardDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  cancelLabel,
  confirmLabel,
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
            className="w-full max-w-[340px] rounded-[20px] bg-[var(--card)] p-5 shadow-float"
            onClick={(e) => e.stopPropagation()}
            data-back-guard-dialog
          >
            <h2 className="text-[17px] font-bold leading-snug text-[var(--ink)]">{title}</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--muted)]">{description}</p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                data-back-guard-cancel
                className="h-12 flex-1 rounded-[15px] bg-[var(--chip)] text-[15px] font-semibold text-[var(--text-body)] transition-colors hover:bg-[var(--hairline)]"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                onClick={onConfirm}
                data-back-guard-confirm
                className="h-12 flex-1 rounded-[15px] text-[15px] font-semibold text-white transition-opacity hover:opacity-95"
                style={{ background: 'linear-gradient(135deg, var(--ember), var(--ember-ink))', boxShadow: '0 8px 18px rgba(180,85,42,.22)' }}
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
