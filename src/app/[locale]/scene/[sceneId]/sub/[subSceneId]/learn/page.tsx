'use client'

import { useMemo } from 'react'
import { useRouter } from '@/i18n/navigation'
import { useLocale } from 'next-intl'
import { motion } from 'framer-motion'
import LearningStage from './components/LearningStage'
import SubSceneLearnShell, { parseRetryIds, useSubSceneDetail } from './components/SubSceneLearnShell'
import { toSubSceneGoal } from '@/lib/scene-learning/demo-dialogue'
import { DEFAULT_LOCALE, matchSupportedLocale, type AppLocale } from '@/i18n/locales'

interface LearnPageProps {
  params: { sceneId: string; subSceneId: string }
  searchParams?: { retry?: string | string[] }
}

export default function LearnPage({ params, searchParams }: LearnPageProps) {
  const { subSceneId } = params
  const router = useRouter()
  const locale: AppLocale = matchSupportedLocale(useLocale()) ?? DEFAULT_LOCALE
  const { data, isLoading, error, retry } = useSubSceneDetail(subSceneId)
  const failedQaIds = useMemo(() => parseRetryIds(searchParams?.retry), [searchParams?.retry])

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
      haze="reader"
    >
      {data && (
        <motion.div
          key="stage-learn"
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.25 }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <LearningStage
            subSceneId={subSceneId}
            qaPairs={data.qaPairs}
            failedQaIds={failedQaIds}
            goal={toSubSceneGoal(data.subScene.description)}
            onProceed={() => router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/train`)}
            sceneName={data.subScene.name}
            sceneId={data.subScene.sceneId}
            sceneHeader={data.scene}
          />
        </motion.div>
      )}
    </SubSceneLearnShell>
  )
}
