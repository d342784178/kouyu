'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { LoadingSpinner } from '@/components/Loading'

interface Topic {
  id: string; name: string; category: string; level: string | null;
  coverImage: string | null; order: number; sceneCount: number
}

const categoryConfig: Record<string, { icon: string; color: string; bgColor: string }> = {
  '全部':    { icon: '📚', color: '#4F7CF0', bgColor: '#EEF2FF' },
  '日常':    { icon: '☀️', color: '#4F7CF0', bgColor: '#EEF2FF' },
  '社交':    { icon: '💬', color: '#8B5CF6', bgColor: '#EDE9FE' },
  '旅行':    { icon: '✈️', color: '#34D399', bgColor: '#F0FFF4' },
  '职场':    { icon: '💼', color: '#F59E0B', bgColor: '#FEF3C7' },
  '校园':    { icon: '🎓', color: '#6366F1', bgColor: '#E0E7FF' },
}

const PAGE_SIZE = 20

export default function SceneLearningList() {
  const router = useRouter()
  const [topics, setTopics] = useState<Topic[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [selectedCategory, setSelectedCategory] = useState('全部')
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [page, setPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)

  const fetchTopics = useCallback(async (pageNum: number, category?: string): Promise<{ topics: Topic[]; hasMore: boolean; totalCount: number }> => {
    try {
      const cp = category && category !== '全部' ? '&category=' + encodeURIComponent(category) : ''
      const res = await fetch('/api/topics?page=' + pageNum + '&pageSize=' + PAGE_SIZE + cp)
      if (!res.ok) return { topics: [], hasMore: false, totalCount: 0 }
      const result = await res.json()
      return { topics: result.data || [], hasMore: result.pagination?.hasMore || false, totalCount: result.pagination?.totalCount || 0 }
    } catch { return { topics: [], hasMore: false, totalCount: 0 } }
  }, [])

  useEffect(() => {
    const init = async () => {
      setIsLoading(true)
      const [td, catRes] = await Promise.all([
        fetchTopics(1),
        fetch('/api/scenes/categories').then(r => r.ok ? r.json() : { categories: [] }).catch(() => ({ categories: [] })),
      ])
      setTopics(td.topics); setHasMore(td.hasMore); setTotalCount(td.totalCount)
      const cats = (catRes.categories || []).filter((c: string) => c !== '全部')
      setCategories(['全部', ...cats])
      setIsLoading(false)
    }
    init()
  }, [fetchTopics])

  useEffect(() => {
    const reload = async () => {
      setIsLoading(true); setPage(1)
      const data = await fetchTopics(1, selectedCategory)
      setTopics(data.topics); setHasMore(data.hasMore); setTotalCount(data.totalCount)
      setIsLoading(false)
    }
    reload()
  }, [selectedCategory, fetchTopics])

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return
    setIsLoadingMore(true)
    const nextPage = page + 1
    const data = await fetchTopics(nextPage, selectedCategory)
    setTopics(prev => [...prev, ...data.topics]); setPage(nextPage); setHasMore(data.hasMore)
    setIsLoadingMore(false)
  }, [page, isLoadingMore, hasMore, selectedCategory, fetchTopics])

  useEffect(() => {
    const onScroll = () => {
      if (isLoadingMore || !hasMore) return
      const { scrollY, innerHeight } = window; const { scrollHeight } = document.documentElement
      if (scrollY + innerHeight >= scrollHeight - 200) loadMore()
    }
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [loadMore, hasMore, isLoadingMore])

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] pb-20">
      <div className="max-w-[430px] mx-auto px-4 pt-8">
        <motion.div initial={{opacity:0,y:-10}} animate={{opacity:1,y:0}} className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-1">场景学习 <span className="text-xs font-normal text-white bg-[#4F7CF0] px-2 py-0.5 rounded-full align-middle">新</span></h1>
          <p className="text-sm text-gray-500">按主题探索，AI 陪练对话</p>
        </motion.div>
        <motion.div initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} className="flex gap-2 overflow-x-auto pb-2 mb-5 scrollbar-hide">
          {categories.map(cat => {
            const isActive = selectedCategory === cat
            const cfg = categoryConfig[cat] || categoryConfig['全部']
            return (
              <button key={cat} type="button" aria-pressed={isActive} onClick={() => setSelectedCategory(cat)} className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-medium transition-all" style={{ backgroundColor: isActive ? cfg.color : '#fff', color: isActive ? '#fff' : '#64748b', border: isActive ? 'none' : '1px solid #f1f5f9' }}>
                <span>{cfg.icon}</span><span>{cat}</span>
              </button>
            )
          })}
        </motion.div>
        <div className="mb-4 text-sm font-medium text-gray-600">共 <span className="text-[#4F7CF0] font-bold">{totalCount}</span> 个主题</div>
        {isLoading ? (
          <div className="space-y-4">{[1,2,3].map(i => <div key={i} className="h-24 bg-gray-100 rounded-2xl animate-pulse" />)}</div>
        ) : topics.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center shadow-sm border border-gray-100"><div className="text-5xl mb-4">🔍</div><p className="text-gray-500 font-medium">该分类暂无主题</p></div>
        ) : (
          <div className="space-y-4">
            {topics.map((t, i) => {
              const cfg = categoryConfig[t.category] || categoryConfig['全部']
              return (
                <motion.div key={t.id} initial={{opacity:0,y:16}} animate={{opacity:1,y:0}} transition={{delay:i*0.04}}>
                  <button type="button" onClick={() => router.push('/topic/' + encodeURIComponent(t.id))} className="w-full text-left bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0" style={{backgroundColor:cfg.bgColor}}>{cfg.icon}</div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-gray-900 text-base truncate">{t.name}</h3>
                      <div className="flex gap-2 mt-2">
                        {t.level && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6c5ce7]">{t.level}</span>}
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">{t.sceneCount} 个场景</span>
                      </div>
                    </div>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="2"><path d="m9 18 6-6-6-6"/></svg>
                  </button>
                </motion.div>
              )
            })}
            <div className="py-8 flex flex-col items-center">
              {isLoadingMore && <><LoadingSpinner size="md" /><p className="text-xs text-gray-400 mt-3">加载更多...</p></>}
              {!hasMore && topics.length > 0 && <p className="text-xs text-gray-400">已经到底了</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}