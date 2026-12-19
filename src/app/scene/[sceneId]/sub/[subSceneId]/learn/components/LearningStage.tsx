import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { AudioButton } from '@/components/ui/AudioButton'
import { useAudioPlayback, sceneAudioSource, type AudioButtonState } from '@/hooks/useAudioPlayback'
import { buildYoudaoAudioUrl } from '@/lib/audioUrl'
import SpeakingPracticeEmpty from './SpeakingPracticeEmpty'
import { ClickableText } from '@/components/vocab/ClickableText'
import type { QAPair, FollowUp } from '@/types'

// ============================================================
// 类型定义
// ============================================================

interface QAPairPracticeState {
  isExpanded: boolean
  answerPracticeCompleted: Record<number, boolean>
}

// ============================================================
// 子组件：QA 类型标签
// ============================================================

function QATypeTag({ dialogueMode }: { dialogueMode: string }) {
  if (dialogueMode === 'user_asks') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-purple-50 text-purple-600 text-xs font-medium">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M9 12h6" />
          <path d="M12 9v6" />
        </svg>
        <span className="ml-1">需要会问</span>
      </span>
    )
  }
  if (dialogueMode === 'user_responds') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 text-xs font-medium">
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <polyline points="16 11 12 15 8 11" />
        </svg>
        <span className="ml-1">需要会说</span>
      </span>
    )
  }
  // 只剩两种对话模式，不再有"只听懂"的第三种：每一步都要求开口
  return null
}

// ============================================================
// 子组件：音频播放按钮
// ============================================================

/**
 * 音频接口：与练习页同一种形状，页面只说「这段声音属于哪个来源」。
 *
 * 有录音就播录音，没有录音才合成文本；加载中/播放中/失败由播放层给出，
 * 按钮只按状态画。页面不再持有 playingUrl、暂停逻辑或失败兜底。
 */
interface AudioControls {
  stateOf: (audioUrl: string | null | undefined, text: string) => AudioButtonState
  onToggle: (audioUrl: string | null | undefined, text: string) => void
}

// ============================================================
// 子组件：通知
// ============================================================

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
      className={`fixed top-4 right-4 ${bgColor} ${textColor} ${borderColor} border rounded-lg px-4 py-3 flex items-center gap-2 shadow-lg z-50 max-w-xs`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {type === 'error' && (
          <>
            <circle cx="12" cy="12" r="10" />
            <line x1="15" y1="9" x2="9" y2="15" />
            <line x1="9" y1="9" x2="15" y2="15" />
          </>
        )}
        {type === 'success' && (
          <>
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <polyline points="22 4 12 14.01 9 11.01" />
          </>
        )}
        {type === 'info' && (
          <>
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </>
        )}
      </svg>
      <span className="text-sm font-medium">{message}</span>
      <button
        onClick={onClose}
        className="ml-2 text-gray-400 hover:text-gray-600"
        aria-label="关闭通知"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </motion.div>
  )
}

// ============================================================
// 子组件：核心表达（词汇 + 三档句型）
// ============================================================

const LEVEL_LABEL: Record<string, string> = { basic: '基础', natural: '自然', polite: '得体' }

/** 句型里的 {slot} 直接用候选值渲染：裸占位符对学习者不可读 */
function renderPattern(
  template: string,
  slots: { name: string; candidates: string[] }[]
): JSX.Element {
  return (
    <>
      {template.split(/(\{\w+\})/).map((part, i) => {
        const match = /^\{(\w+)\}$/.exec(part)
        if (!match) return <span key={i}>{part}</span>
        const example = slots.find((s) => s.name === match[1])?.candidates[0]
        return example ? (
          <span key={i} className="text-[#3563E9] underline decoration-dotted underline-offset-2">{example}</span>
        ) : (
          <span key={i} className="text-[#3563E9]">{part}</span>
        )
      })}
    </>
  )
}



function LanguageResourceSection({
  vocabulary,
  patterns,
  sceneName,
  sceneId,
  audio,
}: {
  vocabulary: { word: string; meaning: string; level: string }[]
  patterns: { template: string; slots: { name: string; candidates: string[] }[]; level: string }[]
  sceneName?: string
  sceneId?: string
  audio: AudioControls
}) {
  if (!vocabulary.length && !patterns.length) {
    return <p className="text-sm text-gray-500 text-center py-8">本环节暂无核心词汇，直接进入逐句跟读即可</p>
  }

  const patternToSpeech = (p: { template: string; slots: { name: string; candidates: string[] }[] }) =>
    p.template.replace(/\{(\w+)\}/g, (_m, name: string) => p.slots.find((s) => s.name === name)?.candidates[0] ?? name)

  return (
    <div className="space-y-4">
      {vocabulary.length > 0 && (
        <section className="bg-white rounded-card border border-gray-100 p-4">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-900">本环节会用到的词</h2>
            <span className="text-[11px] text-gray-400">点喇叭听发音</span>
          </div>
          <div className="space-y-2.5">
            {vocabulary.map((v) => (
              <div key={v.word} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 gap-y-1">
                <AudioButton
                  size="md"
                  className="!h-11 !w-11 self-start"
                  label={'朗读单词 ' + v.word}
                  state={audio.stateOf(buildYoudaoAudioUrl(v.word, 'us'), v.word)}
                  onClick={() => audio.onToggle(buildYoudaoAudioUrl(v.word, 'us'), v.word)}
                />
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <ClickableText
                    text={v.word}
                    sceneName={sceneName}
                    sceneId={sceneId}
                    className="text-base font-medium leading-snug text-[#3563E9] [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center"
                  />
                  <span className="shrink-0 rounded bg-gray-50 px-1.5 py-0.5 text-[10px] text-gray-500">
                    {LEVEL_LABEL[v.level] ?? v.level}
                  </span>
                </div>
                <p className="col-start-2 text-xs leading-relaxed text-gray-600">{v.meaning}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {patterns.length > 0 && (
        <section className="bg-white rounded-card border border-gray-100 p-4">
          <h2 className="text-sm font-semibold text-gray-900 mb-1">同一个意思，三种说法</h2>
          <p className="text-xs text-gray-500 mb-3">基础：敢开口；自然：像本地人；得体：更礼貌。先用基础开口，再挑一档练</p>
          <div className="space-y-3">
            {patterns.map((p, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="shrink-0 mt-0.5 px-1.5 py-0.5 rounded bg-[#EEF2FF] text-[10px] text-[#3563E9]">
                  {LEVEL_LABEL[p.level] ?? p.level}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-gray-800 leading-relaxed">{renderPattern(p.template, p.slots)}</p>
                  {p.slots.length > 0 && (
                    <p className="text-[11px] text-gray-400 mt-1">
                      可替换：{p.slots.map((s) => s.name + ' -> ' + s.candidates.slice(0, 3).join(' / ')).join('；')}
                    </p>
                  )}
                </div>
                <AudioButton
                  size="md"
                  className="!h-11 !w-11 shrink-0"
                  label={'朗读句型：' + patternToSpeech(p)}
                  state={audio.stateOf(null, patternToSpeech(p))}
                  onClick={() => audio.onToggle(null, patternToSpeech(p))}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

// ============================================================
// 子组件：单个 QA_Pair 卡片
// ============================================================

interface QAPairCardProps {
  qaPair: QAPair
  /** 逐句页一次只展示一组，卡片始终展开；大纲式列表仍可折叠 */
  alwaysExpanded?: boolean
  index: number
  subSceneId: string
  practiceState: QAPairPracticeState
  onToggleExpand: () => void
  onAnswerPracticeCompleted: (answerIndex: number) => void
  onTriggerPracticeCompleted?: () => void
  audio: AudioControls
  /** 来源场景名，收藏单词时存下（词卡底部显示「来自本场景」） */
  sceneName?: string
  /** 来源场景 id，收藏单词时存下（复习册按场景筛选用） */
  sceneId?: string
}

function QAPairCard({
  qaPair,
  alwaysExpanded = false,
  index,
  subSceneId,
  practiceState,
  onToggleExpand,
  onAnswerPracticeCompleted,
  onTriggerPracticeCompleted,
  audio,
  sceneName,
  sceneId,
}: QAPairCardProps) {
  const followUps = parseFollowUps(qaPair.followUps)
  const { answerPracticeCompleted } = practiceState
  const isExpanded = alwaysExpanded || practiceState.isExpanded
  const dialogueMode = qaPair.dialogueMode

  const isUserResponds = dialogueMode === 'user_responds'
  const isUserAsks = dialogueMode === 'user_asks'
  // 练习入口由对话模式决定：用户要问 → 练提问；用户要答 → 练回应
  const needSpeakTrigger = isUserAsks
  const needSpeakFollowup = isUserResponds

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: index * 0.05 }}
      className="bg-white rounded-card shadow-card border border-gray-100"
    >
      <div
        role={alwaysExpanded ? undefined : 'button'}
        tabIndex={alwaysExpanded ? undefined : 0}
        onClick={alwaysExpanded ? undefined : onToggleExpand}
        onKeyDown={alwaysExpanded ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') onToggleExpand() }}
        className={'w-full text-left p-4 ' + (alwaysExpanded ? '' : 'cursor-pointer')}
        aria-expanded={alwaysExpanded ? undefined : isExpanded}
      >
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            {isUserResponds ? (
              <>
                {/* 对方台词是这一组的「题目」，所以给它最大的字号；其余都是它的注释。
                    上一版把它和三个回应排成同一号字，读的人分不清哪句是要回答的话。 */}
                <p className="mb-1 text-[11px] text-[#9AA1AF]">对方说</p>
                <div className="mb-1 flex items-start justify-between gap-3">
                  <p className="text-[19px] font-semibold leading-snug tracking-[-0.01em] text-[#16233A]">
                    <ClickableText text={qaPair.triggerText} sentence={qaPair.triggerText} sceneName={sceneName} sceneId={sceneId} />
                  </p>
                  <AudioButton
                    label="播放对方说的话"
                    state={audio.stateOf(qaPair.audioUrl, qaPair.triggerText)}
                    onClick={() => audio.onToggle(qaPair.audioUrl, qaPair.triggerText)}
                  />
                </div>
                <p className="mb-2 text-[12px] leading-snug text-[#9AA1AF]">
                  {qaPair.triggerTextCn}
                </p>
              </>
            ) : (
              <>
                {qaPair.scenarioHint && (
                  <p className="text-xs text-purple-500 mb-1 font-medium">{qaPair.scenarioHintCn || qaPair.scenarioHint}</p>
                )}
                <div className="flex items-center justify-between mb-1">
                  <p className="text-sm font-semibold text-gray-900 leading-snug">
                    <ClickableText text={qaPair.triggerText} sentence={qaPair.triggerText} sceneName={sceneName} sceneId={sceneId} />
                  </p>
                  <AudioButton
                    label="播放问句"
                    state={audio.stateOf(qaPair.audioUrl, qaPair.triggerText)}
                    onClick={() => audio.onToggle(qaPair.audioUrl, qaPair.triggerText)}
                  />
                </div>
                <p className="text-xs text-gray-400 leading-snug mb-2">
                  {qaPair.triggerTextCn}
                </p>
              </>
            )}
            <QATypeTag dialogueMode={dialogueMode} />
          </div>

          {!alwaysExpanded && <motion.div
            animate={{ rotate: isExpanded ? 180 : 0 }}
            transition={{ duration: 0.2 }}
            className="shrink-0 mt-1"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </motion.div>}
        </div>
      </div>

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="px-4 pb-4"
          >
            <div className="border-t border-gray-100 pt-4">
              {isUserResponds ? (
                <>
                  <h3 className="mb-3 text-[11px] text-[#9AA1AF]">你可以这样回，挑一句念出来</h3>
                  <div className="space-y-2">
                    {followUps.map((followUp, i) => (
                      <div
                        key={i}
                        // 每一句回应都是平级的练习选项，不预设「已选中」的视觉状态。
                        className="rounded-[14px] border border-[#EFF2F8] bg-white p-3"
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-[14.5px] font-medium leading-snug text-[#1A2434]">
                              <ClickableText text={followUp.text} sentence={followUp.text} sceneName={sceneName} sceneId={sceneId} />
                            </p>
                            <p className="mt-0.5 text-[11.5px] text-[#9AA1AF]">{followUp.text_cn}</p>
                          </div>
                          <AudioButton
                            label={`播放回应 ${i + 1}`}
                            state={audio.stateOf(followUp.audio_url, followUp.text)}
                            onClick={() => audio.onToggle(followUp.audio_url, followUp.text)}
                          />
                        </div>
                        {needSpeakFollowup && (
                          <div className="mt-3">
                            <SpeakingPracticeEmpty
                              subSceneId={subSceneId}
                              qaId={qaPair.id}
                              answerIndex={i}
                              answerText={followUp.text}
                              answerTextCn={followUp.text_cn}
                              isCompleted={answerPracticeCompleted[i]}
                              onCompleted={() => onAnswerPracticeCompleted(i)}
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <h3 className="text-sm font-semibold text-gray-900 mb-3">你应该这样问</h3>
                  <div className="bg-purple-50 rounded-lg p-3 mb-4">
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900">
                          <ClickableText text={qaPair.triggerText} sentence={qaPair.triggerText} sceneName={sceneName} sceneId={sceneId} />
                        </p>
                        <p className="text-xs text-gray-400 mt-0.5">{qaPair.triggerTextCn}</p>
                      </div>
                      <AudioButton
                        label="播放问句"
                        state={audio.stateOf(qaPair.audioUrl, qaPair.triggerText)}
                        onClick={() => audio.onToggle(qaPair.audioUrl, qaPair.triggerText)}
                      />
                    </div>
                    {needSpeakTrigger && onTriggerPracticeCompleted && (
                      <div className="mt-3">
                        <SpeakingPracticeEmpty
                          subSceneId={subSceneId}
                          qaId={qaPair.id}
                          answerIndex={-1}
                          answerText={qaPair.triggerText}
                          answerTextCn={qaPair.triggerTextCn}
                          isCompleted={practiceState.answerPracticeCompleted[-1] || false}
                          onCompleted={onTriggerPracticeCompleted}
                        />
                      </div>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-gray-900 mb-3">可能的回答</h3>
                  <div className="space-y-3">
                    {followUps.map((followUp, i) => (
                      <div key={i} className="bg-gray-50 rounded-lg p-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-gray-900">
                              <ClickableText text={followUp.text} sentence={followUp.text} sceneName={sceneName} sceneId={sceneId} />
                            </p>
                            <p className="text-xs text-gray-400 mt-0.5">{followUp.text_cn}</p>
                          </div>
                          <AudioButton
                            label={`播放回答 ${i + 1}`}
                            state={audio.stateOf(followUp.audio_url, followUp.text)}
                            onClick={() => audio.onToggle(followUp.audio_url, followUp.text)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {qaPair.usageNote && (
                // 说明性文字降为灰底一行：它是注解，不是第二道题；
                // 蓝底白字会与上面的推荐回应抢注意力。
                <p className="mt-3 rounded-[10px] bg-[#F4F6FB] px-3 py-2 text-[11.5px] leading-relaxed text-[#7C8494]">
                  {qaPair.usageNote}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

// ============================================================
// 主组件
// ============================================================

interface LearningStageProps {
  qaPairs: QAPair[]
  subSceneId: string
  /** 本环节核心词汇（来自 sub_scenes.vocabulary） */
  vocabulary?: { word: string; meaning: string; level: string }[]
  /** 三档句型（来自 sub_scenes.patterns） */
  patterns?: { template: string; slots: { name: string; candidates: string[] }[]; level: string }[]
  /** 定向重练的问答对 ID 列表（可选） */
  failedQaIds?: string[]
  /** 本环节目标（学习者视角，page.tsx 已转换） */
  goal?: string
  /** 进入下一阶段回调 */
  onProceed?: () => void
  /** 来源场景名，透传给问答卡（收藏单词时存下） */
  sceneName?: string
  /** 来源场景 id，透传给问答卡（复习册按场景筛选用） */
  sceneId?: string
}

/** 安全解析 followUps JSON 字段 */
function parseFollowUps(raw: unknown): FollowUp[] {
  if (Array.isArray(raw)) {
    return raw as FollowUp[]
  }
  return []
}

export default function LearningStage({
  qaPairs,
  subSceneId,
  vocabulary = [],
  patterns = [],
  failedQaIds = [],
  goal,
  onProceed,
  sceneName,
  sceneId,
}: LearningStageProps) {
  // 按 order 字段排序（如果没有 order 则按索引）
  const sortedPairs = [...qaPairs].sort((a, b) => (a.order || 0) - (b.order || 0))

  // 定向重练：过滤只显示失败的问答对
  const filteredPairs = failedQaIds.length > 0
    ? sortedPairs.filter((qa) => failedQaIds.includes(qa.id))
    : sortedPairs

  // 练习状态（展开/收起、开口练习完成状态）
  const [practiceStates, setPracticeStates] = useState<Record<string, QAPairPracticeState>>(() => {
    const init: Record<string, QAPairPracticeState> = {}
    for (const qa of sortedPairs) {
      init[qa.id] = { isExpanded: false, answerPracticeCompleted: {} }
    }
    return init
  })

  /**
   * 音频：全局播放层。有录音播录音、没有录音合成文本，同时只响一个（跨页面成立）。
   * 页面只提供「这段声音属于哪个来源」，播放状态机在 useAudioPlayback 里。
   */
  const playback = useAudioPlayback()

  const audio: AudioControls = useMemo(
    () => ({
      stateOf: (audioUrl, text) => playback.stateOf(sceneAudioSource(audioUrl, text)),
      onToggle: (audioUrl, text) => playback.toggle(sceneAudioSource(audioUrl, text)),
    }),
    [playback]
  )

  // 播放失败要让学习者看见（录音坏掉不再被静默当成「没声音」）。
  useEffect(() => {
    if (!playback.error) return
    setNotification({ message: playback.error, type: 'error' })
    const timer = setTimeout(() => setNotification(null), 3000)
    return () => clearTimeout(timer)
  }, [playback.error])
  // 词汇页 / 逐句页：内容不铺在同一屏，跟读一次只出现一组问答
  const [phase, setPhase] = useState<'words' | 'shadow'>('words')
  const [qaIndex, setQaIndex] = useState(0)
  const [notification, setNotification] = useState<{ message: string; type: 'error' | 'success' | 'info' } | null>(null)

  // 当 qaPairs 变化时（如定向重练切换），重置状态。
  // 必须声明依赖：没有依赖数组时这个 effect 每次渲染都跑，而它在条件分支里调 setState，
  // 于是每敲一次字都要重新渲染一轮（输入框在别的屏时表现为整体卡顿）。
  const pairIdsKey = sortedPairs.map((p) => p.id).join(',')
  const prevPairsRef = useRef(sortedPairs)
  useEffect(() => {
    const prevIds = prevPairsRef.current.map((p) => p.id).join(',')
    const currIds = pairIdsKey
    if (prevIds !== currIds) {
      const init: Record<string, QAPairPracticeState> = {}
      for (const qa of sortedPairs) {
        init[qa.id] = { isExpanded: false, answerPracticeCompleted: {} }
      }
      setPracticeStates(init)
      prevPairsRef.current = sortedPairs
    }
  }, [pairIdsKey, sortedPairs])

  // ---- 答案开口练习完成 ----
  const handleAnswerPracticeCompleted = useCallback((qaId: string, answerIndex: number) => {
    setPracticeStates((prev) => ({
      ...prev,
      [qaId]: {
        ...prev[qaId],
        answerPracticeCompleted: {
          ...prev[qaId].answerPracticeCompleted,
          [answerIndex]: true,
        },
      },
    }))
  }, [])

  // ---- 触发句开口练习完成（user_asks 模式） ----
  const handleTriggerPracticeCompleted = useCallback((qaId: string) => {
    setPracticeStates((prev) => ({
      ...prev,
      [qaId]: {
        ...prev[qaId],
        answerPracticeCompleted: {
          ...prev[qaId].answerPracticeCompleted,
          [-1]: true,
        },
      },
    }))
  }, [])

  // ---- 空状态 ----
  if (filteredPairs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
        <p className="text-gray-400 text-sm">暂无问答对内容</p>
      </div>
    )
  }

  const currentPair = filteredPairs[Math.min(qaIndex, filteredPairs.length - 1)]
  const isLastPair = qaIndex >= filteredPairs.length - 1

  return (
    // 底部不留 padding：吸底栏自己用 h-16 spacer 让位。容器一旦再带 pb-*，
    // sticky 的 bottom:0 会停在这条 padding 上沿，栏底和滚动区底之间就空出一条缝。
    <div className="px-4 pt-4 pb-0">
      {/* 定向重练提示 */}
      {failedQaIds.length > 0 && (
        <div className="mb-4 px-3 py-2 rounded-xl bg-orange-50 border border-orange-100 flex items-center gap-2">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#F97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <p className="text-xs text-orange-600 font-medium">
            定向重练：仅展示 {failedQaIds.length} 个未通过的问答对
          </p>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {phase === 'words' ? (
          <motion.div
            key="words"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            transition={{ duration: 0.2 }}
          >
            <div className="mb-4">
              <p className="text-[11px] font-medium tracking-wider text-[#3563E9]">第 1 步 · 先学词汇和句型</p>
              <h1 className="text-lg font-bold text-gray-900 mt-1">本环节要用的词和说法</h1>
              {goal && <p className="text-sm text-gray-600 leading-relaxed mt-1.5">{goal}</p>}
            </div>

            <LanguageResourceSection
              vocabulary={vocabulary}
              patterns={patterns}
              sceneName={sceneName}
              sceneId={sceneId}
              audio={audio}
            />

            <div className="mt-6">
              <button
                type="button"
                onClick={() => { setQaIndex(0); setPhase('shadow') }}
                className="w-full py-3.5 rounded-card bg-[#4F7CF0] text-white text-sm font-semibold shadow-md flex items-center justify-center gap-2 active:scale-[0.98]"
              >
                看懂了吗？开始逐句跟读（{filteredPairs.length} 组）
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h14" />
                  <path d="m12 5 7 7-7 7" />
                </svg>
              </button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="shadow"
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 12 }}
            transition={{ duration: 0.2 }}
          >
            <div className="mb-2 flex items-end justify-between">
              <div>
                <p className="text-[11px] font-medium tracking-wider text-[#3563E9]">第 2 步 · 逐句跟读</p>
                <p className="mt-0.5 text-[13px] font-semibold text-gray-900">
                  第 {qaIndex + 1} / {filteredPairs.length} 组
                </p>
              </div>
              <button type="button" onClick={() => setPhase('words')} className="pb-0.5 text-[12px] text-[#7C8494] underline underline-offset-2">
                回看词汇
              </button>
            </div>
            <div className="mb-3 flex gap-1" role="progressbar" aria-valuemin={1} aria-valuemax={filteredPairs.length} aria-valuenow={qaIndex + 1} aria-label="逐句跟读进度">
              {filteredPairs.map((qa, i) => (
                <span key={qa.id} className={'h-[3px] flex-1 rounded-full ' + (i <= qaIndex ? 'bg-[#4F7CF0]' : 'bg-[#E4E9F2]')} />
              ))}
            </div>

            {currentPair && (
              <QAPairCard
                key={currentPair.id}
                qaPair={currentPair}
                index={qaIndex}
                subSceneId={subSceneId}
                alwaysExpanded
                practiceState={practiceStates[currentPair.id] ?? { isExpanded: true, answerPracticeCompleted: {} }}
                onToggleExpand={() => {}}
                onAnswerPracticeCompleted={(answerIndex) => handleAnswerPracticeCompleted(currentPair.id, answerIndex)}
                onTriggerPracticeCompleted={() => handleTriggerPracticeCompleted(currentPair.id)}
                audio={audio}
                sceneName={sceneName}
                sceneId={sceneId}
              />
            )}

            {/* 底栏与结果页同一套：次要动作白底描边、约 40% 宽，主要动作撑满剩余。
                组间导航只有「退一组 / 进一组」两种意图，并排比上下叠放更省一次扫视。 */}
            {/* 滚动区尾部必须留出吸底栏那么高的空白：sticky 元素的可见区止于它自己的顶边，
                没有这段 spacer，最后一行说明（usageNote）永远被压在栏下半截。 */}
            <div aria-hidden className="h-16" />
            <div className="sticky bottom-0 -mx-4 mt-0 flex items-center gap-2.5 border-t border-gray-100 bg-[#FAFBFC]/95 px-4 py-3 backdrop-blur">
              <button
                type="button"
                disabled={qaIndex === 0}
                onClick={() => setQaIndex((i) => Math.max(0, i - 1))}
                className="h-12 basis-2/5 rounded-[15px] border border-[#D5DDEB] bg-white text-[13.5px] font-semibold text-[#4A5568] disabled:opacity-40"
              >
                上一组
              </button>
              {isLastPair ? (
                <button
                  type="button"
                  onClick={() => onProceed?.()}
                  className="h-12 flex-1 rounded-[15px] bg-[#4F7CF0] text-[14.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,124,240,0.6)]"
                >
                  跟读完成，去练习
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setQaIndex((i) => Math.min(filteredPairs.length - 1, i + 1))}
                  className="h-12 flex-1 rounded-[15px] bg-[#4F7CF0] text-[14.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,124,240,0.6)]"
                >
                  下一组
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 通知 */}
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
