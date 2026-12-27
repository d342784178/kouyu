'use client'

import type { MouseEvent } from 'react'
import { AudioStateGlyph } from './AudioButton'

/**
 * 短语/例句行的 30–32px 纸面发音圆钮（原型 `.phrase-row .audio` / `.audio-row .audio`）。
 *
 * 与 `AudioButton` 同属 L2 展示件，但视觉语义不同：练习页的 AudioButton 用余烬橙
 * 强调「正在发声」，而词表/短语行是安静的列表，原型只用发丝线圆钮 + 喇叭/暂停图标。
 * 四态字形复用 AudioStateGlyph，按钮外壳只在这里定义一次。
 */
export interface PhraseAudioButtonProps {
  playing?: boolean
  loading?: boolean
  disabled?: boolean
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
  label: string
  size?: 'sm' | 'md'
  bordered?: boolean
  tone?: 'muted' | 'body'
  id?: string
  phraseId?: string
  className?: string
}

export default function PhraseAudioButton({
  playing = false,
  loading = false,
  disabled = false,
  onClick,
  label,
  size = 'sm',
  bordered = true,
  tone = 'muted',
  id,
  phraseId,
  className = '',
}: PhraseAudioButtonProps) {
  const state = loading ? 'loading' : playing ? 'playing' : 'idle'
  const idleColor = tone === 'muted' ? 'text-[var(--muted)]' : 'text-[var(--text-body)] hover:bg-[var(--chip)] hover:text-[var(--ink)]'
  return (
    <button
      id={id}
      type="button"
      aria-label={label}
      aria-pressed={playing}
      aria-busy={loading}
      disabled={disabled}
      data-phrase-id={phraseId}
      onClick={onClick}
      className={
        'grid shrink-0 place-items-center rounded-full transition-colors disabled:opacity-45 ' +
        (size === 'md' ? 'h-8 w-8 ' : 'h-[30px] w-[30px] ') +
        (bordered ? 'border border-[var(--hairline)] ' : '') +
        (playing ? 'bg-[var(--peach-tint)] text-[var(--ember-ink)]' : 'bg-[var(--card)] ' + idleColor) +
        (className ? ' ' + className : '')
      }
    >
      <AudioStateGlyph state={state} iconSize={13} bars={3} icon="speaker" playingIcon="pause" />
    </button>
  )
}
