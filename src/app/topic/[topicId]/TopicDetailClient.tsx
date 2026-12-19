'use client'

import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import Breadcrumb from '@/components/Breadcrumb'
import BackButton from '@/components/ui/BackButton'
import { useDict } from '@/components/dict/dictionary-context'

interface SceneItem { id: string; name: string; description: string; difficulty: string; order: number; subSceneCount: number }
interface TopicData {
  topic: { id: string; name: string; category: string; level: string | null; description: string | null }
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
    <div className="min-h-screen bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] pb-10">
      <div className="max-w-[430px] mx-auto px-4 pt-6">
        <div className="flex items-center mb-5">
          <BackButton onClick={goBack} />
          <div className="ml-3 min-w-0">
            <Breadcrumb items={[{ label: t('scene-category', topic.category) }, { label: topic.name }]} />
          </div>
        </div>
        <motion.div initial={{opacity:0,y:-8}} animate={{opacity:1,y:0}} className="bg-gradient-to-br from-[#EEF2FF] to-[#F5F3FF] rounded-2xl p-5 mb-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-2">{topic.name}</h1>
          <div className="flex items-center gap-2 mb-4">
            {topic.level && <span className="text-xs font-medium px-3 py-1 rounded-full bg-white/70 text-[#6c5ce7]">{topic.level}</span>}
            <span className="text-xs text-gray-500">共 {scenes.length} 个场景</span>
          </div>
          {continueSceneId && (
            <button type="button" onClick={() => { if (continueSceneId) goScene(continueSceneId) }} className="w-full py-3 rounded-xl font-semibold text-white text-sm" style={{background:'linear-gradient(135deg,#4F7CF0,#6366F1)'}}>
              继续学习 →
            </button>
          )}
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