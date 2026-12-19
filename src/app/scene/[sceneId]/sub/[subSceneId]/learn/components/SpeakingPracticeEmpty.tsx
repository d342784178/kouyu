'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { motion } from 'framer-motion'
import { getAudioUrl } from '@/lib/audioUrl'
import { playAudioUrl } from '@/lib/scene-learning/speech-player'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import type { PronunciationAssessmentResult, WordFeedback } from '@/types'

type PracticeState =
  | 'idle'
  | 'recording'
  | 'recognizing'
  | 'assessing'
  | 'success'
  | 'failed'
  | 'completed'
  | 'permission_denied'
  | 'sdk_error'

interface SpeakingPracticeEmptyProps {
  subSceneId: string
  qaId: string
  answerIndex: number
  answerText: string
  answerTextCn: string
  demoAudioUrl?: string
  onCompleted?: () => void
  isCompleted?: boolean
  /** 主按钮文案：学习页跟读叫「跟读这句」，练习页仍叫「开口练习」。 */
  startLabel?: string
  /** 外部驱动的开始信号：自增即开始一轮跟读（学习页的吸底主按钮用它）。 */
  startSignal?: number
  /** 隐藏内置的「开口练习」按钮，开始动作交给外部主按钮。 */
  hideStartButton?: boolean
  /**
   * 评估通过时，把这一次已经算好的评估结果交给外层做结果卡换屏。
   * 仅用于呈现：评分、阈值、计时与回调时机都不变；不传时保持原有内联行为。
   */
  onResult?: (result: PronunciationAssessmentResult) => void
}

const MAX_FAIL_COUNT = 2
const PASS_THRESHOLD = 60

function WaveformAnimation({ audioLevel = 0 }: { audioLevel?: number }) {
  const threshold = 5
  const normalizedLevel = audioLevel > threshold ? Math.min((audioLevel - threshold) / 45, 1) : 0
  const pattern = [0.42, 0.66, 0.9, 1, 0.74, 0.96, 0.68, 0.88, 0.5]
  return (
    <span className="flex h-6 shrink-0 items-center gap-[3px]" aria-hidden="true">
      {pattern.map((seed, i) => {
        const targetHeight = 5 + (17 - 5) * Math.min(1, seed * (0.42 + normalizedLevel * 0.72))
        return (
          <span
            key={i}
            className="audio-eq-bar block w-[3px] rounded-full bg-[#4F7CF0]"
            style={{ height: `${targetHeight.toFixed(1)}px`, animationDelay: `${-i * 110}ms`, animationDuration: `${760 + (i % 4) * 90}ms` }}
          />
        )
      })}
    </span>
  )
}

function ScoreBar({ label, score, color }: { label: string; score: number; color: string }) {
  const safeScore = isNaN(score) ? 0 : score
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-gray-500 w-12 shrink-0">{label}</span>
      <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${safeScore}%` }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className={`h-full rounded-full ${color}`}
        />
      </div>
      <span className="text-xs font-medium text-gray-700 w-8 text-right">{Math.round(safeScore)}</span>
    </div>
  )
}

function PhonemeFeedbackDisplay({ phonemes }: { phonemes: any[] }) {
  if (!phonemes || phonemes.length === 0) return null

  return (
    <div className="flex flex-wrap gap-0.5 mt-1">
      {phonemes.map((phoneme, index) => {
        let bgColor = 'bg-green-50 border-green-200'
        let textColor = 'text-green-700'
        
        if (phoneme.score < 40) {
          bgColor = 'bg-red-50 border-red-200'
          textColor = 'text-red-700'
        } else if (phoneme.score < 60) {
          bgColor = 'bg-orange-50 border-orange-200'
          textColor = 'text-orange-700'
        }

        return (
          <span
            key={index}
            className={`px-1 py-0.5 rounded text-[10px] font-medium border ${bgColor} ${textColor}`}
            title={`音素: ${phoneme.phoneme}, 得分: ${Math.round(phoneme.score)}`}
          >
            {phoneme.phoneme}
          </span>
        )
      })}
    </div>
  )
}

function WordFeedbackDisplay({ words, targetText }: { words: WordFeedback[]; targetText: string }) {
  if (!words || words.length === 0) return null
  const [expandedWord, setExpandedWord] = useState<number | null>(null)

  const toggleExpand = (index: number) => {
    setExpandedWord(expandedWord === index ? null : index)
  }

  return (
    <div className="space-y-2 mt-2">
      {/* 横向排列单词 */}
      <div className="flex flex-wrap gap-1">
        {words.map((word, index) => {
          const isCorrect = word.accuracyScore >= 60
          const isError = word.errorType && word.errorType !== 'None'
          const isLowScore = word.accuracyScore < 60
          
          let bgColor = 'bg-green-50 border-green-200'
          let textColor = 'text-green-700'
          
          if (isError || word.accuracyScore < 40) {
            bgColor = 'bg-red-50 border-red-200'
            textColor = 'text-red-700'
          } else if (word.accuracyScore < 60) {
            bgColor = 'bg-orange-50 border-orange-200'
            textColor = 'text-orange-700'
          }

          return (
            <div key={index} className="relative">
              <span
                className={`px-1.5 py-0.5 rounded text-xs font-medium border ${bgColor} ${textColor} cursor-pointer ${isLowScore ? 'hover:opacity-90' : ''}`}
                title={`得分: ${Math.round(word.accuracyScore)}${isError ? ` (${word.errorType})` : ''}`}
                onClick={() => isLowScore && toggleExpand(index)}
              >
                {word.word}
                {isLowScore && (
                  <span className="ml-1 text-xs">
                    {expandedWord === index ? '▼' : '▶'}
                  </span>
                )}
              </span>
              
              {/* 展开显示详细信息 */}
              {isLowScore && expandedWord === index && (
                <div className="absolute z-10 mt-1 p-2 bg-white border border-gray-200 rounded shadow-md min-w-[200px]">
                  <div className="text-xs text-gray-500">
                    得分: {Math.round(word.accuracyScore)} 分
                  </div>
                  {word.errorType && word.errorType !== 'None' && (
                    <div className="text-xs text-red-500 mt-1">
                      错误类型: {word.errorType === 'Mispronunciation' ? '发音错误' : 
                              word.errorType === 'Omission' ? '遗漏' : 
                              word.errorType === 'Insertion' ? '插入' : word.errorType}
                    </div>
                  )}
                  {/* 音素级别反馈 */}
                  {word.phonemeFeedback && word.phonemeFeedback.length > 0 && (
                    <div className="mt-1">
                      <div className="text-xs text-gray-500">音素评分:</div>
                      <PhonemeFeedbackDisplay phonemes={word.phonemeFeedback} />
                    </div>
                  )}
                  {/* 发音反馈信息 */}
                  {word.feedback && (
                    <div className="text-xs text-gray-600 mt-1">
                      反馈: {word.feedback}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}


function CompletedBadge() {
  return (
    <div className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#E8F6EF] px-3 text-[12px] font-semibold leading-none text-[#1B8057]" data-practice-state="completed">
      <span aria-hidden="true" className="grid h-3.5 w-3.5 place-items-center rounded-full bg-[#2E9E6B] text-white">
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12.5 4.3 4.3L19 7.7" />
        </svg>
      </span>
      已练习
    </div>
  )
}

/** 未通过 / 独立使用时的细项面板。通过结果由 LearningStage 的结果卡呈现，不再混用这套明细。 */
function AssessmentDetails({
  result,
  recordingUrl,
  isPlaying,
  onToggleRecording,
}: {
  result: PronunciationAssessmentResult
  recordingUrl: string | null
  isPlaying: boolean
  onToggleRecording: () => void
}) {
  const score = Math.round(result.pronunciationScore)
  const scoreTone =
    score >= 80 ? 'text-[#2E9E6B]' : score >= 60 ? 'text-[#3563E9]' : score >= 40 ? 'text-[#D9662E]' : 'text-[#DC2626]'
  return (
    <div className="space-y-2 rounded-[16px] bg-[#F5F7FB] p-3.5" data-assessment-details>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-[#667085]">本次发音评估</span>
        <span className={`text-[14px] font-bold ${scoreTone}`}>{score} 分</span>
      </div>
      <div className="space-y-1.5">
        <ScoreBar label="准确度" score={result.accuracyScore} color="bg-[#4F7CF0]" />
        <ScoreBar label="流畅度" score={result.fluencyScore} color="bg-[#2E9E6B]" />
        <ScoreBar label="完整度" score={result.completenessScore} color="bg-[#7B5FE8]" />
      </div>
      {result.wordFeedback.length > 0 && <WordFeedbackDisplay words={result.wordFeedback} targetText="" />}
      {recordingUrl && (
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={onToggleRecording}
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-medium text-[#34425A] shadow-[0_1px_2px_rgba(22,35,58,.04)] transition-colors hover:bg-[#F8FAFD]"
            aria-label={isPlaying ? '暂停录音播放' : '播放录音'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isPlaying ? (
                <>
                  <rect x="6" y="4" width="4" height="16" />
                  <rect x="14" y="4" width="4" height="16" />
                </>
              ) : (
                <polygon points="5 3 19 12 5 21 5 3" />
              )}
            </svg>
            <span>{isPlaying ? '暂停' : '播放录音'}</span>
          </button>
        </div>
      )}
    </div>
  )
}

export default function SpeakingPracticeEmpty({
  subSceneId,
  qaId,
  answerIndex,
  answerText,
  answerTextCn,
  demoAudioUrl,
  onCompleted,
  isCompleted = false,
  startLabel = '开口练习',
  startSignal = 0,
  hideStartButton = false,
  onResult,
}: SpeakingPracticeEmptyProps) {
  const [state, setState] = useState<PracticeState>(isCompleted ? 'completed' : 'idle')
  const [failCount, setFailCount] = useState(0)
  const [recognizedText, setRecognizedText] = useState('')
  const [feedbackMsg, setFeedbackMsg] = useState('')
  const [pronunciationResult, setPronunciationResult] = useState<PronunciationAssessmentResult | null>(null)

  const prevStateRef = useRef<PracticeState>(isCompleted ? 'completed' : 'idle')
  /** 通过后的延迟完成定时器：卸载 / 新一轮开始时清掉，并用 epoch 校验仍在这一轮，
   * 避免 onResult 触发外层换句、组件卸载后旧的 onCompleted 仍把新句推进到完成。 */
  const completionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const epochRef = useRef(0)

  useEffect(() => () => {
    epochRef.current += 1
    if (completionTimerRef.current !== null) {
      clearTimeout(completionTimerRef.current)
      completionTimerRef.current = null
    }
  }, [])
  /** 练习区根节点：录音面板弹出时用它把结束按钮滚进父级滚动区可见范围。 */
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (isCompleted && prevStateRef.current !== 'completed') {
      prevStateRef.current = 'completed'
      setState('completed')
    }
  }, [isCompleted])

  // 卡片内容较长时，录音 / 识别条出现在折叠线以下会把「结束」按钮切掉；
  // 状态一进入就把它所在的练习区底部对齐到父级滚动区可视范围（直接调整 scrollTop）。
  useEffect(() => {
    if (state !== 'recording' && state !== 'recognizing' && state !== 'assessing' && state !== 'failed' && state !== 'sdk_error' && state !== 'permission_denied') return
    const el = rootRef.current
    if (!el || typeof window === 'undefined') return
    let scroller: HTMLElement | null = el.parentElement
    while (scroller) {
      const overflowY = window.getComputedStyle(scroller).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') break
      scroller = scroller.parentElement
    }
    if (!scroller) return
    const rect = el.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    const bottomLimit = view.bottom - 10
    if (rect.bottom > bottomLimit) scroller.scrollTop += rect.bottom - bottomLimit
  }, [state])

  // 示范音频走共享播放层：与 AI 朗读共用全局互斥，切页/重录时统一由 stopSpeech 管理。
  const playDemoAudio = useCallback(() => {
    if (!demoAudioUrl) return
    const url = getAudioUrl(demoAudioUrl)
    if (!url) return
    playAudioUrl(url, { key: 'demo-empty-' + demoAudioUrl })
  }, [demoAudioUrl])

  const handleVoiceInput = useCallback((text: string) => {
    if (!text.trim()) return
    console.log('[SpeakingPracticeEmpty] 处理识别结果:', text)
    setRecognizedText(text)
  }, [])

  const handlePronunciationResult = useCallback((result: PronunciationAssessmentResult) => {
    console.log('[SpeakingPracticeEmpty] 发音评估结果:', result)
    setPronunciationResult(result)

    const passed = result.pronunciationScore >= PASS_THRESHOLD

    if (passed) {
      setState('success')
      setFeedbackMsg(`发音评分 ${Math.round(result.pronunciationScore)} 分，很好！`)
      // 只上抛既有结果供外层换结果卡；通过阈值、延迟完成与 onCompleted 时机保持原样。
      onResult?.(result)
      if (completionTimerRef.current !== null) clearTimeout(completionTimerRef.current)
      const epoch = epochRef.current
      completionTimerRef.current = setTimeout(() => {
        completionTimerRef.current = null
        if (epochRef.current !== epoch) return
        setState('completed')
        onCompleted?.()
      }, 1500)
      return
    }
    // 失败次数是「这一轮的第几次」这一确定事实，先算出来再决定分支：
    // 副作用（示范音播放、完成回调）不能写在 setState 的更新函数里——
    // React 可能重复调用更新函数，且播放会被同一轮渲染的清理打断，
    // 表现为「第二次失败后示范音不响」。
    const newFailCount = failCount + 1
    setFailCount(newFailCount)
    if (newFailCount >= MAX_FAIL_COUNT) {
      setState('completed')
      setFeedbackMsg(`评分 ${Math.round(result.pronunciationScore)} 分，再听听示范吧`)
      // 等状态提交后再播：此时完成态已经渲染，播放不会被卸载清理掉。
      setTimeout(() => playDemoAudio(), 0)
      onCompleted?.()
    } else {
      setState('failed')
      setFeedbackMsg(`评分 ${Math.round(result.pronunciationScore)} 分，再试一次（还剩 ${MAX_FAIL_COUNT - newFailCount} 次）`)
    }
  }, [onCompleted, playDemoAudio, failCount, onResult])

  const handleError = useCallback((error: string) => {
    if (error.includes('权限被拒绝')) {
      setState('permission_denied')
    } else if (error.includes('不支持语音识别')) {
      setState('sdk_error')
    } else {
      // 接口错误或其他错误，设置为 failed 状态以显示错误信息
      setState('failed')
    }
    setFeedbackMsg(error)
  }, [])

  const {
    isSupported,
    isRecording,
    isRecognizing,
    isAssessing,
    interimTranscript,
    startRecording,
    stopRecording,
    error,
    audioLevel,
    recordingUrl,
    isPlaying,
    playRecording,
    pauseRecording,
  } = useSpeechRecognition({
    onResult: handleVoiceInput,
    onError: handleError,
    enablePronunciationAssessment: true,
    referenceText: answerText,
    onPronunciationResult: handlePronunciationResult,
  })

  useEffect(() => {
    if (isRecording) {
      prevStateRef.current = 'recording'
      setState('recording')
    } else if (isRecognizing) {
      prevStateRef.current = 'recognizing'
      setState('recognizing')
    } else if (isAssessing) {
      prevStateRef.current = 'assessing'
      setState('assessing')
    } else if (prevStateRef.current === 'recording' || prevStateRef.current === 'recognizing' || prevStateRef.current === 'assessing') {
      prevStateRef.current = 'idle'
      setState('idle')
    }
  }, [isRecording, isRecognizing, isAssessing])

  const handleStartRecording = useCallback(async () => {
    // 新一轮开始：旧的延迟完成回调即使仍在队列里也不再生效
    epochRef.current += 1
    if (completionTimerRef.current !== null) {
      clearTimeout(completionTimerRef.current)
      completionTimerRef.current = null
    }
    setFeedbackMsg('')
    setRecognizedText('')
    setPronunciationResult(null)
    await startRecording()
  }, [startRecording])

  const handleRetry = useCallback(async () => {
    setFeedbackMsg('')
    setRecognizedText('')
    setPronunciationResult(null)
    await handleStartRecording()
  }, [handleStartRecording])

  /**
   * 外部开始信号。
   *
   * 只响应「自增」，不响应挂载：吸底主按钮第一次点击时信号从 0 变 1，
   * 而组件挂载时 signal 仍是 0，不会在页面打开时抢麦克风。
   */
  const lastStartSignalRef = useRef(startSignal)
  useEffect(() => {
    if (startSignal <= lastStartSignalRef.current) return
    lastStartSignalRef.current = startSignal
    if (isCompleted || state === 'completed' || state === 'recording' || state === 'recognizing' || state === 'assessing') return
    void handleStartRecording()
  }, [startSignal, isCompleted, state, handleStartRecording])

  if (isCompleted || state === 'completed') {
    return (
      <div className="space-y-2" data-practice-state="completed">
        <CompletedBadge />
        {pronunciationResult && (
          <AssessmentDetails
            result={pronunciationResult}
            recordingUrl={recordingUrl}
            isPlaying={isPlaying}
            onToggleRecording={isPlaying ? pauseRecording : playRecording}
          />
        )}
      </div>
    )
  }

  return (
    <div ref={rootRef} className="space-y-2.5" data-practice-state={state}>
      {state === 'recording' ? (
        /* 录音中只呈现波形、引导语与结束按钮：不出分、不显示细项、不回显识别文本。 */
        <div role="group" aria-label="正在录音" className="rounded-[16px] bg-[#F5F7FB] px-3.5 py-3" data-recording-panel>
          <div className="flex items-center gap-2.5">
            <WaveformAnimation audioLevel={audioLevel} />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-[1.4] text-[#16233A]">正在听你读…</p>
              <p className="mt-0.5 text-[12px] leading-[1.5] text-[#7A8699]">读完点「结束」，会自动评分</p>
            </div>
            <button
              type="button"
              onClick={stopRecording}
              aria-label="结束录音并评分"
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#4F7CF0] px-4 text-[14px] font-semibold leading-none text-white transition-colors hover:bg-[#3F6BE2] active:translate-y-px"
              style={{ boxShadow: '0 6px 14px rgba(79,124,240,.22)' }}
            >
              <span aria-hidden="true" className="block h-3 w-3 rounded-[3px] bg-white" />
              结束
            </button>
          </div>
        </div>
      ) : state === 'recognizing' || state === 'assessing' ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-[16px] bg-[#F5F7FB] px-3.5 py-3 text-[#5A6474]"
          data-busy-panel
        >
          <svg className="animate-spin text-[#4F7CF0]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
          </svg>
          <span className="text-[14px] font-medium">{state === 'assessing' ? '正在评分…' : '正在识别你的发音…'}</span>
        </div>
      ) : state === 'success' ? (
        <div role="status" className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F6EF] px-3 py-2 text-[12px] font-semibold leading-none text-[#1B8057]">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.3 4.3L19 7.7" />
          </svg>
          <span>{feedbackMsg}</span>
        </div>
      ) : hideStartButton ? (
        // 开始动作交给外部主按钮，但这里仍要说清「下一步点哪儿」：
        // 否则卡片底部是一块空白，用户不知道跟读入口在吸底栏。
        state === 'idle' ? (
          <p key="hint" className="text-center text-[12px] leading-[1.6] text-[#98A3B4]">
            点下方「跟读这句」开始，说完自动评分
          </p>
        ) : null
      ) : (
        <button
          type="button"
          onClick={handleStartRecording}
          disabled={!isSupported}
          aria-label={startLabel}
          className={`inline-flex h-11 items-center gap-2 rounded-full px-5 text-[14px] font-semibold transition-colors ${
            !isSupported
              ? 'cursor-not-allowed bg-gray-100 text-gray-400'
              : 'bg-[#EEF2FF] text-[#3563E9] hover:bg-[#E1E9FF]'
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
            <path d="M12 18v3" />
            <path d="M8.5 21h7" />
          </svg>
          <span>{startLabel}</span>
        </button>
      )}

      {/* 失败点评细项：只在已得到分数且不在录音 / 识别 / 评估中时出现，绝不与录音条同屏。 */}
      {pronunciationResult && state === 'failed' && (
        <AssessmentDetails
          result={pronunciationResult}
          recordingUrl={recordingUrl}
          isPlaying={isPlaying}
          onToggleRecording={isPlaying ? pauseRecording : playRecording}
        />
      )}

      {(recognizedText || interimTranscript) && state === 'failed' && !pronunciationResult && (
        <div className="w-full rounded-[14px] bg-[#F5F7FB] px-3.5 py-2.5">
          <p className="mb-0.5 text-[12px] text-[#7A8699]">识别结果</p>
          <p className="break-words text-[14px] leading-relaxed text-[#34425A]">{recognizedText || interimTranscript}</p>
        </div>
      )}

      {(state === 'failed' || state === 'sdk_error' || state === 'permission_denied') && (
        <div className="flex flex-wrap items-center gap-2">
          {feedbackMsg && <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-[#D9662E]">{feedbackMsg}</span>}
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] px-5 text-[14px] font-semibold text-[#3563E9] transition-colors hover:bg-[#E1E9FF]"
          >
            重试
          </button>
        </div>
      )}
    </div>
  )
}
