'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import type { QAPair, ReviewHighlight, ReviewRequest, ReviewResponse, UtteranceAnalysis } from '@/types'
import { buildReviewPlan } from '@/lib/scene-learning/outcome'
import { ClickableText } from '@/components/vocab/ClickableText'
import { PRACTICE_TYPE_LABEL } from '@/lib/scene-learning/practice-labels'
import type { LearningOutcome } from '@/lib/scene-learning/outcome'

/** 练习作答明细（/api/sub-scenes/[id]/practice/attempts 的返回） */
interface PracticeAttemptItem {
  id: string
  questionId: string
  rawAnswer: string
  verdict: string
  hintLevel: number
  attemptNo: number
  reasoning: string | null
  createdAt: string
  questionType: string
  questionOrder: number
  /** 可直接展示的作答文案：听力题会把选项 id 还原成选项文本 */
  displayAnswer: string
}

interface PracticeAttemptsResponse {
  total: number
  attempted: number
  passed: number
  onePassCount: number
  hintedCount: number
  attempts: PracticeAttemptItem[]
}

// 题型中文名只在 practice-labels 里定义一次：本文件曾写成「句型操练」，
// 与练习页的「句型练习」不一致，同一个题型在两屏叫两个名字。

/**
 * 练习表现：把「练习阶段」的客观记录摆到复盘最前面。
 *
 * 为什么要有这块：复盘页原本只讲 AI 对话（表现分 + 建议），
 * 学习者走完四步后看不到自己在练习题上的真实结果，也不知道哪些题是提示后才过的。
 * 这里只搬事实（题量/通过/一次答对/用过提示），不重复给分、不给建议。
 */
function PracticePerformance({ data }: { data: PracticeAttemptsResponse }) {
  if (data.total === 0) return null

  // 每题只看最后一次作答：同一题重试多次时，展示以最终结果为准
  const latest = new Map<string, PracticeAttemptItem>()
  for (const a of data.attempts) latest.set(a.questionId, a)
  const rows = Array.from(latest.values()).sort((a, b) => a.questionOrder - b.questionOrder)
  const passRate = Math.round((data.passed / data.total) * 100)

  return (
    <div className="overflow-hidden rounded-[20px] bg-white shadow-[0_1px_2px_rgba(23,32,51,.04),0_8px_24px_-14px_rgba(23,32,51,.14)]">
      <div className="flex items-center justify-between px-[18px] pb-1 pt-3.5">
        <h3 className="text-[11.5px] text-[#9AA1AF]">练习题 · {data.attempted} 题做过</h3>
        <span className={'text-[11.5px] font-medium ' + (data.passed >= data.total ? 'text-[#2E9E6B]' : 'text-[#4F7CF0]')}>
          通过 {data.passed}/{data.total}（{passRate}%）
        </span>
      </div>
      {/* 逐条列出而不是「三格统计」：一次答对 / 用过提示 / 练过几题这三个数
          合起来才说明「哪几题是提示后才过的」，而拆成三格后要自己心算。
          行首的圆点同时承担三态：✓ 一次通过、数字=提示次数、✗ 未通过。 */}
      <div className="px-[18px] pb-2">
        {rows.map((a) => {
          const ok = a.verdict === 'correct'
          const mark = ok ? (a.hintLevel > 0 ? String(a.hintLevel) : '✓') : a.verdict === 'skipped' ? '–' : '✗'
          const tone = ok
            ? a.hintLevel > 0
              ? 'bg-[#FDF4E4] text-[#C9871F]'
              : 'bg-[#EAF7F0] text-[#2E9E6B]'
            : a.verdict === 'skipped'
              ? 'bg-[#F3F5FA] text-[#A8AFBC]'
              : 'bg-[#FDEDEC] text-[#C9564B]'
          return (
            <div key={a.questionId} className="flex items-center gap-2.5 border-b border-[#F5F7FB] py-2.5 last:border-b-0">
              <span aria-hidden className={'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ' + tone}>
                {mark}
              </span>
              <span className="truncate text-[12.5px] text-[#3B4557]">
                第 {a.questionOrder} 题 · {PRACTICE_TYPE_LABEL[a.questionType] ?? a.questionType}
              </span>
              <span className="flex-1 truncate text-right text-[11.5px] text-[#A0A7B6]">{a.displayAnswer}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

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
  const [practiceData, setPracticeData] = useState<PracticeAttemptsResponse | null>(null)

  // 练习记录在进入复盘前已经落库，这里只读回，不在复盘页重新判任何东西
  useEffect(() => {
    let cancelled = false
    fetch('/api/sub-scenes/' + subSceneId + '/practice/attempts')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: PracticeAttemptsResponse | null) => { if (!cancelled && json) setPracticeData(json) })
      .catch((err) => console.warn('[ReviewStage] 练习记录获取失败:', err))
    return () => { cancelled = true }
  }, [subSceneId])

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
    // 底栏不再 fixed 覆盖内容：fixed 只能靠给内容加一大段底部 padding 让位，
    // 结果就是「滚到底还剩一条空白」。改成 sticky 后，让位只靠栏前那段 spacer。
    <div className="flex flex-col gap-4 px-4 pb-0">
      {/* 复盘页的第一句必须是「你怎么样」，不是「先看建议」。
          上一版把口号放在最上面、把分数塞进第二张渐变块，读者先读了一句
          与他自己无关的话。现在顺序是：结论（分数）→ 习题 → 建议。
          渐变也一并去掉：一屏只有一处需要强调，用字号就够。 */}
      <div className="pt-4">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-gray-900">这一轮的结果</h2>
        <p className="mt-0.5 text-[11.5px] text-[#9AA1AF]">先看结论，再看可以怎么改</p>
      </div>

      <div className="rounded-[20px] bg-white px-[18px] pb-1 pt-[18px] shadow-[0_1px_2px_rgba(23,32,51,.04),0_8px_24px_-14px_rgba(23,32,51,.14)]">
        <div className="flex items-end gap-3">
          <div className="text-[50px] font-bold leading-[0.9] tracking-[-0.03em] tabular-nums text-[#16233A]">
            {summary?.performanceScore ?? 0}
            <span className="ml-1 text-[18px] font-semibold text-[#8A93A4]">/100</span>
          </div>
          <div className="ml-auto pb-1 text-right text-[11.5px] leading-relaxed text-[#8A93A4]">
            <b className="block text-[13.5px] font-semibold text-[#3B4557]">
              {(summary?.performanceScore ?? 0) >= 70 ? '达标' : '还可以再练一轮'}
            </b>
            本次表现分
          </div>
        </div>
        <div className="my-4 h-px -mx-[18px] bg-[#F0F2F7]" />
        <div className="grid grid-cols-3 gap-2 pb-1">
          <div className="rounded-[13px] bg-[#F8F9FC] py-2.5 text-center">
            <b className="block text-base font-semibold tabular-nums text-[#2E9E6B]">{summary?.onePassRate ?? 0}%</b>
            <span className="mt-0.5 block text-[10.5px] text-[#9AA1AF]">一次通过</span>
          </div>
          <div className="rounded-[13px] bg-[#F8F9FC] py-2.5 text-center">
            <b className="block text-base font-semibold tabular-nums text-[#D08A2A]">{summary?.promptedRate ?? 0}%</b>
            <span className="mt-0.5 block text-[10.5px] text-[#9AA1AF]">提示后通过</span>
          </div>
          <div className="rounded-[13px] bg-[#F8F9FC] py-2.5 text-center">
            <b className="block text-base font-semibold tabular-nums text-[#D0685F]">{summary?.failedRate ?? 0}%</b>
            <span className="mt-0.5 block text-[10.5px] text-[#9AA1AF]">未通过</span>
          </div>
        </div>
        <p className="pb-3 pt-2.5 text-center text-[10.5px] text-[#A8AFBC]">发音质量在「单句分析」里逐句查看</p>
      </div>

      {practiceData && <PracticePerformance data={practiceData} />}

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

      {/* 与练习结果页同一条底栏：重练（退一步）在左、完成（进一步）在右。
          两个满宽按钮上下叠放时，读者要逐一看完两行才知道哪个是「走」。 */}
      <div aria-hidden className="h-2" />
      <div className="sticky bottom-0 -mx-4 mt-1 border-t border-[#EDF0F6] bg-[#FAFBFC]/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2.5">
          {retryIds.length > 0 && (
            <button
              type="button"
              onClick={() => onRetry(retryIds)}
              className="h-12 basis-2/5 rounded-[15px] border border-[#D5DDEB] bg-white text-[13.5px] font-semibold text-[#4A5568]"
            >
              重练 {retryIds.length} 句
            </button>
          )}
          {/* 完成后回场景大纲而非 /scene/{id}：后者没有对应页面，直接拼出来只会 404 */}
          <button
            type="button"
            onClick={() => router.push('/scene/' + sceneId + '/overview')}
            className={'h-12 rounded-[15px] bg-[#4F7CF0] text-[14.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,124,240,0.6)] ' + (retryIds.length > 0 ? 'flex-1' : 'w-full')}
          >
            完成学习
          </button>
        </div>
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
