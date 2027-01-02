'use client'
import { useAutoT } from '@/i18n/use-auto-t'
import { getClientLocale } from '@/lib/i18n/client-locale'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from '@/i18n/navigation'
import { motion } from 'framer-motion'
import { LoadingSpinner } from '@/components/Loading'
import { useDict } from '@/components/dict/dictionary-context'
import { resolveTopicCover } from '@/lib/scene-learning/topic-cover'
import PageHead from '@/components/ui/PageHead'
import PageShell from '@/components/ui/PageShell'
import { usePrefetchOnIntent } from '@/hooks/usePrefetchOnIntent'
import { useWheelHorizontalScroll } from '@/hooks/useWheelHorizontalScroll'
import SectionHead from '@/components/ui/SectionHead'
import EmptyState from '@/components/ui/EmptyState'
import InkPill from '@/components/ui/InkPill'
import Icon from '@/components/ui/Icon'

/**
 * 场景学习：按分类分区的封面横滑。
 *
 * 这个页面在改造前已经做对了两件结构性的事（封面由 resolveTopicCover 唯一解析、
 * 分区顺序来自字典），所以这次只改「看起来是什么样」：
 * 画布从冷灰换成晨雾底、分区标题从 18px 加粗换成衬线、封面卡从 268×174 收成
 * 248×158（原型尺寸，一屏能露出下一张的边，用户才知道可以滑）。
 * 数据获取、分页、错误重试、请求序号防串台全部保持原样。
 */

interface Topic {
  id: string; name: string; category: string; level: string | null;
  coverImage: string | null; order: number; sceneCount: number
}

const PAGE_SIZE = 20

/** 横向滑动里的主题卡：真实场景封面 + 底部压暗，标题与场景数都压在画面上 */
function TopicCard({
  topic,
  index,
  onOpen,
  intentProps,
}: {
  topic: Topic
  index: number
  onOpen: () => void
  intentProps: ReturnType<ReturnType<typeof usePrefetchOnIntent>>
}) { const __t = useAutoT();
  return (
    <motion.button
      type="button"
      {...intentProps}
      onClick={onOpen}
      aria-label={topic.name + '，' + topic.sceneCount + __t("a_7b10ba4607b6")}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, delay: Math.min(index, 5) * 0.045, ease: [0.22, 1, 0.36, 1] }}
      className="card-press group relative h-[158px] w-[248px] shrink-0 snap-start overflow-hidden rounded-[18px] bg-cover-holder text-left"
      style={{ boxShadow: '0 18px 32px -26px rgba(52,36,22,.62), inset 0 0 0 1px rgba(255,255,255,.18)' }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolveTopicCover(topic)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="absolute inset-0 h-full w-full select-none object-cover transition-transform duration-500 ease-out group-hover:scale-[1.035]"
        style={{ filter: 'saturate(.94) sepia(.05)' }}
      />
      {/* 压暗层：底部重、顶部轻，保证白字在任何一张封面上都读得清 */}
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(to top, rgba(26,18,12,.88) 4%, rgba(26,18,12,.42) 40%, rgba(26,18,12,.05) 70%, rgba(26,18,12,.12) 100%), linear-gradient(150deg, rgba(240,122,59,.10), rgba(28,20,14,.10) 60%)',
        }}
      />
      <span className="absolute inset-x-[13px] bottom-[35px] right-[46px]">
        <span className="serif line-clamp-2 block text-[16px] leading-[1.3] text-white [font-weight:650] [text-shadow:0_1px_12px_rgba(0,0,0,.38)]">
          {topic.name}
        </span>
      </span>
      <span className="absolute bottom-[11px] left-[13px] flex items-center gap-1.5">
        <span className="rounded-full border border-white/25 bg-card/20 px-2 py-[3px] text-[10.5px] leading-[1.2] text-white backdrop-blur-md">
          {topic.sceneCount} {__t("a_ffb2a730f260")}</span>
        {topic.level ? (
          <span className="rounded-full border border-white/20 bg-card/10 px-2 py-[3px] text-[10.5px] leading-[1.2] text-white/90 backdrop-blur-md">
            {topic.level}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden
        className="absolute bottom-[10px] right-[10px] flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-card/20 text-white backdrop-blur-md transition-transform group-hover:translate-x-0.5"
      >
        <Icon name="chevron-right" size={12} strokeWidth={2.2} />
      </span>
    </motion.button>
  )
}

export default function SceneLearningList() { const __t = useAutoT();
  const router = useRouter()
  const { t, snapshot } = useDict()
  const [topics, setTopics] = useState<Topic[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [page, setPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  // 请求序号：重新加载时只允许最后一次请求落地，避免旧响应覆盖新结果。
  // 首屏与加载更多各一套：reload 会让加载更多失效（递增 loadMoreSeq）。
  const requestSeqRef = useRef(0)
  const loadMoreSeqRef = useRef(0)
  const prefetchOnIntent = usePrefetchOnIntent()

  // 分类只作为分区组织，不再提供顶部筛选：页面始终展示全部主题。
  // 分区顺序直接来自字典（按 sort_order 归并），文案也只有这一个来源。
  const categoryOrder = useMemo(() => Object.keys(snapshot['scene-category']), [snapshot])

  // 按字典顺序把主题归入分类分区；未知分类追加在末尾，不丢数据。
  const groupedSections = useMemo(() => {
    const grouped = new Map<string, Topic[]>()
    for (const topic of topics) {
      const bucket = grouped.get(topic.category)
      if (bucket) bucket.push(topic)
      else grouped.set(topic.category, [topic])
    }
    const ordered = categoryOrder.filter((cat) => grouped.has(cat))
    const extras = Array.from(grouped.keys()).filter((cat) => !ordered.includes(cat))
    return [...ordered, ...extras].map((category) => ({
      category,
      topics: grouped.get(category) ?? [],
    }))
  }, [topics, categoryOrder])

  const fetchTopics = useCallback(async (pageNum: number): Promise<{ topics: Topic[]; hasMore: boolean; totalCount: number; failed: boolean }> => {
    try {
      const res = await fetch('/api/topics?page=' + pageNum + '&pageSize=' + PAGE_SIZE + '&locale=' + getClientLocale())
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const result = await res.json()
      return { topics: result.data || [], hasMore: result.pagination?.hasMore || false, totalCount: result.pagination?.totalCount || 0, failed: false }
    } catch { return { topics: [], hasMore: false, totalCount: 0, failed: true } }
  }, [])

  const reload = useCallback(async () => {
    const seq = ++requestSeqRef.current
    ++loadMoreSeqRef.current
    setIsLoading(true); setIsLoadingMore(false); setPage(1)
    setLoadError(false); setLoadMoreError(null)
    const data = await fetchTopics(1)
    if (seq !== requestSeqRef.current) return
    setTopics(data.topics); setHasMore(data.hasMore); setTotalCount(data.totalCount); setLoadError(data.failed)
    setIsLoading(false)
  }, [fetchTopics])

  useEffect(() => { reload() }, [reload])

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return
    const seq = ++loadMoreSeqRef.current
    setIsLoadingMore(true); setLoadMoreError(null)
    const nextPage = page + 1
    const data = await fetchTopics(nextPage)
    if (seq !== loadMoreSeqRef.current) return
    if (data.failed) {
      // 加载更多失败不抬高成整页错误：已有列表还在，用户只需重试这一页。
      setLoadMoreError(__t("a_b868640bdf2d"))
    } else {
      setTopics(prev => [...prev, ...data.topics]); setPage(nextPage); setHasMore(data.hasMore)
    }
    setIsLoadingMore(false)
  }, [page, isLoadingMore, hasMore, fetchTopics])

  useEffect(() => {
    const onScroll = () => {
      // 上一次加载更多失败后不再随滚动自动重试，避免滚动到底部时反复打接口；
      // 由用户点「重试」显式发起。
      if (isLoadingMore || !hasMore || loadMoreError) return
      const { scrollY, innerHeight } = window; const { scrollHeight } = document.documentElement
      if (scrollY + innerHeight >= scrollHeight - 200) loadMore()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [loadMore, hasMore, isLoadingMore, loadMoreError])

  const labelOf = (key: string) => t('scene-category', key)
  const wheelScrollRef = useWheelHorizontalScroll<HTMLDivElement>()

  return (
    <PageShell>
      <div ref={wheelScrollRef}>
      <PageHead title={__t("a_b65c911b6232")} sub={__t("a_c2d21747f63a")} />

      <div className="mt-1">
        {isLoading ? (
          <div role="status" aria-label={__t("a_0f5f43ef98ef")}>
            {[0, 1, 2, 3].map((section) => (
              <section key={section} className="pb-3.5">
                <div className="mb-2 mt-3 flex items-baseline justify-between gap-3 px-5 pb-2.5">
                  <div className="h-6 w-24 animate-pulse rounded-full bg-chip" />
                  <div className="h-3.5 w-12 animate-pulse rounded-full bg-chip" />
                </div>
                <div className="flex gap-3 overflow-x-auto px-4 pb-2 pt-0.5 scrollbar-hide">
                  {[0, 1].map((card) => (
                    <div
                      key={card}
                      className="relative h-[158px] w-[248px] shrink-0 overflow-hidden rounded-[18px] bg-cover-holder"
                      style={{ boxShadow: '0 18px 32px -26px rgba(52,36,22,.62), inset 0 0 0 1px rgba(255,255,255,.18)' }}
                    >
                      <div className="absolute inset-x-[13px] bottom-[35px] right-[46px] flex animate-pulse flex-col gap-1.5">
                        <div className="h-4 w-28 rounded-full bg-chip" />
                        <div className="h-4 w-20 rounded-full bg-chip" />
                      </div>
                      <div className="absolute bottom-[11px] left-[13px] h-[18px] w-16 animate-pulse rounded-full bg-chip" />
                      <div className="absolute bottom-[10px] right-[10px] h-7 w-7 animate-pulse rounded-full bg-chip" />
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : loadError ? (
          <div className="px-4">
            <EmptyState
              icon={<Icon name="alert" size={22} />}
              title={__t("a_92d312900f8d")}
              desc={__t("a_1afb2bb840bd")}
              action={<InkPill size="sm" onClick={reload}>{__t("a_5982c44c18df")}</InkPill>}
            />
          </div>
        ) : topics.length === 0 ? (
          <div className="px-4">
            <EmptyState
              icon={<Icon name="search" size={22} />}
              title={__t("a_d2c12e3e32e1")}
              desc={__t("a_be1da7a5d7ce")}
            />
          </div>
        ) : (
          <div>
            {groupedSections.map((section) => (
              <section key={section.category} aria-label={labelOf(section.category) + __t("a_e848ddd48253")} className="pb-3.5">
                <SectionHead
                  size="sm"
                  className="mt-3 px-5 pb-2.5"
                  title={labelOf(section.category)}
                  meta={__t("a_2877ab8a608d", section.topics.length)}
                />
                <div
                  data-hscroll
                  style={{ scrollPaddingLeft: '16px', scrollPaddingRight: '16px' }}
                  className="flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 pt-0.5 scrollbar-hide"
                >
                  {section.topics.map((topic, index) => (
                    <TopicCard
                      key={topic.id}
                      topic={topic}
                      index={index}
                      intentProps={prefetchOnIntent('/topic/' + encodeURIComponent(topic.id))}
                      onOpen={() => router.push('/topic/' + encodeURIComponent(topic.id))}
                    />
                  ))}
                </div>
              </section>
            ))}

            <div className="flex flex-col items-center px-4 pb-6 pt-1">
              {isLoadingMore && (
                <>
                  <LoadingSpinner size="md" />
                  <p className="mt-3 text-[11.5px] text-muted">{__t("a_55011a48f6f4")}</p>
                </>
              )}
              {!isLoadingMore && loadMoreError && (
                <>
                  <p className="mb-3 text-[11.5px] text-muted">{loadMoreError}</p>
                  <InkPill size="sm" onClick={loadMore}>{__t("a_e2d53a6d3a6a")}</InkPill>
                </>
              )}
              {!isLoadingMore && !loadMoreError && !hasMore && topics.length > 0 && (
                <div className="flex w-full items-center gap-3 text-[11px] text-faint">
                  <span aria-hidden className="h-px flex-1 bg-hairline" />
                  <span>{__t("a_bb779aafaf60")}{totalCount} {__t("a_1a19f9def0e8")}</span>
                  <span aria-hidden className="h-px flex-1 bg-hairline" />
                </div>
              )}
              <a
                href="/images/scene-topics/credits.html"
                target="_blank"
                rel="noreferrer"
                className="mt-5 text-[10.5px] text-faint underline decoration-hairline underline-offset-[3px] transition-colors hover:text-muted"
              >
                {__t("a_8dd17b6e8b7a")}</a>
            </div>
          </div>
        )}
      </div>
      </div>
    </PageShell>
  )
}
