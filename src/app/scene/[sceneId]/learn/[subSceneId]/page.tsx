'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import LearningStage from './components/LearningStage'
import SubSceneLearnShell, { parseRetryIds, useSubSceneDetail } from './components/SubSceneLearnShell'
import { toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'

interface LearnPageProps {
  params: { sceneId: string; subSceneId: string }
  searchParams?: { retry?: string | string[] }
}

export default function LearnPage({ params, searchParams }: LearnPageProps) {
  const { subSceneId } = params
  const router = useRouter()
  const { data, isLoading, error, retry } = useSubSceneDetail(subSceneId)
  const failedQaIds = useMemo(() => parseRetryIds(searchParams?.retry), [searchParams?.retry])

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
      currentStage={1}
    >
      {data && (
        <motion.div
          key="stage-learn"
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.25 }}
          className="flex-1 min-h-0 overflow-y-auto"
        >
          <LearningStage
            subSceneId={subSceneId}
            qaPairs={data.qaPairs}
            vocabulary={data.subScene.vocabulary ?? []}
            patterns={data.subScene.patterns ?? []}
            failedQaIds={failedQaIds}
            goal={toSubSceneGoal(data.subScene.description)}
            onProceed={() => router.push(`/scene/${data.subScene.sceneId}/learn/${subSceneId}/practice`)}
            sceneName={data.subScene.name}
            sceneId={data.subScene.sceneId}
          />
        </motion.div>
      )}
    </SubSceneLearnShell>
  )
}
