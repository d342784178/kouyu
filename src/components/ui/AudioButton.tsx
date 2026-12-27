'use client'

import type { ReactNode } from 'react'
import type { AudioButtonState } from '@/hooks/useAudioPlayback'
import Icon, { type IconName } from './Icon'

/**
 * 音频按钮：播放层唯一允许的按钮形态。
 *
 * 第一性原理：按钮要回答的问题是「现在该不该再点一下」。这依赖四种事实——
 * 没播、正在加载、正在出声、上次失败。把它们画成四种可见状态，用户才不需要
 * 靠「点一下试试」来推断系统状态。图标、动画、尺寸都在这里收敛，页面只说
 * 「这个来源此刻是谁」。
 */
export interface AudioButtonProps {
  state: AudioButtonState
  onClick: () => void
  /** 无障碍标签：视觉上只有图标时，这是唯一的说明。 */
  label: string
  size?: 'sm' | 'md' | 'lg'
  /**
   * icon：纯图标圆钮，用于句子行内；
   * chip：带文字的胶囊，用于词表/句型等需要「朗读」字样的位置。
   */
  variant?: 'icon' | 'chip'
  /** chip 模式下的文字。 */
  children?: ReactNode
  className?: string
  disabled?: boolean
}

const ICON_SIZE = { sm: 12, md: 14, lg: 24 } as const
const BOX_SIZE = {
  sm: 'w-7 h-7',
  md: 'w-9 h-9',
  lg: 'w-16 h-16 shadow-float',
} as const

const TONE: Record<AudioButtonState, string> = {
  idle: 'border border-[var(--line-strong)] bg-[var(--card)] text-[var(--ember)] hover:bg-[var(--chip)]',
  loading: 'border border-[var(--line-strong)] bg-[var(--card)] text-[var(--ember)]',
  playing: 'border border-transparent bg-[var(--ember)] text-white shadow-paper',
  error: 'border border-red-200 bg-red-50 text-red-500',
}

function PlayIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13a1 1 0 0 0 1.53.85l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5Z" />
    </svg>
  )
}

function PauseIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  )
}

/**
 * 播放中的均衡器动画。
 *
 * 用三根柱子的高低变化表达「声音正在出来」，而不是再放一个暂停图标：
 * 图标只能说明「可以停」，动画同时说明了「它确实在响」——用户排障时最需要后者。
 * 纯 CSS 动画，零 JS 逐帧开销，也天然遵守 prefers-reduced-motion（在样式里降到静态）。
 */
function Equalizer({ bars = 3 }: { bars?: number }) {
  return (
    <span className="flex items-end gap-[2px] h-3.5" aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className="audio-eq-bar w-[3px] rounded-full bg-current"
          style={{ height: '100%', animationDelay: `${i * 0.16}s` }}
        />
      ))}
    </span>
  )
}

function Spinner() {
  return (
    <span
      className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin"
      aria-hidden="true"
    />
  )
}

/**
 * 播放四态的字形（唯一实现）：loading 转圈 / playing 均衡器 / idle 喇叭或播放三角。
 * 页面各有各的按钮外壳（圆钮、胶囊、句内行），但「现在是什么状态」只该有一套画法。
 */
export function AudioStateGlyph({
  state,
  iconSize = 14,
  bars = 3,
  icon = 'play',
  playingIcon = 'equalizer',
}: {
  state: AudioButtonState
  iconSize?: number
  bars?: number
  icon?: IconName
  playingIcon?: 'equalizer' | 'pause'
}) {
  if (state === 'loading') return <Spinner />
  if (state === 'playing') {
    return playingIcon === 'pause' ? <Icon name="pause" size={iconSize} strokeWidth={1.8} /> : <Equalizer bars={bars} />
  }
  return icon === 'play' ? <PlayIcon size={iconSize} /> : <Icon name={icon} size={iconSize} strokeWidth={1.8} />
}

export function AudioButton({
  state,
  onClick,
  label,
  size = 'md',
  variant = 'icon',
  children,
  className = '',
  disabled = false,
}: AudioButtonProps) {
  const icon = ICON_SIZE[size]
  const glyph = <AudioStateGlyph state={state} iconSize={icon} />

  if (variant === 'chip') {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-busy={state === 'loading'}
        data-state={state}
        className={`inline-flex items-center gap-1.5 h-7 pl-2 pr-2.5 rounded-full text-xs font-medium transition-colors disabled:opacity-50 ${TONE[state]} ${className}`}
      >
        <span className="flex items-center justify-center w-3.5 h-3.5">{glyph}</span>
        {children}
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-busy={state === 'loading'}
      data-state={state}
      className={`flex items-center justify-center rounded-full transition-colors disabled:opacity-50 ${BOX_SIZE[size]} ${TONE[state]} ${className}`}
    >
      {glyph}
    </button>
  )
}
