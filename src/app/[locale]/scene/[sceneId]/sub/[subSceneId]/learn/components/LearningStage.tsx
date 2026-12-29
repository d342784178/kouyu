'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useLocale, useTranslations } from 'next-intl'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import { ClickableText } from '@/components/vocab/ClickableText'
import { SpeakingPracticeSheet } from '@/components/practice/SpeakingPracticeSheet'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { AudioStateGlyph } from '@/components/ui/AudioButton'
import Icon from '@/components/ui/Icon'
import { useBackGuard } from '@/hooks/useBackGuard'
import { StudyFlowHeader } from './StudyFlowBar'
import { useHistoryBack } from '@/hooks/useHistoryBack'
import { showSupportOverlay, visibleSupportOverlay } from '@/app/_shared/i18n/locale-support'
import type { QAPair, SceneHeaderInfo } from '@/types'
import {
  advanceSentence,
  buildCompletionView,
  buildLearningCards,
  isPracticeSentence,
  levelLabelKey,
  type LanguageLevel,
  type LearningCard,
  type LearningReplyView,
  type StudySentence,
  type VocabularyItem,
} from '../learning-stage-model'

interface AudioControls {
  stateOf: (audioUrl: string | null | undefined, text: string) => AudioButtonState
  onToggle: (audioUrl: string | null | undefined, text: string) => void
}

interface NotificationState {
  message: string
  type: 'error' | 'success' | 'info'
}

// 卡片与主按钮的投影统一走全局三档（globals.css）：卡片=paper，主按钮=pill。
// 旧卡片影是给冷色背景调的 `rgba(22,35,58,…)`，落在暖纸底色上会发灰。
const CARD_SHADOW = 'var(--shadow-paper)'
const PRIMARY_SHADOW = 'var(--shadow-pill)'

function MicIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </svg>
  )
}

function ChevronLeftIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m14.5 6-6 6 6 6" />
    </svg>
  )
}

function ArrowRightIcon({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

function ReplayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 11a7.5 7.5 0 1 1 1.7 6" />
      <path d="M4.5 4.5V11H11" />
    </svg>
  )
}

function CheckIcon({ size = 15, strokeWidth = 2.7 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.3 4.3L19 7.7" />
    </svg>
  )
}

/**
 * 学习页的发音按钮：44px 圆形、浅蓝底、蓝色线性喇叭。
 * 只做呈现；播放/加载/播放中/失败四态全部来自 useAudioPlayback，不自行持有音频。
 */
function ListenButton({
  state,
  onClick,
  label,
  variant = 'circle',
  size = 'md',
  quiet = false,
  className = '',
}: {
  state: AudioButtonState
  onClick: () => void
  label: string
  variant?: 'circle' | 'plain'
  size?: 'sm' | 'md'
  quiet?: boolean
  className?: string
}) {
  const t = useTranslations('learn.stage')
  const plain = variant === 'plain'
  const tone = plain
    ? state === 'error'
      ? 'text-[var(--err)] hover:bg-[var(--err-tint)]'
      : quiet
        ? 'text-[var(--tertiary)] hover:bg-[var(--chip)] hover:text-[var(--text-body)]'
        : 'text-[var(--text-body)] hover:bg-[var(--chip)] hover:text-[var(--text-body)]'
    : state === 'error'
      ? 'bg-[var(--err-tint)] text-[var(--err)] hover:bg-[var(--err-tint)]'
      : 'bg-[var(--chip)] text-[var(--ember)] hover:bg-[var(--chip)] hover:text-[var(--ember-ink)]'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={state === 'playing' ? t('listenStopLabel', { label }) : label}
      aria-busy={state === 'loading'}
      data-audio-state={state}
      className={`grid shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[.96] ${size === 'sm' ? (quiet ? 'h-6 w-6' : 'h-[27px] w-[27px]') : plain ? 'h-10 w-10' : 'h-11 w-11'} ${tone} ${className}`}
    >
      <AudioStateGlyph state={state} iconSize={size === 'sm' ? (quiet ? 13 : 15) : 21} bars={4} icon="speaker-outline" />
    </button>
  )
}

/**
 * 每一句的「听 + 说」：说话人决定有没有跟读入口。
 * 我方句（ask / alternative）是「喇叭 + 麦 + 跟读」，对方句（utterance / reply）只留喇叭；
 * 资格由模型的 isPracticeSentence(role) 判定，不靠区块位置或视觉样式推断。
 * 结果不落到页面状态：每次点跟读都会重新挂载面板，从零开始这一轮。
 */
function SentenceControls({
  sentence,
  audio,
  onPractice,
  quiet = false,
  className = '',
}: {
  sentence?: StudySentence
  audio: AudioControls
  onPractice: (sentence: StudySentence) => void
  quiet?: boolean
  className?: string
}) {
  const t = useTranslations('learn.stage')
  if (!sentence || !sentence.text) return null
  const listen = {
    variant: 'plain' as const,
    size: 'sm' as const,
    quiet,
    label: t('listenLabel', { text: sentence.text }),
    state: audio.stateOf(sentence.audioUrl, sentence.text),
    onClick: () => audio.onToggle(sentence.audioUrl, sentence.text),
  }
  if (!isPracticeSentence(sentence.role)) {
    return <ListenButton className={className} {...listen} />
  }
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <ListenButton {...listen} />
      <button
        type="button"
        onClick={() => onPractice(sentence)}
        aria-label={t('practiceLabel', { text: sentence.text })}
        data-practice-trigger
        className={`inline-flex h-6 shrink-0 items-center justify-center gap-[3px] whitespace-nowrap px-[3px] leading-none transition-opacity duration-200 hover:opacity-70 active:translate-y-px ${quiet ? 'text-[10px] text-[var(--muted)]' : 'text-[10.5px] font-semibold text-[var(--ember)]'}`}
      >
        <MicIcon size={quiet ? 11 : 12} />
        {t('practice')}
      </button>
    </div>
  )
}

function Rule({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`h-px shrink-0 bg-[var(--hairline)] ${className}`} />
}

/**
 * 卡内小标题与三档教学主次（单调递减，不设任何并列的第二块底色）：
 *   focus     学习者要开口说的话 —— 唯一 `.paper-tray` 纸白托盘 + 最大字号 + 墨字；
 *   reference 对方可能怎么回答   —— 裸纸面、15px `--text-body`、只听；
 *   support   我还可以怎么换说法 —— 裸纸面、13px `--muted`、轻控件。
 * 容器内底色比 1–2px 字号差更能左右视线：把第二、三档都装进卡片，
 * 会直接抹平「最基础的提问」的第一优先级。
 */
type EmphasisTier = 'focus' | 'reference' | 'support'

function SectionHead({ title, hint, tier = 'focus' }: { title: string; hint?: string; tier?: EmphasisTier }) {
  const tone =
    tier === 'focus'
      ? 'text-[11.5px] text-[var(--ink)] [font-weight:650]'
      : tier === 'reference'
        ? 'text-[11px] text-[var(--text-body)] [font-weight:600]'
        : 'text-[10.5px] text-[var(--muted)] [font-weight:600]'
  return (
    <div className="flex min-h-[18px] flex-none items-baseline justify-between gap-2.5">
      {/* 卡内小标题在原型里是 sans 11.5/650（.reader-section h3），不是衬线：
          屏内的衬线留给「句子本体」，标题再抢衬线就和正文同权了 */}
      <h3 className={`whitespace-nowrap leading-[1.35] ${tone}`}>
        {title}
      </h3>
      {hint && <span className="whitespace-nowrap text-[10px] leading-[1.4] text-[var(--faint)]">{hint}</span>}
    </div>
  )
}

/** 角色胶囊：两种模式同为墨底白字，不作优先级暗示。 */
function RolePill({ mode }: { mode: LearningCard['mode'] }) {
  const t = useTranslations('learn.stage')
  return (
    <span className="inline-flex h-[23px] items-center justify-center whitespace-nowrap rounded-full bg-[var(--ink)] px-[9px] text-[10px] font-semibold leading-none text-[var(--on-ink)]">
      {mode === 'user_asks' ? t('rolePill.ask') : t('rolePill.answer')}
    </span>
  )
}

/** 卡内唯一的定位信息：左上墨色角色胶囊 + 右上「第 x / N 句」，不再出现第二条进度。 */
function StudyHead({ mode, index, total }: { mode: LearningCard['mode']; index: number; total: number }) {
  const t = useTranslations('learn.stage')
  return (
    <div className="mb-2 flex min-h-[22px] flex-none items-center justify-between gap-2">
      <RolePill mode={mode} />
      <span className="num whitespace-nowrap text-[10px] leading-none text-[var(--faint)]">
        {t('progress', { index: index + 1, total })}
      </span>
    </div>
  )
}

function AskTarget({
  card,
  sentence,
  audio,
  sceneName,
  sceneId,
  onPractice,
}: {
  card: LearningCard
  sentence?: StudySentence
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
}) {
  const t = useTranslations('learn.stage')
  const locale = useLocale()
  return (
    <div className="paper-tray mt-[10px] flex flex-none flex-col px-4 py-3.5" data-emphasis="focus">
      {/* B 方案：标签与「听/跟读」同一行，正文只留「英文 + 中文」两行节奏 */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] leading-[1.35] text-[var(--ink)] [font-weight:650]">{t('askTargetTitle')}</p>
        <SentenceControls className="-mr-0.5" sentence={sentence} audio={audio} onPractice={onPractice} />
      </div>
      {/* 整页唯一有纸白容器 + 三层纸影的块，配 24px 墨字：一眼锁定「最基础的提问」 */}
      <p className="serif mt-2 break-words text-[24px] leading-[1.24] tracking-[-0.35px] text-[var(--ink)]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {showSupportOverlay(locale, card.triggerTranslation) && (
        <p className="mt-[6px] text-[12.5px] leading-[1.55] text-[var(--muted)] [overflow-wrap:anywhere]">{card.triggerTranslation}</p>
      )}
    </div>
  )
}

const TIER_STYLE: Record<
  EmphasisTier,
  {
    section: string
    row: string
    divider: string
    tagTone: string
    en: string
    cn: string
    quietControls: boolean
  }
> = {
  focus: {
    section: 'paper-tray mt-3 px-3.5 py-3',
    row: 'py-[8px]',
    divider: 'border-[var(--hairline)]',
    tagTone: '',
    en: 'text-[18px] leading-[1.3] tracking-[-0.2px] text-[var(--ink)]',
    cn: 'text-[11px] text-[var(--muted)]',
    quietControls: false,
  },
  reference: {
    section: 'mt-[14px]',
    row: 'py-[8px]',
    divider: 'border-[var(--hairline)]',
    tagTone: '',
    en: 'text-[15px] leading-[1.36] text-[var(--text-body)]',
    cn: 'text-[10.5px] text-[var(--muted)]',
    quietControls: false,
  },
  support: {
    section: 'mt-[12px]',
    row: 'py-[6px]',
    divider: 'border-[var(--hairline)]',
    tagTone: '',
    en: 'text-[13px] leading-[1.4] text-[var(--muted)]',
    cn: 'text-[10px] text-[var(--faint)]',
    quietControls: true,
  },
}

/**
 * 同级并列句行：同一组内全部并列、没有推荐句；组与组之间按教学主次分三档。
 * 行内控件交给 SentenceControls 按说话人决定只听还是听 + 跟读。
 */
function ParallelSentenceRow({
  reply,
  sentence,
  audio,
  sceneName,
  sceneId,
  onPractice,
  tier = 'focus',
}: {
  reply: LearningReplyView
  sentence?: StudySentence
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
  tier?: EmphasisTier
}) {
  const tLearn = useTranslations('learn')
  const locale = useLocale()
  const style = TIER_STYLE[tier]
  return (
    <div
      className={`flex items-start gap-2 border-b last:border-b-0 last:pb-0 ${style.divider} ${style.row}`}
      data-emphasis={tier}
    >
      {reply.level && <span className={`alt-tag ${style.tagTone}`}>{tLearn(reply.level === 'polite' ? 'levels.politeDisplay' : levelLabelKey(reply.level))}</span>}
      <div className="min-w-0 flex-1">
        <p className={`serif break-words ${style.en}`}>
          <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
        </p>
        {showSupportOverlay(locale, reply.translation) && (
          <p className={`mt-0.5 leading-[1.42] ${style.cn}`}>
            {reply.translation}
          </p>
        )}
      </div>
      <SentenceControls className="mt-0.5 shrink-0" sentence={sentence} audio={audio} onPractice={onPractice} quiet={style.quietControls} />
    </div>
  )
}

function ParallelSentenceList({
  title,
  hint,
  replies,
  sentences,
  audio,
  sceneName,
  sceneId,
  onPractice,
  tier = 'focus',
}: {
  title: string
  hint: string
  replies: LearningReplyView[]
  sentences: StudySentence[]
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
  tier?: EmphasisTier
}) {
  if (replies.length === 0) return null
  const style = TIER_STYLE[tier]
  const body = (
    <>
      <SectionHead title={title} hint={hint} tier={tier} />
      <div className="mt-1">
        {replies.map((reply, i) => (
          <ParallelSentenceRow
            key={`${reply.text}-${i}`}
            reply={reply}
            sentence={sentences[i]}
            audio={audio}
            sceneName={sceneName}
            sceneId={sceneId}
            onPractice={onPractice}
            tier={tier}
          />
        ))}
      </div>
    </>
  )
  return (
    <section
      className={`${style.section} flex-none`}
      aria-label={title}
      data-emphasis={tier}
    >
      {body}
    </section>
  )
}

/**
 * 词与短语区。
 *
 * 词条数量不固定，内容既可能是单词也可能是多词短语：不用定高、强制单行的 .chip
 * （那会让长短语挤成一条并撑破行宽），改为可自然折行的软底词条，
 * 点词条看释义，旁边小喇叭单独播这一条。
 */
function VocabularySection({
  items,
  audio,
  sceneName,
  sceneId,
}: {
  items: VocabularyItem[]
  audio: AudioControls
  sceneName?: string
  sceneId?: string
}) {
  const t = useTranslations('learn.stage')
  if (items.length === 0) return null
  return (
    <section className="mt-3 flex-none" aria-label={t('vocabSectionLabel', { count: items.length })}>
      <div className="text-[10px] leading-[1.4] text-[var(--tertiary)]">
        {t('vocabHeading')}
      </div>
      <ul className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-2">
        {items.map((item) => {
          const wordAudio = buildYoudaoAudioUrl(item.word, 'us')
          return (
            <li
              key={item.word}
              className="inline-flex max-w-full items-center gap-0.5 rounded-[9px] bg-[var(--chip)] py-[3px] pl-[10px] pr-[3px]"
              data-word={item.word}
            >
              <ClickableText
                text={item.word}
                sentence={item.word}
                sceneName={sceneName}
                sceneId={sceneId}
                className="min-w-0 break-words text-[11.5px] font-medium leading-[1.45] text-[var(--text-body)]"
              />
              <button
                type="button"
                onClick={() => audio.onToggle(wordAudio, item.word)}
                aria-label={t('playWord', { word: item.word })}
                className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[var(--tertiary)] transition-colors hover:bg-[var(--card)] hover:text-[var(--text-body)]"
              >
                <Icon name="speaker" size={11} />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Utterance({
  card,
  sentence,
  audio,
  sceneName,
  sceneId,
  onPractice,
}: {
  card: LearningCard
  sentence?: StudySentence
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
}) {
  const t = useTranslations('learn.stage')
  const locale = useLocale()
  return (
    <div
      className="mt-[10px] flex flex-none flex-col border-l-2 border-[var(--peach-soft)] pl-3"
      aria-label={t('utterance')}
      data-emphasis="reference"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] leading-[1.35] text-[var(--ink)] [font-weight:600]">{t('utterance')}</span>
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap text-[10px] leading-[1.35] text-[var(--faint)]">{t('utteranceHint')}</span>
          <SentenceControls className="-mr-0.5" sentence={sentence} audio={audio} onPractice={onPractice} />
        </div>
      </div>
      <p className="serif mt-1 break-words text-[16px] leading-[1.38] tracking-[-0.1px] text-[var(--text-body)]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {showSupportOverlay(locale, card.triggerTranslation) && (
        <p className="mt-[3px] text-[11px] leading-[1.45] text-[var(--muted)] [overflow-wrap:anywhere]">{card.triggerTranslation}</p>
      )}
    </div>
  )
}

function SentenceCard({
  card,
  index,
  total,
  sceneName,
  sceneId,
  audio,
  onPractice,
}: {
  card: LearningCard
  index: number
  total: number
  sceneName?: string
  sceneId?: string
  audio: AudioControls
  onPractice: (sentence: StudySentence) => void
}) {
  const t = useTranslations('learn.stage')
  const asks = card.mode === 'user_asks'
  const hasHint = asks && card.followUps.length > 0
  const hasAlternatives = card.alternatives.length > 0
  const hasVocabulary = card.vocabulary.length > 0
  const askSentence = card.sentences.find((sentence) => sentence.role === 'ask')
  const utteranceSentence = card.sentences.find((sentence) => sentence.role === 'utterance')
  const replySentences = card.sentences.filter((sentence) => sentence.role === 'reply')
  const alternativeSentences = card.sentences.filter((sentence) => sentence.role === 'alternative')
  return (
    <section
      className="scrollbar-hide flex h-full min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-[88px]"
      aria-label={t('sentenceAria', { index: index + 1, total })}
      data-mode={card.mode}
    >
      <StudyHead mode={card.mode} index={index} total={total} />

      {asks ? (
        <>
          <AskTarget
            card={card}
            sentence={askSentence}
            audio={audio}
            sceneName={sceneName}
            sceneId={sceneId}
            onPractice={onPractice}
          />
          {hasHint && (
            <ParallelSentenceList
              title={t('replies.title')}
              hint={t('replies.hint')}
              tier="reference"
              replies={card.followUps}
              sentences={replySentences}
              audio={audio}
              sceneName={sceneName}
              sceneId={sceneId}
              onPractice={onPractice}
            />
          )}
          {hasAlternatives && (
            <ParallelSentenceList
              title={t('alternativesAsk.title')}
              hint={t('alternativesAsk.hint')}
              tier="support"
              replies={card.alternatives}
              sentences={alternativeSentences}
              audio={audio}
              sceneName={sceneName}
              sceneId={sceneId}
              onPractice={onPractice}
            />
          )}
          {hasVocabulary && (
            <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} />
          )}
        </>
      ) : (
        <>
          <Utterance
            card={card}
            sentence={utteranceSentence}
            audio={audio}
            sceneName={sceneName}
            sceneId={sceneId}
            onPractice={onPractice}
          />
          {hasAlternatives && (
            <ParallelSentenceList
              title={t('answers.title')}
              hint={t('answers.hint')}
              tier="focus"
              replies={card.alternatives}
              sentences={alternativeSentences}
              audio={audio}
              sceneName={sceneName}
              sceneId={sceneId}
              onPractice={onPractice}
            />
          )}
          {hasVocabulary && (
            <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} />
          )}
        </>
      )}

    </section>
  )
}

/** 完成页（v10 画框⑤）：薄荷绿同心徽章 + 已学清单 + 横排主次按钮，不再有重复底栏。 */
function CompletionCard({
  total,
  sentences,
  onProceed,
  onRestart,
}: {
  total: number
  sentences: string[]
  onProceed?: () => void
  onRestart: () => void
}) {
  const t = useTranslations('learn.stage')
  const tLearn = useTranslations('learn')
  const view = buildCompletionView(total)
  return (
    <section
      className="my-auto w-full flex-none rounded-[20px] bg-[var(--card)] p-5 text-center"
      style={{ boxShadow: CARD_SHADOW }}
      aria-label={t('completion.sectionAria')}
      data-finish-card
    >
      <div className="relative mx-auto my-0.5 grid h-[136px] w-[136px] place-items-center" role="img" aria-label={t('completion.badgeAria', { count: view.count })}>
        <span
          aria-hidden="true"
          className="absolute -inset-1.5 rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(46,158,107,.16) 0%, rgba(46,158,107,.06) 50%, rgba(46,158,107,0) 72%)' }}
        />
        <span aria-hidden="true" className="absolute inset-2 rounded-full bg-[var(--ok-tint)]" />
        <span aria-hidden="true" className="absolute inset-[21px] rounded-full bg-[var(--ok-tint)]" />
        <span aria-hidden="true" className="absolute left-[21px] top-[13px] h-2 w-2 rounded-full bg-[var(--ok)] ring-complete" />
        <span aria-hidden="true" className="absolute bottom-[26px] right-[17px] h-[5px] w-[5px] rounded-full bg-[var(--ok)]" />
        <span
          className="relative z-[1] grid h-[78px] w-[78px] place-items-center rounded-full text-white"
          style={{
            background: 'linear-gradient(145deg, var(--ok) 0%, var(--ok) 100%)',
            boxShadow: '0 12px 24px rgba(36,155,104,.26), inset 0 1px 0 rgba(255,255,255,.32)',
          }}
        >
          <CheckIcon size={36} strokeWidth={2.8} />
        </span>
      </div>
      <h2 className="serif mt-2 text-[22px] leading-[1.3] tracking-[-0.3px] text-[var(--ink)]">{tLearn(view.titleKey, { count: view.count })}</h2>
      <p className="mt-[7px] text-[12px] leading-[1.6] text-[var(--muted)]">{tLearn(view.subtitleKey)}</p>

      {sentences.length > 0 && (
        <ul
          className="mt-[22px] list-none rounded-[14px] bg-[var(--canvas)] px-3.5 py-1 text-left"
          aria-label={t('completion.listAria', { count: view.count })}
          data-learned-list
        >
          {sentences.map((sentence, index) => (
            <li
              key={`${sentence}-${index}`}
              className={`flex items-start gap-2.5 py-[9px] ${index > 0 ? 'border-t border-[var(--hairline)]' : ''}`}
            >
              <span
                aria-hidden="true"
                className="mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[var(--ok-tint)] text-[var(--ok)]"
              >
                <CheckIcon size={11} strokeWidth={3} />
              </span>
              <span className="serif min-w-0 flex-1 break-words text-[14px] leading-[1.5] text-[var(--text-body)]">
                {sentence}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-[22px] flex items-stretch gap-2.5">
        <button
          type="button"
          onClick={onRestart}
          className="flex h-[50px] min-w-0 flex-[0_0_40%] items-center justify-center gap-1 whitespace-nowrap rounded-full border border-[var(--line-strong)] bg-[var(--card)] px-1 text-[12.5px] font-medium leading-none text-[var(--text-body)] transition-colors hover:bg-[var(--chip)] active:translate-y-px"
        >
          <ReplayIcon />
          {t('completion.restart')}
        </button>
        <button
          type="button"
          onClick={onProceed}
          className="flex h-[50px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--ink)] px-[18px] text-[14px] font-medium leading-none tracking-[0.005em] text-[var(--on-ink)] transition-colors hover:bg-[var(--text-body)] active:translate-y-px"
          style={{ boxShadow: PRIMARY_SHADOW }}
        >
          {t('completion.proceed')}
          <ArrowRightIcon />
        </button>
      </div>
    </section>
  )
}

interface LearningStageProps {
  qaPairs: QAPair[]
  subSceneId: string
  /** 定向重练的问答对 ID 列表（可选） */
  failedQaIds?: string[]
  /** 本环节目标（学习者视角，page.tsx 已转换） */
  goal?: string
  /** 进入下一阶段回调 */
  onProceed?: () => void
  /** 来源场景名，透传给点词（收藏单词时存下） */
  sceneName?: string
  /** 来源场景 id，透传给点词（复习册按场景筛选用） */
  sceneId?: string
  /** 场景大纲同源页头信息（眉标 + 标题） */
  sceneHeader: SceneHeaderInfo
  /** 已废弃：页头不再展示场景序号；保留可选仅为兼容旧调用方 */
  subSceneIndex?: number
  totalSubScenes?: number
}

interface NotificationProps {
  message: string
  type: 'error' | 'success' | 'info'
  onClose: () => void
}

function Notification({ message, type, onClose }: NotificationProps) {
  const t = useTranslations('learn.stage')
  const bgColor = type === 'error' ? 'bg-red-50' : type === 'success' ? 'bg-green-50' : 'bg-blue-50'
  const textColor = type === 'error' ? 'text-red-600' : type === 'success' ? 'text-green-600' : 'text-blue-600'
  const borderColor = type === 'error' ? 'border-red-200' : type === 'success' ? 'border-green-200' : 'border-blue-200'
  return (
    <motion.div
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className={`fixed right-4 top-4 z-50 flex max-w-xs items-center gap-2 rounded-lg border px-4 py-3 shadow-float ${bgColor} ${textColor} ${borderColor}`}
    >
      <span className="text-sm font-medium">{message}</span>
      <button type="button" onClick={onClose} className="ml-2 grid h-11 w-11 place-items-center text-gray-400 hover:text-gray-600" aria-label={t('notification.closeAria')}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </motion.div>
  )
}

export default function LearningStage({
  qaPairs,
  subSceneId,
  failedQaIds = [],
  onProceed,
  sceneName,
  sceneId,
  sceneHeader,
}: LearningStageProps) {
  const t = useTranslations('learn.stage')
  const locale = useLocale()
  const filterKey = failedQaIds.join(',')
  const cards = useMemo(
    () => buildLearningCards(qaPairs, failedQaIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qaPairs, filterKey]
  )

  const [qaIndex, setQaIndex] = useState(0)
  /**
   * 当前正在跟读的那一句。
   * 跟读结果暂不入库：面板关闭即丢弃，再点「跟读」重新挂载并从零开始。
   */
  const [practiceSentence, setPracticeSentence] = useState<StudySentence | null>(null)
  const [finished, setFinished] = useState(false)
  const [notification, setNotification] = useState<NotificationState | null>(null)
  const playback = useAudioPlayback()
  const goBack = useHistoryBack()

  /**
   * 后退守卫：精学的二级导航是「句」。停在第 1 句时后退直接回示范对话；
   * 已经推进到后面几句时先确认，避免误触丢掉当前句子。
   */
  const backGuard = useBackGuard({
    active: true,
    armed: qaIndex > 0 || finished,
    onLeave: playback.stop,
    fallback: `/scene/${sceneId}/overview`,
  })

  const audio: AudioControls = useMemo(
    () => ({
      stateOf: (audioUrl, text) => playback.stateOf(sceneAudioSource(audioUrl, text)),
      onToggle: (audioUrl, text) => playback.toggle(sceneAudioSource(audioUrl, text)),
    }),
    [playback]
  )

  useEffect(() => {
    if (!playback.error) return
    setNotification({ message: playback.error, type: 'error' })
    const timer = setTimeout(() => setNotification(null), 3000)
    return () => clearTimeout(timer)
  }, [playback.error])

  // 子场景或当前卡片集合任一变化都视为新一轮：游标、完成态与正在跟读的句子一起清空。
  const resetKey = `${subSceneId}|${cards.map((card) => card.id).join(',')}`
  const prevResetKeyRef = useRef(resetKey)
  useEffect(() => {
    if (prevResetKeyRef.current === resetKey) return
    prevResetKeyRef.current = resetKey
    setQaIndex(0)
    setFinished(false)
    setPracticeSentence(null)
  }, [resetKey])

  const goPrev = useCallback(() => {
    playback.stop()
    setPracticeSentence(null)
    setQaIndex((index) => Math.max(0, index - 1))
  }, [playback])

  const goNext = useCallback(() => {
    playback.stop()
    setPracticeSentence(null)
    const step = advanceSentence(qaIndex, cards.length)
    if (step.finished) {
      setFinished(true)
      return
    }
    setQaIndex(step.index)
  }, [qaIndex, cards.length, playback])

  const openPractice = useCallback((sentence: StudySentence) => {
    if (!sentence.text) return
    playback.stop()
    setPracticeSentence(sentence)
  }, [playback])

  const closePractice = useCallback(() => {
    setPracticeSentence(null)
  }, [])

  const restart = useCallback(() => {
    playback.stop()
    setQaIndex(0)
    setFinished(false)
    setPracticeSentence(null)
  }, [playback])

  if (cards.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-learn-stage>
        <StudyFlowHeader scene={sceneHeader} onBack={goBack} />
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
          <p className="text-sm text-gray-400">{t('empty')}</p>
        </div>
      </div>
    )
  }

  const safeIndex = Math.min(qaIndex, cards.length - 1)
  const currentCard = cards[safeIndex]
  const isLast = safeIndex === cards.length - 1

  /** 完成页迷你清单：你问取目标句；你答取第一条可回应句（旧数据回退 followUps[0]）。 */
  const learnedSentences = cards
    .map((card) =>
      card.mode === 'user_asks'
        ? card.triggerText
        : card.alternatives[0]?.text ?? card.followUps[0]?.text ?? ''
    )
    .filter((sentence) => sentence.trim().length > 0)

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-learn-stage>
      <StudyFlowHeader scene={sceneHeader} onBack={goBack} />

      {failedQaIds.length > 0 && (
        <div className="mx-[22px] mt-2 flex flex-none items-center gap-2 rounded-[14px] bg-[var(--peach-tint)] px-3.5 py-2.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ember-ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <p className="text-[12px] font-medium text-[var(--ember-ink)]">{t('retryBanner', { count: failedQaIds.length })}</p>
        </div>
      )}

      {finished ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[22px] pb-[18px] pt-1.5">
          <CompletionCard
            total={cards.length}
            sentences={learnedSentences}
            onProceed={onProceed}
            onRestart={restart}
          />
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-hidden px-[22px] pt-[2px]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={currentCard.id}
                className="flex h-full flex-col"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.2 }}
              >
                <SentenceCard
                  card={currentCard}
                  index={safeIndex}
                  total={cards.length}
                  sceneName={sceneName}
                  sceneId={sceneId}
                  audio={audio}
                  onPractice={openPractice}
                />
              </motion.div>
            </AnimatePresence>
          </div>

          {/*
            底栏按原型 .dock-row{position:absolute;bottom:14} 浮在滚动区之上：
            absolute 脱离文档流，滚动内容从透明玻璃胶囊背后穿过；SentenceCard 的
            pb-[88px] 让最后一行能滚到胶囊上方，不会被永久遮住。
            不再给整条 footer 铺底色，也不让渐隐带洗成实底白条。
          */}
          <footer
            className="absolute inset-x-0 bottom-0 z-[5] flex items-center px-4 pb-[calc(var(--float-gap)+var(--bottom-nav-safe))] pt-2"
            data-learn-dock
          >
            {/* 原型 .dock-fade：136px 向上渐隐到画布，不是一条不透明的白色底栏；
                让底部雾团与晨光透出来，悬浮胶囊才「浮」在纸上 */}
            <div aria-hidden className="bottom-fade pointer-events-none absolute inset-x-0 bottom-0 z-0" />
            <div className="dock reader-dock relative z-[1] w-full">
            <button
              type="button"
              disabled={safeIndex === 0}
              onClick={goPrev}
              aria-label={t('prevAria')}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--hairline)] bg-[var(--card)] text-[var(--text-body)] transition-colors duration-200 hover:bg-[var(--canvas)] active:translate-y-px disabled:border-[var(--hairline)] disabled:bg-card/60 disabled:text-[var(--ember)]"
            >
              <ChevronLeftIcon size={18} />
            </button>
            <button
              type="button"
              onClick={goNext}
              className="ink-pill transition-colors duration-200 hover:bg-[var(--text-body)]"
              style={{ boxShadow: PRIMARY_SHADOW }}
            >
              {isLast ? t('finish') : t('next')}
              {isLast ? <CheckIcon size={18} strokeWidth={2.4} /> : <ArrowRightIcon />}
            </button>
            </div>
          </footer>
        </>
      )}

      {practiceSentence && !finished && (
        <SpeakingPracticeSheet
          key={practiceSentence.key}
          subSceneId={subSceneId}
          qaId={currentCard.id}
          answerIndex={currentCard.mode === 'user_asks' ? -1 : 0}
          sentence={practiceSentence.text}
          sentenceCn={visibleSupportOverlay(locale, practiceSentence.translation)}
          demoAudioUrl={practiceSentence.audioUrl}
          stepLabel={t('progress', { index: safeIndex + 1, total: cards.length })}
          nextLabel={isLast ? t('finish') : t('next')}
          skipLabel={isLast ? t('finish') : currentCard.mode === 'user_responds' ? t('next') : t('skipForNow')}
          onNext={() => goNext()}
          onSkip={goNext}
          onClose={closePractice}
        />
      )}

      <AnimatePresence>
        {notification && (
          <Notification
            message={notification.message}
            type={notification.type}
            onClose={() => setNotification(null)}
          />
        )}
      </AnimatePresence>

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
