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

/** 主题卡封面底色：沿用分类色相，只做浅色层次，避免大块高饱和渐变抢正文 */
const CATEGORY_SURFACES: Record<string, string> = {
  travel: 'from-[#E6F8F0] via-[#F5FCF9] to-[#D2F0E2]',
  food: 'from-[#FFF2D9] via-[#FFFAF1] to-[#FFE4B8]',
  shop: 'from-[#FFECE4] via-[#FFF7F3] to-[#FFD9CB]',
  service: 'from-[#E9EEFF] via-[#F6F8FF] to-[#D8E2FF]',
  transit: 'from-[#E0F8FC] via-[#F3FCFD] to-[#C9F0F7]',
  social: 'from-[#F1E9FF] via-[#F9F6FF] to-[#E0D2FF]',
}
const DEFAULT_CATEGORY_SURFACE = 'from-[#EEF2FF] via-[#F7F9FF] to-[#DFE7FF]'

/** 分类墨色：比分类主色更深一档，用于白底标签、图标描边和分区标记 */
const CATEGORY_INKS: Record<string, string> = {
  travel: '#0F7A5A',
  food: '#A85800',
  shop: '#B5411F',
  service: '#3559C7',
  transit: '#087787',
  social: '#6D45C8',
}
const DEFAULT_CATEGORY_INK = '#4F7CF0'

function surfaceOf(category: string): string {
  return CATEGORY_SURFACES[category] ?? DEFAULT_CATEGORY_SURFACE
}

function inkOf(category: string): string {
  return CATEGORY_INKS[category] ?? DEFAULT_CATEGORY_INK
}

/** 自绘分类线性图标：统一 24 网格、圆头描边，避免系统 emoji 在各端的画风漂移 */
function CategoryGlyph({ category }: { category: string }) {
  if (category === 'travel') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M21.5 2.5 10.2 13.8" />
        <path d="M21.5 2.5 14.7 21l-4.5-7.2L3 9.3l18.5-6.8Z" />
      </svg>
    )
  }
  if (category === 'food') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 12h16a8 8 0 0 1-16 0Z" />
        <path d="M8.5 8.5c0-1.5 1-2 1-3.5" />
        <path d="M12.5 8.5c0-1.5 1-2 1-3.5" />
        <path d="M16.5 8.5c0-1.5 1-2 1-3.5" />
      </svg>
    )
  }
  if (category === 'shop') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5.5 8h13l1 12.5h-15L5.5 8Z" />
        <path d="M9 8V6.2a3 3 0 0 1 6 0V8" />
        <path d="M9.5 13.5h5" />
      </svg>
    )
  }
  if (category === 'service') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3 9.5 12 4l9 5.5" />
        <path d="M5.5 10v8.5M10 10v8.5M14 10v8.5M18.5 10v8.5" />
        <path d="M3 20.5h18" />
      </svg>
    )
  }
  if (category === 'transit') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="5" y="3" width="14" height="15" rx="4" />
        <path d="M5 11h14" />
        <path d="M9 14.5h.01M15 14.5h.01" />
        <path d="m8.5 21 1.5-3M15.5 21 14 18" />
      </svg>
    )
  }
  if (category === 'social') {
    return (
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4.8 4h11.4A2.8 2.8 0 0 1 19 6.8v5.4a2.8 2.8 0 0 1-2.8 2.8h-5.4L6.5 18v-3h-1.7A2.8 2.8 0 0 1 2 12.2V6.8A2.8 2.8 0 0 1 4.8 4Z" />
        <path d="M7.5 9.5h.01M11 9.5h.01M14.5 9.5h.01" />
        <path d="M20 10.5h.2A1.8 1.8 0 0 1 22 12.3v4.2a1.8 1.8 0 0 1-1.8 1.8H20v2.2l-3-2.2" opacity=".45" />
      </svg>
    )
  }
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 6.5C10 5 7 4.5 4 4.5v13c3 0 6 .5 8 2 2-1.5 5-2 8-2v-13c-3 0-6 .5-8 2Z" />
      <path d="M12 6.5v13" />
    </svg>
  )
}

/** 横向滚动里的主题卡：浅分类色封面 + 统一线性插画，不依赖暂未入库的封面图 */
function TopicCard({ topic, index, onOpen }: { topic: Topic; index: number; onOpen: () => void }) {
  const ink = inkOf(topic.category)
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, delay: Math.min(index, 5) * 0.04, ease: [0.22, 1, 0.36, 1] }}
      whileTap={{ scale: 0.985 }}
      className="group flex h-[172px] w-[168px] shrink-0 snap-start flex-col overflow-hidden rounded-[22px] border border-white bg-white text-left shadow-[0_14px_32px_-24px_rgba(31,51,92,0.42)] transition-shadow active:shadow-[0_8px_20px_-18px_rgba(31,51,92,0.35)]"
    >
      <div className={`relative h-[108px] shrink-0 overflow-hidden bg-gradient-to-br ${surfaceOf(topic.category)}`}>
        <span aria-hidden className="absolute -right-7 -top-9 h-28 w-28 rounded-full border-[13px] border-white/45" />
        <span aria-hidden className="absolute -bottom-11 -left-5 h-24 w-24 rounded-full bg-white/35" />
        <span
          aria-hidden
          className="absolute left-1/2 top-[19px] flex h-[54px] w-[54px] -translate-x-1/2 items-center justify-center rounded-[18px] border border-white/75 bg-white/60 shadow-[0_10px_22px_-14px_rgba(31,51,92,0.4)] backdrop-blur-sm"
          style={{ color: ink }}
        >
          <CategoryGlyph category={topic.category} />
        </span>
        <span
          className="absolute bottom-2.5 left-3 inline-flex items-center rounded-full bg-white/70 px-2.5 py-1 text-[12px] font-semibold backdrop-blur-sm"
          style={{ color: ink }}
        >
          {topic.sceneCount} 个场景
        </span>
        <span aria-hidden className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-white/65 text-[#46566F] shadow-[0_4px_10px_-6px_rgba(31,51,92,0.3)] backdrop-blur-sm transition-transform group-hover:translate-x-0.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-1 px-3.5 py-2.5">
        <h3 className="line-clamp-2 text-[15px] font-semibold leading-[1.4] text-[#1F2A3D]">{topic.name}</h3>
        {topic.level && <span className="text-[12px] font-medium text-[#8A94A6]">{topic.level}</span>}
      </div>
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
    <div className="min-h-screen bg-[radial-gradient(140%_70%_at_50%_0%,#F6F9FF_0%,#FAFBFC_42%,#EEF2F8_100%)] pb-24">
      <div className="mx-auto max-w-[430px] px-4 pt-5">

        <motion.header
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="mb-5"
        >
          <div className="flex items-center gap-2">
            <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em] text-[#172033]">场景学习</h1>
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
          className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-2 scrollbar-hide"
        >
          {categoryTabs.map((cat) => {
            const isActive = selectedCategory === cat
            const ink = inkOf(cat)
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={isActive}
                onClick={() => setSelectedCategory(cat)}
                className={
                  'flex min-h-[44px] shrink-0 items-center gap-2 rounded-[14px] px-4 text-[13px] transition-all ' +
                  (isActive
                    ? 'bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] font-semibold text-white shadow-[0_8px_18px_-10px_rgba(79,124,240,0.85)]'
                    : 'border border-[#EDF1F7] bg-white font-medium text-[#69768B] shadow-[0_4px_12px_-10px_rgba(31,51,92,0.2)] active:bg-[#F8FAFD]')
                }
              >
                <span
                  aria-hidden
                  className={'h-1.5 w-1.5 rounded-full ' + (isActive ? 'bg-white/90' : '')}
                  style={isActive ? undefined : { backgroundColor: ink }}
                />
                {labelOf(cat)}
              </button>
            )
          })}
        </motion.div>

        {!loadError && (isLoading || topics.length > 0) && (
          <div className="mb-5 flex items-center gap-3">
            {isLoading ? (
              <span aria-hidden className="h-3.5 w-20 shrink-0 rounded-full bg-white/90 animate-pulse" />
            ) : (
              <p className="shrink-0 text-[12px] text-[#8A94A6]">
                共 <span className="font-semibold text-[#2A3650]">{totalCount}</span> 个主题
              </p>
            )}
            <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-[#E3E9F3] to-transparent" />
          </div>
        )}

        {isLoading ? (
          <div role="status" aria-label="正在加载主题" className="space-y-7">
            {[0, 1].slice(0, selectedCategory === ALL_CATEGORIES ? 2 : 1).map((section) => (
              <div key={section}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="h-5 w-24 rounded-md bg-white/85 animate-pulse" />
                  <div className="h-3.5 w-14 rounded bg-white/70 animate-pulse" />
                </div>
                <div className="flex gap-3 overflow-hidden">
                  {[0, 1].map((card) => (
                    <div key={card} className="h-[172px] w-[168px] shrink-0 rounded-[22px] border border-white bg-white/75 shadow-sm animate-pulse" />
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
              const ink = inkOf(section.category)
              // 单分类筛选时标题与上方计数重复，直接展示卡片
              const showSectionHeader = selectedCategory === ALL_CATEGORIES || groupedSections.length > 1
              return (
                <section key={section.category} aria-label={`${labelOf(section.category)}主题`}>
                  {showSectionHeader && (
                    <div className="mb-2.5 flex items-center justify-between px-0.5">
                      <div className="flex items-center gap-2">
                        <span aria-hidden className="h-4 w-[3px] rounded-full" style={{ backgroundColor: ink }} />
                        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#223048]">{labelOf(section.category)}</h2>
                      </div>
                      <span className="text-[12px] text-[#8A94A6]">{section.topics.length} 个主题</span>
                    </div>
                  )}
                  <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-3 pt-1 scrollbar-hide">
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
                <div className="flex w-full items-center gap-3 text-[12px] text-[#A0AABC]">
                  <span aria-hidden className="h-px flex-1 bg-[#E6EBF3]" />
                  <span>已显示全部 {totalCount} 个主题</span>
                  <span aria-hidden className="h-px flex-1 bg-[#E6EBF3]" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
