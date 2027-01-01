'use client'

/**
 * 目标引导卡（L2 纯展示，只服务 AI 页）。
 * 不订阅 flow、不发请求、不看 phase/streaming；行为全部由 props 决定。
 * 视觉对齐原型：16px 圆角、var(--hairline) 描边、中性阴影、var(--ember-ink) 小字、无 chip/进度点。
 */
import { motion } from 'framer-motion'
import { useTranslations } from 'next-intl'
import type { GoalFocus } from '@/lib/chat/flow/goal-turn-data'

export interface GoalGuidanceCardProps {
  nextFocus: GoalFocus
  coveredCount: number
  total: number
}

export default function GoalGuidanceCard({
  nextFocus,
  coveredCount,
  total,
}: GoalGuidanceCardProps) {
  const t = useTranslations('learn.guidance')
  return (
    <motion.div
      key={nextFocus.id}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className="w-full rounded-[16px] border border-[var(--hairline)] bg-[var(--card)] px-4 pt-[15px] pb-4 shadow-paper"
      data-goal-guidance-card
    >
      <div className="flex items-center justify-between gap-[10px]">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold leading-none tracking-[0.02em] text-[var(--ember-ink)]">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14" />
            <path d="m13 6 6 6-6 6" />
          </svg>
          <span>{t('heading')}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-[11.5px] font-medium leading-none tabular-nums text-[var(--faint)]">
          {t('progress', { covered: coveredCount, total })}
        </span>
      </div>
      <p className="mt-2 text-[16px] font-semibold leading-[1.55] tracking-[-0.005em] text-[var(--ink)]">
        {nextFocus.hint}
      </p>
      <p className="mt-[7px] flex items-start gap-[5px] text-[12px] leading-[1.55] text-[var(--muted)]">
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--ember)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="mt-[3px] shrink-0"
          aria-hidden="true"
        >
          <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 8.7 8.7 0 0 1-3.8-.9L3 21l1.9-5.6a8.4 8.4 0 0 1-.9-3.9A8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z" />
          <path d="M8 11h.01M12 11h.01M16 11h.01" />
        </svg>
        <span>{t('footnote')}</span>
      </p>
    </motion.div>
  )
}
