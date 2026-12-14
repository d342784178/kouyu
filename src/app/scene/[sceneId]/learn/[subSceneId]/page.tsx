'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import LearningStage from './components/LearningStage'
import PracticeStage from './components/PracticeStage'
import AIDialogueStage from './components/AIDialogueStage'
import ReviewStage from './components/ReviewStage'
import type { SubSceneDetailResponse, UtteranceAnalysis } from '@/types'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'
import { toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'

// ============================================================
// 常量：四阶段配置
// ============================================================

/** 四个学习阶段的元信息 */
const STAGES = [
  { id: 1 as const, label: '逐句学习', shortLabel: '学习' },
  { id: 2 as const, label: '练习题',   shortLabel: '练习' },
  { id: 3 as const, label: 'AI对话',   shortLabel: 'AI对话' },
  { id: 4 as const, label: '对话后处理', shortLabel: '复盘' },
] satisfies { id: 1 | 2 | 3 | 4; label: string; shortLabel: string }[]

interface StageProgressBarProps {
  currentStage: 1 | 2 | 3 | 4
}
function StageProgressBar({ currentStage }: StageProgressBarProps) {
  return (
    <div className="w-full bg-white border-b border-gray-100 px-4 pt-3 pb-2">
      <div className="flex justify-between mb-1.5">
        {STAGES.map((stage) => (
          <span key={stage.id} className={'text-xs font-medium ' + (currentStage === stage.id ? 'text-[#4F7CF0]' : currentStage > stage.id ? 'text-green-500' : 'text-gray-400')}>
            {stage.shortLabel}
          </span>
        ))}
      </div>
      <div className="flex gap-1">
        {STAGES.map((stage) => (
          <div key={stage.id} className={'flex-1 h-1 rounded-full ' + (currentStage >= stage.id ? 'bg-[#4F7CF0]' : 'bg-gray-200')} />
        ))}
      </div>
    </div>
  )
}

interface SubSceneHeaderProps {
  name: string
  currentIndex: number
  totalSubScenes: number
  sceneId: string
}
function SubSceneHeader({ name, currentIndex, totalSubScenes }: SubSceneHeaderProps) {
  return (
    <div className="w-full bg-white border-b border-gray-100 px-4 py-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[10px] text-gray-400">场景 {currentIndex} / {totalSubScenes}</p>
        <h1 className="text-sm font-semibold text-gray-900 truncate">{name}</h1>
      </div>
      {/*
        右栏空位：AI 对话阶段把「本次目标」触发器 portal 到这里。
        改造前这块是纯空白，而目标卡却按块级元素独占消息区上方一行——
        同一屏里一边空着、一边挤着，这才是那条缺陷的真正形态。
        给空位一个稳定 id，让需要它的阶段自己注入内容，页头不必知道谁在用。
      */}
      <div id="sub-scene-header-slot" className="shrink-0 flex items-center" />
    </div>
  )
}

function LoadingSkeleton() {
  return <div className="p-4 space-y-4 animate-pulse">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 bg-gray-100 rounded-card" />)}</div>
}
function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center">
    <p className="text-sm text-gray-600">{message}</p>
    <button onClick={onRetry} className="px-5 py-2.5 rounded-card bg-[#4F7CF0] text-white text-sm font-medium">重试</button>
  </div>
}

export default function LearnPage({ params }: { params: { sceneId: string; subSceneId: string } }) {
  const { subSceneId } = params
  const router = useRouter()

  const [data, setData] = useState<SubSceneDetailResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentStage, setCurrentStage] = useState<1 | 2 | 3 | 4>(1)
  const [failedQaIds, setFailedQaIds] = useState<string[]>([])
  const [learningOutcome, setLearningOutcome] = useState<LearningOutcome | null>(null)
  const [sceneGoal, setSceneGoal] = useState<string>('')
  const [dialogueHistory, setDialogueHistory] = useState<{ qaId: string; userText: string; passed: boolean }[]>([])
  const [utteranceAnalyses, setUtteranceAnalyses] = useState<UtteranceAnalysis[]>([])

  const fetchData = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)
      const res = await fetch('/api/sub-scenes/' + subSceneId)
      if (!res.ok) { setError('加载失败，请重试'); return }
      const json: SubSceneDetailResponse = await res.json()
      setData(json)
    } catch { setError('网络错误，请检查连接后重试') }
    finally { setIsLoading(false) }
  }, [subSceneId])

  useEffect(() => { fetchData() }, [fetchData])

  const handleNextStage = useCallback(() => {
    if (currentStage < 4) setCurrentStage((currentStage + 1) as 1 | 2 | 3 | 4)
  }, [currentStage])

  return (
    // 与自主练习页共用同一个高度口径：视口减掉底部导航带（含安全区）。
    // 写死 80px 在刘海机型上会少让一个安全区，页面底部被导航压住。
    <div className="h-[calc(100dvh-var(--bottom-reserve))] bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] flex flex-col">
      <div className="h-full overflow-y-auto max-w-[430px] mx-auto w-full flex flex-col">
        {isLoading && <><StageProgressBar currentStage={1} /><LoadingSkeleton /></>}
        {!isLoading && error && <ErrorView message={error} onRetry={fetchData} />}
        {!isLoading && !error && data && (
          <>
            <StageProgressBar currentStage={currentStage} />
            <SubSceneHeader
              name={data.subScene.name}
              currentIndex={data.currentIndex}
              totalSubScenes={data.totalSubScenes}
              sceneId={data.subScene.sceneId}
            />
            <div className={'flex-1 flex flex-col min-h-0 ' + (currentStage === 3 ? 'overflow-hidden' : 'overflow-y-auto')}>
              <AnimatePresence mode="wait">
                {currentStage === 1 ? (
                  <motion.div key="stage-1" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.25 }}>
                    <LearningStage
                      subSceneId={subSceneId}
                      qaPairs={data.qaPairs}
                      vocabulary={data.subScene.vocabulary ?? []}
                      patterns={data.subScene.patterns ?? []}
                      failedQaIds={failedQaIds}
                      goal={toSubSceneGoal(data.subScene.description)}
                      onProceed={handleNextStage}
                      sceneName={data.subScene.name}
                      sceneId={data.subScene.sceneId}
                    />
                  </motion.div>
                ) : currentStage === 2 ? (
                  <motion.div key="stage-2" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.25 }} className="flex-1 flex flex-col min-h-0">
                    <PracticeStage subSceneId={subSceneId} onProceed={handleNextStage} sceneName={data.subScene.name} sceneId={data.subScene.sceneId} vocabulary={data.subScene.vocabulary ?? []} />
                  </motion.div>
                ) : currentStage === 3 ? (
                  <motion.div key="stage-3" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.25 }} style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                    <AIDialogueStage
                      subSceneId={subSceneId}
                      sceneName={data.subScene.name}
                      sceneId={data.subScene.sceneId}
                      qaPairs={data.qaPairs}
                      onProceed={(outcome, history, analyses, goal) => {
                        setLearningOutcome(outcome)
                        setFailedQaIds(outcome.results.filter((r) => r.status === 'failed').map((r) => r.qaId))
                        setDialogueHistory(history)
                        setUtteranceAnalyses(analyses)
                        setSceneGoal(goal)
                        setCurrentStage(4)
                      }}
                    />
                  </motion.div>
                ) : (
                  <ReviewStage
                    key="stage-4"
                    subSceneId={subSceneId}
                    sceneId={data.subScene.sceneId}
                    sceneName={data.subScene.name}
                    qaPairs={data.qaPairs}
                    outcome={learningOutcome}
                    sceneGoal={sceneGoal}
                    failedQaIds={failedQaIds}
                    dialogueHistory={dialogueHistory}
                    utteranceAnalyses={utteranceAnalyses}
                    onComplete={() => { router.push('/scene/' + data.subScene.sceneId + '/overview') }}
                    onRetry={(ids) => { setFailedQaIds(ids); setCurrentStage(1) }}
                  />
                )}
              </AnimatePresence>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
