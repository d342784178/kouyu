'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { motion } from 'framer-motion'

interface LoadingProps {
  message?: string
  subMessage?: string
  size?: 'sm' | 'md' | 'lg'
  variant?: 'primary' | 'purple' | 'green' | 'orange'
  fullScreen?: boolean
  className?: string
}

const sizeMap = {
  sm: { container: 'w-12 h-12', inner: 'inset-1.5', icon: 'w-5 h-5' },
  md: { container: 'w-20 h-20', inner: 'inset-2', icon: 'w-6 h-6' },
  lg: { container: 'w-24 h-24', inner: 'inset-2.5', icon: 'w-8 h-8' }
}

const colorMap = {
  primary: {
    outer: 'border-ember-ink/20 border-t-[var(--ember-ink)]',
    inner: 'border-ember-ink/10 border-b-[var(--ember-ink)]',
    center: 'text-[var(--ember-ink)]',
    dot: 'bg-[var(--ember-ink)]'
  },
  purple: {
    outer: 'border-ink/20 border-t-[var(--ink)]',
    inner: 'border-ink/10 border-b-[var(--ink)]',
    center: 'text-[var(--ink)]',
    dot: 'bg-[var(--ink)]'
  },
  green: {
    outer: 'border-ok/20 border-t-[var(--ok)]',
    inner: 'border-ok/10 border-b-[var(--ok)]',
    center: 'text-[var(--ok)]',
    dot: 'bg-[var(--ok)]'
  },
  orange: {
    outer: 'border-ember/20 border-t-[var(--ember)]',
    inner: 'border-ember/10 border-b-[var(--ember)]',
    center: 'text-[var(--ember)]',
    dot: 'bg-[var(--ember)]'
  }
}

export default function Loading({
  message: messageProp,
  subMessage,
  size = 'md',
  variant = 'primary',
  fullScreen = false,
  className = ''
}: LoadingProps) { const __t = useAutoT();
  const message = messageProp ?? __t("a_514c33af5cf4")
  const sizes = sizeMap[size]
  const colors = colorMap[variant]

  const content = (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className={`flex flex-col items-center justify-center px-4 ${className}`}
    >
      <div className="relative">
        {/* 外层旋转圆环 */}
        <motion.div
          className={`${sizes.container} rounded-full border-4 ${colors.outer}`}
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
        />
        {/* 内层反向旋转圆环 */}
        <motion.div
          className={`absolute ${sizes.inner} rounded-full border-4 ${colors.inner}`}
          animate={{ rotate: -360 }}
          transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
        />
        {/* 中心图标 */}
        <div className="absolute inset-0 flex items-center justify-center">
          <svg
            className={`${sizes.icon} ${colors.center}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
            />
          </svg>
        </div>
      </div>

      {message && (
        <motion.h3
          className="mt-6 text-lg font-semibold text-[var(--ink)]"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.3 }}
        >
          {message}
        </motion.h3>
      )}

      {subMessage && (
        <motion.p
          className="mt-2 text-sm text-[var(--muted)] text-center max-w-xs"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 0.3 }}
        >
          {subMessage}
        </motion.p>
      )}

      {/* 进度点动画 */}
      <motion.div
        className="flex gap-2 mt-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.4, duration: 0.3 }}
      >
        {[0, 1, 2].map((i) => (
          <motion.div
            key={i}
            className={`w-2 h-2 rounded-full ${colors.dot}`}
            animate={{
              scale: [1, 1.5, 1],
              opacity: [0.5, 1, 0.5]
            }}
            transition={{
              duration: 1.5,
              repeat: Infinity,
              delay: i * 0.2,
              ease: 'easeInOut'
            }}
          />
        ))}
      </motion.div>
    </motion.div>
  )

  if (fullScreen) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] flex items-center justify-center">
        {content}
      </div>
    )
  }

  return content
}

// 简单版本 - 仅旋转圆环
export function LoadingSpinner({
  size = 'md',
  variant = 'primary',
  className = ''
}: {
  size?: 'sm' | 'md' | 'lg'
  variant?: 'primary' | 'purple' | 'green' | 'orange'
  className?: string
}) {
  const sizeClasses = {
    sm: 'w-5 h-5 border-2',
    md: 'w-8 h-8 border-3',
    lg: 'w-12 h-12 border-4'
  }

  const colorClasses = {
    primary: 'border-ember-ink/20 border-t-[var(--ember-ink)]',
    purple: 'border-ink/20 border-t-[var(--ink)]',
    green: 'border-ok/20 border-t-[var(--ok)]',
    orange: 'border-ember/20 border-t-[var(--ember)]'
  }

  return (
    <div
      className={`${sizeClasses[size]} ${colorClasses[variant]} rounded-full animate-spin ${className}`}
    />
  )
}

// 行内加载 - 用于按钮等场景
export function InlineLoading({
  message: messageProp,
  size = 'sm'
}: {
  message?: string
  size?: 'sm' | 'md'
}) { const __t = useAutoT();
  const message = messageProp ?? __t("a_514c33af5cf4")
  return (
    <div className="flex items-center gap-2">
      <LoadingSpinner size={size} />
      <span className="text-sm text-[var(--muted)]">{message}</span>
    </div>
  )
}
