'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import { ClickableText } from '@/components/vocab/ClickableText'
import SpeakingPracticeEmpty from './SpeakingPracticeEmpty'
import { FlowSteps, SegmentProgress, type StudySegmentState } from './StudyFlowBar'
import type { QAPair, PronunciationAssessmentResult } from '@/types'
import {
  advanceSentence,
  buildCompletionView,
  buildLearningCards,
  levelLabel,
  type LanguageLevel,
  type LearningCard,
  type LearningReplyView,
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

function LevelTag({ level }: { level?: LanguageLevel }) {
  if (!level) return null
  return (
    <span className={`inline-flex h-[19px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold leading-none tracking-[0.02em] ${LEVEL_STYLE[level]}`}>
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

function ChevronLeftIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m14.5 6-6 6 6 6" />
    </svg>
  )
}

function ChevronRightIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9.5 6 6 6-6 6" />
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

function MicIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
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
  className = '',
}: {
  state: AudioButtonState
  onClick: () => void
  label: string
  className?: string
}) {
  const tone =
    state === 'error'
      ? 'bg-[#FEF2F2] text-[#EF4444] hover:bg-[#FEE2E2]'
      : 'bg-[#EEF2FF] text-[#4F7CF0] hover:bg-[#E1E9FF] hover:text-[#3563E9]'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-busy={state === 'loading'}
      data-audio-state={state}
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[.96] ${tone} ${className}`}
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
        <SpeakerIcon size={21} />
      )}
    </button>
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
    <div className="flex min-h-[21px] flex-none items-center justify-between gap-2.5">
      <h3 className="inline-flex items-center gap-[7px] whitespace-nowrap text-[15px] font-bold leading-[1.4] tracking-[-0.003em] text-[#16233A]">
        <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
        {title}
      </h3>
      {hint && <span className="whitespace-nowrap text-[12px] font-medium leading-[1.4] text-[#7A8699]">{hint}</span>}
    </div>
  )
}

function RolePill({ mode }: { mode: LearningCard['mode'] }) {
  const asks = mode === 'user_asks'
  return (
    <span
      className={`inline-flex h-[26px] items-center justify-center whitespace-nowrap rounded-full px-3 text-[12px] font-bold leading-none tracking-[0.03em] ${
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
    <div className="mb-2.5 flex min-h-[26px] flex-none items-center justify-between gap-2">
      <RolePill mode={mode} />
      <span className="whitespace-nowrap text-[12px] font-medium leading-none tracking-[0.01em] text-[#667085]">
        第 {index + 1} / {total} 句
      </span>
    </div>
  )
}

function AskTarget({
  card,
  audio,
  sceneName,
  sceneId,
}: {
  card: LearningCard
  audio: AudioControls
  sceneName?: string
  sceneId?: string
}) {
  return (
    <div className="flex flex-none items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="break-words text-[22px] font-bold leading-[1.36] tracking-[-0.014em] text-[#16233A]">
          <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
        </p>
        {card.triggerTextCn && (
          <p className="mt-0.5 text-[13px] font-normal leading-[1.5] text-[#5A6474]">{card.triggerTextCn}</p>
        )}
      </div>
      <ListenButton
        className="-mt-1"
        label="播放目标句"
        state={audio.stateOf(card.triggerAudioUrl, card.triggerText)}
        onClick={() => audio.onToggle(card.triggerAudioUrl, card.triggerText)}
      />
    </div>
  )
}

/** user_asks · 对方可能这样答：浅灰蓝托盘、无边框，每条各自带喇叭与中文。 */
function PossibleReplies({
  replies,
  audio,
  sceneName,
  sceneId,
}: {
  replies: LearningReplyView[]
  audio: AudioControls
  sceneName?: string
  sceneId?: string
}) {
  if (replies.length === 0) return null
  return (
    <div className="mt-2 flex-none rounded-[14px] bg-[#F5F7FB] pb-2 pl-3 pr-2 pt-2" aria-label="对方可能这样答">
      <p className="text-[12px] font-semibold leading-[1.35] tracking-[0.02em] text-[#7A8699]">对方可能这样答</p>
      <div className="mt-0.5">
        {replies.map((reply, i) => (
          <div key={`${reply.text}-${i}`} className={`flex items-center gap-1 ${i > 0 ? 'mt-1' : ''}`}>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[15px] font-medium leading-[1.42] tracking-[-0.004em] text-[#5A6474]">
                <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
              </p>
              {reply.textCn && <p className="mt-0.5 text-[13px] font-normal leading-[1.45] text-[#7A8699]">{reply.textCn}</p>}
            </div>
            <ListenButton
              label={`播放对方的回答：${reply.text}`}
              state={audio.stateOf(reply.audioUrl, reply.text)}
              onClick={() => audio.onToggle(reply.audioUrl, reply.text)}
            />
          </div>
        ))}
      </div>
    </div>
  )
}

/** 换一种说法（你问 17px/600）与你可以这样回（你答 19px/600）共用的纯列表行。 */
function PhraseRow({
  reply,
  index,
  audio,
  sceneName,
  sceneId,
  tone,
}: {
  reply: LearningReplyView
  index: number
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  tone: 'ask' | 'respond'
}) {
  const respond = tone === 'respond'
  return (
    <div
      className={`flex items-center gap-1 ${respond ? 'pb-2 pt-2' : 'pb-1.5 pt-1.5'} ${
        index > 0 ? 'border-t border-[#EDF0F6]' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <p
          className={`break-words font-semibold text-[#16233A] ${
            respond ? 'text-[19px] leading-[1.4] tracking-[-0.009em]' : 'text-[17px] leading-[1.4] tracking-[-0.006em]'
          }`}
        >
          <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
        </p>
        <div className="mt-[3px] flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-normal leading-[1.45] text-[#667085]">
          <LevelTag level={reply.level} />
          {reply.textCn && <span className="min-w-0 break-words">{reply.textCn}</span>}
        </div>
      </div>
      <ListenButton
        className="-mr-3"
        label={respond ? `播放：${reply.text}` : `播放换一种说法：${reply.text}`}
        state={audio.stateOf(reply.audioUrl, reply.text)}
        onClick={() => audio.onToggle(reply.audioUrl, reply.text)}
      />
    </div>
  )
}

function VocabularySection({
  items,
  audio,
  sceneName,
  sceneId,
  tone,
}: {
  items: VocabularyItem[]
  audio: AudioControls
  sceneName?: string
  sceneId?: string
  tone: 'ask' | 'respond'
}) {
  if (items.length === 0) return null
  const respond = tone === 'respond'
  return (
    <section className="flex-none" aria-label={`这句的 ${items.length} 个词`}>
      <SectionHead mark="blue" title={`这句的 ${items.length} 个词`} hint="点喇叭听发音" />
      <ul className={`grid grid-cols-2 ${respond ? 'mt-1 gap-1.5' : 'mt-1 gap-x-2 gap-y-1'}`}>
        {items.map((item) => {
          const wordAudio = buildYoudaoAudioUrl(item.word, 'us')
          const play = () => audio.onToggle(wordAudio, item.word)
          return (
            <li key={item.word} className="min-w-0">
              {/* 整块可点播放发音；词面本身仍是 ClickableText（点词查释义，事件已自行截停）。 */}
              <div
                role="button"
                tabIndex={0}
                aria-label={`播放 ${item.word} 的发音`}
                data-word={item.word}
                onClick={play}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    play()
                  }
                }}
                className={`flex h-full w-full cursor-pointer flex-col justify-center gap-0.5 rounded-[12px] bg-[#F8FAFD] pb-2 pl-3 pr-2.5 pt-[7px] text-left transition-colors duration-200 hover:bg-[#EEF3FF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgba(79,124,240,.5)] ${
                  respond ? 'min-h-[54px] pb-1.5 pt-[7px]' : 'min-h-[52px] pb-1.5 pt-[6px]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <ClickableText
                    text={item.word}
                    sentence={item.word}
                    sceneName={sceneName}
                    sceneId={sceneId}
                    className="min-w-0 break-words text-[16px] font-bold leading-[22px] tracking-[-0.005em] text-[#3563E9]"
                  />
                  <span aria-hidden="true" className="ml-auto inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[#4F7CF0]">
                    <SpeakerIcon size={16} />
                  </span>
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  {item.meaning && (
                    <span className="min-w-0 break-words text-[13px] font-normal leading-[1.4] text-[#667085]">{item.meaning}</span>
                  )}
                  <LevelTag level={item.level} />
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Utterance({
  card,
  audio,
  sceneName,
  sceneId,
}: {
  card: LearningCard
  audio: AudioControls
  sceneName?: string
  sceneId?: string
}) {
  return (
    <div className="flex flex-none items-center rounded-[14px] bg-[#F5F7FB] py-2.5 pl-3 pr-1.5" aria-label="对方说">
      <div className="min-w-0 flex-1">
        <span className="block text-[12px] font-semibold leading-[1.35] tracking-[0.02em] text-[#7A8699]">对方说</span>
        <p className="mt-0.5 break-words text-[16px] font-medium leading-[1.45] tracking-[-0.004em] text-[#34425A]">
          <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
        </p>
        {card.triggerTextCn && (
          <p className="mt-0.5 text-[13px] font-normal leading-[1.45] text-[#7A8699]">{card.triggerTextCn}</p>
        )}
      </div>
      <ListenButton
        label="播放对方的话"
        state={audio.stateOf(card.triggerAudioUrl, card.triggerText)}
        onClick={() => audio.onToggle(card.triggerAudioUrl, card.triggerText)}
      />
    </div>
  )
}

function SentenceCard({
  card,
  index,
  total,
  subSceneId,
  sceneName,
  sceneId,
  audio,
  completed,
  onCompleted,
  onResult,
  startSignal,
  epoch,
}: {
  card: LearningCard
  index: number
  total: number
  subSceneId: string
  sceneName?: string
  sceneId?: string
  audio: AudioControls
  completed: boolean
  onCompleted: () => void
  onResult: (assessment: PronunciationAssessmentResult) => void
  startSignal: number
  /** 重置代数：变一次就换 key，让跟读组件回到初始态（含评估结果与失败计数）。 */
  epoch: number
}) {
  const asks = card.mode === 'user_asks'
  const hasHint = asks && card.followUps.length > 0
  const hasAlternatives = card.alternatives.length > 0
  const hasVocabulary = card.vocabulary.length > 0
  const hasPractice = Boolean(card.practice.text)
  return (
    <section
      className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-[20px] bg-white p-5"
      style={{ boxShadow: CARD_SHADOW }}
      aria-label={`第 ${index + 1} / ${total} 句精学内容`}
      data-mode={card.mode}
    >
      <StudyHead mode={card.mode} index={index} total={total} />

      {asks ? (
        <>
          <AskTarget card={card} audio={audio} sceneName={sceneName} sceneId={sceneId} />
          {hasHint && <PossibleReplies replies={card.followUps} audio={audio} sceneName={sceneName} sceneId={sceneId} />}
          {hasVocabulary && (
            <>
              <Rule className="my-2.5" />
              <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} tone="ask" />
            </>
          )}
          {hasAlternatives && (
            <>
              <Rule className="my-2.5" />
              <section className="flex-none alternatives" aria-label="换一种说法">
                <div className="mb-0.5">
                  <SectionHead mark="purple" title="换一种说法" hint="换句式，同样意思" />
                </div>
                <div>
                  {card.alternatives.map((reply, i) => (
                    <PhraseRow
                      key={`${reply.text}-${i}`}
                      reply={reply}
                      index={i}
                      audio={audio}
                      sceneName={sceneName}
                      sceneId={sceneId}
                      tone="ask"
                    />
                  ))}
                </div>
              </section>
            </>
          )}
        </>
      ) : (
        <>
          <Utterance card={card} audio={audio} sceneName={sceneName} sceneId={sceneId} />
          {hasAlternatives && (
            <section className="mt-3.5 flex-none reply-section" aria-label="你可以这样回">
              <div className="mb-1">
                <SectionHead mark="purple" title="你可以这样回" hint="完整句，挑一句说" />
              </div>
              <div>
                {card.alternatives.map((reply, i) => (
                  <PhraseRow
                    key={`${reply.text}-${i}`}
                    reply={reply}
                    index={i}
                    audio={audio}
                    sceneName={sceneName}
                    sceneId={sceneId}
                    tone="respond"
                  />
                ))}
              </div>
            </section>
          )}
          {hasVocabulary && (
            <>
              <Rule className="my-3" />
              <VocabularySection items={card.vocabulary} audio={audio} sceneName={sceneName} sceneId={sceneId} tone="respond" />
            </>
          )}
        </>
      )}

      {hasPractice && (
        <div className="mt-auto flex-none pt-2.5">
          <SpeakingPracticeEmpty
            key={`${card.id}-${epoch}`}
            subSceneId={subSceneId}
            qaId={card.id}
            answerIndex={asks ? -1 : 0}
            answerText={card.practice.text}
            answerTextCn={card.practice.textCn}
            demoAudioUrl={card.practice.demoAudioUrl ?? undefined}
            isCompleted={completed}
            onCompleted={onCompleted}
            onResult={onResult}
            startLabel="跟读这句"
            hideStartButton
            startSignal={startSignal}
          />
        </div>
      )}
    </section>
  )
}

/** 跟读评测通过后的结果卡（v10 画框④）：目标句退后，分数与评语成为唯一焦点。 */
function ResultCard({
  card,
  index,
  total,
  audio,
  assessment,
  sceneName,
  sceneId,
}: {
  card: LearningCard
  index: number
  total: number
  audio: AudioControls
  assessment: PronunciationAssessmentResult
  sceneName?: string
  sceneId?: string
}) {
  const raw = Number.isFinite(assessment.pronunciationScore) ? assessment.pronunciationScore : 0
  const score = Math.max(0, Math.min(100, Math.round(raw)))
  const circumference = 2 * Math.PI * 76
  const dashOffset = circumference * (1 - score / 100)
  const comment =
    score >= 85 ? '发音清楚，节奏也很稳，继续保持这个状态' : '已经顺利通过，再跟读一遍会更流利'
  return (
    <section
      className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto rounded-[20px] bg-white p-5"
      style={{ boxShadow: CARD_SHADOW }}
      aria-label={`第 ${index + 1} / ${total} 句跟读评测结果`}
      data-result="pass"
    >
      <StudyHead mode={card.mode} index={index} total={total} />

      <div className="flex flex-none items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-[17px] font-medium leading-[1.45] tracking-[-0.004em] text-[#5A6474]" data-result-target>
            <ClickableText text={card.practice.text} sentence={card.practice.text} sceneName={sceneName} sceneId={sceneId} />
          </p>
          {card.practice.textCn && (
            <p className="mt-[3px] text-[13px] font-normal leading-[1.45] text-[#7A8699]">{card.practice.textCn}</p>
          )}
        </div>
        <ListenButton
          className="-mt-1"
          label="播放目标句"
          state={audio.stateOf(card.practice.demoAudioUrl ?? null, card.practice.text)}
          onClick={() => audio.onToggle(card.practice.demoAudioUrl ?? null, card.practice.text)}
        />
      </div>

      <section
        className="mt-3 flex flex-1 flex-col items-center justify-center border-t border-[#EDF0F6] pb-2 pt-3 text-center"
        aria-label={`跟读评测结果：${score} 分，说得不错`}
        data-result-zone
      >
        <div className="relative z-0 isolate grid h-[172px] w-[172px] flex-none place-items-center" aria-hidden="true">
          <span
            className="absolute -inset-5 -z-10 rounded-full"
            style={{ background: 'radial-gradient(circle, rgba(79,124,240,.10) 0%, rgba(79,124,240,.04) 44%, rgba(79,124,240,0) 72%)' }}
          />
          <span className="absolute -inset-[9px] -z-10 rounded-full border border-[#E4E9F2]" />
          <svg className="absolute inset-0 -rotate-90 overflow-visible" width="172" height="172" viewBox="0 0 172 172" fill="none">
            <defs>
              <linearGradient id="learn-score-arc" x1="24" y1="24" x2="148" y2="148" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#8AA9F6" />
                <stop offset="1" stopColor="#4F7CF0" />
              </linearGradient>
            </defs>
            <circle cx="86" cy="86" r="76" fill="none" stroke="#E4E9F2" strokeWidth="8" />
            <circle
              cx="86"
              cy="86"
              r="76"
              fill="none"
              stroke="url(#learn-score-arc)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference.toFixed(2)}
              strokeDashoffset={dashOffset.toFixed(2)}
              data-score-ring
            />
          </svg>
          <div className="relative z-[1] flex items-baseline justify-center">
            <span className="text-[48px] font-extrabold leading-none tracking-[-0.035em] tabular-nums text-[#2E9E6B]" data-score-num>
              {score}
            </span>
            <span className="ml-[3px] text-[16px] font-bold leading-none text-[#1B8057]">分</span>
          </div>
          <span
            className="absolute right-[5px] top-[5px] z-[2] grid h-9 w-9 place-items-center rounded-full bg-[#4F7CF0] text-white"
            style={{ boxShadow: '0 0 0 4px #fff, 0 6px 14px rgba(79,124,240,.24)' }}
          >
            <CheckIcon size={18} strokeWidth={2.8} />
          </span>
        </div>
        <h2 className="mt-3 text-[20px] font-bold leading-[1.35] tracking-[0.005em] text-[#2E9E6B]">说得不错</h2>
        <p className="mt-2 text-[14px] font-normal leading-[1.6] text-[#5A6474]">{comment}</p>
      </section>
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
  const [completed, setCompleted] = useState<Record<string, boolean>>({})
  const [finished, setFinished] = useState(false)
  const [startSignal, setStartSignal] = useState(0)
  const [epoch, setEpoch] = useState(0)
  /** 本轮跟读通过后的既有评估结果：只用于把学习卡换成结果卡，不参与评分与通过判定。 */
  const [result, setResult] = useState<{ cardId: string; assessment: PronunciationAssessmentResult } | null>(null)
  const [notification, setNotification] = useState<NotificationState | null>(null)
  const playback = useAudioPlayback()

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

  const idsKey = cards.map((card) => card.id).join(',')
  const prevIdsRef = useRef(idsKey)
  useEffect(() => {
    if (prevIdsRef.current === idsKey) return
    prevIdsRef.current = idsKey
    setQaIndex(0)
    setCompleted({})
    setFinished(false)
    setResult(null)
  }, [idsKey])

  const markCompleted = useCallback((qaId: string) => {
    setCompleted((prev) => (prev[qaId] ? prev : { ...prev, [qaId]: true }))
  }, [])

  const goPrev = useCallback(() => {
    playback.stop()
    setResult(null)
    setQaIndex((index) => Math.max(0, index - 1))
  }, [playback])

  const goNext = useCallback(() => {
    playback.stop()
    setResult(null)
    const step = advanceSentence(qaIndex, cards.length)
    if (step.finished) {
      setFinished(true)
      return
    }
    setQaIndex(step.index)
  }, [qaIndex, cards.length, playback])

  const handleStartPractice = useCallback(() => {
    playback.stop()
    setStartSignal((value) => value + 1)
  }, [playback])

  const restart = useCallback(() => {
    playback.stop()
    setCompleted({})
    setQaIndex(0)
    setFinished(false)
    setResult(null)
    // 代数只增不减：startSignal 是单调信号，倒回 0 会让下一次点击被当成「没变化」。
    setEpoch((value) => value + 1)
  }, [playback])

  if (cards.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-sm text-gray-400">暂无问答对内容</p>
      </div>
    )
  }

  const safeIndex = Math.min(qaIndex, cards.length - 1)
  const currentCard = cards[safeIndex]
  const currentCompleted = Boolean(completed[currentCard.id])
  const canPractice = Boolean(currentCard.practice.text)
  const primaryIsNext = currentCompleted || !canPractice
  const activeResult = !finished && result && result.cardId === currentCard.id ? result.assessment : null
  const showResult = activeResult !== null

  const segments: StudySegmentState[] = cards.map((_, index) =>
    finished || index < safeIndex ? 'done' : index === safeIndex ? 'current' : 'upcoming'
  )
  const progressNow = finished ? cards.length : safeIndex + 1
  const progressLabel = finished
    ? `本节逐句精学进度：${cards.length} 句已全部学完`
    : showResult
      ? `本节逐句精学进度：${cards.length} 句中的第 ${safeIndex + 1} 句，正在查看跟读评测结果`
      : `本节逐句精学进度：${cards.length} 句中的第 ${safeIndex + 1} 句`

  /** 完成页迷你清单：你问取目标句；你答取第一条可回应句（旧数据回退 followUps[0]）。 */
  const learnedSentences = cards
    .map((card) =>
      card.mode === 'user_asks'
        ? card.triggerText
        : card.alternatives[0]?.text ?? card.followUps[0]?.text ?? ''
    )
    .filter((sentence) => sentence.trim().length > 0)

  const primaryClass =
    'flex h-12 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[16px] border border-[#4F7CF0] bg-[#4F7CF0] px-[18px] text-[17px] font-semibold leading-none tracking-[0.005em] text-white transition-colors duration-200 hover:bg-[#3F6BE2] hover:border-[#3F6BE2] active:translate-y-px'
  const linkClass =
    'inline-flex h-11 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-[12px] px-2 text-[14px] font-semibold leading-none text-[#667085] transition-colors duration-200 hover:bg-[#F4F6FA] hover:text-[#16233A]'

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F2F4F8]" data-learn-stage>
      <header className="flex-none px-5 pt-2.5">
        <FlowSteps current="learn" />
        {sceneName && (
          <p className="mt-1 truncate text-[13px] font-medium leading-[1.4] text-[#5A6474]" title={sceneName} data-learn-scene-name>
            {sceneName}
          </p>
        )}
        <SegmentProgress
          className="mt-2"
          states={segments}
          label={progressLabel}
          valueNow={progressNow}
          valueMax={cards.length}
        />
      </header>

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
                key={showResult ? `${currentCard.id}-result` : currentCard.id}
                className="flex h-full flex-col"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.2 }}
              >
                {showResult ? (
                  <ResultCard
                    card={currentCard}
                    index={safeIndex}
                    total={cards.length}
                    audio={audio}
                    assessment={activeResult}
                    sceneName={sceneName}
                    sceneId={sceneId}
                  />
                ) : (
                  <SentenceCard
                    card={currentCard}
                    index={safeIndex}
                    total={cards.length}
                    subSceneId={subSceneId}
                    sceneName={sceneName}
                    sceneId={sceneId}
                    audio={audio}
                    completed={currentCompleted}
                    onCompleted={() => markCompleted(currentCard.id)}
                    onResult={(assessment) => setResult({ cardId: currentCard.id, assessment })}
                    startSignal={startSignal}
                    epoch={epoch}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* v10 吸底操作栏：白底毛玻璃，不套第二层边框卡；48px 主按钮 + 44px 纯文字次操作。 */}
          <footer
            className="relative z-[5] flex flex-none items-center gap-2 bg-[#F2F4F8]/85 px-4 pb-4 pt-2.5 backdrop-blur-[14px]"
            data-learn-dock
          >
            {showResult ? (
              <button
                type="button"
                onClick={goNext}
                className={primaryClass}
                style={{ boxShadow: PRIMARY_SHADOW }}
              >
                下一句
                <ArrowRightIcon />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={safeIndex === 0}
                  onClick={goPrev}
                  className={linkClass + ' disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#667085]'}
                >
                  <ChevronLeftIcon />
                  上一句
                </button>
                {primaryIsNext ? (
                  <button
                    type="button"
                    onClick={goNext}
                    className={primaryClass}
                    style={{ boxShadow: PRIMARY_SHADOW }}
                  >
                    下一句
                    <ArrowRightIcon />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartPractice}
                    className={primaryClass}
                    style={{ boxShadow: PRIMARY_SHADOW }}
                  >
                    <MicIcon />
                    跟读这句
                  </button>
                )}
                {!primaryIsNext && (
                  currentCard.mode === 'user_responds' ? (
                    <button type="button" onClick={goNext} className={linkClass} aria-label="下一句">
                      下一句
                      <ChevronRightIcon />
                    </button>
                  ) : (
                    /*
                      跟读未完成时仍留一条「跳过」：麦克风不可用或用户暂时说不出口时，
                      不能把这一节卡死在同一句上。跳过的句子不进已完成集合，进度条如实显示。
                    */
                    <button
                      type="button"
                      onClick={goNext}
                      className="inline-flex h-11 min-w-[52px] shrink-0 items-center justify-center whitespace-nowrap rounded-[12px] border border-[#D8DFEA] bg-white px-3 text-[13px] font-semibold leading-none text-[#5A6474] transition-colors duration-200 hover:bg-[#F8FAFD] active:translate-y-px"
                    >
                      跳过
                    </button>
                  )
                )}
              </>
            )}
          </footer>
        </>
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
    </div>
  )
}
