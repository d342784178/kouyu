'use client'

/**
 * PracticeStage —— 第五阶段（子场景练习）
 *
 * 三种题型，两种判定方式（设计文档 4.10）：
 * - LISTENING：封闭答案空间，选项索引硬判。听没听懂只有四个选项，不需要模型。
 * - CONTROLLED_OUTPUT / FREE_OUTPUT：开放答案空间，语义判定交 LLM judge。
 *   程序**不做字符串比对**——acceptedResponses 是正例 few-shot，不是穷举答案表。
 *
 * 每次作答都 POST /api/practice/attempt，服务端落 practice_attempts。
 * 复盘要按真实作答序列重建，所以提示级别与重试次数必须一起存，UI 也要显示：
 * 学习者得知道自己是在"自己想出来的"还是"靠支架拼出来的"。
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import EmptyState from '@/components/ui/EmptyState'
import { LoadingSpinner } from '@/components/Loading'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import { motion, AnimatePresence } from 'framer-motion'
import { AudioButton } from '@/components/ui/AudioButton'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { handleQuotaResponse, isUnauthorizedResponse, redirectToLogin } from '@/lib/auth/client-guard'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import { ClickableText } from '@/components/vocab/ClickableText'
import type {
  PracticeQuestion,
  ListeningQuestion,
  ControlledOutputQuestion,
  FreeOutputQuestion,
  SceneHeaderInfo,
} from '@/types'
import { findVocabularyHints, type VocabularyHint } from '@/lib/scene-learning/word-hint'
import { derivePracticeScore, MIN_PASS_RATE, nextQuestionIndex } from '@/lib/scene-learning/practice-score'
import { roleFacts } from '@/lib/scene-learning/practice-guidance'
import { practiceTypeLabel } from '../practice-labels'
import { createPracticeCopy, type PracticeTranslator } from '../practice-i18n'
import { visibleSupportOverlay } from '@/app/_shared/i18n/locale-support'
import { StudyFlowHeader } from './StudyFlowBar'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { useBackGuard } from '@/hooks/useBackGuard'
import { useHistoryBack } from '@/hooks/useHistoryBack'

// 提示只给一句思路（hint）；原第 2 档直接展示 acceptedResponses[0] 等于把整句答案递出去。
const MAX_HINT_LEVELS = 1

type Verdict = 'correct' | 'incorrect' | 'skipped'

interface PracticeStageProps {
  subSceneId: string
  onProceed: () => void
  sceneName?: string
  sceneId?: string
  /** 本节词表：用于在题面上标「本题会用到」，把学过的词拉回练习 */
  vocabulary?: VocabularyHint[]
  /** 场景大纲同源页头信息（眉标 + 标题） */
  sceneHeader: SceneHeaderInfo
  /** /train 首屏由 Server Component 注入的题目，注入后不再发练习拉取请求 */
  initialQuestions?: PracticeQuestion[]
  /** 已废弃：页头不再展示场景序号；保留可选仅为兼容旧调用方 */
  subSceneIndex?: number
  totalSubScenes?: number
}

interface JudgeResponse {
  evaluated?: boolean
  verdict?: Verdict
  completed?: boolean
  missingSlots?: string[]
  reasoning?: string
  correctOptionId?: string
  message?: string
}

interface AnswerFeedback {
  verdict: Verdict
  reasoning: string
  missingSlots: string[]
  correctOptionId?: string
}

/** 完成页要复现「学习者当时说了什么、用了几级提示」，否则错题列表只剩对方台词。 */
interface QuestionMeta {
  answer: string
  hintLevel: number
}

type DoneHandler = (verdict: Verdict, meta: QuestionMeta) => void

/** 把反馈卡滚进滚动容器。页面不得直接调用元素的自动滚动 API（boundary-check 硬规则），
 * 这里只对容器做 scrollTo，并按矩形差计算位置，否则反馈会停在折叠线以下。 */
function revealInScroller(el: HTMLElement | null) {
  if (!el) return
  const scroller = el.closest<HTMLElement>('[data-practice-scroll]')
  if (!scroller) return
  const elRect = el.getBoundingClientRect()
  const scRect = scroller.getBoundingClientRect()
  const top = scroller.scrollTop + (elRect.top - scRect.top) - 12
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}


// ============================================================
// 音频按钮由 L2 共享件 AudioButton 渲染，播放实现只在播放层（页面不 new Audio）
// ============================================================

/**
 * 题面音频的播放接口。
 *
 * 判断与播放都委托给播放层：有录音就播录音，没有录音才合成文本。页面只负责
 * 回答「这段音频属于哪个来源」，不再持有任何播放状态机——录音坏掉时按钮显示
 * 错误态并可重试，而不是把失败伪装成「音频准备中」。
 */
interface AudioControls {
  stateOf: (audioUrl: string | null | undefined, text: string) => AudioButtonState
  onToggle: (audioUrl: string | null | undefined, text: string) => void
}

/** 底部导航的「上一题」圆钮：与精学页「上一句」同款，禁用态仍占位，位置恒定。 */
function PrevQuestionButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const t = useTranslations('learn.practice')
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={t('prevAria')}
      data-testid="practice-prev"
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--hairline)] bg-[var(--card)] text-[var(--text-body)] transition-colors duration-200 hover:bg-[var(--canvas)] active:translate-y-px disabled:opacity-35"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m14.5 6-6 6 6 6" />
      </svg>
    </button>
  )
}

// ============================================================
// 通用：对方说的话
// ============================================================

function PartnerLine({
  text,
  translation,
  audioUrl,
  audio,
  sceneName,
  sceneId,
  reveal,
}: {
  text: string
  /** 中性译文字段（仅 zh 传入；en 为空串，不渲染译文行）。 */
  translation?: string
  audioUrl?: string | null
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  reveal: boolean
}) {
  const t = useTranslations('learn.practice')
  const audioState = audio.stateOf(audioUrl, text)
  const isError = audioState === 'error'

  /**
   * 听力题在「还没听」时，这一块只回答一个问题：点哪里听。
   * 它和题干、选项同处一张白卡，不再套第二层底框——一道题里切出「卡中卡」，
   * 播放键与说明会看起来像另一道题。现在靠留白、字重和一圈柔和投影把播放键立起来。
   */
  if (!reveal) {
    return (
      <div className="mt-3.5 flex items-center gap-3">
        <AudioButton
          size="md"
          className="shadow-paper"
          label={isError ? t('audio.retryAria') : t('audio.playOtherAria')}
          state={audioState}
          onClick={() => audio.onToggle(audioUrl, text)}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium leading-snug text-[var(--text-body)]">
            {isError ? t('audio.unavailableTitle') : t('audio.tapToListenTitle')}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--faint)]">
            {isError ? t('audio.retrySub') : t('audio.replayHintSub')}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-[var(--faint)]">{t('audio.speakerLabel')}</span>
        <span aria-hidden className="h-px flex-1 bg-[var(--chip)]" />
        <AudioButton
          variant="chip"
          label={isError ? t('audio.retryAria') : t('audio.playThisAria')}
          state={audioState}
          onClick={() => audio.onToggle(audioUrl, text)}
        >
          {t('audio.play')}
        </AudioButton>
      </div>
      <ClickableText
        text={text}
        sceneName={sceneName}
        sceneId={sceneId}
        className="mt-2.5 block text-[17px] font-medium leading-snug text-[var(--ink)]"
      />
      {translation && <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--faint)]">{translation}</p>}
      {isError && <p className="mt-2 text-[11px] leading-relaxed text-[var(--err)]">{t('audio.unavailableInline')}</p>}
    </div>
  )
}

// ============================================================
// 题型一：LISTENING（选项索引硬判）
// ============================================================

function ListeningView({
  question,
  audio,
  sceneName,
  sceneId,
  onDone,
  onPrev,
  canPrev,
}: {
  question: ListeningQuestion
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onDone: DoneHandler
  onPrev: () => void
  canPrev: boolean
}) {
  const t = useTranslations('learn.practice')
  const tPractice = useTranslations('practice')
  const locale = useLocale()
  const copy = createPracticeCopy(tPractice as unknown as PracticeTranslator)
  const [selected, setSelected] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [attemptNo, setAttemptNo] = useState(1)
  const [errorMsg, setErrorMsg] = useState('')
  const feedbackRef = useRef<HTMLDivElement | null>(null)

  const audioState = audio.stateOf(question.audioUrl, question.speakerText ?? '')
  const correctOption = question.intentOptions.find((o) => o.isCorrect || o.id === feedback?.correctOptionId)
  const picked = question.intentOptions.find((o) => o.id === selected)

  /**
   * 答错不等于交卷。此前选项在首击后永久 disabled，误触也没有回头路；
   * 现在「再听一遍，再选一次」重置选择并记一次新的 attempt，学习动作才完整。
   */
  useEffect(() => {
    if (feedback) revealInScroller(feedbackRef.current)
  }, [feedback])

  const submit = useCallback(
    async (optionId: string) => {
      if (selected || submitting) return
      setSelected(optionId)
      setSubmitting(true)
      setErrorMsg('')
      try {
        const res = await fetch('/api/practice/attempt?locale=' + encodeURIComponent(locale), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-app-locale': locale },
          body: JSON.stringify({ questionId: question.id, rawAnswer: optionId, hintLevel: 0, attemptNo }),
        })
        // 会话在页面打开期间失效：401 按未登录处理，带到登录页而不是显示“再试一次”
        if (isUnauthorizedResponse(res)) {
          setSelected(null)
          redirectToLogin()
          return
        }
        if (await handleQuotaResponse(res)) {
          setSelected(null)
          setErrorMsg('本月额度已用完，请联系管理员')
          return
        }
        const data: JudgeResponse = await res.json()
        // 没判到 ≠ 判错：不能因为网络抖一下就把本题记成真实错误。
        if (!res.ok || data.evaluated === false) {
          setSelected(null)
          setErrorMsg(data.message ?? t('listening.retryFailed'))
          return
        }
        setFeedback({
          verdict: data.verdict ?? 'incorrect',
          reasoning: data.reasoning ?? '',
          missingSlots: [],
          correctOptionId: data.correctOptionId,
        })
        setReveal(true)
      } catch {
        setSelected(null)
        setErrorMsg(t('listening.networkError'))
      } finally {
        setSubmitting(false)
      }
    },
    [question.id, selected, submitting, attemptNo, locale, t]
  )

  const skip = useCallback(async () => {
    try {
      await fetch('/api/practice/attempt?locale=' + encodeURIComponent(locale), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-app-locale': locale },
        body: JSON.stringify({ questionId: question.id, rawAnswer: '', hintLevel: 0, attemptNo, skip: true }),
      })
    } catch {
      /* 跳过失败不阻塞学习 */
    }
    onDone('skipped', { answer: '', hintLevel: 0 })
  }, [question.id, attemptNo, onDone, locale])

  const retry = useCallback(() => {
    setFeedback(null)
    setSelected(null)
    setErrorMsg('')
    setAttemptNo((n) => n + 1)
    // 再听一遍就要真的「再听」：把原文收回去，否则第二次是照着念。
    if (audioState !== 'error') setReveal(false)
  }, [audioState])

  const next = useCallback(() => {
    onDone(feedback?.verdict ?? 'skipped', { answer: picked?.text ?? '', hintLevel: 0 })
  }, [feedback, onDone, picked])

  const correct = feedback?.verdict === 'correct'

  // 单卡流：整道题装在一张白卡里，靠 1px 分隔线分段，而不是五张同样白的卡抢位置。
  // 卡内顺序固定为「题型 → 题干 → 对方说 → 选项 → 判定」，作答区位置因此恒定。
  return (
    <div className="flex flex-1 flex-col px-5 pt-3 pb-0">
      <div className="rounded-[20px] bg-[var(--card)] px-4 pb-1.5 pt-3.5 shadow-paper">
        <div className="flex items-center gap-2">
          {/* 原型 .qtype：10/600 余烬橙 + ✦ 火花，不是灰底 chip；
              题型是「这一题属于哪一类」的眉标，不该和下面的「提示」抢同一副胶囊 */}
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--ember)]">
            <span aria-hidden className="text-[var(--ember)]">
              ✦
            </span>
            {practiceTypeLabel(question.type, t)}
          </span>
        </div>

        <p className="mt-2.5 text-[15px] font-medium leading-[1.55] text-[var(--ember-ink)]">{t('listening.prompt')}</p>

        <PartnerLine
          text={question.speakerText ?? ''}
          translation={visibleSupportOverlay(locale, question.speakerTextTranslation) ?? ''}
          audioUrl={question.audioUrl}
          audio={audio}
          sceneName={sceneName}
          sceneId={sceneId}
          reveal={reveal}
        />

        {/* 原文只在两种情况出现：作答之后，或者录音确实坏了。否则听力题会退化成阅读题。 */}
        {!reveal && audioState === 'error' && (
          <button type="button" onClick={() => setReveal(true)} className="mt-2 text-[12px] text-[var(--ember-ink)] underline underline-offset-2">
            {t('listening.revealOriginal')}
          </button>
        )}

        {/* 选项带序号：四个选项是同一道题的四个位置，序号让「我选了第几个」可被指认，
            也让重听重选时眼睛能回到原处。选项之间用分隔线而不是四个圆角块，
            因为它们是同一道题的四个候选，不是四张卡。 */}
        <div className="mt-3" role="group" aria-label={t('listening.optionsGroupAria')}>
        {question.intentOptions.map((opt, i) => {
          const isSelected = selected === opt.id
          const isCorrect = feedback ? (feedback.correctOptionId ? feedback.correctOptionId === opt.id : opt.isCorrect) : false
          const dimmed = !!feedback && !isCorrect && !isSelected
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!!feedback || submitting}
              aria-pressed={isSelected}
              onClick={() => submit(opt.id)}
              className={
                'flex w-full items-center gap-3 border-t border-[var(--hairline)] py-3 text-left transition-colors ' +
                (dimmed ? 'opacity-50' : '') +
                (isSelected && !feedback ? ' bg-[var(--chip)]' : '')
              }
            >
              <span
                aria-hidden
                className={
                  'flex h-6 w-6 flex-none items-center justify-center rounded-full text-[11.5px] font-semibold ' +
                  (isCorrect
                    ? 'bg-[var(--ok)] text-white'
                    : feedback && isSelected
                      ? 'bg-[var(--err)] text-white'
                      : 'bg-[var(--canvas)] text-[var(--faint)]')
                }
              >
                {isCorrect ? '✓' : feedback && isSelected ? '✗' : String.fromCharCode(65 + i)}
              </span>
              <span
                className={
                  'flex-1 text-[14.5px] leading-snug ' +
                  (isCorrect ? 'font-semibold text-[var(--ok)]' : dimmed ? 'text-[var(--tick)]' : 'text-[var(--ember-ink)]')
                }
              >
                {opt.text}
              </span>
              <span
                aria-hidden
                className={
                  'h-4 w-4 flex-none rounded-full border-[1.5px] ' +
                  (isCorrect
                    ? 'border-[var(--ok)] bg-[var(--ok)]'
                    : feedback && isSelected
                      ? 'border-[var(--err)] bg-[var(--err)]'
                      : isSelected
                        ? 'border-[var(--ember)] bg-[var(--ember)]'
                        : 'border-[var(--hairline)]')
                }
              />
            </button>
          )
        })}
        </div>

        {errorMsg && (
          <p role="alert" className="mt-2 text-[12px] text-[var(--err)]">
            {errorMsg}
          </p>
        )}

        {/* 判定长在这张卡里，不另开一张：它与这条题干是同一件事的两面，
            分到两张卡里读者要先找「结论在哪」，再回想「结论说的是哪道题」。 */}
        {feedback && (
          <div ref={feedbackRef} role="status" aria-live="polite" className="mt-3 border-t border-[var(--hairline)] pt-3">
            <div className="flex items-center gap-2">
              <span
                aria-hidden
                className={'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white ' + (correct ? 'bg-[var(--ok)]' : 'bg-[var(--err)]')}
              >
                {correct ? '✓' : '✗'}
              </span>
              <b className={'text-[14px] font-semibold ' + (correct ? 'text-[var(--ok)]' : 'text-[var(--err)]')}>
                {correct ? t('listening.correct') : t('listening.incorrect')}
              </b>
            </div>
            {!correct && correctOption && (
              <p className="mt-2 text-[13px] text-[var(--text-body)]">
                <span className="text-[var(--faint)]">{t('listening.correctAnswerLabel')}</span>
                <b className="font-semibold text-[var(--ink)]">{correctOption.text}</b>
              </p>
            )}
            {feedback.reasoning && (
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--faint)]">{copy.humanizeJudgeText(feedback.reasoning)}</p>
            )}
          </div>
        )}
      </div>

      {/* mt-auto 把操作栏推到容器底：sticky 只在滚动时生效，内容不足一屏时
          它会停在内容后面，看起来像悬在半空。 */}
      <div className="relative sticky bottom-0 mt-auto -mx-5 px-4 pb-[14px] pt-2">
        <div aria-hidden className="bottom-fade pointer-events-none absolute inset-x-0 bottom-0 -z-10" />
        <div className="dock">
        <PrevQuestionButton onClick={onPrev} disabled={!canPrev} />
        {!feedback ? (
          <button type="button" onClick={skip} className="inline-flex h-11 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap rounded-[12px] border border-[var(--hairline)] bg-[var(--card)] px-3 text-[13px] font-semibold leading-none text-[var(--text-body)] transition-colors duration-200 hover:bg-[var(--canvas)] active:translate-y-px">
            {t('listening.skip')}
          </button>
        ) : (
          <button
            type="button"
            onClick={retry}
            className="h-11 basis-2/5 rounded-[15px] border border-[var(--hairline)] bg-[var(--card)] text-[13.5px] font-semibold text-[var(--text-body)]"
          >
            {t('listening.retryAudio')}
          </button>
        )}
        <button
          type="button"
          disabled={!feedback}
          onClick={next}
          className={
            'h-11 rounded-[15px] text-[13px] font-semibold transition-colors ' +
            (feedback
              ? 'flex-1 bg-[var(--ember)] text-white shadow-float active:bg-[var(--ember-ink)]'
              : 'ml-auto bg-[var(--line-strong)] px-5 text-[var(--tick)]')
          }
        >
          {t('listening.next')}
        </button>
        </div>
      </div>
    </div>
  )
}

// ============================================================
// 题型二/三：CONTROLLED_OUTPUT / FREE_OUTPUT（LLM judge）
// ============================================================

function OpenOutputView({
  question,
  audio,
  sceneName,
  sceneId,
  onDone,
  onPrev,
  canPrev,
}: {
  question: ControlledOutputQuestion | FreeOutputQuestion
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onDone: DoneHandler
  onPrev: () => void
  canPrev: boolean
}) {
  const t = useTranslations('learn.practice')
  const tPractice = useTranslations('practice')
  const locale = useLocale()
  const copy = createPracticeCopy(tPractice as unknown as PracticeTranslator)
  const isControlled = question.type === 'CONTROLLED_OUTPUT'
  const scaffold = isControlled ? (question as ControlledOutputQuestion).scaffold : null
  const hintText = isControlled ? (question as ControlledOutputQuestion).hint : ''
  const truth = question.slotTruth ?? {}
  // Functional productions ask the learner to choose and realize the communicative action themselves.
  // Their judge-only target expressions are not pre-supplied facts; listing labels or truth here would script the answer.
  const isFunctionalProduction = question.type === 'FREE_OUTPUT' && question.taskKind === 'functional_realization'
  const allFacts = isFunctionalProduction ? [] : roleFacts(question.requiredSlots ?? [], truth)
  // 只展示词表认识的要点：未收录的槽位名不是给人看的（占位「这一项」也是噪声）。
  const facts = allFacts
    .map((fact) => ({ ...fact, label: copy.slotLabelForLearner(fact.slot, fact.value) }))
    .filter((fact): fact is typeof fact & { label: string } => !!fact.label)

  const [answer, setAnswer] = useState('')
  const [slotValues, setSlotValues] = useState<Record<string, string>>({})
  const [hintLevel, setHintLevel] = useState(0)
  const [attemptNo, setAttemptNo] = useState(1)
  const [feedback, setFeedback] = useState<AnswerFeedback | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [typing, setTyping] = useState(false)
  const feedbackRef = useRef<HTMLDivElement | null>(null)

  // 只用于显示句型里的空槽与已选词；不再提供「把整句填进回答框」——学习者要自己把整句说出来。
  const composed = useMemo(() => {
    if (!scaffold) return ''
    return scaffold.template.replace(/\{(\w+)\}/g, (_m, name: string) => slotValues[name] || '___')
  }, [scaffold, slotValues])

  /**
   * 选错词要当场指出来。
   *
   * 候选词现在是「选项」：2-3 个里只有一个符合情境，其余是同类冲突值。学习者选了
   * 错的那个，句子照样语法正确，判定器只会说「还没说到 用餐人数」——他听到的是
   * 「信息没传达到」，而真实原因是「你挑错了选项」。不点明这一点，学习者会以为
   * 系统没听懂自己说的话，下一次还会犯同一个错。
   */
  const mispicks = useMemo(() => {
    if (!feedback || !scaffold) return []
    const labelOf = new Map(allFacts.map((f) => [f.slot, copy.slotLabelForLearner(f.slot, f.value)]))
    return scaffold.slots
      .map((slot) => ({
        name: slot.name,
        label: labelOf.get(slot.name) ?? null,
        picked: (slotValues[slot.name] ?? '').trim(),
        want: String(truth[slot.name] ?? '').trim(),
      }))
      .filter((x) => x.picked && x.want && x.picked.toLowerCase() !== x.want.toLowerCase())
  }, [feedback, scaffold, allFacts, slotValues, truth, copy])

  const { isSupported, isRecording, startRecording, stopRecording, browserCompatibility } = useSpeechRecognition({
    onResult: (text: string) => {
      const next = text.trim()
      if (!next) return
      // 每次录音识别结果覆盖上一次，不把多次录音拼接成一段
      setAnswer(next)
      setErrorMsg('')
    },
    onError: (msg: string) => setErrorMsg(msg),
    lang: 'en-US',
  })
  // 每次点击录音递增，给一次性涟漪换 key 重放动画；不 remount 按钮，保住焦点。
  const [tapKey, setTapKey] = useState(0)

  useEffect(() => {
    if (!isSupported && browserCompatibility.unsupportedReason) setTyping(true)
  }, [isSupported, browserCompatibility])

  useEffect(() => {
    if (feedback) revealInScroller(feedbackRef.current)
  }, [feedback])

  /**
   * 判定失败（evaluated:false）与网络错误都不算一次作答：前者不消耗 attempt，
   * 后者不清空学习者已经说/写的内容。旧实现里答错就清空 answer，等于惩罚
   * 「愿意再改一次」的人。
   */
  const submit = useCallback(
    async (skip = false) => {
      if (submitting) return
      const rawAnswer = skip ? '' : answer.trim()
      if (!skip && !rawAnswer) {
        setErrorMsg(t('open.emptyAnswerError'))
        return
      }
      const nextAttempt = feedback ? attemptNo + 1 : attemptNo
      setSubmitting(true)
      setErrorMsg('')
      try {
        const res = await fetch('/api/practice/attempt?locale=' + encodeURIComponent(locale), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-app-locale': locale },
          body: JSON.stringify({ questionId: question.id, rawAnswer, hintLevel, attemptNo: nextAttempt, skip }),
        })
        if (isUnauthorizedResponse(res)) {
          redirectToLogin()
          return
        }
        if (await handleQuotaResponse(res)) {
          setErrorMsg('本月额度已用完，请联系管理员')
          return
        }
        const data: JudgeResponse = await res.json()

        if (!res.ok || data.evaluated === false) {
          setErrorMsg(data.message ?? t('open.retryFailed'))
          return
        }

        if (skip) {
          onDone('skipped', { answer: '', hintLevel })
          return
        }

        if (feedback) setAttemptNo(nextAttempt)
        setFeedback({
          verdict: data.verdict ?? (data.completed ? 'correct' : 'incorrect'),
          reasoning: data.reasoning ?? '',
          missingSlots: data.missingSlots ?? [],
        })
      } catch {
        setErrorMsg(t('open.networkError'))
      } finally {
        setSubmitting(false)
      }
    },
    [answer, submitting, question.id, hintLevel, attemptNo, feedback, onDone, locale, t]
  )

  const handleHint = useCallback(() => {
    setHintLevel((n) => Math.min(MAX_HINT_LEVELS, n + 1))
  }, [])

  const sample = question.acceptedResponses?.[0]

  const correct = feedback?.verdict === 'correct'

  // 单卡流：与听力题同一套骨架——题型行、情境、对方说、句型、提示、回答、判定
  // 依次排在一张卡里，用 1px 分隔线断段。学习者一屏读完这一题，且回答框的位置
  // 永远在卡的下半部，不会因为情境变长就被推出屏幕。
  return (
    <div className="flex flex-1 flex-col px-5 pt-3 pb-0">
      <div className="rounded-[22px] bg-[var(--card)] p-[14px] shadow-paper">
        <div className="flex items-center gap-2">
          {/* 原型 .qtype：10/600 余烬橙 + ✦ 火花，不是灰底 chip；
              题型是「这一题属于哪一类」的眉标，不该和下面的「提示」抢同一副胶囊 */}
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--ember)]">
            <span aria-hidden className="text-[var(--ember)]">
              ✦
            </span>
            {practiceTypeLabel(question.type, t)}
          </span>
          {/* 这一轮谁先开口决定学习者要不要给开场白。没有「对方说」这一块时（user_asks），
              不写一句提示，学习者会以为自己漏看了对方的台词。 */}
          {question.dialogueMode === 'user_asks' && (
            <span className="ml-auto text-[10px] text-[var(--muted)]">{t('open.leadFirst')}</span>
          )}
        </div>

        {/* 情境先于要求：学习者得先知道「我有什么信息」，否则练习退化成猜剧本——
            语法正确也可能因为猜错事实被判错。 */}
        <p className="serif mt-[9px] text-[17px] leading-[1.42] tracking-[-0.15px] text-[var(--ink)]">
          {question.situation}
        </p>
        {facts.length > 0 && (
          <p className="mt-[9px] border-t border-[var(--hairline)] pt-[9px] text-[11px] leading-[1.55] text-[var(--muted)]">
            <span className="text-[var(--faint)]">{t('open.factsPrefix')}{' '}</span>
            {facts.map((fact, factIndex) => (
              <span key={fact.slot}>
                {/* 词表没收录的槽位不显示名字：题库槽位名是生成模型自由命名的，
                    直接画出来（seating_preference / dish_attribute）对学习者只是噪声。 */}
                {/* 只给中文要点，不把英文真值抄在题面上：以前把 London / CA839 直接印出来，
                    学习者只要把 chip 里的词填进空位、读一遍整句就能通过，题的难度全在认字。 */}
                <span className="mr-1.5 inline-block h-1 w-1 translate-y-[-2px] rounded-full bg-[var(--tick)]" aria-hidden />
                <b className="font-semibold text-[var(--text-body)]">
                  {fact.label}
                </b>
              </span>
            ))}
          </p>
        )}

      {/* 只有对方先开口的回合才有「对方说」。学习者先开口时，他必须先自己说出
          开场白；把学习者台词当对方台词摆出来，整道题会读成「对方说了我要说的话」。 */}
      {question.dialogueMode === 'user_responds' && question.speakerText && (
        <PartnerLine
          text={question.speakerText}
          translation={visibleSupportOverlay(locale, question.speakerTextTranslation) ?? ''}
          audioUrl={question.audioUrl ?? null}
          audio={audio}
          sceneName={sceneName}
          sceneId={sceneId}
          reveal
        />
      )}

      {/* 句型支架：空槽用虚线占位而不是「___」。占位符是给程序看的记号，
          学习者看到的是「这里还缺一个词」，虚线块比下划线更能表达这个意思。 */}
      {/* 句型与候选默认收起：先让学习者自己组织整句，卡住了再点「要一点提示」。
          支架一上来就铺在题面上，等于把「说」降级成「照着念」。 */}
      {isControlled && scaffold && hintLevel >= 1 && (
        <div className="mt-3 border-t border-[var(--hairline)] pt-3">
          <p className="text-[11px] text-[var(--faint)]">{t('open.scaffoldLead')}</p>
          <p className="mt-1.5 text-[15.5px] leading-[1.75] text-[var(--ink)]">
            {composed.split(/(___)/).map((part, i) =>
              part === '___' ? (
                <span key={i} className="mx-0.5 inline-block min-w-[58px] rounded-md border border-dashed border-[var(--line-strong)] bg-[var(--chip)] px-2 text-center align-baseline text-[13px] text-[var(--faint)]">
                  {t('open.blank')}
                </span>
              ) : (
                <span key={i}>{part}</span>
              )
            )}
          </p>
          <div className="mt-3 space-y-2.5 border-t border-[var(--hairline)] pt-3">
            {scaffold.slots.map((slot, slotIndex) => {
              // 候选词是「选哪个实参」的选项，不是自动填好的答案：2-3 个里只有一个是情境事实，
              // 其余是同类的干扰项。学习者要先读懂「你要说清楚」的事实，再把整句说出来。
              const options = slot.candidates
              const picked = slotValues[slot.name]
              return (
                <div key={slot.name}>
                  <p className="text-[11px] text-[var(--faint)]">
                    {copy.scaffoldSlotLabel(slot.name, slotIndex, truth[slot.name])}
                    {!picked && <span className="ml-1 text-[var(--tick)]">{t('open.slotNotChosen')}</span>}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {options.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSlotValues((prev) => ({ ...prev, [slot.name]: c }))}
                        aria-pressed={picked === c}
                        className={
                          'h-8 rounded-full px-3 text-[12.5px] transition-colors ' +
                          (picked === c
                            ? 'bg-[var(--ember)] font-semibold text-white'
                            : 'bg-[var(--chip)] text-[var(--text-body)] active:bg-[var(--chip)]')
                        }
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--faint)]">{t('open.scaffoldNote')}</p>
        </div>
      )}

      {/* 提示是「要不要帮忙」的开关，不该和回答输入框抢同一块视觉重量。
          提示内容用左竖线标记，像批注，不像正文。 */}
      {isControlled && hintLevel >= 1 && (
        <div className="mt-3 border-t border-[var(--hairline)] pt-3">
          {hintLevel >= 1 && hintText && (
            <div className="mt-2 rounded-r-[10px] border-l-2 border-[var(--ember)] bg-[var(--peach-tint)] px-3 py-2.5">
              <p className="text-[12px] leading-relaxed text-[var(--ember-ink)]">{hintText}</p>
            </div>
          )}
        </div>
      )}

      </div>

      {/* 提示开关：原型 `.hint-row` 在卡片**之外**（padding 10px 2px 0），
          它是「要不要帮忙」的行为开关，不是题面的一部分，放卡里会和题型眉标抢视线。 */}
      {isControlled && (
        <div className="flex items-center gap-2 px-0.5 pt-[10px]">
          <span className="chip h-7 px-[9px] text-[10.5px]">{t('open.hintCounter', { level: hintLevel, max: MAX_HINT_LEVELS })}</span>
          {hintLevel < MAX_HINT_LEVELS ? (
            <button
              type="button"
              onClick={handleHint}
              className="text-[10.5px] text-[var(--muted)] underline-offset-2 hover:underline"
            >
              {t('open.askHint')}
            </button>
          ) : (
            <span className="text-[10.5px] text-[var(--tick)]">{t('open.hintUsedUp')}</span>
          )}
        </div>
      )}

      {/* 回答区：原型 `.answer-zone` 是居中的竖排——label 行、84px 墨色录音球、
          「点一下，说出你的回答」、「跳过这题」。语音与打字仍是同一输入的两种入口。 */}
      <div className="mt-[12px] flex flex-col items-center gap-[9px]">
        <div className="flex w-full items-baseline justify-between">
          <span className="text-[11px] text-[var(--muted)]">
            {t('open.yourAnswer')}{attemptNo > 1 ? ` ${t('open.attemptSuffix', { attempt: attemptNo })}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setTyping((v) => !v)}
            className="text-[10.5px] text-[var(--muted)] underline decoration-[var(--tick)] decoration-1 underline-offset-[2px]"
          >
            {typing ? t('open.switchToVoice') : t('open.switchToTyping')}
          </button>
        </div>

        {typing ? (
          <textarea
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value)
              if (errorMsg) setErrorMsg('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void submit(false)
              }
            }}
            rows={3}
            placeholder={t('open.placeholder')}
            className="w-full rounded-[16px] border border-[var(--hairline)] bg-[var(--card)] px-3.5 py-3 text-[14px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--tick)] focus:border-[var(--tick)] focus:outline-none"
          />
        ) : (
          <div className="flex w-full flex-col items-center gap-[9px]">
            <div className="relative grid h-[84px] w-[84px] flex-none place-items-center">
              {isRecording && (
                <span
                  aria-hidden
                  className="recording-animation pointer-events-none absolute inset-[-7px] rounded-full bg-[rgba(240,122,59,.14)]"
                />
              )}
              <button
                type="button"
                aria-label={isRecording ? t('open.stopRecordingAria') : t('open.startRecordingAria')}
                onClick={() => {
                  setTapKey((k) => k + 1)
                  if (isRecording) stopRecording()
                  else startRecording()
                }}
                disabled={submitting}
                className={
                  'relative grid h-[84px] w-[84px] place-items-center rounded-full transition-[transform,background-color,box-shadow] duration-150 active:scale-[.94] disabled:opacity-50 ' +
                  (isRecording
                    ? 'bg-[var(--ember)] text-white mic-orb-glow--recording'
                    : 'bg-[var(--ink)] text-[var(--on-ink)] mic-orb-glow')
                }
              >
                {tapKey > 0 && (
                  <span
                    key={tapKey}
                    aria-hidden
                    className="mic-tap pointer-events-none absolute inset-[-4px] rounded-full border-2 border-[var(--ember)]"
                  />
                )}
                {isRecording ? (
                  <span className="flex h-6 items-end gap-[3px]" aria-hidden="true">
                    {[0, 0.16, 0.32].map((delay) => (
                      <span
                        key={delay}
                        className="audio-eq-bar w-[3px] rounded-full bg-current"
                        style={{ height: '100%', animationDelay: `${delay}s` }}
                      />
                    ))}
                  </span>
                ) : (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                  </svg>
                )}
              </button>
            </div>
            <p className="text-[10.5px] text-[var(--faint)]">
              {isRecording ? t('open.recordingCaption') : t('open.idleCaption')}
            </p>
            {/* 识别结果要留在屏幕上：学习者得能看见「系统听到了什么」，
                否则说不清是没说对还是没被听清。 */}
            {answer && (
              <p className="w-full rounded-[12px] bg-[var(--chip)] px-3 py-2.5 text-[14px] leading-relaxed text-[var(--ink)]">
                {answer}
              </p>
            )}
          </div>
        )}

        {/* 原型把「跳过这题」放在回答区末尾（.skip-line），不是放到底部操作栏里——
            它是退路，用文字链就够，不该和主按钮抢同一行。 */}
        {!feedback && (
          <button
            type="button"
            onClick={() => submit(true)}
            disabled={submitting}
            className="mt-2.5 text-[10.5px] text-[var(--faint)] underline-offset-2 hover:underline disabled:opacity-50"
          >
            {t('open.skip')}
          </button>
        )}
        {errorMsg && (
          <p role="alert" className="mt-2 text-[12px] text-[var(--err)]">
            {errorMsg}
          </p>
        )}
      </div>

      {feedback && (
        <div
          ref={feedbackRef}
          role="status"
          aria-live="polite"
          className="mt-3 border-t border-[var(--hairline)] pt-3"
        >
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className={'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white ' + (correct ? 'bg-[var(--ok)]' : 'bg-[var(--err)]')}
            >
              {correct ? '✓' : '✗'}
            </span>
            <b className={'text-[14px] font-semibold ' + (correct ? 'text-[var(--ok)]' : 'text-[var(--err)]')}>
              {correct ? t('open.correctHeading') : t('open.incorrectHeading')}
            </b>
          </div>
          {/* 缺什么用标签列出来，而不是一句话里顿号连缀：
              学习者要的是「哪几项还没说」，不是一句通顺的抱怨。 */}
          {mispicks.length > 0 && (
            <div className="mt-2.5 space-y-1">
              {mispicks.map((x) => (
                <p key={x.name} className="text-[12px] leading-relaxed text-[var(--err)]">
                  {x.label
                    ? t('open.mispickWithLabel', { picked: x.picked, label: x.label, want: x.want })
                    : t('open.mispickPlain', { picked: x.picked, want: x.want })}
                </p>
              ))}
            </div>
          )}
          {feedback.missingSlots.some((s) => copy.slotLabelForLearner(s, truth[s]) !== null) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-[var(--faint)]">{t('open.missingPrefix')}</span>
              {feedback.missingSlots.map((s) => {
                const label = copy.slotLabelForLearner(s, truth[s])
                // 词表没收录的槽位不画占位：它既没告诉学习者缺什么，也泄漏实现词。
                return label === null ? null : (
                  <span key={s} className="rounded-full bg-[var(--err-tint)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--err)]">
                    {label}
                  </span>
                )
              })}
            </div>
          )}
          {feedback.reasoning && (
            <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--faint)]">{copy.humanizeJudgeText(feedback.reasoning)}</p>
          )}
          {!correct && sample && (
            <div className="mt-2.5 rounded-r-[10px] border-l-2 border-[var(--line-strong)] bg-[var(--chip)] px-3 py-2">
              <p className="text-[12px] leading-relaxed text-[var(--text-body)]">
                <span className="text-[var(--faint)]">{t('open.samplePrefix')}{' '}</span>
                {sample}
              </p>
            </div>
          )}
          {!correct && <p className="mt-2 text-[11px] leading-relaxed text-[var(--tick)]">{t('open.reviseNote')}</p>}
        </div>
      )}

      {/* 操作栏与听力题同一套：次要动作靠左、主按钮撑满剩余宽度。
          答错时「先跳过」降为文字——它是退路，不该和「提交修改」一样大。 */}
      <div className="relative sticky bottom-0 mt-auto -mx-5 px-4 pb-[14px] pt-2">
        <div aria-hidden className="bottom-fade pointer-events-none absolute inset-x-0 bottom-0 -z-10" />
        <div className="dock">
        <PrevQuestionButton onClick={onPrev} disabled={!canPrev} />
        {!feedback ? null : !correct && (
          <button
            type="button"
            onClick={() => onDone(feedback.verdict, { answer: answer.trim(), hintLevel })}
            className="inline-flex h-11 min-w-[68px] shrink-0 items-center justify-center whitespace-nowrap rounded-[12px] border border-[var(--hairline)] bg-[var(--card)] px-3 text-[13px] font-semibold leading-none text-[var(--text-body)] transition-colors duration-200 hover:bg-[var(--canvas)] active:translate-y-px"
          >
            {t('open.skipForNow')}
          </button>
        )}
        {correct ? (
          <button
            type="button"
            onClick={() => onDone('correct', { answer: answer.trim(), hintLevel })}
            className="inline-flex h-[50px] flex-1 items-center justify-center gap-[9px] rounded-full bg-[var(--ink)] text-[13px] font-semibold leading-none tracking-[0.01em] text-[var(--on-ink)] shadow-pill transition-colors hover:bg-[#2E2A26] active:translate-y-px"
          >
            {t('open.next')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => submit(false)}
            disabled={submitting || !answer.trim()}
            className={
              'inline-flex h-[50px] items-center justify-center gap-[9px] rounded-full text-[13px] font-semibold leading-none tracking-[0.01em] transition-colors ' +
              (submitting || !answer.trim()
                ? 'flex-1 bg-[var(--line-strong)] px-5 text-[var(--tick)]'
                : 'flex-1 bg-[var(--ink)] text-[var(--on-ink)] shadow-pill hover:bg-[#2E2A26] active:translate-y-px')
            }
          >
            {submitting ? t('open.submitting') : feedback ? t('open.submitRevision') : t('open.submitAnswer')}
          </button>
        )}
        </div>
      </div>
    </div>
  )
}

// ============================================================
// 主组件
// ============================================================

/**
 * 错题列表不该只放对方的台词：学习者要看到「我当时说了什么、差在哪里、可以怎么说」，
 * 否则复盘页只是把题目再列一遍。听力题没有自由文本，就给正确目的。
 */
function questionAnswerHint(q: PracticeQuestion, t: PracticeTranslator): { label: string; value: string } | null {
  if ('intentOptions' in q) {
    const correct = q.intentOptions.find((o) => o.isCorrect)
    return correct ? { label: t('results.correctPurposeLabel'), value: correct.text } : null
  }
  const sample = 'acceptedResponses' in q ? q.acceptedResponses?.[0] : ''
  return sample ? { label: t('results.sampleLabel'), value: sample } : null
}

/**
 * 结果页每道题的标题：只有题型不够用——四道题里有三道都叫「句型练习」，
 * 学习者认不出是哪一道。补上这道题的必答信息就有了区分度（用餐人数 / 座位偏好）。
 */
function questionTitle(q: PracticeQuestion, t: PracticeTranslator, copy: ReturnType<typeof createPracticeCopy>): string {
  const slots = 'requiredSlots' in q ? (q.requiredSlots ?? []) : []
  // 只把词表认得的槽位画出来：未收录的直接不显示，绝不退回原名。
  // 实测结果页曾出现「句型练习 · count」「自由表达 · seating_preference / position」。
  const labels = copy.knownSlotLabels(slots, 'slotTruth' in q ? (q.slotTruth ?? {}) : undefined)
  const typeLabel = practiceTypeLabel(q.type, t)
  return labels.length ? t('results.titleWithLabels', { type: typeLabel, labels: labels.join(' / ') }) : typeLabel
}

/** 通过的题只留一句「我当时说了什么」：结果页的注意力应该全部给没通过的那几题。 */
function passedSummary(q: PracticeQuestion, answer: string | undefined, t: PracticeTranslator): string {
  const said = answer?.trim() ?? ''
  if ('intentOptions' in q) return said ? t('results.heard', { said }) : ''
  return said
}

export default function PracticeStage({ subSceneId, onProceed, sceneName, sceneId, vocabulary = [], sceneHeader, initialQuestions }: PracticeStageProps) {
  const t = useTranslations('learn.practice')
  const tPractice = useTranslations('practice')
  const locale = useLocale()
  const tt = t as unknown as PracticeTranslator
  const copy = createPracticeCopy(tPractice as unknown as PracticeTranslator)
  const [allQuestions, setAllQuestions] = useState<PracticeQuestion[]>(initialQuestions ?? [])
  const [queue, setQueue] = useState<PracticeQuestion[]>(initialQuestions ?? [])
  const [index, setIndex] = useState(0)
  const [results, setResults] = useState<Record<string, Verdict>>({})
  const [isLoading, setIsLoading] = useState(!initialQuestions)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  /**
   * 完成态只有一个真源：index 走完队列。
   *
   * 此前 finished 是独立 state，与 index 并列——两者必然能对不上：handleDone
   * 的闭包里 index 是渲染时快照，快速连点（或跳过与下一题在同一 tick 各触发一次）
   * 会让多次 setIndex((i) => i + 1) 全部命中同一个旧 index 分支，index 越过
   * queue.length 而 finished 仍是 false，页面两个分支都不渲染，整屏空白。
   * 浏览器实测确认过这个空白页。
   */
  const [answers, setAnswers] = useState<Record<string, QuestionMeta>>({})
  const [showSkipPrompt, setShowSkipPrompt] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  // 题面音频：全局播放层，有录音播录音、没有录音合成文本
  const playback = useAudioPlayback()
  const goBack = useHistoryBack()

  /**
   * 后退守卫：练习的二级导航是「题」。停在第一题时后退直接回逐句精学；
   * 已经推进到后面几题（或已到结果页）时先确认，避免误触丢掉本轮成绩。
   * 练习题页（`/train`）只承载本阶段，数据就绪后守卫始终启用。
   */
  const backGuard = useBackGuard({
    active: !isLoading,
    armed: index > 0,
    onLeave: playback.stop,
    fallback: `/scene/${sceneId}/overview`,
  })

  useEffect(() => {
    if (initialQuestions) return
    let cancelled = false
    const load = async () => {
      try {
        setIsLoading(true)
        setLoadFailed(false)
        const res = await fetch(`/api/sub-scenes/${subSceneId}/practice?locale=${encodeURIComponent(locale)}`)
        if (!res.ok) throw new Error('load failed')
        const data: { questions: PracticeQuestion[] } = await res.json()
        if (cancelled) return
        setAllQuestions(data.questions)
        setQueue(data.questions)
      } catch {
        if (!cancelled) setLoadFailed(true)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [subSceneId, initialQuestions, retryTick, locale])

  const audio: AudioControls = useMemo(
    () => ({
      stateOf: (audioUrl, text) => playback.stateOf(sceneAudioSource(audioUrl, text)),
      onToggle: (audioUrl, text) => playback.toggle(sceneAudioSource(audioUrl, text)),
    }),
    [playback]
  )

  const handleDone = useCallback(
    (verdict: Verdict, meta: QuestionMeta) => {
      const current = queue[index]
      if (!current) return
      setResults((prev) => ({ ...prev, [current.id]: verdict }))
      if (meta.answer.trim()) setAnswers((prev) => ({ ...prev, [current.id]: meta }))
      // 完成态不另设 state：index 走完队列即为完成（finished 由它派生）。
      // 夹紧上限由 L0 的 nextQuestionIndex 保证，连点也只会停在「已完成」。
      setIndex((i) => nextQuestionIndex(i, queue.length))
      // 切题必须回顶：上一题若停在中段，下一题会从半截开始，等于先看答案。
      scrollRef.current?.scrollTo({ top: 0 })
    },
    [queue, index]
  )

  /** 返回上一题：停掉本题音频并把游标退一格，不改已记账的结果。 */
  const handlePrev = useCallback(() => {
    playback.stop()
    setIndex((i) => Math.max(0, i - 1))
    scrollRef.current?.scrollTo({ top: 0 })
  }, [playback])

  /**
   * 通过率的分母是本子场景的**总题数**，不是本次答了几题。
   *
   * 用"已答"当分母时，点一次「补练没通过的题」就会把补练前答对的题从 results 里删掉，
   * 于是 answered 从 4 掉到 2，同一份数据在练习页显示 2/2（100%）、在复盘页显示 2/4（50%），
   * 闸门也跟着误开。口径统一由 derivePracticeScore 给出，这里只负责喂数。
   */
  const score = useMemo(() => {
    const verdicts = allQuestions.map((q) => results[q.id]).filter(Boolean)
    return derivePracticeScore({
      total: allQuestions.length,
      attempted: verdicts.length,
      passed: verdicts.filter((v) => v === 'correct').length,
    })
  }, [allQuestions, results])
  const passed = score.passed
  const failedQuestions = useMemo(
    () => allQuestions.filter((q) => results[q.id] && results[q.id] !== 'correct'),
    [allQuestions, results]
  )
  const passedQuestions = useMemo(
    () => allQuestions.filter((q) => results[q.id] === 'correct'),
    [allQuestions, results]
  )

  const redoFailed = useCallback(() => {
    if (!failedQuestions.length) return
    setResults((prev) => {
      const next = { ...prev }
      failedQuestions.forEach((q) => delete next[q.id])
      return next
    })
    setAnswers((prev) => {
      const next = { ...prev }
      failedQuestions.forEach((q) => delete next[q.id])
      return next
    })
    setQueue(failedQuestions)
    setIndex(0)
    scrollRef.current?.scrollTo({ top: 0 })
  }, [failedQuestions])

  const flowHeader = (
    <StudyFlowHeader scene={sceneHeader} onBack={goBack} />
  )

  if (isLoading) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {flowHeader}
        <div className="flex flex-1 flex-col items-center justify-center py-20 px-6">
          <LoadingSpinner size="lg" variant="orange" />
          <p className="mt-4 text-[12px] text-muted">{t('results.loading')}</p>
        </div>
      </div>
    )
  }

  if (loadFailed) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {flowHeader}
        <div className="flex flex-1 items-center justify-center px-5 py-10">
          <EmptyState
            icon={<Icon name="alert" size={20} />}
            title={t('results.loadErrorTitle')}
            desc={t('results.loadFailed')}
            action={<InkPill size="sm" onClick={() => setRetryTick((n) => n + 1)}>{t('results.reload')}</InkPill>}
          />
        </div>
      </div>
    )
  }

  if (allQuestions.length === 0) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {flowHeader}
        <div className="flex flex-1 items-center justify-center px-5 py-10">
          <EmptyState
            title={t('results.emptyTitle')}
            desc={t('results.emptyDesc')}
            action={<InkPill size="sm" onClick={onProceed}>{t('results.startDialogue')}</InkPill>}
          />
        </div>
      </div>
    )
  }

  const current = queue[index]
  // 完成 = 队列走完。派生而不是另设 state：任何让 index 越界的路径都自动落到
  // 结果页，不会再出现「finished 为 false 且 current 为空」的空白屏。
  const finished = !current
  const currentHints = current
    ? findVocabularyHints(
        [
          current.speakerText ?? '',
          'situation' in current ? current.situation : null,
          'scaffold' in current ? (current as ControlledOutputQuestion).scaffold?.template : null,
        ],
        vocabulary
      )
    : []

  return (
    // min-h-0 必须有：flex 子项默认 min-height:auto，内容一长就撑开容器，
    // 下面的 overflow-y-auto 永远不会真的滚动，长题面直接被裁掉。
    <div className="flex flex-col h-full min-h-0">
      {flowHeader}
      {/* 顶部进度。完成态换成结果页自己的标题栏：题号、进度条、「跳过练习」
          都是答题过程中的控件，摆在结果页上既没用又抢注意力。 */}
      {/* 完成态不画答题进度头：顶部步骤条仍保留，结果卡自己带结论与分数。 */}
      {finished ? null : (
      <div className="px-5 pb-1 pt-0.5">
        {/* 原型 .practice-top：一行读数（题号 11px、分母在 <em> 里降一档）+「跳过练习」文字链。
            题号不是标题，不该用 15px 粗体抢走题干的层级。 */}
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[11px] tabular-nums text-[var(--muted)]">
            {Math.min(index + 1, queue.length)}
            <em className="not-italic text-[var(--faint)]">{' '}{t('results.progressTotal', { total: queue.length })}</em>
            {current ? ` ${t('results.progressType', { type: practiceTypeLabel(current.type, tt) })}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setShowSkipPrompt((v) => !v)}
            className="shrink-0 whitespace-nowrap text-[10.5px] text-[var(--muted)] underline-offset-2 transition-colors hover:text-ink hover:underline"
          >
            {t('results.skipPractice')}
          </button>
        </div>
        {/* 听力题不标「本题会用到」：它考的是听懂，提前给关键词等于给答案。
            产出题才是词汇支架该出现的地方。 */}
        {!finished && current?.type !== 'LISTENING' && currentHints.length > 0 && (
          <p className="mt-2 truncate text-[10.5px] text-[var(--faint)]">
            {t('results.vocabHint')} {currentHints.map((h) => h.word).join(' · ')}
          </p>
        )}
        {/* 音频错误改为按题内联（PartnerLine 下方），这里不再显示全局 error——
            否则上一题失败后，后面每一题首屏都会带着一句「这段录音暂不可用」。 */}
        {showSkipPrompt && (
          <div className="mt-2 p-3 rounded-card bg-amber-50 text-xs text-amber-700 leading-relaxed">
            <p>
              {t('results.skipPromptBody', { passed: score.passed, total: score.total })}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button type="button" onClick={() => setShowSkipPrompt(false)} className="px-3 py-1.5 rounded-full bg-[var(--card)] border border-amber-200">
                {t('results.continuePractice')}
              </button>
              <button type="button" onClick={onProceed} className="px-3 py-1.5 rounded-full bg-amber-500 text-white">
                {t('results.confirmSkip')}
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      <div ref={scrollRef} data-practice-scroll className="flex-1 min-h-0 overflow-y-auto">
        <AnimatePresence mode="wait">
          {finished ? (
            <motion.div key="finished" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="px-5 pt-3 pb-0">
              <section className="bg-[var(--card)] rounded-card px-5 pt-5 pb-2.5 shadow-paper">
                {/* 分数是这一页的结论，所以它占最大字号；门槛刻度直接画在进度条上，
                    这样「过没过、差多少」不用读两遍文字。 */}
                <div className="flex items-end gap-3">
                  <div className="text-[52px] leading-[0.9] font-bold tracking-[-0.03em] tabular-nums text-[var(--ink)]">
                    {score.passPercent}
                    <span className="text-xl font-semibold text-[var(--faint)] ml-0.5">%</span>
                  </div>
                  <div className="ml-auto text-right text-xs text-[var(--faint)] leading-relaxed pb-1">
                    <b className="block text-sm text-[var(--text-body)] font-semibold">
                      {t('results.scoreOfTotal', { passed, total: score.total })}
                    </b>
                    {t('results.scoreCaption')}
                  </div>
                </div>
                <div className="relative mt-5 mb-1.5 pt-5">
                  {/* 刻度画在进度条之上：否则答对率过线后，填充条会把刻度线整根盖住，
                      只剩一个悬空的「70% 可进对话」，读者反而看不出线在哪。 */}
                  <div
                    aria-hidden
                    className={`pointer-events-none absolute top-[17px] bottom-[-3px] z-10 w-px ${
                      score.passPercent >= Math.round(MIN_PASS_RATE * 100) ? 'bg-card/75' : 'bg-[var(--ember)]'
                    }`}
                    style={{ left: `${Math.round(MIN_PASS_RATE * 100)}%` }}
                  >
                    <span className="absolute -top-[17px] left-1/2 -translate-x-1/2 text-[10px] text-[var(--faint)] whitespace-nowrap">
                      {t('results.thresholdMarker', { threshold: Math.round(MIN_PASS_RATE * 100) })}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--hairline)] overflow-hidden">
                    <motion.div
                      className="h-full rounded-full bg-gradient-to-r from-[var(--ember)] to-[var(--ember)]"
                      initial={{ width: 0 }}
                      animate={{ width: `${score.passPercent}%` }}
                      transition={{ duration: 0.6, ease: 'easeOut' }}
                    />
                  </div>
                </div>
                {/* 未达门槛不再给绿勾：0% 也「练习完成」是自相矛盾的反馈。 */}
                <p className="mt-4 text-[13px] text-[var(--text-body)] leading-relaxed">
                  {score.gateOpen
                    ? t.rich('results.gateOpen', {
                        remaining: score.remaining,
                        b: (chunks) => <b className="text-[var(--ok)]">{chunks}</b>,
                      })
                    : t.rich('results.gateClosed', {
                        remaining: score.remaining,
                        threshold: Math.round(MIN_PASS_RATE * 100),
                        b: (chunks) => <b className="text-[var(--ember-ink)]">{chunks}</b>,
                      })}
                </p>
                <div className="h-px bg-[var(--chip)] -mx-5 mt-[18px]" />

                {failedQuestions.length > 0 && (
                  <>
                    <p className="pt-3.5 pb-0.5 text-[11.5px] text-[var(--faint)]">{t('results.failedHeading', { count: failedQuestions.length })}</p>
                    <ul>
                      {failedQuestions.map((q) => {
                        const hint = questionAnswerHint(q, tt)
                        return (
                          <li key={q.id} className="flex gap-2.5 py-3 border-b border-[var(--hairline)] last:border-b-0">
                            <span aria-hidden className="flex-none w-1.5 h-1.5 rounded-full bg-[var(--ember)] mt-[7px]" />
                            <div className="flex-1 min-w-0">
                              <p className="text-[11.5px] text-[var(--faint)] leading-relaxed">{questionTitle(q, tt, copy)}</p>
                              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-body)]">{q.dialogueMode === 'user_responds' && q.speakerText ? q.speakerText : ('situation' in q ? q.situation : '')}</p>
                              <div className="mt-2.5 rounded-xl bg-[var(--chip)] border border-[var(--hairline)] px-3 py-2.5">
                                <p className="text-[10.5px] text-[var(--tick)]">{t('results.yourAnswer')}</p>
                                <p className="mt-0.5 text-xs leading-relaxed text-[var(--tick)]">
                                  {answers[q.id]?.answer?.trim() || t('results.skippedAnswer')}
                                </p>
                                {hint && (
                                  <>
                                    <p className="mt-2.5 pt-2.5 border-t border-[var(--hairline)] text-[10.5px] text-[var(--tick)]">
                                      {hint.label}
                                    </p>
                                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--ok)] font-medium">{hint.value}</p>
                                  </>
                                )}
                              </div>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </>
                )}

                {passedQuestions.length > 0 && (
                  <>
                    <p className="pt-4 pb-0.5 text-[11.5px] text-[var(--faint)]">{t('results.passedHeading', { count: passedQuestions.length })}</p>
                    <ul>
                      {passedQuestions.map((q) => (
                        <li key={q.id} className="flex gap-2.5 py-2.5 border-b border-[var(--hairline)] last:border-b-0">
                          <span aria-hidden className="flex-none w-1.5 h-1.5 rounded-full bg-[var(--ok)] mt-2" />
                          <div className="min-w-0">
                            <p className="text-[12.5px] font-medium text-[var(--text-body)]">{questionTitle(q, tt, copy)}</p>
                            {passedSummary(q, answers[q.id]?.answer, tt) && (
                              <p className="mt-0.5 text-[11.5px] text-[var(--faint)]">{passedSummary(q, answers[q.id]?.answer, tt)}</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
              {/* 结果页的出口是滚动容器外的固定底栏，这里留出它的高度，
                  否则最后一道错题的「可以这样说」永远被压在栏下。 */}
              <div aria-hidden className="h-4" />
            </motion.div>
          ) : current ? (
            <motion.div key={current.id} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.22 }} className="flex min-h-full flex-col">
              {current.type === 'LISTENING' ? (
                <ListeningView
                  question={current}
                  audio={audio}
                  sceneName={sceneName}
                  sceneId={sceneId}
                  onDone={handleDone}
                  onPrev={handlePrev}
                  canPrev={index > 0}
                />
              ) : (
                <OpenOutputView
                  question={current as ControlledOutputQuestion | FreeOutputQuestion}
                  audio={audio}
                  sceneName={sceneName}
                  sceneId={sceneId}
                  onDone={handleDone}
                  onPrev={handlePrev}
                  canPrev={index > 0}
                />
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* 结果页的两个出口并排：补练是「左退一步」，进对话是「右进一步」，
          一行就能表达这个取舍；叠成上下两个满宽按钮反而像两道同样重要的门。
          未达门槛时「开始 AI 对话」置灰但仍在原位——把按钮藏起来，
          学习者就不知道进度条的意义在哪里。 */}
      {finished && (
        <div className="flex-none flex items-center gap-2.5 px-5 pb-3 pt-2">
          {failedQuestions.length > 0 && (
            <button
              type="button"
              onClick={redoFailed}
              className="basis-2/5 h-12 rounded-[15px] bg-[var(--card)] border border-[var(--hairline)] text-[13.5px] font-semibold text-[var(--text-body)] active:bg-[var(--chip)]"
            >
              {t('results.redoFailed', { count: failedQuestions.length })}
            </button>
          )}
          <button
            type="button"
            onClick={onProceed}
            disabled={!score.gateOpen}
            className={`${failedQuestions.length > 0 ? 'flex-1' : 'w-full'} h-12 rounded-[15px] text-[14.5px] font-semibold transition-colors ${
              score.gateOpen
                ? 'bg-[var(--ember)] text-white shadow-float active:bg-[var(--ember-ink)]'
                : 'bg-[var(--line-strong)] text-[var(--tick)] cursor-not-allowed'
            }`}
          >
            {t('results.startDialogue')}
          </button>
        </div>
      )}

      <BackGuardDialog
        open={backGuard.open}
        onCancel={backGuard.cancel}
        onConfirm={backGuard.confirm}
        title={t('back.title')}
        description={t('back.description')}
        cancelLabel={t('back.cancel')}
        confirmLabel={t('back.confirm')}
      />
    </div>
  )
}
