'use client'
import { useAutoT } from '@/i18n/use-auto-t'

import { useEffect, useMemo, useState } from 'react'
import { Search, Volume2, Trash2, X } from 'lucide-react'
import BottomToast from '@/components/ui/BottomToast'
import PageShell from '@/components/ui/PageShell'
import PageHead from '@/components/ui/PageHead'
import Paper from '@/components/ui/Paper'
import Chip from '@/components/ui/Chip'
import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'
import { useVocab } from '@/components/vocab/vocab-context'
import { filterBookItems, type BookFilter } from '@/lib/vocab/book-filter'
import { playWord } from '@/lib/vocab/speech'
import { splitSenses } from '@/lib/vocab/senses'
import { useUndoNotice } from '@/hooks/useUndoNotice'
import type { VocabBookItem } from '@/lib/vocab/types'

const FILTERS: { key: BookFilter; label: string }[] = [
  { key: 'all', label: 'a_778fc8f99453' },
  { key: 'ielts', label: 'a_c0027fde6833' },
  { key: 'recent', label: 'a_338095098cdd' },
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
 *
 * 呈现层：整页只有一张「读数纸」和一张列表纸，词条靠发丝线分隔而不是各自一张浮卡——
 * 一屏十几张带投影的卡片会让列表读成十几个并列的结论，而它们其实只是同一份清册。
 */
export default function VocabBookClient() { const __t = useAutoT();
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
    undo.show(__t("a_ed55bdc6366c"), () => {
      // 撤销要能完整还原：LocalizedWordEntry 的字段比列表项多，用列表项里已有的字段
      // 重新拼一个最小 entry 交给 add。词库里的完整词条下次查词时自然补齐。
      void addToBook(
        {
          id: item.sw,
          word: item.word,
          type: 'word',
          phonetic: item.phonetic,
          phoneticUs: null,
          meaning: item.meaning,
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
    <PageShell>
      {/* 原型 .index-head 只有「眉标 + 标题」两行。这一行「共 N 个词，来自 N 个场景」
          和下面的读数三格（已收藏单词 / 来自 N 个场景）是同一批数说两遍，整行去掉；
          删后把读数上边距收到 8px（= 原型 .body.tight 6 + .stat-trio 2），
          否则标题与数字之间会空出一行的高度。 */}
      <PageHead kicker={__t("a_9c6d9069c40b")} title={__t("a_e5b06c91554f")} />

      {/*
        这两格（今日待复习 / 已掌握）暂时不显示，等 SRS 调度落地再回来。

        为什么不是「显示 0」也不是「显示 —」：一期 due_at 恒 NULL、status 恒 'new'，
        两个数结构性为 0。「0」会被读成「今天没有要复习的」——一个由无数据推导出的结论；
        「—」虽然诚实，但它在统计卡这种「一眼看指标」的位置上仍需解释，等于把
        「功能未启用」的成本转嫁给每个用户。没有值的指标不该占位置。
        Stats 类型保留这两个字段：SRS 落地时只改这一处渲染，不动接口形状。
      */}
      {/* 读数：原型 .stat-trio —— 每个数字独立成格，衬线 32 当主角，标签 10.5 只做注。
          之前把两个数压在同一张纸的左右两端，读起来像「总额 / 备注」，而不是两个并列指标。 */}
      <div className="mt-2 grid grid-cols-2 gap-1.5 px-5">
        <div>
          <b className="serif num block text-[32px] font-normal leading-none tracking-[-0.7px] text-ink">
            {bookStats.total}
          </b>
          <span className="mt-[5px] block text-[10.5px] text-[var(--muted)]">{__t("a_2a4349c8ac4e")}</span>
        </div>
        <div>
          <b className="serif num block text-[32px] font-normal leading-none tracking-[-0.7px] text-ink">
            {bookStats.scenes}
          </b>
          <span className="mt-[5px] block text-[10.5px] text-[var(--muted)]">{__t("a_16593aa84d7e")}{bookStats.scenes} {__t("a_ffb2a730f260")}</span>
        </div>
      </div>

      {/* 搜索与筛选：同一条带子里的两种收窄方式，不该分成两块视觉 */}
      <div className="mt-3 px-5">
        <div className="mt-3 flex h-10 items-center gap-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--card)] px-3">
          <Search size={14} className="shrink-0 text-[var(--faint)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={__t("a_beb505211752")}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)]"
            aria-label={__t("a_7a31337d564e")}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label={__t("a_2a73ffdf99f3")} className="text-[var(--faint)]">
              <X size={14} />
            </button>
          )}
        </div>
        <div className="mt-2.5 flex gap-1.5">
          {FILTERS.map((f) => (
            <Chip key={f.key} onClick={() => setFilter(f.key)} active={filter === f.key}>
              {__t(f.label)}
            </Chip>
          ))}
        </div>
      </div>

      {/* 列表 */}
      <div className="mt-3 px-5">
        {bookLoading && bookItems.length === 0 ? (
          <p className="py-10 text-center text-[12px] text-[var(--faint)]">{__t("a_300ee3dee4dc")}</p>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Icon name="book" size={20} />}
            title={bookItems.length === 0 ? __t("a_74f48d8ff332") : __t("a_d273f57e277e")}
            desc={bookItems.length === 0 ? __t("a_558b56dc9af3") : __t("a_22ac7ef64a64")}
          />
        ) : (
          // 原型 .word-card：一条词一张纸（13/14 内距、20 圆角、card 影、grid 1fr auto），
          // 词条之间 9px 空隙。这里不再用发丝线列表——每个词条本身带两个动作（发音 / 移出），
          // 是一张独立的操作单元，而不是同一份清册里的行。
          <div className="space-y-[9px]">
            {visible.map((item) => (
              <Paper key={item.sw} pad="none" className="card-press grid grid-cols-[1fr_auto] items-center gap-2 px-3.5 py-[13px]">
                <button
                  type="button"
                  onClick={() =>
                    openWord(item.word, {
                      sentence: item.sentence ?? undefined,
                      sceneName: item.sceneName ?? undefined,
                      sceneId: item.sceneId ?? undefined,
                    })
                  }
                  className="min-w-0 text-left"
                  aria-label={__t("a_8c3a6d7fec3c", item.word)}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="serif truncate text-[21px] leading-[1.1] tracking-[-0.3px] text-ink">
                      {item.word}
                    </span>
                    {item.isIelts && (
                      <span className="shrink-0 rounded-[4px] bg-[var(--peach-tint)] px-1.5 py-[1px] text-[9px] text-[var(--ember-ink)]">
                        {__t("a_c0027fde6833")}</span>
                    )}
                  </div>
                  {item.phonetic && (
                    <div className="num mt-[3px] truncate text-[10.5px] text-[var(--faint)]">/{item.phonetic}/</div>
                  )}
                  <div className="mt-[5px] line-clamp-2 text-[11px] leading-[1.45] text-[var(--muted)]">
                    {splitSenses(item.meaning)[0] || __t("a_041e996ec57c")}
                  </div>
                  {item.sceneName && (
                    <div className="mt-1 truncate text-[9.5px] text-[var(--faint)]">{__t("a_16593aa84d7e")}{item.sceneName}</div>
                  )}
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void playWord(item.word, 'us', 'vocab-book')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--text-body)] transition-colors hover:text-ink"
                    aria-label={__t("a_36a74530c2db", item.word)}
                  >
                    <Volume2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemove(item)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--chip)] text-[var(--faint)] transition-colors hover:text-ink"
                    aria-label={__t("a_f3ba7edf8188", item.word)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </Paper>
            ))}
          </div>
        )}
      </div>

      {/* 「移出 + 撤销」：5 秒反悔窗口。浮在导航之上，不挤占列表 */}
      {undo.message && (
        <BottomToast
          placement="nav"
          message={undo.message}
          action={
            <button
              type="button"
              onClick={() => undo.runUndo()}
              className="shrink-0 text-[12px] font-medium text-[var(--peach-soft)]"
            >
              {__t("a_9fcefd8dc81e")}</button>
          }
        />
      )}
    </PageShell>
  )
}
