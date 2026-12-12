'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, Volume2, Trash2, X } from 'lucide-react'
import { useVocab } from '@/components/vocab/vocab-context'
import { filterBookItems, type BookFilter } from '@/lib/vocab/book-filter'
import { playWord } from '@/lib/vocab/speech'
import { splitSenses } from '@/lib/vocab/senses'
import { useUndoNotice } from '@/hooks/useUndoNotice'
import type { VocabBookItem } from '@/lib/vocab/types'

const FILTERS: { key: BookFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'ielts', label: '雅思' },
  { key: 'recent', label: '最近加入' },
]

/**
 * 复习册列表页（L4）。
 *
 * 第一性原理：这一页不是「第二个收藏系统」，而是 VocabHost 里那份收藏状态的
 * 一个视图。所以它不调 useVocabBook，只从 useVocab() 取 items/stats/remove——
 * 否则页面里删掉的词，句子里还留着下划线，两个视图各说一套。
 *
 * 筛选与搜索走本地（见 lib/vocab/book-filter）：个人复习册几百条，
 * 本地筛没有网络往返，也不会出现「搜索框和列表不是同一批数据」的时序错觉。
 */
export default function VocabBookClient() {
  const { bookItems, bookStats, bookLoading, removeFromBook, addToBook, openWord, refreshBook } = useVocab()
  const [filter, setFilter] = useState<BookFilter>('all')
  const [query, setQuery] = useState('')
  const undo = useUndoNotice()

  // 整份列表只在这一页需要：进入时拉一次，离开不清理（下次进入命中已有状态）。
  // 把这个时机写在这里而不是 L1 的 mount effect，是因为只有这个页面知道
  // 「现在真的要看列表」——首页与详情页不该为它付翻页的代价。
  useEffect(() => {
    void refreshBook()
  }, [refreshBook])

  const visible = useMemo(() => filterBookItems(bookItems, { filter, q: query }), [bookItems, filter, query])

  const handleRemove = (item: VocabBookItem) => {
    void removeFromBook(item.sw)
    undo.show('已移出复习册', () => {
      // 撤销要能完整还原：WordEntry 的字段比列表项多，用列表项里已有的字段
      // 重新拼一个最小 entry 交给 add。词库里的完整词条下次查词时自然补齐。
      void addToBook(
        {
          id: item.sw,
          word: item.word,
          type: 'word',
          phonetic: item.phonetic,
          phoneticUs: null,
          translation: item.translation,
          definition: null,
          examples: [],
          frequency: 0,
          bnc: 0,
          tags: [],
          isIelts: item.isIelts,
          collins: null,
          oxford: false,
          exchange: null,
          source: 'ecdict',
        },
        {
          sceneId: item.sceneId ?? undefined,
          sceneName: item.sceneName ?? undefined,
          sentence: item.sentence ?? undefined,
        }
      )
    })
  }

  return (
    <div className="px-4 pt-4 pb-6">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-semibold text-[#1F2937]">复习册</h1>
        <span className="text-sm text-[#6B7280]">共 {bookStats.total} 个词</span>
      </div>

      {/* 统计卡：只读，说明「有什么」而不是催人复习 */}
      <div className="rounded-2xl p-4 text-white bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] shadow-card">
        <div className="text-[32px] font-bold leading-none">{bookStats.total}</div>
        <div className="mt-1 text-[12px] opacity-80">已收藏单词</div>
        {/*
          这两格（今日待复习 / 已掌握）暂时不显示，等 SRS 调度落地再回来。

          为什么不是「显示 0」也不是「显示 —」：一期 due_at 恒 NULL、status 恒 'new'，
          两个数结构性为 0。「0」会被读成「今天没有要复习的」——一个由无数据推导出的结论；
          「—」虽然诚实，但它在统计卡这种「一眼看指标」的位置上仍需解释，等于把
          「功能未启用」的成本转嫁给每个用户。没有值的指标不该占位置。
          Stats 类型保留这两个字段：SRS 落地时只改这一处渲染，不动接口形状。
        */}
        <div className="mt-3 text-[12px] opacity-90">
          来自 {bookStats.scenes} 个场景
        </div>
      </div>

      {/* 搜索 */}
      <div className="mt-4 flex items-center gap-2 h-10 px-3 rounded-xl bg-white border border-[#E5E7EB]">
        <Search size={16} className="text-[#9CA3AF] shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索单词或中文释义"
          className="flex-1 min-w-0 bg-transparent text-[14px] text-[#1F2937] outline-none placeholder:text-[#9CA3AF]"
          aria-label="搜索复习册"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="清空搜索" className="text-[#9CA3AF]">
            <X size={15} />
          </button>
        )}
      </div>

      {/* 筛选 */}
      <div className="mt-3 flex gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`px-3 h-8 rounded-full text-[13px] transition-colors ${
              filter === f.key ? 'bg-[#EEF2FF] text-[#4F7CF0] font-medium' : 'bg-white text-[#6B7280] border border-[#E5E7EB]'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* 列表 */}
      {bookLoading && bookItems.length === 0 ? (
        <div className="mt-10 text-center text-[13px] text-[#9CA3AF]">加载中...</div>
      ) : visible.length === 0 ? (
        <div className="mt-10 text-center">
          <div className="text-[14px] text-[#6B7280]">
            {bookItems.length === 0 ? '还没有收藏的单词' : '没有匹配的词'}
          </div>
          {bookItems.length === 0 && (
            <div className="mt-1 text-[13px] text-[#9CA3AF]">去场景对话里点任意一个词试试</div>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {visible.map((item) => (
            <div key={item.sw} className="bg-white rounded-card shadow-card px-4 py-3 flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  openWord(item.word, {
                    sentence: item.sentence ?? undefined,
                    sceneName: item.sceneName ?? undefined,
                    sceneId: item.sceneId ?? undefined,
                  })
                }
                className="flex-1 min-w-0 text-left"
                aria-label={`查看 ${item.word} 的释义`}
              >
                <div className="flex items-baseline gap-2">
                  <span className="text-[16px] font-semibold text-[#1F2937] truncate">{item.word}</span>
                  {item.phonetic && <span className="text-[11px] font-mono text-[#9CA3AF]">/{item.phonetic}/</span>}
                  {item.isIelts && (
                    <span className="text-[10px] px-1.5 py-[1px] rounded bg-[#EEF2FF] text-[#4F7CF0]">雅思</span>
                  )}
                </div>
                <div className="mt-0.5 text-[13px] text-[#6B7280] truncate">
                  {splitSenses(item.translation)[0] || '暂无释义'}
                </div>
                {item.sceneName && <div className="mt-0.5 text-[11px] text-[#9CA3AF]">来自 {item.sceneName}</div>}
              </button>

              <button
                type="button"
                onClick={() => void playWord(item.word, 'us', 'vocab-book')}
                className="w-9 h-9 rounded-full bg-[#F5F6FA] flex items-center justify-center text-[#4F7CF0] shrink-0"
                aria-label={`播放 ${item.word} 的发音`}
              >
                <Volume2 size={16} />
              </button>
              <button
                type="button"
                onClick={() => handleRemove(item)}
                className="w-9 h-9 rounded-full bg-[#F5F6FA] flex items-center justify-center text-[#9CA3AF] shrink-0"
                aria-label={`移出 ${item.word}`}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 「移出 + 撤销」：5 秒反悔窗口。浮在导航之上，不挤占列表 */}
      {undo.message && (
        <div className="fixed left-4 right-4 bottom-above-nav z-[60] mb-3 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#1F2937] text-white shadow-lg">
          <span className="text-[13px]">{undo.message}</span>
          <button
            type="button"
            onClick={() => undo.runUndo()}
            className="text-[13px] font-medium text-[#93B4FF] shrink-0"
          >
            撤销
          </button>
        </div>
      )}
    </div>
  )
}
