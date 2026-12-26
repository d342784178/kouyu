'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import { ClickableText } from '@/components/vocab/ClickableText'
import { SpeakingPracticeSheet } from '@/components/practice/SpeakingPracticeSheet'
import BackGuardDialog from '@/components/ui/BackGuardDialog'
import { AudioStateGlyph } from '@/components/ui/AudioButton'
import Icon from '@/components/ui/Icon'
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

// 卡片与主按钮的投影统一走全局三档（globals.css）：卡片=paper，主按钮=pill。
// 旧卡片影是给冷色背景调的 `rgba(22,35,58,…)`，落在暖纸底色上会发灰。
const CARD_SHADOW = 'var(--shadow-paper)'
const PRIMARY_SHADOW = 'var(--shadow-pill)'

const LEVEL_STYLE: Record<LanguageLevel, string> = {
  basic: 'bg-[var(--chip)] text-[var(--ember-ink)]',
  natural: 'bg-[var(--chip)] text-[var(--ember-ink)]',
  polite: 'bg-[var(--peach-tint)] text-[var(--ember-ink)]',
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
      className={`${
        inline
          /* 句首标签在原型里是 .alt-tag：9.5px 淡文字，不占底色。
             做成实心小徽章会让句首多出一块彩色，与发丝线分层冲突 */
          ? 'inline-flex h-4 translate-y-[-1px] items-center text-[9.5px] font-medium text-[var(--faint)]'
          : 'inline-flex h-[19px] shrink-0 items-center justify-center rounded-full px-2 text-[11px] font-semibold ' + LEVEL_STYLE[level]
      } whitespace-nowrap leading-none tracking-[0.02em]`}
    >
      {displayLevelLabel(level)}
    </span>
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
      ? 'text-[var(--err)] hover:bg-[var(--err-tint)]'
      : 'text-[var(--text-body)] hover:bg-[var(--chip)] hover:text-[var(--text-body)]'
    : state === 'error'
      ? 'bg-[var(--err-tint)] text-[var(--err)] hover:bg-[var(--err-tint)]'
      : 'bg-[var(--chip)] text-[var(--ember)] hover:bg-[var(--chip)] hover:text-[var(--ember-ink)]'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={state === 'playing' ? `${label}（停止）` : label}
      aria-busy={state === 'loading'}
      data-audio-state={state}
      className={`grid shrink-0 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[.96] ${size === 'sm' ? 'h-[27px] w-[27px]' : plain ? 'h-10 w-10' : 'h-11 w-11'} ${tone} ${className}`}
    >
      <AudioStateGlyph state={state} iconSize={size === 'sm' ? 15 : 21} bars={4} icon="speaker-outline" />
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
        className={`inline-flex shrink-0 items-center justify-center gap-[3px] whitespace-nowrap leading-none text-[var(--ember)] transition-opacity duration-200 hover:opacity-70 active:translate-y-px ${iconOnly ? 'h-6 w-6' : size === 'sm' ? 'h-6 px-[3px] text-[10.5px] font-semibold' : 'h-10 px-[3px] text-[12.5px] font-semibold'}`}
      >
        <MicIcon size={iconOnly || size === 'sm' ? 12 : 15} />
        {/* 句内行用图标形：一行里再塞「跟读」两个字会把句子挤到三行，功能靠 aria-label 保留 */}
        {!iconOnly && '跟读'}
      </button>
    </div>
  )
}

function Rule({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`h-px shrink-0 bg-[var(--hairline)] ${className}`} />
}

/**
 * 卡内小标题。
 *
 * 改造前每个小标题前挂一个彩色圆点（蓝 / 紫各一档），一行里同时出现两种品牌色，
 * 于是「换一种说法」和「这句的 3 个词」看起来像两个不同级别的系统模块。
 * 层级本来应该由字号与字族表达：这里用衬线 12.5px 作标题、10.5px 灰字作说明，
 * 不再需要颜色与圆点参与分层。
 */
function SectionHead({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex min-h-[18px] flex-none items-baseline justify-between gap-2.5">
      {/* 卡内小标题在原型里是 sans 11.5/650（.reader-section h3），不是衬线：
          屏内的衬线留给「句子本体」，标题再抢衬线就和正文同权了 */}
      <h3 className="whitespace-nowrap text-[11.5px] leading-[1.35] text-[var(--ink)] [font-weight:650]">
        {title}
      </h3>
      {hint && <span className="whitespace-nowrap text-[10px] leading-[1.4] text-[var(--faint)]">{hint}</span>}
    </div>
  )
}

function RolePill({ mode }: { mode: LearningCard['mode'] }) {
  const asks = mode === 'user_asks'
  return (
    <span
      className={`inline-flex h-[23px] items-center justify-center whitespace-nowrap rounded-full px-[9px] text-[10px] font-semibold leading-none ${
        asks ? 'bg-[var(--ink)] text-[var(--on-ink)]' : 'bg-[var(--chip)] text-[var(--text-body)]'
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
      <span className="num whitespace-nowrap text-[10px] leading-none text-[var(--faint)]">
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
        <p className="text-[11.5px] leading-[1.35] text-[var(--ink)] [font-weight:650]">我该怎么说</p>
        <PracticeControls className="-mr-0.5" size="sm" sentence={sentence} audio={audio} onPractice={onPractice} />
      </div>
      {/* 例句用衬线体：一句要跟读的话是一段「引文」，不是一条界面标签 */}
      <p className="serif mt-[6px] break-words text-[22px] leading-[1.28] tracking-[-0.3px] text-[var(--ink)]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {card.triggerTextCn && (
        <p className="mt-1 text-[12.5px] leading-[1.55] text-[var(--muted)]">{card.triggerTextCn}</p>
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
    <div className="assist-card mt-[9px] flex-none p-2.5 shadow-paper" aria-label="对方可能这样答">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] leading-[1.35] text-[var(--ink)] [font-weight:650]">对方可能这样答</p>
        <p className="whitespace-nowrap text-[10px] leading-[1.35] text-[var(--faint)]">先听清，再回应</p>
      </div>
      <div className="mt-0.5">
        {replies.map((reply, i) => (
          <div key={`${reply.text}-${i}`} className={`flex items-start gap-2 py-[5px] ${i > 0 ? 'border-t border-[var(--hairline)]' : ''}`}>
            <div className="min-w-0 flex-1">
              <p className="serif break-words text-[15.5px] leading-[1.26] tracking-[-0.1px] text-[var(--ink)]">
                <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
              </p>
              {reply.textCn && <p className="mt-0.5 text-[11px] leading-[1.45] text-[var(--muted)]">{reply.textCn}</p>}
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
    <div className="rounded-r-[10px] border-l-2 border-[var(--ember)] bg-[var(--peach-tint)] py-[9px] pl-[13px] pr-[11px]">
      {/* 等级徽章句首内联（用户 m09539 定 ②）：不占独立行，读作「这条说法属于基础档」 */}
      <p className="serif break-words text-[17px] italic leading-[1.4] tracking-[-0.2px] text-[var(--ink)]">
        {reply.level && <><LevelTag level={reply.level} variant="inline" />{' '}</>}
        <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {reply.textCn && <p className="mt-[3px] text-[10px] leading-[1.5] text-[var(--muted)]">{reply.textCn}</p>}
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
  /* 第一条备选是「照着说的那一句」：原型给它 .pullquote 的暖底 + 余烬书脊，
     其余是 .alt-line 的普通细线行。全部同款式时，读者要逐条读完才敢挑一句 */
  const featured = !respond && index === 0
  return (
    <div
      className={
        featured
          ? 'pullquote flex items-start gap-2 py-[9px] pl-[13px] pr-[11px]'
          : `flex items-start gap-2 py-[6px] pb-[5px] ${
              respond ? (index > 0 ? 'border-t border-[var(--hairline)]' : '') : 'border-b border-[var(--hairline)]'
            }`
      }
    >
      {/* 标注的位置按原型分两种：暖底引用里是句子**之上**独立一行（.pullquote-label），
          细线备选行里是**行首一格**（.alt-tag）。标签都放在 <p class="serif"> 之外，
          否则会继承衬线 + 斜体，看起来像句子的一部分 */}
      {!featured && reply.level && <span className="alt-tag">{displayLevelLabel(reply.level)}</span>}
      <div className="min-w-0 flex-1">
        {featured && reply.level && <p className="pullquote-label">{displayLevelLabel(reply.level)}</p>}
        <p
          className={`serif break-words tracking-[-0.1px] text-[var(--ink)] ${
            featured ? 'text-[17px] italic leading-[1.3]' : 'text-[14px] leading-[1.3]'
          }`}
        >
          <ClickableText text={reply.text} sentence={reply.text} sceneName={sceneName} sceneId={sceneId} />
        </p>
        {reply.textCn && (
          <p className={`mt-0.5 text-[var(--muted)] ${featured ? 'text-[10.5px] leading-[1.45]' : 'text-[10px] leading-[1.4]'}`}>
            {reply.textCn}
          </p>
        )}
      </div>
      {/* 暖底引用里不放单句播放/跟读按钮：原型 .pullquote 只有句子本体，文字占满整行
          （点词即可发音）。放了按钮正文就少掉约 60px，一句本该折成两行的英文会被挤成
          一行，行宽与原型对不上 */}
      {!featured && (
        <PracticeControls className="mt-0.5 shrink-0" size="sm" iconOnly sentence={sentence} audio={audio} onPractice={onPractice} />
      )}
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
  // 原型 .words：与上面的「换一种说法」间隔 9px；.words-head 是 10px 三级字整行，
  // 不是 11.5/650 的墨色区段标题（后者只给「换一种说法」这类真正的分节）
  return (
    <section className="mt-[9px] flex-none" aria-label={`这句的 ${items.length} 个词`}>
      <div className="text-[10px] leading-[1.4] text-[var(--tertiary)]">
        这句的 {items.length} 个词 · 点词看释义
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {items.map((item) => {
          const wordAudio = buildYoudaoAudioUrl(item.word, 'us')
          return (
            <li
              key={item.word}
              className="chip min-w-0 border border-[var(--hairline)] bg-[var(--card)] pl-[11px] pr-0.5"
              data-word={item.word}
            >
              <ClickableText
                text={item.word}
                sentence={item.word}
                sceneName={sceneName}
                sceneId={sceneId}
                className="min-w-0 break-words text-[11px] font-medium leading-[1.4] text-[var(--text-body)]"
              />
              <button
                type="button"
                onClick={() => audio.onToggle(wordAudio, item.word)}
                aria-label={`播放 ${item.word} 的发音`}
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[var(--tertiary)] transition-colors hover:bg-[var(--card)] hover:text-[var(--text-body)]"
              >
                <Icon name="speaker" size={12} />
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
    <div className="flex flex-none flex-col border-l-2 border-[var(--peach-soft)] pl-2.5" aria-label="对方说">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] leading-[1.35] text-[var(--ink)] [font-weight:650]">对方说</span>
        <div className="flex items-center gap-2">
          <span className="whitespace-nowrap text-[10px] leading-[1.35] text-[var(--faint)]">先听清问题</span>
          <PracticeControls className="-mr-0.5" size="sm" sentence={sentence} audio={audio} onPractice={onPractice} />
        </div>
      </div>
      <p className="serif mt-1 break-words text-[16px] leading-[1.4] tracking-[-0.2px] text-[var(--ink)]">
        <ClickableText text={card.triggerText} sentence={card.triggerText} sceneName={sceneName} sceneId={sceneId} />
      </p>
      {card.triggerTextCn && (
        <p className="mt-[3px] text-[11.5px] leading-[1.5] text-[var(--muted)]">{card.triggerTextCn}</p>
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
      className="scrollbar-hide flex h-full min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-[88px]"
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
              {/* 原型在精学屏里不用分隔线断段：段与段只靠 margin（.assist / .words 都是 mt9）。
                  线 + 12px 上下留白等于平白多出 25px，三段叠起来就是一整屏。 */}
              <section className="mt-[9px] flex-none alternatives" aria-label="换一种说法">
                <div className="mb-0.5">
                  <SectionHead title="换一种说法" hint="换句式，同样意思" />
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
              {/* 原型在精学屏里不用分隔线断段：段与段只靠 margin（.assist / .words 都是 mt9）。
                  线 + 12px 上下留白等于平白多出 25px，三段叠起来就是一整屏。 */}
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
                <SectionHead title="我可以怎么答" hint="挑一句说" />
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
                  <p className="px-1 pb-0.5 pt-1.5 text-[12px] font-medium leading-[1.4] text-[var(--faint)]">也可以这样说</p>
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
              {/* 原型在精学屏里不用分隔线断段：段与段只靠 margin（.assist / .words 都是 mt9）。
                  线 + 12px 上下留白等于平白多出 25px，三段叠起来就是一整屏。 */}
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
      className="my-auto w-full flex-none rounded-[20px] bg-[var(--card)] p-5 text-center"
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
      <h2 className="serif mt-2 text-[22px] leading-[1.3] tracking-[-0.3px] text-[var(--ink)]">{view.title}</h2>
      <p className="mt-[7px] text-[12px] leading-[1.6] text-[var(--muted)]">{view.subtitle}</p>

      {sentences.length > 0 && (
        <ul
          className="mt-[22px] list-none rounded-[14px] bg-[var(--canvas)] px-3.5 py-1 text-left"
          aria-label={`已经学完的 ${view.count} 句`}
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
          再跟读一遍
        </button>
        <button
          type="button"
          onClick={onProceed}
          className="flex h-[50px] min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--ink)] px-[18px] text-[14px] font-medium leading-none tracking-[0.005em] text-[var(--on-ink)] transition-colors hover:bg-[var(--text-body)] active:translate-y-px"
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
      className={`fixed right-4 top-4 z-50 flex max-w-xs items-center gap-2 rounded-lg border px-4 py-3 shadow-float ${bgColor} ${textColor} ${borderColor}`}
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
      <div className="flex min-h-0 flex-1 flex-col" data-learn-stage>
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" data-learn-stage>
      <StudyFlowHeader
        current="learn"
        subSceneName={sceneName ?? ''}
        qapairTitle={finished ? '' : currentCard.triggerTextCn}
        dots={{ states: segments }}
        onBack={goBack}
      />

      {failedQaIds.length > 0 && (
        <div className="mx-[22px] mt-2 flex flex-none items-center gap-2 rounded-[14px] bg-[var(--peach-tint)] px-3.5 py-2.5">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ember-ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <p className="text-[12px] font-medium text-[var(--ember-ink)]">定向重练：仅展示 {failedQaIds.length} 个未通过的问答对</p>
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
              aria-label="上一句"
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
              {isLast ? '完成本节' : '下一句'}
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
        title="退出逐句精学？"
        description="当前精学进度不会保留，确定返回上一阶段吗？"
        cancelLabel="继续学习"
        confirmLabel="退出"
      />
    </div>
  )
}
