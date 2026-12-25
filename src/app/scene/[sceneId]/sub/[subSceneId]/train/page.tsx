'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import PracticeStage from '../learn/components/PracticeStage'
import SubSceneLearnShell, { useSubSceneDetail } from '../learn/components/SubSceneLearnShell'
import { collectVocabularyHints } from '../learn/learning-stage-model'

interface PracticePageProps {
  params: { sceneId: string; subSceneId: string }
}

/**
 * 练习题页（`/train`）：只承载 `PracticeStage`。
 *
 * 与 AI 对话页（`/dialogue`）拆成两条路由后，练习 → AI 对话的一级导航由
 * `router.push` 写进浏览器历史；练习页内部按题推进仍是二级导航，由
 * `PracticeStage` 里的 `useBackGuard` 在第一题之后拦截浏览器后退。
 */
export default function PracticePage({ params }: PracticePageProps) {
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

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
      glow="g1"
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
            qaPairs={data.qaPairs}
          />
        </div>
      )}
    </SubSceneLearnShell>
  )
}
