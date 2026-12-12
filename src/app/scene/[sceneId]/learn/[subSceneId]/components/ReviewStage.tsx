'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import type { QAPair, ReviewHighlight, ReviewRequest, ReviewResponse, UtteranceAnalysis } from '@/types'
import { buildReviewPlan } from '@/lib/scene-learning/outcome'
import { ClickableText } from '@/components/vocab/ClickableText'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'

interface ReviewStageProps {
  subSceneId: string
  sceneId: string
  sceneName: string
  qaPairs: QAPair[]
  outcome: LearningOutcome | null
  sceneGoal: string
  failedQaIds: string[]
  dialogueHistory: { qaId: string; userText: string; passed: boolean }[]
  utteranceAnalyses: UtteranceAnalysis[]
  onComplete: () => void
  onRetry: (failedQaIds: string[]) => void
}

/**
 * 复盘页（方向 A · 反馈清单式）
 * 第一性原理：每个学生都有权拿到完整反馈。表现分只描述好坏，不决定是否看得到建议。
 * 结构：顶部表现分 → 纵向建议清单（issue + polish）→ 一键重练。
 */
export default function ReviewStage({
  subSceneId, sceneId, sceneName, qaPairs, outcome, sceneGoal, dialogueHistory,
  utteranceAnalyses, onComplete, onRetry,
}: ReviewStageProps) {
  const router = useRouter()
  const [highlights, setHighlights] = useState<ReviewHighlight[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [activeAnalysis, setActiveAnalysis] = useState<UtteranceAnalysis | null>(null)

  const qaMap = useMemo(() => new Map(qaPairs.map((qa) => [qa.id, qa])), [qaPairs])
  const analysisMap = useMemo(() => {
    const map = new Map<string, UtteranceAnalysis>()
    for (const a of utteranceAnalyses) if (a.qaId && !map.has(a.qaId)) map.set(a.qaId, a)
    return map
  }, [utteranceAnalyses])

  // 由唯一真值派生复盘计划
  const plan = useMemo(() => outcome ? buildReviewPlan(outcome) : null, [outcome])
  const summary = plan?.summary

  // 无论分数高低，都请求完整建议
  useEffect(() => {
    if (dialogueHistory.length === 0) { setIsLoading(false); return }
    let cancelled = false
    const fetchAll = async () => {
      setIsLoading(true)
      try {
        const body: ReviewRequest = { sceneGoal, dialogueHistory }
        const res = await fetch('/api/sub-scenes/' + subSceneId + '/review', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error('review API failed')
        const data: ReviewResponse = await res.json()
        if (!cancelled) setHighlights(data.highlights || [])
      } catch (err) {
        console.warn('[ReviewStage] 建议获取失败，降级展示:', err)
      } finally { if (!cancelled) setIsLoading(false) }
    }
    fetchAll()
    return () => { cancelled = true }
  }, [subSceneId, sceneGoal, dialogueHistory])

  const issueList = highlights.filter((h) => h.kind !== 'polish')
  const polishList = highlights.filter((h) => h.kind === 'polish')
  const focusIds = new Set(plan?.focusQaIds || [])
  const retryIds = focusIds.size > 0 ? Array.from(focusIds) : dialogueHistory.filter((e) => !e.passed).map((e) => e.qaId)
  const findAnalysis = (qaId: string) => analysisMap.get(qaId)

  const renderHighlight = (h: ReviewHighlight, index: number, isPolish: boolean) => {
    const qa = qaMap.get(h.qaId)
    const analysis = findAnalysis(h.qaId)
    const expanded = expandedId === h.qaId
    return (
      <motion.div key={h.qaId + '-' + (isPolish ? 'p' : 'i')} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04 }}
        className="bg-white rounded-card shadow-card border border-gray-100 overflow-hidden">
        <button type="button" onClick={() => setExpandedId(expanded ? null : h.qaId)} className="w-full text-left px-4 py-3">
          <div className="flex items-start gap-3">
            <div className={'mt-0.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ' + (isPolish ? 'bg-green-100 text-green-600' : 'bg-orange-100 text-orange-500')}>
              {isPolish ? '✓' : '!'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className={'text-[10px] px-2 py-0.5 rounded-full font-medium ' + (isPolish ? 'bg-green-50 text-green-600' : 'bg-orange-50 text-orange-500')}>
                  {isPolish ? '说得不错 · 可更地道' : '需要改进'}
                </span>
              </div>
              {qa && (
                <p className="text-xs text-gray-400 mb-1 truncate">
                  <ClickableText text={qa.triggerText} sentence={qa.triggerText} sceneName={sceneName} sceneId={sceneId} />
                </p>
              )}
              {/* 学生自己的原话不接可点词：它已经在下方的分析弹层里逐词评过分，
                  这里再点一次会出现两个入口指向同一句话 */}
              <p className="text-sm text-gray-800 font-medium">{h.userText || <span className="text-gray-300 italic">（未作答）</span>}</p>
              <p className="text-xs text-gray-500 mt-1.5">{h.issue}</p>
            </div>
            <motion.svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2" animate={{ rotate: expanded ? 180 : 0 }} className="shrink-0 mt-1">
              <polyline points="6 9 12 15 18 9" />
            </motion.svg>
          </div>
        </button>
        <AnimatePresence>
          {expanded && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="px-4 pb-4 pt-1 border-t border-gray-50 space-y-2">
                <div className="bg-blue-50 rounded-lg px-3 py-2">
                  <p className="text-[10px] text-[#4F7CF0] font-medium mb-1">更地道的说法</p>
                  <p className="text-sm text-gray-800 font-medium">{h.betterExpression}</p>
                </div>
                {analysis && (
                  <button type="button" onClick={() => setActiveAnalysis(analysis)} className="inline-flex items-center gap-1 text-[11px] text-[#4F7CF0] bg-[#EEF2FF] px-2 py-1 rounded-full">
                    🔍 查看这句的完整分析（含发音）
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    )
  }

  return (
    <div className="flex flex-col gap-4 px-4 pb-[calc(var(--bottom-reserve)_+_9.5rem)]">
      <div className="pt-4">
        <h2 className="text-base font-semibold text-gray-900">先看建议，再重练</h2>
        <p className="text-xs text-gray-400 mt-0.5">无论分数高低，先给你能用的改进建议</p>
      </div>
      <div className="bg-white rounded-card shadow-card border border-gray-100 overflow-hidden">
        <div className="bg-gradient-to-r from-[#4F7CF0] to-[#7B9FF5] px-5 py-4 text-center">
          <p className="text-white/80 text-xs mb-0.5">对话完成！本次表现分</p>
          <div className="text-4xl font-bold text-white">{summary?.performanceScore ?? 0}</div>
          <p className="text-white/60 text-[10px]">/ 100</p>
        </div>
        <div className="grid grid-cols-3 divide-x divide-gray-100 px-2 py-3">
          <div className="text-center"><p className="text-base font-bold text-green-600">{summary?.onePassRate ?? 0}%</p><p className="text-[10px] text-gray-400">一次通过</p></div>
          <div className="text-center"><p className="text-base font-bold text-amber-500">{summary?.promptedRate ?? 0}%</p><p className="text-[10px] text-gray-400">提示后通过</p></div>
          <div className="text-center"><p className="text-base font-bold text-red-500">{summary?.failedRate ?? 0}%</p><p className="text-[10px] text-gray-400">未通过</p></div>
        </div>
        <p className="text-[10px] text-gray-400 text-center pb-3">发音质量在「单句分析」里逐句查看</p>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-20 bg-gray-100 rounded-card animate-pulse" />)}</div>
      ) : highlights.length === 0 ? (
        <div className="bg-white rounded-card shadow-card border border-gray-100 px-4 py-8 text-center">
          <p className="text-sm text-gray-600">这一轮没有收集到建议</p>
          <p className="text-xs text-gray-400 mt-1">可以完成学习，或回到前面重新练一遍</p>
        </div>
      ) : (
        <>
          {issueList.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">这些环节再练练</h3>
              {issueList.map((h, i) => renderHighlight(h, i, false))}
            </div>
          )}
          {polishList.length > 0 && (
            <div className="space-y-3 pt-2">
              <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide">说对了，还能更地道</h3>
              {polishList.map((h, i) => renderHighlight(h, i, true))}
            </div>
          )}
        </>
      )}

      <div className="fixed bottom-above-nav left-1/2 -translate-x-1/2 w-full max-w-[430px] px-4 pb-6 pt-3 bg-gradient-to-t from-white via-white/95 to-transparent space-y-2">
        {retryIds.length > 0 && (
          <button type="button" onClick={() => onRetry(retryIds)} className="w-full py-3.5 rounded-card bg-[#4F7CF0] text-white text-sm font-semibold shadow-md hover:bg-[#3D6ADE] transition-colors">
            重练这几句（{retryIds.length} 个）
          </button>
        )}
        {/* 完成后回场景大纲而非 /scene/{id}：后者没有对应页面，直接拼出来只会 404 */}
        <button type="button" onClick={() => router.push('/scene/' + sceneId + '/overview')} className="w-full py-3 rounded-card bg-gray-100 text-gray-600 text-sm font-medium hover:bg-gray-200 transition-colors">
          完成学习
        </button>
      </div>

      <AnimatePresence>
        {activeAnalysis && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/40 flex items-end" onClick={() => setActiveAnalysis(null)}>
            <div className="w-full max-w-[430px] mx-auto bg-white rounded-t-2xl p-5 max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-gray-900">这一句的完整分析</h3>
                <button onClick={() => setActiveAnalysis(null)} className="text-gray-400 text-xl leading-none">×</button>
              </div>
              <p className="text-sm text-gray-800 mb-3">{activeAnalysis.userText}</p>
              <div className="space-y-2 text-xs text-gray-600">
                <p>语义：{activeAnalysis.semanticPass ? '通过' : '未通过'}</p>
                {activeAnalysis.expression.issue && <p>表达问题：{activeAnalysis.expression.issue}</p>}
                {activeAnalysis.expression.betterExpression && <p>更好说法：{activeAnalysis.expression.betterExpression}</p>}
                {activeAnalysis.pronunciation && <p>发音得分：{activeAnalysis.pronunciation.pronunciationScore}</p>}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
