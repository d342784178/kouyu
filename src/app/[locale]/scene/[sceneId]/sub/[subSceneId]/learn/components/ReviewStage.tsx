'use client'

import { useState, useEffect, useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import type { QAPair, ReviewHighlight, ReviewRequest, ReviewResponse, UtteranceAnalysis } from '@/types'
import { buildReviewPlan } from '@/lib/scene-learning/outcome'
import { handleQuotaResponse, isUnauthorizedResponse, redirectToLogin } from '@/lib/auth/client-guard'
import { ClickableText } from '@/components/vocab/ClickableText'
import SectionHead from '@/components/ui/SectionHead'
import Paper from '@/components/ui/Paper'
import { BOTTOM_SHEET_OVERLAY_CLASS, BOTTOM_SHEET_PANEL_CLASS } from '@/components/ui/BottomSheet'
import InkPill from '@/components/ui/InkPill'
import ActionDock from '@/components/ui/ActionDock'
import { practiceTypeLabel } from '../practice-labels'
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
  const t = useTranslations('review')
  const tTypes = useTranslations('learn.practice')
  if (data.total === 0) return null

  // 每题只看最后一次作答：同一题重试多次时，展示以最终结果为准
  const latest = new Map<string, PracticeAttemptItem>()
  for (const a of data.attempts) latest.set(a.questionId, a)
  const rows = Array.from(latest.values()).sort((a, b) => a.questionOrder - b.questionOrder)
  const passRate = Math.round((data.passed / data.total) * 100)

  return (
    <div className="overflow-hidden rounded-[20px] bg-[var(--card)] shadow-paper">
      <div className="flex items-center justify-between px-[18px] pb-1 pt-3.5">
        <h3 className="text-[11.5px] text-[var(--faint)]">{t('performance.title', { attempted: data.attempted })}</h3>
        <span className={'text-[11.5px] font-medium ' + (data.passed >= data.total ? 'text-[var(--ok)]' : 'text-[var(--ember)]')}>
          {t('performance.pass', { passed: data.passed, total: data.total, rate: passRate })}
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
              ? 'bg-[var(--peach-tint)] text-[var(--ember-ink)]'
              : 'bg-[var(--ok-tint)] text-[var(--ok)]'
            : a.verdict === 'skipped'
              ? 'bg-[var(--chip)] text-[var(--tick)]'
              : 'bg-[var(--err-tint)] text-[var(--err)]'
          return (
            <div key={a.questionId} className="flex items-center gap-2.5 border-b border-[var(--hairline)] py-2.5 last:border-b-0">
              <span aria-hidden className={'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ' + tone}>
                {mark}
              </span>
              <span className="min-w-0 flex-1 text-[12.5px] leading-snug text-[var(--text-body)] [overflow-wrap:anywhere]">
                {t('performance.row', { order: a.questionOrder, type: practiceTypeLabel(a.questionType, tTypes) })}
              </span>
              <span className="max-w-[45%] shrink-0 truncate text-right text-[11.5px] text-[var(--faint)]">{a.displayAnswer}</span>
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
  const locale = useLocale()
  const t = useTranslations('review')
  const [highlights, setHighlights] = useState<ReviewHighlight[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [activeAnalysis, setActiveAnalysis] = useState<UtteranceAnalysis | null>(null)
  const [practiceData, setPracticeData] = useState<PracticeAttemptsResponse | null>(null)

  // 练习记录在进入复盘前已经落库，这里只读回，不在复盘页重新判任何东西
  useEffect(() => {
    let cancelled = false
    fetch('/api/sub-scenes/' + subSceneId + '/practice/attempts?locale=' + encodeURIComponent(locale))
      .then((res) => {
        if (isUnauthorizedResponse(res)) {
          redirectToLogin()
          return null
        }
        return res.ok ? res.json() : null
      })
      .then((json: PracticeAttemptsResponse | null) => { if (!cancelled && json) setPracticeData(json) })
      .catch((err) => console.warn('[ReviewStage] 练习记录获取失败:', err))
    return () => { cancelled = true }
  }, [subSceneId, locale])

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
      setReviewError(null)
      try {
        const body: ReviewRequest = { sceneGoal, dialogueHistory }
        const res = await fetch('/api/sub-scenes/' + subSceneId + '/review?locale=' + encodeURIComponent(locale), {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app-locale': locale }, body: JSON.stringify(body),
        })
        if (await handleQuotaResponse(res)) throw new Error('review API failed: quota exceeded')
        if (!res.ok) throw new Error('review API failed: ' + res.status)
        const data: ReviewResponse = await res.json()
        if (!cancelled) setHighlights(data.highlights || [])
      } catch (err) {
        console.warn('[ReviewStage] 建议获取失败:', err)
        // 503 是显式失败，不能回落成「这一轮没有收集到建议」（P-18 / ARCH-019）
        if (!cancelled) setReviewError('failed')
      } finally { if (!cancelled) setIsLoading(false) }
    }
    fetchAll()
    return () => { cancelled = true }
  }, [subSceneId, sceneGoal, dialogueHistory, retryTick, locale])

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
      <motion.div
        key={h.qaId + '-' + (isPolish ? 'p' : 'i')}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: index * 0.04 }}
        className="border-t border-[var(--hairline)] first:border-t-0"
      >
        <button
          type="button"
          onClick={() => setExpandedId(expanded ? null : h.qaId)}
          className="w-full px-3.5 py-2.5 text-left"
        >
          <div className="grid grid-cols-[16px_1fr_14px] items-start gap-2">
            {/* 记号承担三态语义（✦ 待改进 / ✧ 可更地道），不再额外加彩色标签：
                原型里一屏只留一种强调色，标签会把「现在」的余烬橙稀释掉 */}
            <span className="pt-px text-[11px] leading-[1.4] text-[var(--ember)]">
              {isPolish ? '✧' : '✦'}
            </span>
            <div className="min-w-0">
              {qa && (
                <p className="truncate text-[10.5px] text-[var(--faint)]">
                  <ClickableText text={qa.triggerText} sentence={qa.triggerText} sceneName={sceneName} sceneId={sceneId} />
                </p>
              )}
              {/* 学生自己的原话不接可点词：它已经在下方的分析弹层里逐词评过分，
                  这里再点一次会出现两个入口指向同一句话 */}
              <p className="mt-0.5 text-[12px] font-semibold leading-[1.4] text-ink">
                {h.userText || <span className="italic text-[var(--faint)]">{t('highlights.unanswered')}</span>}
              </p>
              <p className="mt-1 text-[10.5px] leading-[1.5] text-[var(--muted)]">{h.issue}</p>
            </div>
            <motion.svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--faint)" strokeWidth="2" animate={{ rotate: expanded ? 180 : 0 }} className="mt-1 shrink-0">
              <polyline points="6 9 12 15 18 9" />
            </motion.svg>
          </div>
        </button>
        <AnimatePresence>
          {expanded && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="space-y-2 pb-3.5 pl-[30px] pr-3.5">
                <div className="rounded-[14px] bg-[var(--peach-tint)] px-3 py-2">
                  <p className="kicker mb-1 text-[var(--ember-ink)]">{t('highlights.betterLabel')}</p>
                  <p className="serif text-[14px] leading-[1.35] text-ink">{h.betterExpression}</p>
                </div>
                {analysis && (
                  <button
                    type="button"
                    onClick={() => setActiveAnalysis(analysis)}
                    className="text-[10.5px] text-[var(--text-body)] underline decoration-[var(--line-strong)] underline-offset-4"
                  >
                    {t('highlights.viewAnalysis')}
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
    <div className="flex flex-col gap-4 px-4 pb-24">
      {/* 复盘页的第一句必须是「你怎么样」，不是「先看建议」。
          上一版把口号放在最上面、把分数塞进第二张渐变块，读者先读了一句
          与他自己无关的话。现在顺序是：结论（分数）→ 习题 → 建议。
          渐变也一并去掉：一屏只有一处需要强调，用字号就够。 */}
      <div className="pt-4">
        <h2 className="serif text-[17px] leading-[1.15] tracking-[-0.2px] text-ink">{t('heading')}</h2>
        <p className="mt-[3px] text-[10.5px] text-[var(--faint)]">{t('subheading')}</p>
      </div>

      {/* 原型是一张三格读数：衬线大数字 + 10px 标签，没有「总分 /100 + 达标」。
          我们的数据只有三项通过率（没有句数），所以数字带 %，版式照原型走。 */}
      <Paper pad="none" className="mt-1 grid grid-cols-3 gap-1.5 p-3.5">
        <div>
          <b className="serif num block text-[28px] font-normal leading-none text-ink">
            {summary?.onePassRate ?? 0}
            <em className="ml-0.5 font-sans text-[11px] not-italic text-muted">%</em>
          </b>
          <span className="mt-1 block text-[10px] leading-snug text-muted">{t('metrics.onePass')}</span>
        </div>
        <div>
          <b className="serif num block text-[28px] font-normal leading-none text-ink">
            {summary?.promptedRate ?? 0}
            <em className="ml-0.5 font-sans text-[11px] not-italic text-muted">%</em>
          </b>
          <span className="mt-1 block text-[10px] leading-snug text-muted">{t('metrics.prompted')}</span>
        </div>
        <div>
          <b className="serif num block text-[28px] font-normal leading-none text-ink">
            {summary?.failedRate ?? 0}
            <em className="ml-0.5 font-sans text-[11px] not-italic text-muted">%</em>
          </b>
          <span className="mt-1 block text-[10px] leading-snug text-muted">{t('metrics.failed')}</span>
        </div>
      </Paper>
      <p className="-mt-1 text-center text-[10.5px] leading-relaxed text-[var(--faint)]">{t('pronunciationNote')}</p>

      {practiceData && <PracticePerformance data={practiceData} />}

      {isLoading ? (
        <div role="status" aria-label={t('heading')} className="divide-y divide-hairline border-t border-b border-hairline">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex animate-pulse items-start gap-2 px-3.5 py-3.5">
              <div className="mt-1 h-3 w-3 shrink-0 rounded-full bg-chip" />
              <div className="flex flex-1 flex-col gap-2">
                <div className="h-3.5 w-3/5 rounded-full bg-chip" />
                <div className="h-3 w-full rounded-full bg-chip" />
                <div className="h-3 w-4/5 rounded-full bg-chip" />
              </div>
            </div>
          ))}
        </div>
      ) : reviewError ? (
        <Paper pad="none" className="px-5 py-8 text-center">
          <p className="text-[13px] text-ink">{t('errors.loadFailed')}</p>
          <div className="mt-3 flex justify-center">
            <InkPill size="sm" onClick={() => setRetryTick((n) => n + 1)}>{t('errors.retry')}</InkPill>
          </div>
        </Paper>
      ) : highlights.length === 0 ? (
        <Paper pad="none" className="px-5 py-8 text-center">
          <p className="text-[13px] text-ink">{t('empty.title')}</p>
          <p className="mt-1 text-[11px] text-muted">{t('empty.description')}</p>
        </Paper>
      ) : (
        <>
          {issueList.length > 0 && (
            <div className="space-y-2">
              <SectionHead title={t('sections.issues')} meta={t('meta.count', { count: issueList.length })} className="mb-0" />
              {issueList.map((h, i) => renderHighlight(h, i, false))}
            </div>
          )}
          {polishList.length > 0 && (
            <div className="space-y-2 pt-1">
              <SectionHead title={t('sections.polish')} meta={t('meta.count', { count: polishList.length })} className="mb-0" />
              {polishList.map((h, i) => renderHighlight(h, i, true))}
            </div>
          )}
        </>
      )}

      {/* 与练习结果页同一条底栏：重练（退一步）在左、完成（进一步）在右。
          两个满宽按钮上下叠放时，读者要逐一看完两行才知道哪个是「走」。 */}
      {/* 底栏走 ActionDock：学习流程里导航整条不渲染，--bottom-reserve 归零，
          动作区自己落到底部，不用每页再算一遍 bottom 偏移 */}
      <ActionDock>
        <div className="flex flex-1 items-center gap-3">
          {retryIds.length > 0 && (
            <button
              type="button"
              onClick={() => onRetry(retryIds)}
              className="shrink-0 text-[12px] text-[var(--text-body)] underline decoration-[var(--line-strong)] underline-offset-4"
            >
              {t('retry', { count: retryIds.length })}
            </button>
          )}
          {/* 完成后回场景大纲而非 /scene/{id}：后者没有对应页面，直接拼出来只会 404 */}
          <InkPill wide onClick={() => router.push('/scene/' + sceneId + '/overview')}>
            {t('complete')}
          </InkPill>
        </div>
      </ActionDock>

      <AnimatePresence>
        {activeAnalysis && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={BOTTOM_SHEET_OVERLAY_CLASS + ' bg-black/40'} onClick={() => setActiveAnalysis(null)}>
            <div className={BOTTOM_SHEET_PANEL_CLASS + ' max-h-[80vh] overflow-y-auto px-5 pb-6 pt-5'} onClick={(e) => e.stopPropagation()}>
              <div className="mb-4 flex items-center justify-between">
                <h3 className="serif text-[17px] leading-[1.15] tracking-[-0.2px] text-ink">{t('sheet.title')}</h3>
                <button
                  onClick={() => setActiveAnalysis(null)}
                  aria-label={t('sheet.close')}
                  className="text-[18px] leading-none text-[var(--faint)]"
                >
                  ×
                </button>
              </div>
              <p className="serif mb-3 text-[15px] leading-[1.35] text-ink">{activeAnalysis.userText}</p>
              <div className="space-y-1.5 text-[11.5px] text-[var(--muted)]">
                <p>{activeAnalysis.semanticPass ? t('sheet.semanticPass') : t('sheet.semanticFail')}</p>
                {activeAnalysis.expression.issue && <p>{t('sheet.expressionIssue', { issue: activeAnalysis.expression.issue })}</p>}
                {activeAnalysis.expression.betterExpression && <p>{t('sheet.betterExpression', { better: activeAnalysis.expression.betterExpression })}</p>}
                {activeAnalysis.pronunciation && <p>{t('sheet.pronunciationScore', { score: activeAnalysis.pronunciation.pronunciationScore })}</p>}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
