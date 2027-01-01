'use client'

import { useMemo } from 'react'
import { useRouter } from '@/i18n/navigation'
import PracticeStage from '../learn/components/PracticeStage'
import SubSceneLearnShell, { useSubSceneDetail } from '../learn/components/SubSceneLearnShell'
import { collectVocabularyHints } from '../learn/learning-stage-model'
import type { SubSceneDetailResponse } from '@/types'
import type { PracticeQuestion } from '@/types'

interface TrainClientProps {
  params: { sceneId: string; subSceneId: string }
  initial: { detail: SubSceneDetailResponse; questions: PracticeQuestion[] } | null
}

/**
 * 练习题页（`/train`）的客户端装配：
 * 详情与题目已由 Server Component 随首屏注入，不再有「挂载→拉详情→再拉题目」的瀑布。
 */
export default function TrainClient({ params, initial }: TrainClientProps) {
  const { subSceneId } = params
  const router = useRouter()
  const { data, isLoading, error, retry } = useSubSceneDetail(subSceneId, initial?.detail)

  /**
   * 本节词汇只存在于每句 qa_pair 自带的 vocabulary 里（sub_scenes 已不再有词表）。
   * 练习页的词提示逻辑不变，只是汇总口径改为「从每句收集、按 word 去重」。
   */
  const vocabularyHints = useMemo(
    () => collectVocabularyHints(data?.qaPairs ?? []),
    [data?.qaPairs]
  )

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
    >
      {data && (
        <div className="flex-1 flex flex-col min-h-0" data-train-panel="practice">
          <PracticeStage
            key={subSceneId}
            subSceneId={subSceneId}
            onProceed={() => router.push(`/scene/${data.subScene.sceneId}/sub/${subSceneId}/dialogue`)}
            sceneName={data.subScene.name}
            sceneId={data.subScene.sceneId}
            vocabulary={vocabularyHints}
            sceneHeader={data.scene}
            initialQuestions={initial?.questions}
          />
        </div>
      )}
    </SubSceneLearnShell>
  )
}
