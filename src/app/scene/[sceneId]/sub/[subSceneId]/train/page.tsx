'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import PracticeStage from '../learn/components/PracticeStage'
import AIDialogueStage from '../learn/components/AIDialogueStage'
import ReviewStage from '../learn/components/ReviewStage'
import SubSceneLearnShell, { useSubSceneDetail } from '../learn/components/SubSceneLearnShell'
import { StudyFlowHeader } from '../learn/components/StudyFlowBar'
import { collectVocabularyHints } from '../learn/learning-stage-model'
import type { UtteranceAnalysis } from '@/types'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'

interface PracticeChatPageProps {
  params: { sceneId: string; subSceneId: string }
}

type PracticeChatStage = 2 | 3

export default function PracticeChatPage({ params }: PracticeChatPageProps) {
  const { subSceneId } = params
  const router = useRouter()
  const { data, isLoading, error, retry } = useSubSceneDetail(subSceneId)

  /**
   * 本节词汇只存在于每句 qa_pair 自带的 vocabulary 里（sub_scenes 已不再有词表）。
   * 练习页的词提示逻辑不变，只是汇总口径改为「从每句收集、按 word 去重」。
   */
  const vocabularyHints = useMemo(
    () => collectVocabularyHints(data?.qaPairs ?? []),
    [data?.qaPairs]
  )
  const [stage, setStage] = useState<PracticeChatStage>(2)
  const [reviewVisible, setReviewVisible] = useState(false)
  const [learningOutcome, setLearningOutcome] = useState<LearningOutcome | null>(null)
  const [failedQaIds, setFailedQaIds] = useState<string[]>([])
  const [sceneGoal, setSceneGoal] = useState('')
  const [dialogueHistory, setDialogueHistory] = useState<{ qaId: string; userText: string; passed: boolean }[]>([])
  const [utteranceAnalyses, setUtteranceAnalyses] = useState<UtteranceAnalysis[]>([])
  // 复盘页头的第二级标题：取最后一次作答对应的问答对中文标题。
  const reviewQapairTitle = useMemo(() => {
    const lastQaId = dialogueHistory[dialogueHistory.length - 1]?.qaId
    if (!lastQaId) return ''
    return data?.qaPairs.find((pair) => pair.id === lastQaId)?.triggerTextCn ?? ''
  }, [dialogueHistory, data?.qaPairs])

  // 复盘页保留顶部页头（不再由外壳统一画）：对话已结束，仍停在「AI 对话」阶段；
  // 目标页与复盘页不画二级点阵——目标进度已在「本次目标」抽屉与复盘卡里表达。

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
    >
      {data && (
        <AnimatePresence mode="wait">
          {stage === 2 ? (
            <motion.div
              key="stage-practice"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
              className="flex-1 flex flex-col min-h-0"
            >
              <PracticeStage
                subSceneId={subSceneId}
                onProceed={() => setStage(3)}
                sceneName={data.subScene.name}
                sceneId={data.subScene.sceneId}
                vocabulary={vocabularyHints}
                qaPairs={data.qaPairs}
                onBack={() => router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/learn`)}
              />
            </motion.div>
          ) : reviewVisible ? (
            <motion.div
              key="stage-review"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <StudyFlowHeader
                current="dialogue"
                subSceneName={data.subScene.name}
                qapairTitle={reviewQapairTitle}
                onBack={() => router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/train`)}
              />
              <div className="min-h-0 flex-1 overflow-y-auto">
                <ReviewStage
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
                  onRetry={(ids) => {
                    const query = encodeURIComponent(ids.join(','))
                    router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/learn?retry=${query}`)
                  }}
                />
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="stage-dialogue"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.25 }}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <AIDialogueStage
                subSceneId={subSceneId}
                sceneName={data.subScene.name}
                sceneId={data.subScene.sceneId}
                qaPairs={data.qaPairs}
                onBack={() => router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/train`)}
                onProceed={(outcome, history, analyses, goal) => {
                  setLearningOutcome(outcome)
                  setFailedQaIds(outcome.results.filter((r) => r.status === 'failed').map((r) => r.qaId))
                  setDialogueHistory(history)
                  setUtteranceAnalyses(analyses)
                  setSceneGoal(goal)
                  setReviewVisible(true)
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </SubSceneLearnShell>
  )
}
