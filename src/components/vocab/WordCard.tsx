'use client'

import { Volume2, Plus, Check, Sparkles, RefreshCw, X } from 'lucide-react'
import type { WordCardView, WordEntry } from '@/lib/vocab/types'
import { splitSenses } from '@/lib/vocab/senses'

// WordCardView 已下沉到 lib/vocab/types（L0）：L1 的 useVocabHost 要推导它，
// 而 L1 不得依赖 L2。这里只做 re-export，保持既有 import 路径可用。
export type { WordCardView }

export interface WordCardProps {
  view: WordCardView
  inBook: boolean
  /** 该词的来源句子（收藏时一并存下） */
  sourceSentence?: string
  sourceSceneName?: string
  /** 主键查不到、按回退键命中时，命中的那个键（提示「按 well 回退」） */
  fallbackFrom?: string
  onPlay: (word: string, accent: 'uk' | 'us') => void
  onPlayExample: (sentence: string) => void
  onToggleBook: () => void
  onExplain: () => void
  onRetry: () => void
  onClose: () => void
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center px-2 py-[2px] rounded-md text-[11px] leading-[18px] bg-[var(--chip)] text-[var(--muted)]">
      {children}
    </span>
  )
}

function Skeleton() {
  return (
    <div className="px-5 pt-1">
      <div className="h-6 w-32 rounded bg-[var(--chip)] animate-pulse" />
      <div className="mt-2 h-3 w-24 rounded bg-[var(--chip)] animate-pulse" />
      <div className="mt-5 space-y-2">
        <div className="h-4 w-full rounded bg-[var(--chip)] animate-pulse" />
        <div className="h-4 w-4/5 rounded bg-[var(--chip)] animate-pulse" />
        <div className="h-4 w-2/3 rounded bg-[var(--chip)] animate-pulse" />
      </div>
    </div>
  )
}

/**
 * 词头。onPlay 可选：loading / error 态还不知道词形是否可信，
 * 传一个空实现会让「播放英式发音」成为带 aria-label 却无行为的假控件。
 */
function Header({
  word,
  phonetic,
  onPlay,
  onClose,
}: {
  word: string
  phonetic?: string | null
  onPlay?: (accent: 'uk' | 'us') => void
  onClose: () => void
}) {
  return (
    <div className="px-5 pt-1 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[24px] font-bold leading-tight text-[var(--ink)] break-words">{word}</div>
        <div className="mt-1 flex items-center gap-2">
          {phonetic && <span className="text-[12px] text-[var(--faint)] font-mono">/{phonetic}/</span>}
          {onPlay && (
            <button
              type="button"
              onClick={() => onPlay('uk')}
              className="inline-flex items-center gap-1 px-1.5 py-[2px] rounded text-[11px] text-[var(--ember)] active:bg-[var(--chip)]"
              aria-label="播放英式发音"
            >
              <Volume2 size={13} /> 英
            </button>
          )}
          {onPlay && (
            <button
              type="button"
              onClick={() => onPlay('us')}
              className="inline-flex items-center gap-1 px-1.5 py-[2px] rounded text-[11px] text-[var(--ember)] active:bg-[var(--chip)]"
              aria-label="播放美式发音"
            >
              <Volume2 size={13} /> 美
            </button>
          )}
        </div>
      </div>
      <button type="button" onClick={onClose} className="p-1 -mr-1 text-[var(--faint)]" aria-label="关闭">
        <X size={18} />
      </button>
    </div>
  )
}

function PrimaryAction({ inBook, onToggle }: { inBook: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`mt-5 w-full h-11 rounded-xl text-[15px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
        inBook ? 'bg-[var(--ok-tint)] text-[var(--ok)]' : 'bg-gradient-to-r from-[var(--ember)] to-[var(--ember-ink)] text-white'
      }`}
    >
      {inBook ? <Check size={17} /> : <Plus size={17} />}
      {inBook ? '已在复习册' : '加入复习册'}
    </button>
  )
}

export function WordCard({
  view,
  inBook,
  sourceSentence,
  sourceSceneName,
  fallbackFrom,
  onPlay,
  onPlayExample,
  onToggleBook,
  onExplain,
  onRetry,
  onClose,
}: WordCardProps) {
  if (view.status === 'loading') {
    return (
      <div className="pb-4">
        <Header word={view.word} onClose={onClose} />
        <Skeleton />
      </div>
    )
  }

  if (view.status === 'notfound') {
    return (
      <div className="pb-4">
        <Header word={view.word} onPlay={(a) => onPlay(view.word, a)} onClose={onClose} />
        <div className="px-5 mt-4 text-[14px] text-[var(--muted)]">这个词不在词库中。</div>
        <div className="px-5">
          <button
            type="button"
            onClick={onExplain}
            className="mt-4 w-full h-11 rounded-xl bg-[var(--chip)] text-[var(--ember)] text-[15px] font-medium flex items-center justify-center gap-1.5"
          >
            <Sparkles size={16} /> 让 AI 解释一下
          </button>
        </div>
      </div>
    )
  }

  if (view.status === 'error') {
    return (
      <div className="pb-4">
        <Header word={view.word} onClose={onClose} />
        <div className="px-5 mt-4 text-[14px] text-[var(--muted)]">查询失败，请检查网络。</div>
        <div className="px-5">
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 w-full h-11 rounded-xl bg-[var(--chip)] text-[var(--ink)] text-[15px] font-medium flex items-center justify-center gap-1.5"
          >
            <RefreshCw size={15} /> 重试
          </button>
        </div>
      </div>
    )
  }

  const { entry } = view
  const senses = splitSenses(entry.translation)
  const examples = entry.examples.slice(0, 2)
  const tags: string[] = []
  if (entry.isIelts) tags.push('雅思')
  if (entry.type === 'phrase') tags.push('短语')
  if (entry.collins) tags.push(`柯林斯 ${'★'.repeat(Math.min(entry.collins, 5))}`)
  if (entry.bnc > 0) tags.push(`BNC ${entry.bnc}`)

  return (
    <div className="pb-4">
      <Header word={entry.word} phonetic={entry.phonetic} onPlay={(a) => onPlay(entry.word, a)} onClose={onClose} />

      {fallbackFrom && (
        <div className="px-5 mt-2 text-[12px] text-[var(--faint)]">
          该词整体未收录，按 <span className="font-mono text-[var(--muted)]">{fallbackFrom}</span> 的释义显示
        </div>
      )}

      {tags.length > 0 && (
        <div className="px-5 mt-2 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <Tag key={t}>{t}</Tag>
          ))}
        </div>
      )}

      {senses.length > 0 && (
        <div className="px-5 mt-4 space-y-1">
          {senses.slice(0, 4).map((sense, i) => (
            <div key={i} className="text-[15px] leading-[1.6] text-[var(--ink)]">
              {senses.length > 1 ? `${i + 1}. ${sense}` : sense}
            </div>
          ))}
        </div>
      )}

      {/* 英文释义默认折叠：功能词的英文释义极长（of 有十余条），默认展开会淹没中文 */}
      {entry.definition && (
        <details className="px-5 mt-3">
          <summary className="text-[13px] text-[var(--faint)] cursor-pointer select-none">英文释义</summary>
          <div className="mt-1.5 text-[13px] leading-[1.6] text-[var(--muted)] whitespace-pre-wrap">{entry.definition}</div>
        </details>
      )}

      {examples.length > 0 && (
        <div className="px-5 mt-4 space-y-2">
          {examples.map((ex, i) => (
            <div key={i} className="rounded-xl bg-[var(--chip)] px-3 py-2.5">
              <div className="flex items-start gap-2">
                <div className="flex-1 text-[14px] leading-[1.5] text-[var(--ink)]">{ex.en}</div>
                <button
                  type="button"
                  onClick={() => onPlayExample(ex.en)}
                  className="shrink-0 p-1 text-[var(--ember)]"
                  aria-label="播放例句"
                >
                  <Volume2 size={14} />
                </button>
              </div>
              {ex.zh && <div className="mt-1 text-[13px] text-[var(--muted)]">{ex.zh}</div>}
            </div>
          ))}
        </div>
      )}

      {(sourceSceneName || sourceSentence) && (
        <div className="px-5 mt-4 text-[12px] text-[var(--faint)] leading-[1.6]">
          {sourceSceneName ? `来自本场景：${sourceSceneName}` : '来自本场景'}
          {sourceSentence ? ` · 「${sourceSentence}」` : ''}
        </div>
      )}

      <div className="px-5">
        <PrimaryAction inBook={inBook} onToggle={onToggleBook} />
      </div>
    </div>
  )
}

export default WordCard
