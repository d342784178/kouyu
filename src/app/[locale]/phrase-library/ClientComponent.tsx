'use client'
import { useAutoT } from '@/i18n/use-auto-t'
import { getClientLocale } from '@/lib/i18n/client-locale'

import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { useRouter } from '@/i18n/navigation'
import { Link } from '@/i18n/navigation'
import { LoadingSpinner } from '@/components/Loading'
import TopBar from '@/components/ui/TopBar'
import PageShell from '@/components/ui/PageShell'
import BottomSheet from '@/components/ui/BottomSheet'
import BottomToast from '@/components/ui/BottomToast'
import Chip from '@/components/ui/Chip'
import PhraseAudioButton from '@/components/ui/PhraseAudioButton'
import CircleButton from '@/components/ui/CircleButton'
import Icon from '@/components/ui/Icon'
import PaperList from '@/components/ui/PaperList'
import EmptyState from '@/components/ui/EmptyState'

// 定义短语类型
interface Phrase {
  id: string
  english: string
  /** Support-language translation from the published overlay; absent in English UI. */
  translation?: string
  partOfSpeech: string
  scene: string
  difficulty: string
  pronunciationTips: string
  audioUrl: string
  createdAt: string
  updatedAt: string
  // phraseExamples 只在详情接口中返回，所以设为可选
  phraseExamples?: Array<{
    id: number
    phraseId: string
    title: string
    desc: string
    english: string
    translation?: string
    usage: string
    audioUrl: string
    createdAt: string
    updatedAt: string
  }>
  // 添加 mastered 字段，默认为 false
  mastered?: boolean
}

const PAGE_SIZE = 20

/** 场景标签：key 与接口里的 scene 值一一对应，顺序按原型（全部在最前）。 */
const SCENE_TABS: { key: string; label: string }[] = [
  { key: 'all', label: 'a_778fc8f99453' },
  { key: 'conversation', label: 'a_1aab984023a3' },
  { key: 'daily_life', label: 'a_597161a62d3a' },
  { key: 'work', label: 'a_9386027256b3' },
  { key: 'social', label: 'a_a706d28be31a' },
]

export default function PhraseLibraryClient() { const __t = useAutoT();
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialScene = searchParams.get('scene_id') || 'all'
  
  const [search, setSearch] = useState('')
  const [scene, setScene] = useState(initialScene)
  const [difficulty, setDifficulty] = useState('all')
  const [selectedScenes, setSelectedScenes] = useState(['daily_life', 'conversation', 'work', 'social'])
  const [phrases, setPhrases] = useState<Phrase[]>([])
  const [filteredPhrases, setFilteredPhrases] = useState<Phrase[]>([])
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [showFilterModal, setShowFilterModal] = useState(false)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [isLoading, setIsLoading] = useState(true)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [fetchError, setFetchError] = useState<string | null>(null)
  
  // 音频播放状态
  const [playingPhraseId, setPlayingPhraseId] = useState<string | null>(null)
  const [loadingPhraseId, setLoadingPhraseId] = useState<string | null>(null)
  // 播放失败/无音频用页内提示，不用 alert：原生弹窗会打断整页浏览，
  // 而且在移动端会冻结滚动位置。
  const [notice, setNotice] = useState<{ text: string; tone: 'error' | 'info' } | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  
  // 从 API 获取短语数据
  useEffect(() => {
    async function fetchPhrases() {
      try {
        setIsLoading(true)
        const response = await fetch('/api/phrases?locale=' + getClientLocale())
        if (!response.ok) {
          throw new Error('Failed to fetch phrases')
        }
        const data = await response.json()
        // 添加默认的 mastered 字段
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const phrasesWithMastered = data.map((phrase: any) => ({
          ...phrase,
          mastered: Math.random() > 0.7 // 模拟 70% 的概率已掌握
        }))
        setPhrases(phrasesWithMastered)
        setFilteredPhrases(phrasesWithMastered)
        setFetchError(null)
      } catch (err) {
        setFetchError(__t("a_da05c8654ddd"))
        console.error('Error fetching phrases:', err)
      } finally {
        setIsLoading(false)
      }
    }
    
    fetchPhrases()
  }, [])
  
  // 筛选短语
  useEffect(() => {
    const result = phrases.filter(phrase => {
      // 搜索筛选
      if (search && 
          !phrase.english.toLowerCase().includes(search.toLowerCase()) && 
          !(phrase.translation ?? '').toLowerCase().includes(search.toLowerCase())) {
        return false
      }
      
      // 场景筛选（顶部标签）
      if (scene !== 'all' && phrase.scene !== scene) {
        return false
      }
      
      // 难度筛选
      if (difficulty !== 'all' && phrase.difficulty !== difficulty) {
        return false
      }
      
      // 筛选弹窗场景筛选
      if (!selectedScenes.includes(phrase.scene)) {
        return false
      }
      
      return true
    })
    setFilteredPhrases(result)
    // 搜索 / 标签 / 难度变化后回到第一批，避免还停留在上一组筛选条件的滚动深度。
    setVisibleCount(PAGE_SIZE)
  }, [search, scene, difficulty, selectedScenes, phrases])
  
  // 辅助函数
  const getSceneText = (scene: string) => {
    switch(scene) {
      case 'conversation': return __t("a_1aab984023a3")
      case 'daily_life': return __t("a_597161a62d3a")
      case 'work': return __t("a_9386027256b3")
      case 'social': return __t("a_a706d28be31a")
      default: return __t("a_1a26edf94a81")
    }
  }

  const getDifficultyText = (difficulty: string) => {
    switch(difficulty) {
      case 'beginner': return __t("a_efb6ecddd347")
      case 'intermediate': return __t("a_e703d006a959")
      case 'advanced': return __t("a_ba563f109ae7")
      default: return __t("a_d9c32a4c3dda")
    }
  }

  const visiblePhrases = filteredPhrases.slice(0, visibleCount)

  // 应用筛选
  const applyFilters = () => {
    setShowFilterModal(false)
  }
  
  // 重置筛选
  const resetFilters = () => {
    setDifficulty('all')
    setSelectedScenes(['daily_life', 'conversation', 'work', 'social'])
  }
  
  return (
    // 短语库属索引链路，导航保留；晨光按原型用 g2（雾青）。
    <PageShell>
      <div id="main-content">
      {/* 页头：原型 12 屏用的是 .page-top —— 返回圆钮 + 居中 17px 衬线标题 + 右侧筛选圆钮，
          不是索引页那种 31px 左对齐大标题（.index-head）。短语库是「从首页点进来的一层」，
          标题跟着返回键走，页面才有子页身份。 */}
      <TopBar
        onBack={() => router.back()}
        backLabel={__t("a_11d024154013")}
        title={__t("a_5ffd6840970c")}
        trailing={
          <CircleButton ariaLabel={__t("a_b28f208026f1")} onClick={() => setShowFilterModal(true)}>
            <Icon name="filter" size={16} />
          </CircleButton>
        }
      />

      {/* 搜索条：原型 .search-line —— 42px、无边框、纸面 + card 阴影。
          之前是 1px 强边 + 40px，在暖纸底上读起来像输入框，而不是「点开就搜」的条。 */}
      <div className="mt-3 px-5">
        <div className="flex h-[42px] items-center gap-2 rounded-full bg-[var(--card)] px-3.5 shadow-paper">
          <Icon name="search" size={15} className="shrink-0 text-[var(--faint)]" />
          <input
            type="text"
            id="search-input"
            placeholder={__t("a_198c24b7206e")}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--faint)]"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={__t("a_5fc8c82930ae")}
          />
        </div>
      </div>

      {/* 场景标签：原型 .chip 一档尺寸（28/11），选中态是墨底。
          改造前每个按钮自带字号（11.5 / 13 混排），横向滚动时看起来像两种控件。 */}
      <section id="filter-tabs" className="mt-2">
        <div id="tabs-container" className="scrollbar-hide flex gap-1.5 overflow-x-auto px-5">
          {SCENE_TABS.map(({ key, label }) => (
            <Chip
              key={key}
              id={`tab-${key}`}
              active={scene === key}
              onClick={() => setScene(key)}
            >
              {__t(label)}
            </Chip>
          ))}
        </div>
      </section>

      {/* 短语列表：一行一条，行间发丝线（原型 .phrase-row）。
          改造前每条是一张独立圆角卡 + 12px 间距：一屏 5 条就等于 5 个并列结论，
          而它们只是同一份清册的 5 行。 */}
      <section id="phrases-section" className="mt-2.5 px-5">
        {/* 读数行：左侧说明文字 11px，右侧数字是衬线（原型 .count-line） */}
        <div id="phrases-header" className="mb-1.5 mt-[18px] flex items-baseline justify-between gap-3 px-0.5">
          <span id="phrases-title" className="text-[11px] text-[var(--muted)]">{__t("a_e7efcbfa94dc")}</span>
          <span id="phrases-count" className="text-[11px] text-[var(--muted)]">
            <b className="serif num text-[15px] font-normal text-ink">{filteredPhrases.length}</b> {__t("a_83db1a818e91")}{' '}
            {visiblePhrases.length} {__t("a_f7b2a6ee68ec")}</span>
        </div>

        {/* 隐藏的音频元素 */}
        <audio ref={audioRef} />

        {visiblePhrases.length > 0 && (
          <PaperList>
            {/* 行间发丝线走 `.rows > * + *`，所以它必须挂在「行的直接父级」上：
                原来这层没有 .rows，而纸里的 .rows 只作用到这一层，行与行之间是空的——
                原型 .phrase-row 之间每条都有 1px 线。 */}
            <div id="phrases-list" className="rows">
              {visiblePhrases.map(phrase => {
                const isPlaying = playingPhraseId === phrase.id
                const isLoading = loadingPhraseId === phrase.id

                return (
                  <div
                    key={phrase.id}
                    id={`phrase-card-${phrase.id}`}
                    className="grid grid-cols-[1fr_auto] items-center gap-2 px-3.5 py-2.5"
                    data-phrase-id={phrase.id}
                  >
                    <Link href={`/phrase-detail?phraseId=${phrase.id}`} className="min-w-0">
                      <div className="serif text-[15.5px] leading-[1.25] tracking-[-0.1px] text-ink">
                        {phrase.english}
                      </div>
                      {phrase.translation && (
                        <div className="mt-0.5 truncate text-[10.5px] text-[var(--muted)]">{phrase.translation}</div>
                      )}
                      <div className="mt-[5px] flex gap-1">
                        <span className="tag">{getSceneText(phrase.scene)}</span>
                        <span className="tag">{getDifficultyText(phrase.difficulty)}</span>
                      </div>
                    </Link>
                    <PhraseAudioButton
                      playing={isPlaying}
                      loading={isLoading}
                      disabled={isLoading}
                      phraseId={phrase.id}
                      label={isPlaying ? __t("a_00673eae9954") : __t("a_c1e146361235")}
                      onClick={async (e) => {
                        e.preventDefault()
                        e.stopPropagation()

                        if (!phrase.audioUrl) {
                          setNotice({ text: __t("a_6eefb97ba10d"), tone: 'error' })
                          return
                        }
                        if (isLoading) return
                        if (isPlaying && audioRef.current) {
                          audioRef.current.pause()
                          setPlayingPhraseId(null)
                          return
                        }
                        try {
                          setLoadingPhraseId(phrase.id)
                          const proxyUrl = `/api/audio/proxy?path=${encodeURIComponent(phrase.audioUrl)}`
                          if (audioRef.current) {
                            audioRef.current.src = proxyUrl
                            audioRef.current.onended = () => setPlayingPhraseId(null)
                            audioRef.current.onerror = () => {
                              setPlayingPhraseId(null)
                              setNotice({ text: __t("a_e84f09c9f6ad"), tone: 'error' })
                            }
                            await audioRef.current.play()
                            setPlayingPhraseId(phrase.id)
                          }
                        } catch (error) {
                          console.error('Error playing audio:', error)
                          setNotice({ text: __t("a_9b9a50955dfa"), tone: 'error' })
                        } finally {
                          setLoadingPhraseId(null)
                        }
                      }}
                    />
                  </div>
                )
              })}
            </div>

            {/* 分批展示：100 条一次铺完会让页面超过 1 万像素，先放 20 条，按需加载。
                原型把它做成列表纸的最后一行（.load-more：12px 内边距 + 上方发丝线，
                线由纸的 .rows > * + * 给出），它属于同一份清册，不是纸外的一颗按钮。 */}
            {visiblePhrases.length < filteredPhrases.length && (
              <button
                id="load-more-phrases-btn"
                type="button"
                className="w-full py-3 text-center text-[11px] text-[var(--muted)] transition-colors hover:text-ink"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              >
                {__t("a_83f6883a1d73")}{filteredPhrases.length - visiblePhrases.length} {__t("a_372545bb9e8e")}</button>
            )}
          </PaperList>
        )}

        {/* 空状态 */}
        {filteredPhrases.length === 0 && (
          <EmptyState
            icon={<Icon name="search" size={20} />}
            title={__t("a_ad48f77e7335")}
            desc={__t("a_972f68ca2cc5")}
          />
        )}
      </section>

      {/* 筛选弹窗 */}
      {showFilterModal && (
        <BottomSheet onClose={() => setShowFilterModal(false)} overlayClassName="z-[70]" panelClassName="px-5 pb-6 pt-5">
            <div id="filter-header" className="flex items-center justify-between mb-6">
              <h3 className="serif text-[17px] text-ink">{__t("a_e9d5ab4d744f")}</h3>
              <button id="close-filter-btn" type="button" aria-label={__t("a_00bab1eb9f05")} className="grid h-8 w-8 place-items-center rounded-full bg-[var(--chip)] text-[var(--muted)] transition-colors hover:text-ink" onClick={() => setShowFilterModal(false)}>
                <Icon name="close" size={14} />
              </button>
            </div>

            {/* 难度筛选 */}
            <div id="difficulty-filter" className="mb-6">
              <h4 className="mb-2.5 text-[11.5px] font-semibold text-ink">{__t("a_98e1168b782e")}</h4>
              <div className="flex flex-wrap gap-2">
                <Chip
                  id="difficulty-all"
                  active={difficulty === 'all'}
                  onClick={() => setDifficulty('all')}
                >{__t("a_778fc8f99453")}</Chip>
                <Chip
                  id="difficulty-beginner"
                  active={difficulty === 'beginner'}
                  onClick={() => setDifficulty('beginner')}
                >{__t("a_efb6ecddd347")}</Chip>
                <Chip
                  id="difficulty-intermediate"
                  active={difficulty === 'intermediate'}
                  onClick={() => setDifficulty('intermediate')}
                >{__t("a_e703d006a959")}</Chip>
                <Chip
                  id="difficulty-advanced"
                  active={difficulty === 'advanced'}
                  onClick={() => setDifficulty('advanced')}
                >{__t("a_ba563f109ae7")}</Chip>
              </div>
            </div>
            
            {/* 场景筛选 */}
            <div id="scene-filter" className="mb-6">
              <h4 className="mb-2.5 text-[11.5px] font-semibold text-ink">{__t("a_bbffb786504d")}</h4>
              <div className="rows overflow-hidden rounded-[16px] border border-[var(--hairline)]">
                <label className="flex items-center gap-3 px-3.5 py-2.5">
                  <input 
                    type="checkbox" 
                    id="scene-conversation-check" 
                    className="h-4 w-4 rounded border-[var(--line-strong)] text-[var(--ink)] focus:ring-ember/30"
                    checked={selectedScenes.includes('conversation')}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedScenes([...selectedScenes, 'conversation'])
                      } else {
                        setSelectedScenes(selectedScenes.filter(s => s !== 'conversation'))
                      }
                    }}
                  />
                  <span className="text-[12.5px] text-[var(--text-body)]">{__t("a_1aab984023a3")}</span>
                </label>
                <label className="flex items-center gap-3 px-3.5 py-2.5">
                  <input 
                    type="checkbox" 
                    id="scene-daily-check" 
                    className="h-4 w-4 rounded border-[var(--line-strong)] text-[var(--ink)] focus:ring-ember/30"
                    checked={selectedScenes.includes('daily_life')}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedScenes([...selectedScenes, 'daily_life'])
                      } else {
                        setSelectedScenes(selectedScenes.filter(s => s !== 'daily_life'))
                      }
                    }}
                  />
                  <span className="text-[12.5px] text-[var(--text-body)]">{__t("a_597161a62d3a")}</span>
                </label>
                <label className="flex items-center gap-3 px-3.5 py-2.5">
                  <input 
                    type="checkbox" 
                    id="scene-work-check" 
                    className="h-4 w-4 rounded border-[var(--line-strong)] text-[var(--ink)] focus:ring-ember/30"
                    checked={selectedScenes.includes('work')}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedScenes([...selectedScenes, 'work'])
                      } else {
                        setSelectedScenes(selectedScenes.filter(s => s !== 'work'))
                      }
                    }}
                  />
                  <span className="text-[12.5px] text-[var(--text-body)]">{__t("a_9386027256b3")}</span>
                </label>
                <label className="flex items-center gap-3 px-3.5 py-2.5">
                  <input 
                    type="checkbox" 
                    id="scene-social-check" 
                    className="h-4 w-4 rounded border-[var(--line-strong)] text-[var(--ink)] focus:ring-ember/30"
                    checked={selectedScenes.includes('social')}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedScenes([...selectedScenes, 'social'])
                      } else {
                        setSelectedScenes(selectedScenes.filter(s => s !== 'social'))
                      }
                    }}
                  />
                  <span className="text-[12.5px] text-[var(--text-body)]">{__t("a_a706d28be31a")}</span>
                </label>
              </div>
            </div>
            
            {/* 操作按钮 */}
            <div id="filter-actions" className="flex space-x-3">
              <button
                id="reset-filter-btn"
                type="button"
                className="flex h-[42px] flex-1 items-center justify-center rounded-full border border-[var(--line-strong)] bg-[var(--card)] text-[13px] font-medium text-[var(--text-body)] transition-colors hover:bg-[var(--chip)]"
                onClick={resetFilters}
              >
                {__t("a_3d81345303ab")}</button>
              <button
                id="apply-filter-btn"
                type="button"
                className="flex h-[42px] flex-1 items-center justify-center rounded-full bg-[var(--ink)] text-[13px] font-semibold text-[var(--on-ink)] shadow-pill transition-opacity hover:opacity-90"
                onClick={applyFilters}
              >
                {__t("a_758c4639c572")}</button>
            </div>
        </BottomSheet>
      )}

      {/* 页内提示：播放失败 / 无音频。不阻塞任何操作，点一下即收起。 */}
      {notice && <BottomToast placement="nav" message={notice.text} onClick={() => setNotice(null)} />}
      </div>
    </PageShell>
  )
}
