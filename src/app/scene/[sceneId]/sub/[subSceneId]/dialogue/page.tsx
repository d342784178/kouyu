'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import AIDialogueStage from '../learn/components/AIDialogueStage'
import ReviewStage from '../learn/components/ReviewStage'
import SubSceneLearnShell, { useSubSceneDetail } from '../learn/components/SubSceneLearnShell'
import { StudyFlowHeader } from '../learn/components/StudyFlowBar'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { useBackGuard } from '@/hooks/useBackGuard'
import { useHistoryBack } from '@/hooks/useHistoryBack'
import type { UtteranceAnalysis } from '@/types'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'

interface DialoguePageProps {
  params: { sceneId: string; subSceneId: string }
}

type DialogueView = 'dialogue' | 'review'

/**
 * AI 对话与复盘页（`/dialogue`）：同一页面内的两个视图。
 *
 * - `dialogue`：`AIDialogueStage` 实时对话，二级导航是「轮」（未开口时
 *   后退直接回练习页，开过口由阶段内的 `useBackGuard` 拦截确认）；
 * - `review`：对话达标后点「查看复盘」切到结果视图，属于阶段内二级视图，
 *   不新增浏览器历史条目；此时对话阶段的守卫停用，由本页的复盘守卫接管
 *   （复用同一条同 URL 哨兵），后退/返回键先确认，再退回练习题页。
 *
 * 从练习题页进本页是一级导航：`/train → /dialogue` 由 `router.push` 写进
 * 浏览器历史，浏览器后退天然可回练习题页。
 */
export default function DialoguePage({ params }: DialoguePageProps) {
  // 以 subSceneId 作 key：换子场景时整页会话状态（视图、对话结果、复盘数据）全部重来，
  // 不依赖 Next 是否复用同一个页面实例。
  return (
    <DialogueSession
      key={params.subSceneId}
      sceneId={params.sceneId}
      subSceneId={params.subSceneId}
    />
  )
}

function DialogueSession({ sceneId, subSceneId }: { sceneId: string; subSceneId: string }) {
  const router = useRouter()
  const goBack = useHistoryBack()
  const { data, isLoading, error, retry } = useSubSceneDetail(subSceneId)

  const [view, setView] = useState<DialogueView>('dialogue')
  const [learningOutcome, setLearningOutcome] = useState<LearningOutcome | null>(null)
  const [failedQaIds, setFailedQaIds] = useState<string[]>([])
  const [sceneGoal, setSceneGoal] = useState('')
  const [dialogueHistory, setDialogueHistory] = useState<{ qaId: string; userText: string; passed: boolean }[]>([])
  const [utteranceAnalyses, setUtteranceAnalyses] = useState<UtteranceAnalysis[]>([])

  /**
   * 复盘视图的后退守卫：`armed` 恒为 true——复盘永远不是 AI 对话页的第一页。
   * 与该页同时挂载的 `AIDialogueStage` 守卫共用 `__studyBackGuard` 哨兵，
   * 两个守卫按 `view` 互斥启用，同一时刻只有一个监听。
   */
  const reviewGuard = useBackGuard({
    active: view === 'review',
    armed: true,
    fallback: `/scene/${sceneId}/overview`,
  })

  // 复盘页头的第二级标题：取最后一次作答对应的问答对中文标题。
  const reviewQapairTitle = useMemo(() => {
    const lastQaId = dialogueHistory[dialogueHistory.length - 1]?.qaId
    if (!lastQaId) return ''
    return data?.qaPairs.find((pair) => pair.id === lastQaId)?.triggerTextCn ?? ''
  }, [dialogueHistory, data?.qaPairs])

  return (
    <SubSceneLearnShell
      data={data}
      isLoading={isLoading}
      error={error}
      onRetry={retry}
      glow="g2"
    >
      {data && (
        <>
          <div
            className={view === 'dialogue' ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'hidden'}
            data-dialogue-panel="dialogue"
          >
            <AIDialogueStage
              subSceneId={subSceneId}
              sceneName={data.subScene.name}
              sceneId={data.subScene.sceneId}
              qaPairs={data.qaPairs}
              active={view === 'dialogue'}
              onProceed={(outcome, history, analyses, goal) => {
                setLearningOutcome(outcome)
                setFailedQaIds(outcome.results.filter((r) => r.status === 'failed').map((r) => r.qaId))
                setDialogueHistory(history)
                setUtteranceAnalyses(analyses)
                setSceneGoal(goal)
                // 复盘是阶段内二级视图：只切视图，不压浏览器历史条目。
                setView('review')
              }}
            />
          </div>

          <div
            className={view === 'review' ? 'flex-1 min-h-0 flex flex-col overflow-hidden animate-slideIn' : 'hidden'}
            data-dialogue-panel="review"
          >
            {learningOutcome && (
              <>
                <StudyFlowHeader
                  current="dialogue"
                  subSceneName={data.subScene.name}
                  qapairTitle={reviewQapairTitle}
                  onBack={goBack}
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
              </>
            )}
          </div>

          <BackGuardDialog
            open={reviewGuard.open}
            onCancel={reviewGuard.cancel}
            onConfirm={reviewGuard.confirm}
            title="退出复盘？"
            description="本次复盘内容不会保留，确定返回上一阶段吗？"
            cancelLabel="留在复盘"
            confirmLabel="退出"
          />
        </>
      )}
    </SubSceneLearnShell>
  )
}
