'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import PracticeStage from '../learn/components/PracticeStage'
import AIDialogueStage from '../learn/components/AIDialogueStage'
import ReviewStage from '../learn/components/ReviewStage'
import SubSceneLearnShell, { useSubSceneDetail } from '../learn/components/SubSceneLearnShell'
import { StudyFlowHeader } from '../learn/components/StudyFlowBar'
import { collectVocabularyHints } from '../learn/learning-stage-model'
import {
  readStudyView,
  withStudyView,
  withoutBackGuard,
  type StudyTrainView,
} from '@/lib/scene-learning/study-history'
import type { UtteranceAnalysis } from '@/types'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'

interface PracticeChatPageProps {
  params: { sceneId: string; subSceneId: string }
}

/** 页内三个视图共用 `/train` 一条路由，靠 history.state 的 `__studyView` 区分。 */
const PANEL_CLASS: Record<StudyTrainView, string> = {
  practice: 'flex-1 flex flex-col min-h-0',
  dialogue: 'flex-1 flex flex-col min-h-0 overflow-hidden',
  review: 'flex-1 min-h-0 flex flex-col overflow-hidden',
}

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

  /**
   * 一级导航（练习 → AI 对话 → 复盘）进浏览器历史：每次推进 push 一条带
   * `__studyView` 的条目，浏览器后退（以及页头返回键）就能原路退回。
   * 三个视图保持挂载、只切换显隐，退回时练习成绩与对话上下文不丢。
   */
  const [view, setView] = useState<StudyTrainView>('practice')
  const [dialogueMounted, setDialogueMounted] = useState(false)
  const [reviewMounted, setReviewMounted] = useState(false)
  const [learningOutcome, setLearningOutcome] = useState<LearningOutcome | null>(null)
  const [failedQaIds, setFailedQaIds] = useState<string[]>([])
  const [sceneGoal, setSceneGoal] = useState('')
  const [dialogueHistory, setDialogueHistory] = useState<{ qaId: string; userText: string; passed: boolean }[]>([])
  const [utteranceAnalyses, setUtteranceAnalyses] = useState<UtteranceAnalysis[]>([])
  const outcomeRef = useRef<LearningOutcome | null>(null)
  outcomeRef.current = learningOutcome
  const pathRef = useRef<string>('')

  // 复盘页头的第二级标题：取最后一次作答对应的问答对中文标题。
  const reviewQapairTitle = useMemo(() => {
    const lastQaId = dialogueHistory[dialogueHistory.length - 1]?.qaId
    if (!lastQaId) return ''
    return data?.qaPairs.find((pair) => pair.id === lastQaId)?.triggerTextCn ?? ''
  }, [dialogueHistory, data?.qaPairs])

  useEffect(() => {
    pathRef.current = window.location.pathname
    // 刷新后 history.state 仍保留推进位置：对话视图可以原地恢复；复盘依赖
    // 内存里的结果数据，刷新后没有可展示的内容，回落到练习视图。
    const restored = readStudyView(window.history.state)
    if (restored === 'dialogue' && !learningOutcome) {
      setDialogueMounted(true)
      setView('dialogue')
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handler = (event: PopStateEvent) => {
      if (window.location.pathname !== pathRef.current) return
      const next = readStudyView(event.state) ?? 'practice'
      if (next === 'review' && !outcomeRef.current) return
      if (next === 'dialogue') setDialogueMounted(true)
      if (next === 'review') setReviewMounted(true)
      setView(next)
    }
    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [])

  const goToView = (next: StudyTrainView) => {
    const state = withoutBackGuard(window.history.state)
    window.history.pushState(withStudyView(state, next), '')
    if (next === 'dialogue') setDialogueMounted(true)
    if (next === 'review') setReviewMounted(true)
    setView(next)
  }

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
        <>
          <div
            className={view === 'practice' ? `${PANEL_CLASS.practice} animate-slideIn` : 'hidden'}
            data-train-panel="practice"
          >
            <PracticeStage
              subSceneId={subSceneId}
              onProceed={() => goToView('dialogue')}
              sceneName={data.subScene.name}
              sceneId={data.subScene.sceneId}
              vocabulary={vocabularyHints}
              qaPairs={data.qaPairs}
              active={view === 'practice'}
            />
          </div>

          <div
            className={view === 'dialogue' ? `${PANEL_CLASS.dialogue} animate-slideIn` : 'hidden'}
            data-train-panel="dialogue"
          >
            {dialogueMounted && (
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
                  goToView('review')
                }}
              />
            )}
          </div>

          <div
            className={view === 'review' ? `${PANEL_CLASS.review} animate-slideIn` : 'hidden'}
            data-train-panel="review"
          >
            {reviewMounted && (
              <>
                <StudyFlowHeader
                  current="dialogue"
                  subSceneName={data.subScene.name}
                  qapairTitle={reviewQapairTitle}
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
        </>
      )}
    </SubSceneLearnShell>
  )
}
