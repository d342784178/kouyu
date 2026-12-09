'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Volume2 } from 'lucide-react'
import type { BetterExpression, UtteranceAnalysis, WordFeedback, PhonemeFeedback } from '@/types'
import { useTeacherSpeech } from '@/lib/scene-learning/useTeacherSpeech'
import { playAudioUrl } from '@/lib/scene-learning/speech-player'
import type { DialogueContext } from '@/lib/scene-learning/utterance-context'

interface UtteranceAnalysisSheetProps {
  analysis: UtteranceAnalysis
  onClose: () => void
  /** 所属子场景（可选，仅用于日志与语境；生成只依赖 text + goal） */
  subSceneId?: string
  /** 场景目标，给替代表达生成提供语境 */
  sceneGoal?: string
  /**
   * 身份上下文（角色 / 目的 / 难度）。
   *
   * 替代表达必须知道"谁对谁说"：同样一句话，对朋友和对上级的更好说法完全不同。
   * 旧实现只传 text + goal，模型只能猜身份，给出的"更地道说法"经常是另一种身份的台词。
   */
  context?: DialogueContext
}

type Tab = 'expression' | 'pronunciation'

/**
 * 替代表达的请求缓存：key = 请求体，value = 在途或已完成的 promise。
 *
 * 为什么必须在模块层去重：开发态 StrictMode 会把 effect 执行两次，组件重渲染
 * 也可能再挂一次；两次请求都会真的打到模型上，白烧一份钱。用 cancelled 标记
 * 只能让后到的结果不落 state，拦不住请求本身。去重必须发生在"发请求"这一层，
 * 而不是"收结果"那一层。
 *
 * 失败即删：失败的 key 不能留下，否则重试按钮永远拿回同一个失败 promise。
 */
const alternativesCache = new Map<string, Promise<BetterExpression[]>>()

function fetchAlternatives(body: Record<string, unknown>): Promise<BetterExpression[]> {
  const key = JSON.stringify(body)
  const cached = alternativesCache.get(key)
  if (cached) return cached
  const task = fetch('/api/expression-alternatives', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: key,
  })
    .then(async (res) => {
      if (!res.ok) throw new Error('status ' + res.status)
      return res.json()
    })
    .then((data) => {
      if (!Array.isArray(data.alternatives)) throw new Error('malformed alternatives')
      return data.alternatives as BetterExpression[]
    })
    .catch((error) => {
      alternativesCache.delete(key)
      throw error
    })
  alternativesCache.set(key, task)
  return task
}

function scoreColor(score: number): string {
  if (score >= 80) return '#22C55E'
  if (score >= 60) return '#F59E0B'
  return '#EF4444'
}

function ScoreBar({ label, score }: { label: string; score: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-gray-500 w-16 shrink-0">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: scoreColor(score) }}
          initial={{ width: 0 }}
          animate={{ width: `${score}%` }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
        />
      </div>
      <span className="text-xs font-semibold w-8 text-right" style={{ color: scoreColor(score) }}>
        {score}
      </span>
    </div>
  )
}

function WordChip({ word }: { word: WordFeedback }) {
  const low = word.accuracyScore < 70
  const errorLabel: Record<string, string> = {
    Omission: '漏读',
    Insertion: '多读',
    Mispronunciation: '发音不准',
    None: '',
  }
  return (
    <div
      className={`px-3 py-2 rounded-xl border text-center min-w-[64px] ${
        low ? 'bg-red-50 border-red-200' : 'bg-green-50 border-green-200'
      }`}
    >
      <div className={`text-sm font-medium ${low ? 'text-red-600' : 'text-gray-800'}`}>
        {word.word}
      </div>
      <div className={`text-[10px] mt-0.5 ${low ? 'text-red-500' : 'text-green-600'}`}>
        {word.accuracyScore}
        {word.errorType && word.errorType !== 'None' ? ` · ${errorLabel[word.errorType] || word.errorType}` : ''}
      </div>
    </div>
  )
}

/** 口语化评级：TalkMe 式"82% 非常棒！" */
function getRating(score: number): { text: string; color: string } {
  if (score >= 85) return { text: '非常棒！', color: '#22C55E' }
  if (score >= 70) return { text: '不错，继续加油！', color: '#F59E0B' }
  return { text: '再多练几次', color: '#EF4444' }
}

/** 把 Azure 返回的 IPA 音素转成一个友好的Unicode 拼读串（避免单音素看着像乱码） */
function formatPhonemes(phonemes: PhonemeFeedback[]): string {
  return phonemes.map((p) => p.phoneme).join('·')
}

/** 单词发音教练卡：音素级打分 + 老师/你发音对比 + 针对性提示（TalkMe 式） */
function WordCoachCard({
  word,
  playTeacher,
  isTeacherLoading,
  loadingKey,
}: {
  word: WordFeedback
  playTeacher: (text: string, rate?: number, id?: string) => void
  isTeacherLoading: (id: string) => boolean
  /** 这个单词卡独有的加载标记：同一个词在不同卡片里各转各的圈 */
  loadingKey: string
}) {
  const weakPhonemes = (word.phonemeFeedback || []).filter((ph) => ph.score < 70)
  const allPhonemes = word.phonemeFeedback || []
  const errorLabel: Record<string, string> = {
    Omission: '漏读了这个音',
    Insertion: '多读了这个音',
    Mispronunciation: '这个音的发音需要调整',
    None: '',
  }

  return (
    <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-lg font-semibold text-gray-900">{word.word}</span>
          {allPhonemes.length > 0 && (
            <span className="text-[11px] text-gray-400 font-mono">/{formatPhonemes(allPhonemes)}/</span>
          )}
        </div>
        <span className="text-sm font-bold" style={{ color: scoreColor(word.accuracyScore) }}>
          {word.accuracyScore}%
        </span>
      </div>

      {word.errorType && word.errorType !== 'None' && (
        <p className="text-xs text-amber-600 mt-1">{errorLabel[word.errorType] || word.errorType}</p>
      )}

      {weakPhonemes.length > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="text-[10px] text-gray-400">下面这几个音要重点练：</p>
          {weakPhonemes.map((ph, idx) => (
            <div key={idx} className="flex items-center gap-3 bg-red-50/70 rounded-xl px-3 py-2">
              <span className="text-sm font-medium text-gray-800 font-mono">/{ph.phoneme}/</span>
              <span className="text-xs font-semibold text-red-500">{ph.score}%</span>
              <span className="text-[10px] bg-red-100 text-red-600 rounded-full px-2 py-0.5">注意这里</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-green-600 mt-2">✓ 每个音都发得不错！</p>
      )}

      <div className="mt-3">
        <button
          type="button"
          aria-label={'老师慢读 ' + word.word}
          onClick={() => playTeacher(word.word, 0.8, loadingKey)}
          disabled={isTeacherLoading(loadingKey)}
          className="w-full py-2 rounded-full bg-blue-50 text-[#4F7CF0] text-xs font-medium hover:bg-blue-100 disabled:opacity-50"
        >
          🔊 {isTeacherLoading(loadingKey) ? '生成中...' : '老师慢读'}
        </button>
      </div>
    </div>
  )
}

export default function UtteranceAnalysisSheet({ analysis, onClose, subSceneId, sceneGoal, context }: UtteranceAnalysisSheetProps) {
  const hasPronunciation = Boolean(analysis.pronunciation)
  // 未评估 ≠ 评估为差：只有真的拿到结论才展示判定
  const evaluated = analysis.evaluated !== false
  const [tab, setTab] = useState<Tab>('expression')
  const { expression, pronunciation } = analysis
  const { playTeacher, isLoading: isTeacherLoading } = useTeacherSpeech()
  /**
   * 「听自己」的播放由 speech-player 统一管理，不再直接 new Audio。
   *
   * 第一性原理：页面上所有声音都抢同一个输出口。裸 new Audio 不参与这套仲裁——
   * 老师慢读还在播时点「听自己」会两层声音叠着响，且没有任何一处能停下来。
   *
   * 为什么 key 要带自增序号：speech-player 对「同一个 key 且正在播」执行 toggle 暂停。
   * 这条录音重听时 URL 不变，若拿 URL 或固定 key 当身份，第二次点击就变成"暂停"，
   * 用户以为按钮坏了。key 每点一次换一个，语义才是"再播一遍"。
   * owner 用 analysis.id：界面据此知道"这一条在播"，切换条目前也能被正确收掉。
   */
  const selfPlaySeqRef = useRef(0)
  const [playingSelf, setPlayingSelf] = useState(false)
  const handlePlaySelf = () => {
    if (!analysis.recordingUrl) return
    selfPlaySeqRef.current += 1
    playAudioUrl(analysis.recordingUrl, {
      key: analysis.id + ':self:' + selfPlaySeqRef.current,
      owner: analysis.id,
      onStateChange: (owner) => setPlayingSelf(owner === analysis.id),
    })
  }

  // 替代表达不在对话主链路里生成：打开弹层时才按需请求，避免每轮多等 3-5 秒
  const [alternatives, setAlternatives] = useState(expression.alternatives || [])
  const [alternativesLoading, setAlternativesLoading] = useState(false)
  // 三种"没有更多说法"要分开讲：还没请求 / 请求失败 / 模型认为原句已够好。
  // 合成一个 loading 会把失败伪装成永远在生成，学生只会干等。
  const [alternativesError, setAlternativesError] = useState(false)
  const [alternativesAttempt, setAlternativesAttempt] = useState(0)
  useEffect(() => {
    if (!evaluated || !analysis.userText) return
    if (alternatives.length > 0) return
    let cancelled = false
    setAlternativesLoading(true)
    setAlternativesError(false)
    fetchAlternatives({
      text: analysis.userText,
      goal: sceneGoal ?? context?.dialogueGoal,
      sceneContext: context?.sceneContext,
      userRole: context?.userRole,
      aiRole: context?.aiRole,
      difficultyLevel: context?.difficultyLevel,
    })
      .then((list) => {
        if (cancelled) return
        setAlternatives(list)
      })
      .catch(() => { if (!cancelled) setAlternativesError(true) })
      .finally(() => { if (!cancelled) setAlternativesLoading(false) })
    return () => { cancelled = true }
  }, [
    evaluated,
    sceneGoal,
    context?.dialogueGoal,
    context?.sceneContext,
    context?.userRole,
    context?.aiRole,
    context?.difficultyLevel,
    analysis.userText,
    alternatives.length,
    alternativesAttempt,
  ])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="absolute inset-0 z-30 flex items-end bg-black/40"
    >
      {/* 从下往上的抽屉 */}
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 300 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full flex flex-col bg-[#FAFBFC] rounded-t-3xl shadow-2xl max-h-[88%]"
      >
        {/* 拖拽指示条 */}
        <div className="flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-10 h-1 rounded-full bg-gray-300" />
        </div>
        {/* 顶部栏 */}
      <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-gray-100 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-600"
          aria-label="关闭"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <div className="text-center">
          <div className="text-sm font-semibold text-gray-900">这句话的分析</div>
          <div className="text-[10px] text-gray-400">逐句纠错与反馈</div>
        </div>
        <div className="w-9" />
      </div>

      {/* Tabs */}
      <div className="flex bg-white border-b border-gray-100 shrink-0">
        <button
          type="button"
          onClick={() => setTab('expression')}
          className={`flex-1 py-3 text-sm font-medium relative ${tab === 'expression' ? 'text-[#4F7CF0]' : 'text-gray-400'}`}
        >
          表达分析
          {tab === 'expression' && (
            <motion.div layoutId="utterance-tab-underline" className="absolute bottom-0 left-1/4 right-1/4 h-0.5 bg-[#4F7CF0] rounded-full" />
          )}
        </button>
        <button
          type="button"
          onClick={() => hasPronunciation && setTab('pronunciation')}
          disabled={!hasPronunciation}
          className={`flex-1 py-3 text-sm font-medium relative ${tab === 'pronunciation' ? 'text-[#4F7CF0]' : hasPronunciation ? 'text-gray-400' : 'text-gray-300'}`}
        >
          发音分析{!hasPronunciation ? '（无音频）' : ''}
          {tab === 'pronunciation' && (
            <motion.div layoutId="utterance-tab-underline" className="absolute bottom-0 left-1/4 right-1/4 h-0.5 bg-[#4F7CF0] rounded-full" />
          )}
        </button>
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
        <AnimatePresence mode="wait">
          {tab === 'expression' ? (
            <motion.div
              key="expression"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              {/* 用户原话 */}
              <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">你说的</span>
                  {evaluated ? (
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                        analysis.semanticPass ? 'bg-green-50 text-green-600' : 'bg-amber-50 text-amber-600'
                      }`}
                    >
                      {analysis.semanticPass ? '✓ 语义通过' : '! 需改进'}
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-gray-100 text-gray-500">
                      未生成分析
                    </span>
                  )}
                </div>
                <p className="text-base text-gray-900 leading-relaxed font-medium">“{analysis.userText}”</p>
              </div>

              {!evaluated && (
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
                  <p className="text-sm text-gray-600 leading-relaxed">
                    这一轮没有拿到分析结果（模型返回为空或超时）。可以返回对话继续说，或者再说一遍这句话重新分析。
                  </p>
                </div>
              )}

              {/* 语用层：该不该这么说。与语法/地道并列，不是同一件事的子项——
                  对上级用祈使句语法全对、表达也地道，但就是不能说。
                  旧实现只展示语法与地道，于是这类错误永远被判成"没问题"。 */}
              {evaluated && (typeof expression.appropriate === 'boolean' || expression.pragmaticIssue) && (
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-gray-900">这样说合适吗</span>
                    {typeof expression.appropriate === 'boolean' && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full ${
                          expression.appropriate
                            ? 'bg-green-50 text-green-600'
                            : 'bg-red-50 text-red-500'
                        }`}
                      >
                        {expression.appropriate ? '符合身份与场合' : '身份或场合不合适'}
                      </span>
                    )}
                  </div>
                  {/* 判定为"合适"时不再摆问题与改法：一行"符合身份与场合"下面
                      跟着一句"更得体的说法"，学生不知道该听哪一句。 */}
                  {expression.appropriate !== true && expression.pragmaticIssue && (
                    <div>
                      <span className="text-[10px] font-medium text-orange-500 uppercase tracking-wide">问题</span>
                      <p className="text-sm text-gray-700 mt-0.5">{expression.pragmaticIssue}</p>
                    </div>
                  )}
                  {expression.appropriate !== true && expression.pragmaticFix && (
                    <div className="bg-blue-50/60 rounded-xl p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-medium text-blue-600 uppercase tracking-wide">更得体的说法</span>
                        <button
                          type="button"
                          aria-label="播放这句的语音"
                          onClick={() => playTeacher(expression.pragmaticFix!, 1, 'pragmatic-fix')}
                          disabled={isTeacherLoading('pragmatic-fix')}
                          title="播放这句的语音"
                          className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-white/80 text-blue-600 shadow-sm hover:bg-white disabled:opacity-60"
                        >
                          {isTeacherLoading('pragmatic-fix') ? (
                            <span className="w-3 h-3 border-2 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-sm font-medium text-gray-900 mt-1 leading-relaxed">{expression.pragmaticFix}</p>
                      {expression.pragmaticExplanation && (
                        <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">{expression.pragmaticExplanation}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 语法 & 地道度：只有拿到真实判定才渲染 */}
              {evaluated && (
              <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-gray-900">语法与表达</span>
                  {typeof expression.correct === 'boolean' && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full ${expression.correct ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-500'}`}>
                      {expression.correct ? '语法正确' : '语法有误'}
                    </span>
                  )}
                  {typeof expression.natural === 'boolean' && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full ${expression.natural ? 'bg-green-50 text-green-600' : 'bg-amber-50 text-amber-600'}`}>
                      {expression.natural ? '表达地道' : '不够地道'}
                    </span>
                  )}
                </div>
                {expression.issue && (
                  <div>
                    <span className="text-[10px] font-medium text-orange-500 uppercase tracking-wide">问题</span>
                    <p className="text-sm text-gray-700 mt-0.5">{expression.issue}</p>
                  </div>
                )}
                {/* 语法层只改语言形式：语法正确时"更地道的说法"要么与原句相同、
                    要么其实是语用建议（已在上一层给过），再列一遍只会自相矛盾
                    ——上面写着"语法正确"，下面又给一个"更好的说法"。 */}
                {expression.betterExpression
                  && expression.betterExpression.trim() !== analysis.userText.trim()
                  && (expression.correct !== true || expression.natural === false) && (
                  <div className="bg-green-50/60 rounded-xl p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-medium text-green-600 uppercase tracking-wide">更地道的说法</span>
                      <button
                        type="button"
                        aria-label="播放这句的语音"
                        onClick={() => playTeacher(expression.betterExpression!, 1, 'better-expression')}
                        disabled={isTeacherLoading('better-expression')}
                        title="播放这句的语音"
                        className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-white/80 text-green-600 shadow-sm hover:bg-white disabled:opacity-60"
                      >
                        {isTeacherLoading('better-expression') ? (
                          <span className="w-3 h-3 border-2 border-green-200 border-t-green-600 rounded-full animate-spin" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <p className="text-sm font-medium text-gray-900 mt-1 leading-relaxed">{expression.betterExpression}</p>
                    {expression.explanation && (
                      <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">{expression.explanation}</p>
                    )}
                  </div>
                )}
                {expression.correct === true && expression.natural === true && !expression.issue && (
                  <p className="text-xs text-gray-400">这句的语法与措辞都没有问题。</p>
                )}
              </div>
              )}

              {/* 学习更多地道表达（按需生成）
                  门只由"这句话有没有分析过"决定：失败与"确实没有更多说法"
                  都是要告诉学生的结论，不能因为列表为空就把整张卡藏掉——
                  藏掉等于让学生以为这个功能不存在。
                  注意：门里不要再写 alternatives.length，否则三态里只剩"有结果"一态。 */}
              {evaluated && Boolean(analysis.userText) && (
                <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-base">🌱</span>
                    <span className="text-sm font-semibold text-gray-900">学习更多地道表达</span>
                  </div>
                  {alternativesLoading && alternatives.length === 0 ? (
                    <p className="text-xs text-gray-400">正在生成更地道的说法…</p>
                  ) : alternativesError ? (
                    <div className="flex items-center gap-2">
                      <p className="text-xs text-gray-400">没能生成，网络或模型暂时没响应</p>
                      <button
                        type="button"
                        onClick={() => setAlternativesAttempt((n) => n + 1)}
                        className="text-xs text-[#4F7CF0] font-medium hover:underline"
                      >
                        重试
                      </button>
                    </div>
                  ) : alternatives.length === 0 ? (
                    <p className="text-xs text-gray-400">这句已经很自然了，没有更地道的替代说法</p>
                  ) : (
                  <div className="space-y-2.5">
                    {alternatives.map((alt, idx) => (
                      <div key={alt.expression} className="bg-[#F5F7FF] rounded-xl px-3.5 py-3 border border-[#E8ECFF]">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-[#3B5BDB] leading-relaxed">{alt.expression}</p>
                          <button
                            type="button"
                            aria-label="播放这句的语音"
                            onClick={() => playTeacher(alt.expression, 1, 'alt-' + idx)}
                            disabled={isTeacherLoading('alt-' + idx)}
                            title="播放这句的语音"
                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-white text-[#4F7CF0] shadow-sm hover:bg-[#EEF2FF] disabled:opacity-60"
                          >
                            {isTeacherLoading('alt-' + idx) ? (
                              <span className="w-3 h-3 border-2 border-[#C7D2FE] border-t-[#4F7CF0] rounded-full animate-spin" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                        {alt.scenario && (
                          <p className="text-xs text-gray-500 mt-1 leading-relaxed">{alt.scenario}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  )}
                </div>
              )}

              {/* 语义判断理由/提示 */}
              {analysis.reason && (
                <p className="text-xs text-gray-400 text-center px-2">判断依据：{analysis.reason}</p>
              )}
              {!analysis.semanticPass && analysis.hint && (
                <div className="bg-amber-50 rounded-xl p-3 text-center">
                  <span className="text-xs text-amber-700">💡 {analysis.hint}</span>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="pronunciation"
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              {pronunciation && (
                <>
                  {/* ① 整句听音对比栏（置顶）—— 老师慢读 / 老师常速 / 你的录音 */}
                  <div className="bg-gradient-to-br from-[#4F7CF0] to-[#7B5FE8] rounded-2xl p-4 shadow-card">
                    <p className="text-white/85 text-xs font-medium mb-3">整句听音对比</p>
                    <p className="text-white text-sm font-medium leading-relaxed mb-4">“{analysis.userText}”</p>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        aria-label="老师慢速朗读整句"
                        onClick={() => playTeacher(analysis.userText, 0.7, 'sentence-slow')}
                        disabled={isTeacherLoading('sentence-slow')}
                        className="py-2.5 rounded-xl bg-white/20 text-white text-xs font-medium hover:bg-white/30 disabled:opacity-50"
                      >
                        🐢 {isTeacherLoading('sentence-slow') ? '生成中...' : '老师慢读'}
                      </button>
                      <button
                        type="button"
                        aria-label="老师常速朗读整句"
                        onClick={() => playTeacher(analysis.userText, 1, 'sentence-normal')}
                        disabled={isTeacherLoading('sentence-normal')}
                        className="py-2.5 rounded-xl bg-white/20 text-white text-xs font-medium hover:bg-white/30 disabled:opacity-50"
                      >
                        🔊 {isTeacherLoading('sentence-normal') ? '生成中...' : '老师常速'}
                      </button>
                      <button
                        type="button"
                        aria-label="听自己的录音"
                        aria-pressed={playingSelf}
                        onClick={handlePlaySelf}
                        disabled={!analysis.recordingUrl}
                        className="py-2.5 rounded-xl bg-white/20 text-white text-xs font-medium hover:bg-white/30 disabled:opacity-40"
                      >
                        👂 听自己
                      </button>
                    </div>
                  </div>

                  {/* ② 综合分 + 口语化评级 */}
                  <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 text-center">
                    <p className="text-gray-500 text-xs mb-1">发音综合评分</p>
                    <p className="text-5xl font-bold" style={{ color: scoreColor(pronunciation.pronunciationScore) }}>
                      {pronunciation.pronunciationScore}<span className="text-xl text-gray-400">%</span>
                    </p>
                    <p className="text-sm font-semibold mt-2" style={{ color: scoreColor(pronunciation.pronunciationScore) }}>
                      {getRating(pronunciation.pronunciationScore).text}
                    </p>
                  </div>

                  {/* ③ 各维度 */}
                  <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4 space-y-3">
                    <ScoreBar label="准确度" score={pronunciation.accuracyScore} />
                    <ScoreBar label="流畅度" score={pronunciation.fluencyScore} />
                    <ScoreBar label="完整度" score={pronunciation.completenessScore} />
                    <ScoreBar label="韵律" score={pronunciation.prosodyScore} />
                  </div>

                  {/* ④ 对齐基准说明 */}
                  <div className="bg-blue-50 rounded-xl px-3.5 py-2.5">
                    <p className="text-xs text-blue-700 leading-relaxed">
                      {analysis.pronunciationBasis === 'self'
                        ? 'ℹ️ 自由回答无固定参考句，发音评估基于你自己说出的内容逐词打分。'
                        : 'ℹ️ 跟读练习，发音评估基于目标句对齐打分。'}
                      <br />
                      <span className="text-blue-500">音标采用国际音标 IPA；若显示为一个串，是同一单词的多个音节。</span>
                    </p>
                  </div>

                  {/* ⑤ 需要提升的发音：TalkMe 式音素级教练卡 */}
                  {pronunciation.wordFeedback && pronunciation.wordFeedback.filter((w) => w.accuracyScore < 80).length > 0 && (
                    <div>
                      <div className="flex items-center gap-2 mb-3 px-1">
                        <span className="text-base">💡</span>
                        <span className="text-sm font-semibold text-gray-900">可以提升的发音</span>
                      </div>
                      <div className="space-y-3">
                        {pronunciation.wordFeedback
                          .filter((w) => w.accuracyScore < 80)
                          .sort((a, b) => a.accuracyScore - b.accuracyScore)
                          .slice(0, 4)
                          .map((word, idx) => (
                            <WordCoachCard
                              key={word.word + '-' + idx}
                              word={word}
                              playTeacher={playTeacher}
                              isTeacherLoading={isTeacherLoading}
                              loadingKey={'word-' + idx}
                            />
                          ))}
                      </div>
                    </div>
                  )}

                  {/* ⑥ 全部逐词概览 */}
                  {pronunciation.wordFeedback && pronunciation.wordFeedback.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-4">
                      <span className="text-sm font-semibold text-gray-900">逐词发音</span>
                      <p className="text-[10px] text-gray-400 mt-0.5 mb-3">红色为需重点练习的词</p>
                      <div className="flex flex-wrap gap-2">
                        {pronunciation.wordFeedback.map((word, idx) => (
                          <WordChip key={idx} word={word} />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 底部关闭按钮 */}
      <div className="shrink-0 bg-white border-t border-gray-100 px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          className="w-full py-3 rounded-card bg-[#4F7CF0] text-white text-sm font-semibold shadow-md hover:bg-[#3D6ADE] transition-colors"
        >
          返回对话
        </button>
      </div>
      </motion.div>
    </motion.div>
  )
}
