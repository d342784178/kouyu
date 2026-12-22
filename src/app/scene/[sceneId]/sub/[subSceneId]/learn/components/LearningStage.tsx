'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import { ClickableText } from '@/components/vocab/ClickableText'
import { SpeakingPracticeSheet } from '@/components/practice/SpeakingPracticeSheet'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { useBackGuard } from '@/hooks/useBackGuard'
import { StudyFlowHeader, type StudySegmentState } from './StudyFlowBar'
import { useHistoryBack } from '@/hooks/useHistoryBack'
import type { QAPair } from '@/types'
import {
  advanceSentence,
  buildCompletionView,
  buildLearningCards,
  levelLabel,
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

/** v10 视觉稿的卡片投影与主按钮投影：极浅一层 + 大范围柔光。 */
const CARD_SHADOW = '0 1px 2px rgba(22,35,58,.03), 0 10px 28px rgba(22,35,58,.06)'
const PRIMARY_SHADOW = '0 8px 18px rgba(79,124,240,.24)'

const LEVEL_STYLE: Record<LanguageLevel, string> = {
  basic: 'bg-[#EEF2FF] text-[#3563E9]',
  natural: 'bg-[#F3F0FF] text-[#7B5FE8]',
  polite: 'bg-[#FFF3EA] text-[#D9662E]',
}

/** 数据层 levelLabel 的 polite 文案被单测钉为「得体」；学习卡视觉稿统一用「礼貌」呈现。 */
function displayLevelLabel(level: LanguageLevel): string {
  return level === 'polite' ? '礼貌' : levelLabel(level)
}

function LevelTag({ level, variant = 'badge' }: { level?: LanguageLevel; variant?: 'badge' | 'inline' }) {
  if (!level) return null
  const inline = variant === 'inline'
  return (
    <span
      className={`${inline ? 'inline-flex translate-y-[-1px] h-4 items-center rounded-[5px] px-1.5 text-[9.5px]' : 'inline-flex h-[19px] shrink-0 items-center justify-center rounded-full px-2 text-[11px]'} whitespace-nowrap font-semibold leading-none tracking-[0.02em] ${LEVEL_STYLE[level]}`}
    >
      {displayLevelLabel(level)}
    </span>
  )
}

function SpeakerIcon({ size = 21 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
      <path d="M15.2 8.7a4.7 4.7 0 0 1 0 6.6" />
      <path d="M18.2 5.8a8.8 8.8 0 0 1 0 12.4" />
    </svg>
  )
}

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
  className = '',
}: {
  state: AudioButtonState
  onClick: () => void
  label: string
  variant?: 'circle' | 'plain'
  size?: 'sm' | 'md'
  className?: string
}) {
  const plain = variant === 'plain'
  const tone = plain
    ? state === 'error'
      ? 'text-[#EF4444] hover:bg-[#FEF2F2]'
      : 'text-[#5A6474] hover:bg-[#F5F7FB] hover:text-[#34425A]'
    : state === 'error'
      ? 'bg-[#FEF2F2] text-[#EF4444] hover:bg-[#FEE2E2]'
      : 'bg-[#EEF2FF] text-[#4F7CF0] hover:bg-[#E1E9FF] hover:text-[#3563E9]'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={state === 'playing' ? `${label}（停止）` : label}
      aria-busy={state === 'loading'}
      data-audio-state={state}
      className={`grid shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[.96] ${size === 'sm' ? 'h-6 w-6' : plain ? 'h-10 w-10' : 'h-11 w-11'} ${tone} ${className}`}
    >
      {state === 'loading' ? (
        <span aria-hidden="true" className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : state === 'playing' ? (
        <span aria-hidden="true" className="flex h-[18px] items-end gap-[2.5px]">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="audio-eq-bar block h-full w-[2.5px] rounded-full bg-current"
              style={{ animationDelay: `${-i * 140}ms` }}
            />
          ))}
        </span>
      ) : (
        <SpeakerIcon size={size === 'sm' ? 15 : 21} />
      )}
    </button>
  )
}

/**
 * 每一句的「听 + 说」：音频只留一个喇叭图标，跟读是「麦 + 跟读」。
 * 结果不落到页面状态：每次点跟读都会重新挂载面板，从零开始这一轮。
 */
function PracticeControls({
  sentence,
  audio,
  onPractice,
  className = '',
  size = 'md',
  iconOnly = false,
}: {
  sentence?: StudySentence
  audio: AudioControls
  onPractice: (sentence: StudySentence) => void
  className?: string
  size?: 'sm' | 'md'
  iconOnly?: boolean
}) {
  if (!sentence || !sentence.text) return null
  return (
    <div className={`flex items-center gap-0.5 ${className}`}>
      <ListenButton
        variant="plain"
        size={size}
        label={`播放：${sentence.text}`}
        state={audio.stateOf(sentence.audioUrl, sentence.text)}
        onClick={() => audio.onToggle(sentence.audioUrl, sentence.text)}
      />
      <button
        type="button"
        onClick={() => onPractice(sentence)}
        aria-label={`跟读：${sentence.text}`}
        data-practice-trigger
        className={`inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full font-semibold leading-none tracking-[0.01em] text-[#3563E9] transition-colors duration-200 hover:bg-[#EEF4FF] active:translate-y-px ${iconOnly ? 'h-6 w-6' : size === 'sm' ? 'h-6 px-1.5 text-[11px]' : 'h-10 px-2 text-[12.5px]'}`}
      >
        <MicIcon size={iconOnly || size === 'sm' ? 12 : 15} />
        {/* 句内行用图标形：一行里再塞「跟读」两个字会把句子挤到三行，功能靠 aria-label 保留 */}
        {!iconOnly && '跟读'}
      </button>
    </div>
  )
}

function Rule({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`h-px shrink-0 bg-[#EDF0F6] ${className}`} />
}

function SectionHead({ mark, title, hint }: { mark: 'blue' | 'purple'; title: string; hint?: string }) {
  const dot =
    mark === 'blue'
      ? 'bg-[#4F7CF0] shadow-[0_0_0_3px_rgba(79,124,240,0.11)]'
      : 'bg-[#7B5FE8] shadow-[0_0_0_3px_rgba(123,95,232,0.11)]'
  return (
    <div className="flex min-h-[18px] flex-none items-center justify-between gap-2.5">
      <h3 className="inline-flex items-center gap-[6px] whitespace-nowrap text-[12.5px] font-bold leading-[1.35] tracking-[-0.003em] text-[#16233A]">
        <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
        {title}
      </h3>
      {hint && <span className="whitespace-nowrap text-[10.5px] font-medium leading-[1.4] text-[#98A3B4]">{hint}</span>}
    </div>
  )
}

function RolePill({ mode }: { mode: LearningCard['mode'] }) {
  const asks = mode === 'user_asks'
  return (
    <span
      className={`inline-flex h-[22px] items-center justify-center whitespace-nowrap rounded-full px-2.5 text-[11px] font-bold leading-none tracking-[0.03em] ${
        asks ? 'bg-[#F3F0FF] text-[#7B5FE8]' : 'bg-[#EEF2FF] text-[#4F7CF0]'
      }`}
    >
      {asks ? '你问' : '你答'}
    </span>
  )
}

/** 卡内唯一的定位信息：左上角色 pill + 右侧「第 x / N 句」，不再出现第二条进度。 */
function StudyHead({ mode, index, total }: { mode: LearningCard['mode']; index: number; total: number }) {
  return (
    <div className="mb-2 flex min-h-[22px] flex-none items-center justify-between gap-2">
      <RolePill mode={mode} />
      <span className="whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.01em] text-[#8E97A8]">
        第 {index + 1} / {total} 句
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
  return (
    <div className="flex flex-none flex-col">
      {/* B 方案：标签与「听/跟读」同一行，正文只留「英文 + 中文」两行节奏 */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] font-bold leading-[1.4] tracking-[0.03em] text-[#4F7CF0]">我该怎么说</p>
        <PracticeControls className="-mr-1" size="sm" sentence={sentence} audio={audio} onPractice={onPractice} />
      </div>
      <p className="mt-1 break-words text-[21px] font-bold leading-[1.32] tracking-[-0.015em] text-[#16233A]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {card.triggerTextCn && (
        <p className="mt-[3px] text-[13.5px] font-normal leading-[1.5] text-[#5F6A7E]">{card.triggerTextCn}</p>
      )}
    </div>
  )
}

/** user_asks · 对方可能这样答：浅灰蓝托盘、无边框，每条各自带听与跟读。 */
function PossibleReplies({
  replies,
  sentences,
  audio,
  sceneName,
  sceneId,
  onPractice,
}: {
  replies: LearningReplyView[]
  sentences: StudySentence[]
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
}) {
  if (replies.length === 0) return null
  return (
    <div className="mt-2 flex-none rounded-[13px] bg-[#F5F7FB] px-3 py-2" aria-label="对方可能这样答">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] font-bold leading-[1.35] tracking-[0.02em] text-[#7A8699]">对方可能这样答</p>
        <p className="whitespace-nowrap text-[10.5px] font-medium leading-[1.35] text-[#98A3B4]">先听清，再回应</p>
      </div>
      <div className="mt-0.5">
        {replies.map((reply, i) => (
          <div key={`${reply.text}-${i}`} className={`flex items-start gap-1.5 py-1.5 ${i > 0 ? 'border-t border-[#E8EDF6]' : ''}`}>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[16px] font-semibold leading-[1.4] tracking-[-0.004em] text-[#34425A]">
                <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
              </p>
              {reply.textCn && <p className="mt-0.5 text-[12.5px] font-normal leading-[1.45] text-[#7A8699]">{reply.textCn}</p>}
            </div>
            <PracticeControls className="mt-0.5 shrink-0" size="sm" iconOnly sentence={sentences[i]} audio={audio} onPractice={onPractice} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** 首选回应：整块浅蓝底，仍只是「许多可跟读句」里的第一条。 */
function PrimaryReply({
  reply,
  sentence,
  audio,
  sceneName,
  sceneId,
  onPractice,
}: {
  reply: LearningReplyView
  sentence?: StudySentence
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  onPractice: (sentence: StudySentence) => void
}) {
  return (
    <div className="rounded-[12px] bg-[#F4F7FF] px-3 py-2.5">
      {/* 等级徽章句首内联（用户 m09539 定 ②）：不占独立行，读作「这条说法属于基础档」 */}
      <p className="break-words text-[19px] font-bold leading-[1.32] tracking-[-0.012em] text-[#16233A]">
        {reply.level && <><LevelTag level={reply.level} variant="inline" />{' '}</>}
        <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {reply.textCn && <p className="mt-1 text-[13.5px] font-normal leading-[1.45] text-[#5F6A7E]">{reply.textCn}</p>}
      <PracticeControls className="-ml-1 mt-1" size="sm" sentence={sentence} audio={audio} onPractice={onPractice} />
    </div>
  )
}

/** 换一种说法（你问）与也可以这样说（你答的次选）共用的纯列表行。 */
function PhraseRow({
  reply,
  sentence,
  index,
  sceneName,
  sceneId,
  tone,
  audio,
  onPractice,
}: {
  reply: LearningReplyView
  sentence?: StudySentence
  index: number
  sceneName?: string
  sceneId?: string
  tone: 'ask' | 'respond'
  audio: AudioControls
  onPractice: (sentence: StudySentence) => void
}) {
  const respond = tone === 'respond'
  return (
    <div className={`flex items-start gap-1.5 ${respond ? 'py-2' : 'py-1.5'} ${index > 0 ? 'border-t border-[#EDF0F6]' : ''}`}>
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] font-semibold leading-[1.36] tracking-[-0.006em] text-[#16233A]">
          {reply.level && <><LevelTag level={reply.level} variant="inline" />{' '}</>}
          <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
        </p>
        {reply.textCn && (
          <p className="mt-0.5 text-[12.5px] font-normal leading-[1.45] text-[#667085]">{reply.textCn}</p>
        )}
      </div>
      <PracticeControls className="mt-0.5 shrink-0" size="sm" iconOnly sentence={sentence} audio={audio} onPractice={onPractice} />
    </div>
  )
}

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
  if (items.length === 0) return null
  return (
    <section className="flex-none" aria-label={`这句的 ${items.length} 个词`}>
      <SectionHead mark="blue" title={`这句的 ${items.length} 个词`} hint="点词看释义" />
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {items.map((item) => {
          const wordAudio = buildYoudaoAudioUrl(item.word, 'us')
          return (
            <li
              key={item.word}
              className="inline-flex h-10 min-w-0 items-center rounded-full bg-[#F5F7FB] pl-3.5 pr-1"
              data-word={item.word}
            >
              <ClickableText
                text={item.word}
                sentence={item.word}
                sceneName={sceneName}
                sceneId={sceneId}
                className="min-w-0 break-words text-[14px] font-semibold leading-[20px] text-[#3563E9]"
              />
              <button
                type="button"
                onClick={() => audio.onToggle(wordAudio, item.word)}
                aria-label={`播放 ${item.word} 的发音`}
                className="ml-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#4F7CF0] transition-colors hover:bg-white hover:text-[#3563E9]"
              >
                <SpeakerIcon size={15} />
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
  return (
    <div className="flex flex-none flex-col border-l-[2.5px] border-[#D9D2FA] pl-2.5" aria-label="对方说">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-bold leading-[1.35] tracking-[0.03em] text-[#7B5FE8]">对方说</span>
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap text-[10.5px] font-medium leading-[1.35] text-[#98A3B4]">先听清问题</span>
          <PracticeControls className="-mr-1" size="sm" sentence={sentence} audio={audio} onPractice={onPractice} />
        </div>
      </div>
      <p className="mt-1 break-words text-[17px] font-semibold leading-[1.38] tracking-[-0.006em] text-[#2B3648]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {card.triggerTextCn && (
        <p className="mt-[3px] text-[13.5px] font-normal leading-[1.5] text-[#5F6A7E]">{card.triggerTextCn}</p>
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
      className="scrollbar-hide flex h-full min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden rounded-[20px] bg-white p-3.5"
      style={{ boxShadow: CARD_SHADOW }}
      aria-label={`第 ${index + 1} / ${total} 句精学内容`}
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
            <PossibleReplies
              replies={card.followUps}
              sentences={replySentences}
              audio={audio}
              sceneName={sceneName}
              sceneId={sceneId}
              onPractice={onPractice}
            />
          )}
          {hasAlternatives && (
            <>
              <Rule className="my-3" />
              <section className="flex-none alternatives" aria-label="换一种说法">
                <div className="mb-0.5">
                  <SectionHead mark="purple" title="换一种说法" hint="换句式，同样意思" />
                </div>
                <div>
                  {card.alternatives.map((reply, i) => (
                    <PhraseRow
                      key={`${reply.text}-${i}`}
                      reply={reply}
                      sentence={alternativeSentences[i]}
                      index={i}
                      audio={audio}
                      sceneName={sceneName}
                      sceneId={sceneId}
                      tone="ask"
                      onPractice={onPractice}
                    />
                  ))}
                </div>
              </section>
            </>
          )}
          {hasVocabulary && (
            <>
              <Rule className="my-3" />
              <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} />
            </>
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
            <section className="mt-3.5 flex-none reply-section" aria-label="我可以怎么答">
              <div className="mb-1.5">
                <SectionHead mark="purple" title="我可以怎么答" hint="挑一句说" />
              </div>
              <PrimaryReply
                reply={card.alternatives[0]}
                sentence={alternativeSentences[0]}
                audio={audio}
                sceneName={sceneName}
                sceneId={sceneId}
                onPractice={onPractice}
              />
              {card.alternatives.length > 1 && (
                <div className="mt-1">
                  <p className="px-1 pb-0.5 pt-1.5 text-[12px] font-medium leading-[1.4] text-[#98A3B4]">也可以这样说</p>
                  {card.alternatives.slice(1).map((reply, i) => (
                    <PhraseRow
                      key={`${reply.text}-${i}`}
                      reply={reply}
                      sentence={alternativeSentences[i + 1]}
                      index={i}
                      audio={audio}
                      sceneName={sceneName}
                      sceneId={sceneId}
                      tone="respond"
                      onPractice={onPractice}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
          {hasVocabulary && (
            <>
              <Rule className="my-3" />
              <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} />
            </>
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
  const view = buildCompletionView(total)
  return (
    <section
      className="my-auto w-full flex-none rounded-[20px] bg-white p-5 text-center"
      style={{ boxShadow: CARD_SHADOW }}
      aria-label="本节完成"
      data-finish-card
    >
      <div className="relative mx-auto my-0.5 grid h-[136px] w-[136px] place-items-center" role="img" aria-label={`${view.count} 句全部完成`}>
        <span
          aria-hidden="true"
          className="absolute -inset-1.5 rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(46,158,107,.16) 0%, rgba(46,158,107,.06) 50%, rgba(46,158,107,0) 72%)' }}
        />
        <span aria-hidden="true" className="absolute inset-2 rounded-full bg-[#F0FAF5]" />
        <span aria-hidden="true" className="absolute inset-[21px] rounded-full bg-[#E1F5EB]" />
        <span aria-hidden="true" className="absolute left-[21px] top-[13px] h-2 w-2 rounded-full bg-[#93D9B8] shadow-[0_0_0_3px_rgba(147,217,184,0.22)]" />
        <span aria-hidden="true" className="absolute bottom-[26px] right-[17px] h-[5px] w-[5px] rounded-full bg-[#B9E4D0]" />
        <span
          className="relative z-[1] grid h-[78px] w-[78px] place-items-center rounded-full text-white"
          style={{
            background: 'linear-gradient(145deg, #3EC489 0%, #249B68 100%)',
            boxShadow: '0 12px 24px rgba(36,155,104,.26), inset 0 1px 0 rgba(255,255,255,.32)',
          }}
        >
          <CheckIcon size={36} strokeWidth={2.8} />
        </span>
      </div>
      <h2 className="mt-2 text-[24px] font-extrabold leading-[1.35] tracking-[-0.018em] text-[#16233A]">{view.title}</h2>
      <p className="mt-[7px] text-[14px] font-normal leading-[1.6] text-[#5A6474]">{view.subtitle}</p>

      {sentences.length > 0 && (
        <ul
          className="mt-[22px] list-none rounded-[14px] bg-[#F8FAFD] px-3.5 py-1 text-left"
          aria-label={`已经学完的 ${view.count} 句`}
          data-learned-list
        >
          {sentences.map((sentence, index) => (
            <li
              key={`${sentence}-${index}`}
              className={`flex items-start gap-2.5 py-[9px] ${index > 0 ? 'border-t border-[#EDF1F6]' : ''}`}
            >
              <span
                aria-hidden="true"
                className="mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#E8F6EF] text-[#1B8057]"
              >
                <CheckIcon size={11} strokeWidth={3} />
              </span>
              <span className="min-w-0 flex-1 break-words text-[16px] font-medium leading-[1.5] tracking-[-0.003em] text-[#34425A]">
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
          className="flex h-12 min-w-0 flex-[0_0_40%] items-center justify-center gap-1 whitespace-nowrap rounded-[15px] border border-[#D8DFEA] bg-white px-1 text-[15px] font-semibold leading-none text-[#34425A] shadow-[0_1px_2px_rgba(22,35,58,0.03)] transition-colors hover:bg-[#F8FAFD] active:translate-y-px"
        >
          <ReplayIcon />
          再跟读一遍
        </button>
        <button
          type="button"
          onClick={onProceed}
          className="flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[15px] border border-[#4F7CF0] bg-[#4F7CF0] px-[18px] text-[17px] font-semibold leading-none tracking-[0.005em] text-white transition-colors hover:bg-[#3F6BE2] active:translate-y-px"
          style={{ boxShadow: PRIMARY_SHADOW }}
        >
          去练习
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
  const bgColor = type === 'error' ? 'bg-red-50' : type === 'success' ? 'bg-green-50' : 'bg-blue-50'
  const textColor = type === 'error' ? 'text-red-600' : type === 'success' ? 'text-green-600' : 'text-blue-600'
  const borderColor = type === 'error' ? 'border-red-200' : type === 'success' ? 'border-green-200' : 'border-blue-200'
  return (
    <motion.div
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className={`fixed right-4 top-4 z-50 flex max-w-xs items-center gap-2 rounded-lg border px-4 py-3 shadow-lg ${bgColor} ${textColor} ${borderColor}`}
    >
      <span className="text-sm font-medium">{message}</span>
      <button type="button" onClick={onClose} className="ml-2 grid h-11 w-11 place-items-center text-gray-400 hover:text-gray-600" aria-label="关闭通知">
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
}: LearningStageProps) {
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
      <div className="flex min-h-0 flex-1 flex-col bg-[#F2F4F8]" data-learn-stage>
        <StudyFlowHeader
          current="learn"
          subSceneName={sceneName ?? ''}
          qapairTitle=""
          onBack={goBack}
        />
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
          <p className="text-sm text-gray-400">暂无问答对内容</p>
        </div>
      </div>
    )
  }

  const safeIndex = Math.min(qaIndex, cards.length - 1)
  const currentCard = cards[safeIndex]
  const isLast = safeIndex === cards.length - 1

  const segments: StudySegmentState[] = cards.map((_, index) =>
    finished || index < safeIndex ? 'done' : index === safeIndex ? 'current' : 'upcoming'
  )
  /** 完成页迷你清单：你问取目标句；你答取第一条可回应句（旧数据回退 followUps[0]）。 */
  const learnedSentences = cards
    .map((card) =>
      card.mode === 'user_asks'
        ? card.triggerText
        : card.alternatives[0]?.text ?? card.followUps[0]?.text ?? ''
    )
    .filter((sentence) => sentence.trim().length > 0)

  const primaryClass =
    'flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[15px] border border-[#4F7CF0] bg-[#4F7CF0] px-[18px] text-[15px] font-semibold leading-none tracking-[0.005em] text-white transition-colors duration-200 hover:bg-[#3F6BE2] hover:border-[#3F6BE2] active:translate-y-px'

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F2F4F8]" data-learn-stage>
      <StudyFlowHeader
        current="learn"
        subSceneName={sceneName ?? ''}
        qapairTitle={finished ? '' : currentCard.triggerTextCn}
        dots={{ states: segments }}
        onBack={goBack}
      />

      {failedQaIds.length > 0 && (
        <div className="mx-4 mt-2 flex flex-none items-center gap-2 rounded-[14px] bg-[#FFF3EA] px-3.5 py-2.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#D9662E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <p className="text-[12px] font-medium text-[#D9662E]">定向重练：仅展示 {failedQaIds.length} 个未通过的问答对</p>
        </div>
      )}

      {finished ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-[18px] pt-1.5">
          <CompletionCard
            total={cards.length}
            sentences={learnedSentences}
            onProceed={onProceed}
            onRestart={restart}
          />
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-hidden px-4 pb-4 pt-2">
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
            底部只做翻句导航（方向 B）：左侧圆形返回，右侧永远是同一个蓝色主按钮。
            跟读结果不落库，所以底栏不再随「通过／未通过」换身份或换成文字按钮。

            与全局导航的关系：**不做合并面板**（用户明确否决）。底栏保留页面底色
            #F2F4F8，导航自己带白底 + border-t + 上投影，两者靠颜色与投影自然分层。
            v1.82 曾把它改成白底 + 顶部分隔 + 上投影，再让导航投影让位，合成一整块
            白面板；v1.84 撤掉——那块「面板」在视觉上把导航也变成了页面的一部分，
            反而让底栏与导航都失去了各自的边界。
          */}
          <footer
            className="relative z-[5] flex flex-none items-center gap-2 bg-[#F2F4F8] px-3.5 pb-2.5 pt-1.5"
            data-learn-dock
          >
            <button
              type="button"
              disabled={safeIndex === 0}
              onClick={goPrev}
              aria-label="上一句"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#E2E8F2] bg-white text-[#34425A] shadow-[0_1px_2px_rgba(22,35,58,.04)] transition-colors duration-200 hover:bg-[#F8FAFD] active:translate-y-px disabled:border-[#E6EBF2] disabled:bg-white/60 disabled:text-[#B7C0CE] disabled:shadow-none"
            >
              <ChevronLeftIcon size={18} />
            </button>
            <button
              type="button"
              onClick={goNext}
              className={primaryClass}
              style={{ boxShadow: PRIMARY_SHADOW }}
            >
              {isLast ? '完成本节' : '下一句'}
              {isLast ? <CheckIcon size={18} strokeWidth={2.4} /> : <ArrowRightIcon />}
            </button>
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
          sentenceCn={practiceSentence.textCn}
          demoAudioUrl={practiceSentence.audioUrl}
          stepLabel={`第 ${safeIndex + 1} / ${cards.length} 句`}
          nextLabel={isLast ? '完成本节' : '下一句'}
          skipLabel={isLast ? '完成本节' : currentCard.mode === 'user_responds' ? '下一句' : '先跳过'}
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
        description="当前精学进度不会保留，确定返回上一阶段吗？"
      />
    </div>
  )
}
