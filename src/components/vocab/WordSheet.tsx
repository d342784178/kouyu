'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

export interface WordSheetProps {
  open: boolean
  onClose: () => void
  children: ReactNode
}

/**
 * 底部抽屉壳（L2 内部件）。
 *
 * 与 UtteranceAnalysisSheet 同构：遮罩 + 底部面板 + 抓手条，理由是同一个动作
 * （从底部拉起一块内容看详情）在整个 App 里应当长得一样，用户不需要重新学。
 *
 * 内部件，不对外导出——对外的唯一入口是 ClickableText。否则「点词看词卡」
 * 会有两套入口，下划线、禁用态、预取时机各写一遍，表现是「对话页能点、场景学习点不了」。
 */
export function WordSheet({ open, onClose, children }: WordSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    // 锁 body 滚动：抽屉打开时背后的页面不能跟着滑
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70]">
          <motion.div
            className="absolute inset-0"
            style={{ backgroundColor: 'rgba(17,24,39,.38)', backdropFilter: 'blur(1.5px)' }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            className="absolute inset-x-0 bottom-0 bg-[var(--card)] outline-none"
            style={{
              borderRadius: '24px 24px 0 0',
              maxHeight: '78vh',
              paddingBottom: 'calc(20px + env(safe-area-inset-bottom))',
              boxShadow: '0 -8px 32px rgba(17,24,39,.12)',
            }}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
          >
            <div className="flex justify-center pt-2 pb-1">
              <div className="w-[38px] h-[4px] rounded-full bg-[var(--line-strong)]" />
            </div>
            <div className="overflow-y-auto" style={{ maxHeight: 'calc(78vh - 40px)' }}>
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

export default WordSheet
