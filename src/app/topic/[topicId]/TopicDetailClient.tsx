'use client'

import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import Breadcrumb from '@/components/Breadcrumb'
import BackButton from '@/components/ui/BackButton'
import { useDict } from '@/components/dict/dictionary-context'
import { resolveTopicCover } from '@/lib/scene-learning/topic-cover'

interface SceneItem { id: string; name: string; description: string; difficulty: string; order: number; subSceneCount: number }
interface TopicData {
  topic: { id: string; name: string; category: string; level: string | null; description: string | null; coverImage?: string | null }
  scenes: SceneItem[]
  nextSceneId: string | null
}

export default function TopicDetailClient({ data, topicId }: { data: TopicData; topicId: string }) {
  const router = useRouter()
  const { t } = useDict()
  const { topic, scenes, nextSceneId } = data
  // 继续学习只指向有子场景的节点；避免主按钮把用户带到「暂无内容」的概览。
  const continueSceneId =
    nextSceneId && scenes.some((s) => s.id === nextSceneId && s.subSceneCount > 0)
      ? nextSceneId
      : scenes.find((s) => s.subSceneCount > 0)?.id ?? null
  const goScene = (id: string) => router.push('/scene/' + id + '/overview')
  const goBack = () => router.push('/scene')
  return (
    <div className="min-h-screen bg-[#F2F4F8] pb-10">
      <div className="max-w-[430px] mx-auto px-4 pt-6">
        <div className="flex items-center mb-5">
          <BackButton onClick={goBack} />
          <div className="ml-3 min-w-0">
            <Breadcrumb items={[{ label: t('scene-category', topic.category) }, { label: topic.name }]} />
          </div>
        </div>
        {/*
          卡头 = 整块封面（v1.85，用户 m09220 定 B 案）。v1.82 是「168px 封面 + 白底信息块」，实测
          白区 183px 里有一整条只放按钮的带子，首屏能看见的场景被挤到折叠线以下；现在标题、
          场景数、英文名、按钮全部压在封面上，卡高 351→268，首屏多露出场景。
          代价是字落在图上：靠底部渐变压暗 + 玻璃按钮（白底 94% + 蓝字）保证任意封面都能读。
          `topics.description` 存的是英文名（DB 实测 15 个主题都有），它是该字段唯一的出口，先留着。
          封面地址走 lib/scene-learning/topic-cover.ts 的同一条兜底链，和列表页共用一个真源。
        */}
        <motion.div initial={{opacity:0,y:-8}} animate={{opacity:1,y:0}} className="relative mb-6 h-[268px] overflow-hidden rounded-[20px] bg-[#EEF2FF] shadow-[0_16px_40px_-28px_rgba(37,63,120,0.45)]">
          {/* 静态策展图，走原生 img：这些是仓库内置的固定资源，不需要 next/image 的按需优化 */}
          <img
            src={resolveTopicCover(topic)}
            alt=""
            className="h-full w-full object-cover"
            data-topic-cover
          />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(6,12,24,0.92)_0%,rgba(6,12,24,0.68)_28%,rgba(6,12,24,0.34)_50%,rgba(6,12,24,0.08)_70%,rgba(6,12,24,0.16)_100%)]" />
          <span className="absolute left-3.5 top-3.5 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#3F63DC] shadow-[0_2px_8px_rgba(22,35,58,0.12)] backdrop-blur-[2px]">
            {t('scene-category', topic.category)}
          </span>
          <div className="absolute inset-x-0 bottom-0 p-5">
            <h1 className="text-[24px] font-bold leading-[1.2] tracking-[-0.02em] text-white drop-shadow-[0_1px_10px_rgba(6,12,24,0.45)]">{topic.name}</h1>
            <div className="mt-1.5 flex items-center gap-2">
              {topic.level && <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-[2px]">{topic.level}</span>}
              <span className="text-xs text-white/[0.9] [text-shadow:0_1px_6px_rgba(6,12,24,0.8)]">共 {scenes.length} 个场景</span>
            </div>
            {topic.description && (
              <p className="mt-1 truncate text-[12.5px] leading-[1.5] text-white/[0.75] [text-shadow:0_1px_6px_rgba(6,12,24,0.8)]">{topic.description}</p>
            )}
            {continueSceneId && (
              <button type="button" onClick={() => { if (continueSceneId) goScene(continueSceneId) }} className="mt-3.5 h-11 w-full rounded-[14px] bg-[rgba(255,255,255,0.94)] text-[15px] font-semibold text-[#3F63DC] shadow-[0_8px_20px_-8px_rgba(6,12,24,0.5)] backdrop-blur-[6px] transition active:scale-[0.99] active:bg-white">
                继续学习 →
              </button>
            )}
          </div>
        </motion.div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-700">全部场景</h2>
          <span className="text-xs text-gray-400">共 {scenes.length} 个</span>
        </div>
        <div className="space-y-3">
          {scenes.map((s, i) => {
            const playable = s.subSceneCount > 0
            return (
              <motion.button
                key={s.id}
                type="button"
                disabled={!playable}
                aria-disabled={!playable}
                onClick={() => { if (playable) goScene(s.id) }}
                initial={{opacity:0,y:12}}
                animate={{opacity:1,y:0}}
                transition={{delay:i*0.04}}
                className={'w-full text-left bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex items-center gap-3 ' + (playable ? '' : 'cursor-not-allowed opacity-60')}
              >
                <div className={'w-9 h-9 rounded-full font-bold text-sm flex items-center justify-center shrink-0 ' + (playable ? 'bg-[#EEF2FF] text-[#4F7CF0]' : 'bg-gray-100 text-gray-400')}>{s.order}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className={'font-semibold text-base truncate ' + (playable ? 'text-gray-900' : 'text-gray-500')}>{s.name}</h3>
                    {playable ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="2"><path d="m9 18 6-6-6-6"/></svg>
                    ) : (
                      <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-400">建设中</span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400 mt-1 line-clamp-2">{s.description}</p>
                  <div className="flex gap-2 mt-2">
                    <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">{t('scene-difficulty', s.difficulty)}</span>
                    <span className={'text-xs px-2 py-0.5 rounded-full ' + (playable ? 'bg-[#EEF2FF] text-[#4F7CF0]' : 'bg-gray-100 text-gray-400')}>{playable ? s.subSceneCount + ' 个子场景' : '暂无内容'}</span>
                  </div>
                </div>
              </motion.button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
