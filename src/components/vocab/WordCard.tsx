'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { Volume2, Plus, Check, Sparkles, RefreshCw, X } from 'lucide-react'
import type { WordCardView, LocalizedWordEntry } from '@/lib/vocab/types'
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
}) { const __t = useAutoT();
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
              aria-label={__t("a_b9a3f8ee3da2")}
            >
              <Volume2 size={13} /> {__t("a_c7acd3b00e99")}</button>
          )}
          {onPlay && (
            <button
              type="button"
              onClick={() => onPlay('us')}
              className="inline-flex items-center gap-1 px-1.5 py-[2px] rounded text-[11px] text-[var(--ember)] active:bg-[var(--chip)]"
              aria-label={__t("a_fe6322400f7b")}
            >
              <Volume2 size={13} /> {__t("a_88583a5ba07c")}</button>
          )}
        </div>
      </div>
      <button type="button" onClick={onClose} className="p-1 -mr-1 text-[var(--faint)]" aria-label={__t("a_6c14bd7f6f9e")}>
        <X size={18} />
      </button>
    </div>
  )
}

function PrimaryAction({ inBook, onToggle }: { inBook: boolean; onToggle: () => void }) { const __t = useAutoT();
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`mt-5 w-full h-11 rounded-xl text-[15px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
        inBook ? 'bg-[var(--ok-tint)] text-[var(--ok)]' : 'bg-gradient-to-r from-[var(--ember)] to-[var(--ember-ink)] text-white'
      }`}
    >
      {inBook ? <Check size={17} /> : <Plus size={17} />}
      {inBook ? __t("a_c1bf8f8cf5af") : __t("a_928881e5679f")}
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
}: WordCardProps) { const __t = useAutoT();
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
        <div className="px-5 mt-4 text-[14px] text-[var(--muted)]">{__t("a_44dd25325609")}</div>
        <div className="px-5">
          <button
            type="button"
            onClick={onExplain}
            className="mt-4 w-full h-11 rounded-xl bg-[var(--chip)] text-[var(--ember)] text-[15px] font-medium flex items-center justify-center gap-1.5"
          >
            <Sparkles size={16} /> {__t("a_0c229062e451")}</button>
        </div>
      </div>
    )
  }

  if (view.status === 'error') {
    return (
      <div className="pb-4">
        <Header word={view.word} onClose={onClose} />
        <div className="px-5 mt-4 text-[14px] text-[var(--muted)]">{__t("a_40dadbe46a32")}</div>
        <div className="px-5">
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 w-full h-11 rounded-xl bg-[var(--chip)] text-[var(--ink)] text-[15px] font-medium flex items-center justify-center gap-1.5"
          >
            <RefreshCw size={15} /> {__t("a_e2d53a6d3a6a")}</button>
        </div>
      </div>
    )
  }

  const { entry } = view
  const senses = splitSenses(entry.meaning)
  const examples = entry.examples.slice(0, 2)
  const tags: string[] = []
  if (entry.isIelts) tags.push(__t("a_c0027fde6833"))
  if (entry.type === 'phrase') tags.push(__t("a_86f3b1003acd"))
  if (entry.collins) tags.push(__t("a_9e430a25a552", '★'.repeat(Math.min(entry.collins, 5))))
  if (entry.bnc > 0) tags.push(`BNC ${entry.bnc}`)

  return (
    <div className="pb-4">
      <Header word={entry.word} phonetic={entry.phonetic} onPlay={(a) => onPlay(entry.word, a)} onClose={onClose} />

      {fallbackFrom && (
        <div className="px-5 mt-2 text-[12px] text-[var(--faint)]">
          {__t("a_89ed63d60af2")}<span className="font-mono text-[var(--muted)]">{fallbackFrom}</span> {__t("a_88123c202504")}</div>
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
          <summary className="text-[13px] text-[var(--faint)] cursor-pointer select-none">{__t("a_3b995a7ce30e")}</summary>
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
                  aria-label={__t("a_5bb13bc61b79")}
                >
                  <Volume2 size={14} />
                </button>
              </div>
              {ex.translation && <div className="mt-1 text-[13px] text-[var(--muted)]">{ex.translation}</div>}
            </div>
          ))}
        </div>
      )}

      {(sourceSceneName || sourceSentence) && (
        <div className="px-5 mt-4 text-[12px] text-[var(--faint)] leading-[1.6]">
          {sourceSceneName ? __t("a_d4ce9662ceb0", sourceSceneName) : __t("a_6485b49906bf")}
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
