'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { LoadingSpinner } from '@/components/Loading'
import { useDict } from '@/components/dict/dictionary-context'

interface Topic {
  id: string; name: string; category: string; level: string | null;
  coverImage: string | null; order: number; sceneCount: number
}

/** "未选择分类"的 UI 哨兵；只活在页面状态里，不发给接口、不进字典 */
const ALL_CATEGORIES = 'all'

const PAGE_SIZE = 20

/**
 * 主题封面：数据库 coverImage 优先，其次按主题 id 取本地策展图；
 * 新主题或新分类走分类兜底图，保证列表不会掉回无图的空卡片。
 */
const TOPIC_COVERS: Record<string, string> = {
  'travel.airport': '/images/scene-topics/travel.airport.webp',
  'travel.hotel': '/images/scene-topics/travel.hotel.webp',
  'travel.customs': '/images/scene-topics/travel.customs.webp',
  'travel.attraction': '/images/scene-topics/travel.attraction.webp',
  'food.restaurant': '/images/scene-topics/food.restaurant.webp',
  'food.cafe': '/images/scene-topics/food.cafe.webp',
  'food.delivery': '/images/scene-topics/food.delivery.webp',
  'shop.instore': '/images/scene-topics/shop.instore.webp',
  'shop.online': '/images/scene-topics/shop.online.webp',
  'service.medical': '/images/scene-topics/service.medical.webp',
  'service.errands': '/images/scene-topics/service.errands.webp',
  'transit.city': '/images/scene-topics/transit.city.webp',
  'transit.longdistance': '/images/scene-topics/transit.longdistance.webp',
  'social.socializing': '/images/scene-topics/social.socializing.webp',
  'social.care': '/images/scene-topics/social.care.webp',
}

const CATEGORY_FALLBACK_COVERS: Record<string, string> = {
  travel: '/images/scene-topics/travel.attraction.webp',
  food: '/images/scene-topics/food.restaurant.webp',
  shop: '/images/scene-topics/shop.instore.webp',
  service: '/images/scene-topics/service.errands.webp',
  transit: '/images/scene-topics/transit.city.webp',
  social: '/images/scene-topics/social.socializing.webp',
}

const DEFAULT_TOPIC_COVER = '/images/scene-topics/food.cafe.webp'

function coverOf(topic: Topic): string {
  return topic.coverImage || TOPIC_COVERS[topic.id] || CATEGORY_FALLBACK_COVERS[topic.category] || DEFAULT_TOPIC_COVER
}

/** 横向滑动里的主题卡：真实场景封面 + 底部压暗，标题与场景数都压在画面上 */
function TopicCard({ topic, index, onOpen }: { topic: Topic; index: number; onOpen: () => void }) {
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      aria-label={`${topic.name}，${topic.sceneCount} 个场景`}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, delay: Math.min(index, 5) * 0.045, ease: [0.22, 1, 0.36, 1] }}
      whileTap={{ scale: 0.985 }}
      className="group relative h-[174px] w-[268px] shrink-0 snap-start overflow-hidden rounded-[22px] bg-[#DDE4EF] text-left shadow-[0_18px_38px_-26px_rgba(13,28,53,0.62)] transition-shadow active:shadow-[0_10px_24px_-20px_rgba(13,28,53,0.5)]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={coverOf(topic)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="absolute inset-0 h-full w-full select-none object-cover saturate-[.92] transition-transform duration-500 ease-out group-hover:scale-[1.035]"
      />
      <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[#07101E]/92 via-[#07101E]/32 to-transparent" />
      <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-[#07101E]/25 via-transparent to-transparent" />
      <span className="absolute inset-x-0 bottom-0 flex items-end gap-3 p-4">
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[18px] font-semibold leading-[1.32] tracking-[-0.01em] text-white [text-shadow:0_1px_10px_rgba(0,0,0,0.35)]">
            {topic.name}
          </span>
          <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {topic.level && (
              <span className="rounded-full border border-white/20 bg-white/15 px-2.5 py-[3px] text-[11px] font-medium leading-4 text-white backdrop-blur-md">
                {topic.level}
              </span>
            )}
            <span className="rounded-full border border-white/20 bg-white/15 px-2.5 py-[3px] text-[11px] font-medium leading-4 text-white backdrop-blur-md">
              {topic.sceneCount} 个场景
            </span>
          </span>
        </span>
        <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/15 text-white backdrop-blur-md transition-transform group-hover:translate-x-0.5">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </span>
      </span>
    </motion.button>
  )
}

export default function SceneLearningList() {
  const router = useRouter()
  const { t, snapshot } = useDict()
  const [topics, setTopics] = useState<Topic[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORIES)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [page, setPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)

  // 请求序号：快速切 tab 时只允许最后一次请求落地，避免旧响应覆盖新分类的结果。
  // 首屏与加载更多各一套：切分类会让两个都失效（reload 递增 loadMoreSeq）。
  const requestSeqRef = useRef(0)
  const loadMoreSeqRef = useRef(0)

  // tab 直接来自字典（按 sort_order 归并后的顺序），不再额外请求分类接口：
  // 页面拿到的就是全量字典，分类集合与文案只有这一个来源。
  const categoryTabs = useMemo(() => {
    const keys = Object.keys(snapshot['scene-category'])
    return [ALL_CATEGORIES, ...keys]
  }, [snapshot])

  // 按字典顺序把主题归入分类分区；未知分类追加在末尾，不丢数据。
  const groupedSections = useMemo(() => {
    const grouped = new Map<string, Topic[]>()
    for (const topic of topics) {
      const bucket = grouped.get(topic.category)
      if (bucket) bucket.push(topic)
      else grouped.set(topic.category, [topic])
    }
    const ordered = categoryTabs.filter((cat) => cat !== ALL_CATEGORIES && grouped.has(cat))
    const extras = Array.from(grouped.keys()).filter((cat) => !ordered.includes(cat))
    return [...ordered, ...extras].map((category) => ({
      category,
      topics: grouped.get(category) ?? [],
    }))
  }, [topics, categoryTabs])

  const fetchTopics = useCallback(async (pageNum: number, category?: string): Promise<{ topics: Topic[]; hasMore: boolean; totalCount: number; failed: boolean }> => {
    try {
      const cp = category && category !== ALL_CATEGORIES ? '&category=' + encodeURIComponent(category) : ''
      const res = await fetch('/api/topics?page=' + pageNum + '&pageSize=' + PAGE_SIZE + cp)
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
    const data = await fetchTopics(1, selectedCategory)
    if (seq !== requestSeqRef.current) return
    setTopics(data.topics); setHasMore(data.hasMore); setTotalCount(data.totalCount); setLoadError(data.failed)
    setIsLoading(false)
  }, [selectedCategory, fetchTopics])

  useEffect(() => { reload() }, [reload])

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return
    const seq = ++loadMoreSeqRef.current
    setIsLoadingMore(true); setLoadMoreError(null)
    const nextPage = page + 1
    const data = await fetchTopics(nextPage, selectedCategory)
    if (seq !== loadMoreSeqRef.current) return
    if (data.failed) {
      // 加载更多失败不抬高成整页错误：已有列表还在，用户只需重试这一页。
      setLoadMoreError('加载更多失败，请稍后重试')
    } else {
      setTopics(prev => [...prev, ...data.topics]); setPage(nextPage); setHasMore(data.hasMore)
    }
    setIsLoadingMore(false)
  }, [page, isLoadingMore, hasMore, selectedCategory, fetchTopics])

  useEffect(() => {
    const onScroll = () => {
      // 上一次加载更多失败后不再随滚动自动重试，避免滚动到底部时反复打接口；
      // 由用户点「重试」显式发起。
      if (isLoadingMore || !hasMore || loadMoreError) return
      const { scrollY, innerHeight } = window; const { scrollHeight } = document.documentElement
      if (scrollY + innerHeight >= scrollHeight - 200) loadMore()
    }
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [loadMore, hasMore, isLoadingMore, loadMoreError])

  const labelOf = (key: string) => (key === ALL_CATEGORIES ? '全部' : t('scene-category', key))

  return (
    <div className="min-h-screen bg-[radial-gradient(140%_70%_at_50%_0%,#F5F8FE_0%,#FAFBFC_46%,#EDF1F7_100%)] pb-24">
      <div className="mx-auto max-w-[430px] px-4 pt-5">

        <motion.header
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="mb-4"
        >
          <div className="flex items-center gap-2">
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-[#152033]">场景学习</h1>
            <span className="rounded-full bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] px-2 py-0.5 text-[11px] font-semibold leading-4 text-white shadow-[0_4px_10px_-4px_rgba(79,124,240,0.7)]">新</span>
          </div>
          <p className="mt-1.5 text-[13px] leading-5 text-[#7C879B]">按主题探索，AI 陪练对话</p>
        </motion.header>

        <motion.div
          role="group"
          aria-label="主题分类"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
          className="-mx-4 mb-5 flex gap-0.5 overflow-x-auto border-b border-[#E7ECF4] px-4 scrollbar-hide"
        >
          {categoryTabs.map((cat) => {
            const isActive = selectedCategory === cat
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={isActive}
                onClick={() => setSelectedCategory(cat)}
                className={
                  'relative flex min-h-[44px] shrink-0 items-center px-3.5 text-[13.5px] transition-colors ' +
                  (isActive ? 'font-semibold text-[#18243A]' : 'font-medium text-[#8A94A6] active:text-[#4B5970]')
                }
              >
                {labelOf(cat)}
                {isActive && (
                  <span aria-hidden className="absolute inset-x-3.5 bottom-0 h-[3px] rounded-full bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8]" />
                )}
              </button>
            )
          })}
        </motion.div>

        {isLoading ? (
          <div role="status" aria-label="正在加载主题" className="space-y-7">
            {[0, 1].slice(0, selectedCategory === ALL_CATEGORIES ? 2 : 1).map((section) => (
              <div key={section}>
                <div className="mb-3 flex items-baseline justify-between px-0.5">
                  <div className="h-[19px] w-20 rounded-md bg-white/85 animate-pulse" />
                  <div className="h-3 w-12 rounded bg-white/70 animate-pulse" />
                </div>
                <div className="flex gap-3.5 overflow-hidden">
                  {[0, 1].map((card) => (
                    <div key={card} className="h-[174px] w-[268px] shrink-0 rounded-[22px] bg-[#E7EDF5]/90 animate-pulse" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="rounded-[22px] border border-[#EDF1F7] bg-white px-6 py-10 text-center shadow-[0_14px_32px_-24px_rgba(31,51,92,0.4)]">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[16px] bg-[#FFF3E6] text-[#C67A12]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
                <path d="M10.3 3.9 2.6 17.2A1.8 1.8 0 0 0 4.2 20h15.6a1.8 1.8 0 0 0 1.6-2.8L13.7 3.9a1.9 1.9 0 0 0-3.4 0Z" />
              </svg>
            </div>
            <p className="text-[14px] font-medium text-[#3B4960]">主题加载失败，请检查网络后重试</p>
            <button
              type="button"
              onClick={reload}
              className="mt-5 inline-flex h-11 min-w-[112px] items-center justify-center rounded-[14px] bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] px-5 text-[13px] font-semibold text-white shadow-[0_10px_22px_-12px_rgba(79,124,240,0.8)]"
            >
              重新加载
            </button>
          </div>
        ) : topics.length === 0 ? (
          <div className="rounded-[22px] border border-[#EDF1F7] bg-white px-6 py-10 text-center shadow-[0_14px_32px_-24px_rgba(31,51,92,0.4)]">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[16px] bg-[#EEF2FF] text-[#4F7CF0]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.2-3.2" />
              </svg>
            </div>
            <p className="text-[14px] font-medium text-[#3B4960]">该分类暂无主题</p>
            <p className="mt-1.5 text-[12px] text-[#8A94A6]">换个分类看看其他场景</p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedSections.map((section) => {
              // 单分类筛选时标题与上方筛选重复，直接展示卡片
              const showSectionHeader = selectedCategory === ALL_CATEGORIES || groupedSections.length > 1
              return (
                <section key={section.category} aria-label={`${labelOf(section.category)}主题`}>
                  {showSectionHeader && (
                    <div className="mb-3 flex items-baseline justify-between px-0.5">
                      <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#18243A]">{labelOf(section.category)}</h2>
                      <span className="text-[11.5px] text-[#9AA4B5]">{section.topics.length} 个主题</span>
                    </div>
                  )}
                  <div style={{ scrollPaddingLeft: '16px', scrollPaddingRight: '16px' }}
                    className="-mx-4 flex snap-x snap-mandatory gap-3.5 overflow-x-auto overscroll-x-contain px-4 pb-3 pt-0.5 scrollbar-hide">
                    {section.topics.map((topic, index) => (
                      <TopicCard
                        key={topic.id}
                        topic={topic}
                        index={index}
                        onOpen={() => router.push('/topic/' + encodeURIComponent(topic.id))}
                      />
                    ))}
                  </div>
                </section>
              )
            })}

            <div className="flex flex-col items-center pb-6 pt-2">
              {isLoadingMore && (
                <>
                  <LoadingSpinner size="md" />
                  <p className="mt-3 text-[12px] text-[#8A94A6]">正在加载更多主题...</p>
                </>
              )}
              {!isLoadingMore && loadMoreError && (
                <>
                  <p className="mb-3 text-[12px] text-[#7C879B]">{loadMoreError}</p>
                  <button
                    type="button"
                    onClick={loadMore}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-[14px] border border-[#E6EBF3] bg-white px-5 text-[13px] font-medium text-[#4F7CF0] shadow-[0_6px_16px_-12px_rgba(31,51,92,0.3)]"
                  >
                    重试
                  </button>
                </>
              )}
              {!isLoadingMore && !loadMoreError && !hasMore && topics.length > 0 && (
                <div className="flex w-full items-center gap-3 text-[11.5px] text-[#A0AABC]">
                  <span aria-hidden className="h-px flex-1 bg-[#E1E7F0]" />
                  <span>已显示全部 {totalCount} 个主题</span>
                  <span aria-hidden className="h-px flex-1 bg-[#E1E7F0]" />
                </div>
              )}
              <a
                href="/images/scene-topics/credits.html"
                target="_blank"
                rel="noreferrer"
                className="mt-5 text-[10.5px] text-[#A6AFBD] underline decoration-[#D8DFE9] underline-offset-[3px] transition-colors hover:text-[#7C879B]"
              >
                封面图片来源与授权
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
