'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { LoadingSpinner } from '@/components/Loading'
import { useDict } from '@/components/dict/dictionary-context'
import { categoryStyle } from '@/lib/dictionary/presentation'

interface Topic {
  id: string; name: string; category: string; level: string | null;
  coverImage: string | null; order: number; sceneCount: number
}

/** "未选择分类"的 UI 哨兵；只活在页面状态里，不发给接口、不进字典 */
const ALL_CATEGORIES = 'all'

const PAGE_SIZE = 20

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
    <div className="min-h-screen bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] pb-20">
      <div className="max-w-[430px] mx-auto px-4 pt-8">
        <motion.div initial={{opacity:0,y:-10}} animate={{opacity:1,y:0}} className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-1">场景学习 <span className="text-xs font-normal text-white bg-[#4F7CF0] px-2 py-0.5 rounded-full align-middle">新</span></h1>
          <p className="text-sm text-gray-500">按主题探索，AI 陪练对话</p>
        </motion.div>
        <motion.div initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} className="flex gap-2 overflow-x-auto pb-2 mb-5 scrollbar-hide">
          {categoryTabs.map(cat => {
            const isActive = selectedCategory === cat
            const cfg = categoryStyle(cat)
            return (
              <button key={cat} type="button" aria-pressed={isActive} onClick={() => setSelectedCategory(cat)} className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-medium transition-all" style={{ backgroundColor: isActive ? cfg.color : '#fff', color: isActive ? '#fff' : '#64748b', border: isActive ? 'none' : '1px solid #f1f5f9' }}>
                <span>{cfg.emoji}</span><span>{labelOf(cat)}</span>
              </button>
            )
          })}
        </motion.div>
        <div className="mb-4 text-sm font-medium text-gray-600">共 <span className="text-[#4F7CF0] font-bold">{totalCount}</span> 个主题</div>
        {isLoading ? (
          <div className="space-y-4">{[1,2,3].map(i => <div key={i} className="h-24 bg-gray-100 rounded-2xl animate-pulse" />)}</div>
        ) : loadError ? (
          <div className="bg-white rounded-2xl p-10 text-center shadow-sm border border-gray-100"><div className="text-5xl mb-4">⚠️</div><p className="text-gray-600 font-medium mb-4">主题加载失败，请检查网络后重试</p><button type="button" onClick={reload} className="px-6 py-2.5 min-h-[44px] rounded-xl bg-[#4F7CF0] text-white text-sm font-medium">重新加载</button></div>
        ) : topics.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center shadow-sm border border-gray-100"><div className="text-5xl mb-4">🔍</div><p className="text-gray-500 font-medium">该分类暂无主题</p></div>
        ) : (
          <div className="space-y-4">
            {topics.map((tp, i) => {
              const cfg = categoryStyle(tp.category)
              return (
                <motion.div key={tp.id} initial={{opacity:0,y:16}} animate={{opacity:1,y:0}} transition={{delay:i*0.04}}>
                  <button type="button" onClick={() => router.push('/topic/' + encodeURIComponent(tp.id))} className="w-full text-left bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0" style={{backgroundColor:cfg.bgColor}}>{cfg.emoji}</div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-gray-900 text-base truncate">{tp.name}</h3>
                      <div className="flex gap-2 mt-2">
                        {tp.level && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6c5ce7]">{tp.level}</span>}
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">{tp.sceneCount} 个场景</span>
                      </div>
                    </div>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="2"><path d="m9 18 6-6-6-6"/></svg>
                  </button>
                </motion.div>
              )
            })}
            <div className="py-8 flex flex-col items-center">
              {isLoadingMore && <><LoadingSpinner size="md" /><p className="text-xs text-gray-400 mt-3">加载更多...</p></>}
              {!isLoadingMore && loadMoreError && (
                <>
                  <p className="text-xs text-gray-500 mb-3">{loadMoreError}</p>
                  <button type="button" onClick={loadMore} className="px-5 py-2 min-h-[44px] rounded-xl bg-white border border-gray-200 text-[#4F7CF0] text-sm font-medium">重试</button>
                </>
              )}
              {!hasMore && topics.length > 0 && <p className="text-xs text-gray-400">已经到底了</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
