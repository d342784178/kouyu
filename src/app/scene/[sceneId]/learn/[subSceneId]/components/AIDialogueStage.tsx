'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import AudioInputBar from '@/components/AudioInputBar'
import { ChatBubble, TypingBubble, InterimBubble } from '@/components/chat/ChatBubble'
import type { ChatTone } from '@/components/chat/ChatBubble'
import UtteranceAnalysisSheet from './UtteranceAnalysisSheet'
import { normalizeExpressionAnalysis } from '@/lib/scene-learning/utterance'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'
import { buildRubric, DEFAULT_MAX_TURNS } from '@/lib/scene-learning/dialogue'
import type { QAPairResult, LearningOutcome, QAPairResultStatus } from '@/lib/scene-learning/outcome'
import type { EvaluationResult } from '@/lib/scene-learning/evaluation'
import type {
  QAPair,
  UtteranceAnalysis,
  DialogueRubricItem,
} from '@/types'

interface AIDialogueStageProps {
  subSceneId: string
  sceneName: string
  qaPairs: QAPair[]
  onProceed: (outcome: LearningOutcome, dialogueHistory: { qaId: string; userText: string; passed: boolean }[], utteranceAnalyses: UtteranceAnalysis[], sceneGoal: string) => void
}

interface ChatMessage {
  id: string
  role: 'ai' | 'user'
  text: string
  isHint?: boolean
  isGoalHint?: boolean
  analysisId?: string
}

type RecordingState = 'idle' | 'recording' | 'recognizing' | 'error'

interface CapturedAudio {
  pcmBlob: Blob
  playableUrl?: string
  /** 采集实际采样率：评估接口必须按它解释 PCM，否则时长/音高整体失真 */
  sampleRate?: number
}

function genId() {
  return 'msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
}

interface MessageBubbleProps {
  message: ChatMessage
  analysisStatus?: 'pass' | 'warn' | 'unknown'
  onOpenAnalysis?: () => void
}

function MessageBubble({ message, analysisStatus, onOpenAnalysis }: MessageBubbleProps) {
  const isAI = message.role === 'ai'
  // 流式占位：AI 消息先以空文本插入，delta 逐字填充。空文本时不能渲染气泡，
  // 否则它会和下方的 TypingBubble 同时出现——也就是屏幕上两个"AI 助手"对话框。
  if (isAI && message.text.trim() === '') return null
  const tone: ChatTone = message.isGoalHint ? 'goal' : message.isHint ? 'hint' : 'default'
  // 只有图标/符号的按钮必须有 aria-label：title 只做悬停提示，
  // 读屏软件与自动化都靠 aria-label 识别，缺了它这个入口在无障碍树上等于不存在。
  const analysisLabel =
    analysisStatus === 'pass' ? '查看单句分析' : analysisStatus === 'unknown' ? '查看本轮原话' : '查看纠错建议'
  const actions = !isAI && analysisStatus && onOpenAnalysis ? (
    <motion.button
      type="button"
      onClick={onOpenAnalysis}
      initial={{ scale: 0 }}
      animate={{ scale: 1 }}
      whileTap={{ scale: 0.85 }}
      className={'w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-sm font-bold shadow-sm ' + (analysisStatus === 'pass' ? 'bg-green-100 text-green-600 border border-green-200' : analysisStatus === 'unknown' ? 'bg-gray-100 text-gray-500 border border-gray-200' : 'bg-amber-100 text-amber-600 border border-amber-200')}
      aria-label={analysisLabel}
      title={analysisStatus === 'pass' ? '查看这句的分析' : analysisStatus === 'unknown' ? '本轮未生成分析，点开查看原话' : '这句需要改进，点开看看'}
    >
      {analysisStatus === 'pass' ? '✓' : analysisStatus === 'unknown' ? '?' : '!'}
    </motion.button>
  ) : undefined
  return <ChatBubble role={message.role} text={message.text} tone={tone} actions={actions} />
}

/** 功能点覆盖清单（方向A：顶部信息 + 纵向清单范式） */
function CoverageCard({ rubric, coveredOnce, coveredAfterHint, evidence }: { rubric: DialogueRubricItem[]; coveredOnce: Set<string>; coveredAfterHint: Set<string>; evidence: Record<string, { evidence: string; turn: number }> }) {
  const done = coveredOnce.size + coveredAfterHint.size
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <div className="mx-4 mt-3 bg-white rounded-card shadow-card border border-gray-100 px-4 py-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-gray-700">🎯 本次目标：把该说的都说到</span>
        <span className="text-xs font-medium text-[#4F7CF0]">{done} / {rubric.length}</span>
      </div>
      <div className="space-y-1.5">
        {rubric.map((item) => {
          const fluent = coveredOnce.has(item.id)
          const prompted = coveredAfterHint.has(item.id)
          const ev = evidence[item.id]
          const open = openId === item.id
          return (
            <div key={item.id}>
              <button
                type="button"
                onClick={() => { if (ev) setOpenId(open ? null : item.id) }}
                className="w-full flex items-center gap-2 text-left"
              >
                <span className={'w-4 h-4 rounded-full flex items-center justify-center shrink-0 text-[9px] ' + (fluent ? 'bg-green-100 text-green-600' : prompted ? 'bg-amber-100 text-amber-600' : 'bg-gray-100 text-gray-400')}>
                  {fluent ? '✓' : prompted ? '~' : ''}
                </span>
                <span title={item.goal} className={'text-xs truncate flex-1 ' + (fluent || prompted ? 'text-gray-700' : 'text-gray-400')}>{item.goal}</span>
                {ev && <span className="text-[10px] text-gray-300 shrink-0">{open ? '收起' : '依据'}</span>}
              </button>
              {open && ev && (
                <p className="mt-1 ml-6 text-[10px] leading-relaxed text-gray-400">第 {ev.turn} 轮：“{ev.evidence}”</p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 对话结束总结卡：表现分 + 一次通过率 + 提示后通过率（P0-2） */
function DialogueSummary({ summaryText, coverage, onProceed }: { summaryText: { performanceScore: number; onePassRate: number; promptedRate: number; failedRate: number }; coverage: string; onProceed: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mx-4 my-4 bg-white rounded-card shadow-card border border-gray-100 overflow-hidden">
      <div className="bg-gradient-to-r from-[#4F7CF0] to-[#7B9FF5] px-5 py-5 text-center">
        <p className="text-white/85 text-sm mb-1">对话完成！本次表现分</p>
        <div className="text-5xl font-bold text-white mb-1">{summaryText.performanceScore}</div>
        <p className="text-white/70 text-xs">/ 100</p>
      </div>
      <div className="px-4 py-4 space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">🎯 一次通过率</span>
          <span className="font-semibold text-green-600">{summaryText.onePassRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">💡 提示后通过</span>
          <span className="font-semibold text-amber-600">{summaryText.promptedRate}%</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">🔁 未通过</span>
          <span className="font-semibold text-red-500">{summaryText.failedRate}%</span>
        </div>
        <p className="text-[11px] text-gray-400 text-center pt-1">{coverage}</p>
        <p className="text-[10px] text-gray-400 text-center">发音质量在「单句分析」里逐句查看</p>
      </div>
      <div className="px-4 pb-4">
        <button type="button" onClick={onProceed} className="w-full py-3 rounded-card bg-[#4F7CF0] text-white text-sm font-semibold shadow-md hover:bg-[#3D6ADE] transition-colors">
          查看详细反馈
        </button>
      </div>
    </motion.div>
  )
}

export default function AIDialogueStage({ subSceneId, sceneName, qaPairs, onProceed }: AIDialogueStageProps) {
  const sceneGoal = '顺利完成「' + sceneName + '」场景的交际任务'
  const rubric = useMemo(() => buildRubric(qaPairs), [qaPairs])

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isAITyping, setIsAITyping] = useState(false)
  const [isComplete, setIsComplete] = useState(false)
  const [coveredOnce, setCoveredOnce] = useState<Set<string>>(new Set())
  const [coveredAfterHint, setCoveredAfterHint] = useState<Set<string>>(new Set())
  const [evidenceByQa, setEvidenceByQa] = useState<Record<string, { evidence: string; turn: number }>>({})
  const [turnCount, setTurnCount] = useState(0)
  const [wasHinted, setWasHinted] = useState(false)

  const utteranceRef = useRef<Map<string, UtteranceAnalysis>>(new Map())
  const [utteranceAnalyses, setUtteranceAnalyses] = useState<UtteranceAnalysis[]>([])
  const [activeAnalysisId, setActiveAnalysisId] = useState<string | null>(null)
  const userTextByQaRef = useRef<Map<string, string>>(new Map())
  const audioByTextRef = useRef<Map<string, CapturedAudio>>(new Map())

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const conversationHistoryRef = useRef<{ id: string; role: 'ai' | 'user'; text: string }[]>([])
  const isProcessingRef = useRef(false)
  const coveredOnceRef = useRef<Set<string>>(new Set())
  const coveredAfterHintRef = useRef<Set<string>>(new Set())
  const wasHintedRef = useRef(false)
  const handleUserSubmitRef = useRef((_: string) => {})
  const handleAudioCapturedRef = useRef((_: Blob, __: string, ___?: string, ____?: number) => {})

  // 打字指示的语义是「回复还没开始到字」，不是「AI 还在忙」。
  // 容器一旦有字，气泡自己就会增长，指示必须让位；否则同一条回复会被画两遍。
  const hasEmptyAiPlaceholder = messages.some((m) => m.role === 'ai' && m.text.trim() === '')

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])
  useEffect(() => { scrollToBottom() }, [messages, isAITyping, scrollToBottom])

  const addMessage = useCallback((role: 'ai' | 'user', text: string, isHint = false, isGoalHint = false) => {
    const msg: ChatMessage = { id: genId(), role, text, isHint, isGoalHint }
    setMessages((prev) => [...prev, msg])
    conversationHistoryRef.current.push({ id: msg.id, role, text })
    return msg
  }, [])

  const addUtterance = useCallback((a: UtteranceAnalysis) => {
    utteranceRef.current.set(a.id, a)
    setUtteranceAnalyses(Array.from(utteranceRef.current.values()))
  }, [])
  const updateUtterance = useCallback((id: string, patch: Partial<UtteranceAnalysis>) => {
    const cur = utteranceRef.current.get(id)
    if (!cur) return
    utteranceRef.current.set(id, { ...cur, ...patch })
    setUtteranceAnalyses(Array.from(utteranceRef.current.values()))
  }, [])

  const collectTargets = useCallback((covered: string[]): string[] => {
    const targets: string[] = []
    for (const item of rubric) {
      if (covered.includes(item.id)) targets.push(...item.referenceExpressions)
    }
    if (targets.length === 0) for (const item of rubric) targets.push(...item.referenceExpressions)
    return targets.slice(0, 12)
  }, [rubric])

  // 能力层：自动朗读 + 发音评估（与自主练习共用同一实现）
  const { assess, speak, startStreaming, stop: stopSpeech } = useVoicePractice()
  const abortRef = useRef<AbortController | null>(null)

  // 卸载时中止在途 SSE 并停掉朗读队列，避免切页后继续读取/合成/播放与 setState 泄漏。
  useEffect(() => () => { abortRef.current?.abort(); stopSpeech() }, [stopSpeech])

  const assessPronunciation = useCallback(async (analysisId: string, pcmBlob: Blob, transcript: string, playableUrl?: string, covered: string[] = [], sampleRate?: number) => {
    const analysis = utteranceRef.current.get(analysisId)
    if (!analysis || analysis.pronunciation) return
    updateUtterance(analysisId, { recordingUrl: playableUrl })
    const result = await assess({
      pcmBlob,
      transcript,
      playableUrl,
      references: collectTargets(covered),
      // 采样率必须跟着音频走：AudioContext 请求 16k 只是请求，浏览器可给 48k
      sampleRate,
    })
    if (result) updateUtterance(analysisId, result)
  }, [collectTargets, updateUtterance, assess])

  const handleAudioCaptured = useCallback((pcmBlob: Blob, transcript: string, playableUrl?: string, sampleRate?: number) => {
    audioByTextRef.current.set(transcript, { pcmBlob, playableUrl, sampleRate })
    const existing = Array.from(utteranceRef.current.values()).find((a) => a.userText === transcript && !a.pronunciation)
    if (existing) assessPronunciation(existing.id, pcmBlob, transcript, playableUrl, Array.from(coveredOnceRef.current), sampleRate)
  }, [assessPronunciation])
  useEffect(() => { handleAudioCapturedRef.current = handleAudioCaptured }, [handleAudioCaptured])

  const callAIDialogue = useCallback(async (userMessage: string, userMsgId: string) => {
    if (isProcessingRef.current) return
    isProcessingRef.current = true
    setIsAITyping(true)
    let aiMsgId: string | null = null
    try {
      const body = {
        userMessage,
        // 浅拷贝：后续 addMessage 会往 ref 里 push 打字机占位消息，不能污染本次请求体
        conversationHistory: conversationHistoryRef.current.map(({ role, text }) => ({ role, text })),
        sceneGoal,
        rubric,
        coveredQaIds: Array.from(new Set([...coveredOnceRef.current, ...coveredAfterHintRef.current])),
        turnCount,
        maxTurns: DEFAULT_MAX_TURNS,
      }
      // 打字机容器：先插一条空 AI 消息，流式 delta 逐字填进去
      const aiMsg = addMessage('ai', '')
      aiMsgId = aiMsg.id
      let streamedText = ''
      // 结果容器：done 事件写入（避免闭包变量被 TS 收窄成 never）
      const resultBox: { value: {
        coveredQaIds: string[]
        newCoverage?: { qaId: string; evidence: string; turn: number }[]
        nextFocus?: { id: string; hint: string }
        aiMessage: string
        isComplete: boolean
        evaluation: EvaluationResult
      } | null } = { value: null }

      const updateText = (fullText: string) => {
        streamedText = fullText
        setMessages(prev => prev.map(m => m.id === aiMsg.id ? { ...m, text: fullText } : m))
        // 按稳定 id 同步写回 ref，不依赖"最后一条空消息"猜测；流中断也不会污染历史。
        const h = conversationHistoryRef.current.find(m => m.id === aiMsg.id)
        if (h) h.text = fullText
      }
      // owner 取这条 AI 消息的 id：朗读期间界面据此显示「正在播」，
      // 与重听按钮共用同一个身份，两者不会各说各话。
      const narration = startStreaming(updateText, { owner: aiMsg.id })
      const controller = new AbortController()
      abortRef.current = controller

      const res = await fetch('/api/sub-scenes/' + subSceneId + '/ai-dialogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      await runStreamingNarration<{
        coveredQaIds: string[]
        newCoverage?: { qaId: string; evidence: string; turn: number }[]
        nextFocus?: { id: string; hint: string }
        aiMessage: string
        isComplete: boolean
        evaluation: EvaluationResult
      }>(
        res,
        {
          onDone: (data) => {
            resultBox.value = data
            updateText(data.aiMessage)
          },
          onError: (message) => console.error('[ai-dialogue] 流式失败:', message),
        },
        narration,
        controller.signal
      )
      if (!resultBox.value) throw new Error('AI 对话流式响应为空')
      const data = resultBox.value
      const evaluation = data.evaluation
      const newlyCovered: string[] = data.coveredQaIds.filter((id) => !coveredOnceRef.current.has(id) && !coveredAfterHintRef.current.has(id))

      // 覆盖记录：本轮提示过则记为 prompted，否则 fluent
      const hinted = wasHintedRef.current
      const nextOnce = new Set(coveredOnceRef.current)
      const nextHinted = new Set(coveredAfterHintRef.current)
      for (const id of newlyCovered) (hinted ? nextHinted : nextOnce).add(id)
      coveredOnceRef.current = nextOnce
      coveredAfterHintRef.current = nextHinted
      setCoveredOnce(nextOnce)
      setCoveredAfterHint(nextHinted)
      for (const id of newlyCovered) userTextByQaRef.current.set(id, userMessage)
      if (data.newCoverage?.length) {
        setEvidenceByQa((prev) => {
          const next = { ...prev }
          for (const c of data.newCoverage!) next[c.qaId] = { evidence: c.evidence, turn: c.turn }
          return next
        })
      }

      // 单句分析：统一评估结果映射到现有 UtteranceAnalysis 结构。
      // 语法/地道度直接取 LLM 的显式判定，绝不再用维度分数阈值反推——那是在没有依据时伪造结论。
      const expressionData = normalizeExpressionAnalysis({
        correct: evaluation.detail.grammarCorrect,
        natural: evaluation.detail.natural,
        issue: evaluation.feedback.issue,
        betterExpression: evaluation.feedback.betterExpression,
        explanation: evaluation.detail.explanation,
        alternatives: evaluation.feedback.alternatives,
      })
      const analysis: UtteranceAnalysis = {
        id: userMsgId,
        userText: userMessage,
        evaluated: evaluation.evaluated,
        semanticPass: evaluation.passed,
        reason: evaluation.detail.reason ?? evaluation.feedback.issue,
        expression: expressionData,
        status: evaluation.evaluated ? (evaluation.passed ? 'pass' : 'warn') : 'unknown',
      }
      addUtterance(analysis)
      setMessages((prev) => prev.map((m) => (m.id === userMsgId ? { ...m, analysisId: userMsgId } : m)))

      const captured = audioByTextRef.current.get(userMessage)
      if (captured) assessPronunciation(userMsgId, captured.pcmBlob, userMessage, captured.playableUrl, data.coveredQaIds, captured.sampleRate)

      const nextTurn = turnCount + 1
      setTurnCount(nextTurn)
      setIsAITyping(false)

      if (data.isComplete) {
        setIsComplete(true)
        return
      }

      // AI 消息已在流开始时插入并由打字机逐字更新，朗读由 narration 流水线负责。
      const coveredThisTurn = newlyCovered.length > 0 || evaluation.passed
      if (coveredThisTurn) setWasHinted(false)
      wasHintedRef.current = coveredThisTurn ? false : wasHintedRef.current
    } catch (err) {
      setIsAITyping(false)
      // 流失败：修正本次占位消息，而不是再插一条，避免历史里留下空 AI 消息污染下一轮。
      const fallback = 'Sorry, could you say that again?'
      if (aiMsgId) {
        setMessages(prev => prev.map(m => m.id === aiMsgId ? { ...m, text: fallback } : m))
        const h = conversationHistoryRef.current.find(m => m.id === aiMsgId)
        if (h) h.text = fallback
      } else {
        addMessage('ai', fallback, true)
      }
      setWasHinted(true)
      wasHintedRef.current = true
    } finally {
      isProcessingRef.current = false
    }
  }, [subSceneId, sceneGoal, rubric, turnCount, addMessage, addUtterance, assessPronunciation, speak])

  const handleUserSubmit = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isProcessingRef.current || isComplete) return
    const msg = addMessage('user', trimmed)
    callAIDialogue(trimmed, msg.id)
  }, [addMessage, callAIDialogue, isComplete])
  useEffect(() => { handleUserSubmitRef.current = handleUserSubmit }, [handleUserSubmit])

  const handleVoiceResult = useCallback((transcript: string) => { handleUserSubmitRef.current(transcript) }, [])
  const handleVoiceError = useCallback((error: string) => { console.log('[AIDialogueStage] 语音识别错误:', error) }, [])

  const { isRecording, isRecognizing, interimTranscript, startRecording: startVoiceRecording, stopRecording: stopVoiceRecording, audioLevel } = useSpeechRecognition({
    onResult: handleVoiceResult,
    onError: handleVoiceError,
    onAudioCaptured: (blob, transcript, url, rate) => handleAudioCapturedRef.current(blob, transcript, url, rate),
    lang: 'en-US',
    enablePronunciationAssessment: false,
  })

  useEffect(() => {
    if (rubric.length === 0) return
    const first = rubric[0]
    const timer = setTimeout(() => {
      // user_responds：AI 先说 triggerText（aiPrompt），学生回应。
      // user_asks：学生先开口，AI 只给一句引导学生开口的提示，绝不能替学生说出 triggerText。
      const openingText = first.aiPrompt || ('轮到你先开口啦：' + (first.scenarioHint || first.goal))
      // 开发态 StrictMode 会重复执行 effect；以对话历史为准去重，避免同一句开场白出现两次。
      const alreadySent = conversationHistoryRef.current.some((m) => m.role === 'ai' && m.text === openingText)
      if (alreadySent) return
      const openingMsg = addMessage('ai', openingText, !first.aiPrompt, !first.aiPrompt)
      // 能力层：开场白同样自动朗读（与 AI 回复一致）
      speak(openingText, openingMsg.id)
    }, 500)
    return () => clearTimeout(timer)
  }, [rubric, addMessage, speak])

  const outcome: LearningOutcome = useMemo(() => {
    const results: QAPairResult[] = rubric.map((item) => {
      let status: QAPairResultStatus = 'failed'
      if (coveredOnce.has(item.id)) status = 'fluent'
      else if (coveredAfterHint.has(item.id)) status = 'prompted'
      return { qaId: item.id, status }
    })
    return { results, mustSpeakCount: rubric.length }
  }, [rubric, coveredOnce, coveredAfterHint])

  const summaryText = useMemo(() => {
    const { results, mustSpeakCount } = outcome
    if (mustSpeakCount === 0) return { performanceScore: 100, onePassRate: 100, promptedRate: 0, failedRate: 0 }
    const pct = (n: number) => Math.min(100, Math.max(0, Math.round((n / mustSpeakCount) * 100)))
    const fluent = results.filter((r) => r.status === 'fluent').length
    const prompted = results.filter((r) => r.status === 'prompted').length
    const failed = results.filter((r) => r.status === 'failed').length
    const weighted = results.reduce((s, r) => s + (r.status === 'fluent' ? 1 : r.status === 'prompted' ? 0.6 : 0), 0)
    return { performanceScore: pct(weighted), onePassRate: pct(fluent), promptedRate: pct(prompted), failedRate: pct(failed) }
  }, [outcome])

  const handleProceed = useCallback(() => {
    const failedQaIds = outcome.results.filter((r) => r.status === 'failed').map((r) => r.qaId)
    const dialogueHistory = outcome.results.map((r) => ({
      qaId: r.qaId,
      userText: userTextByQaRef.current.get(r.qaId) || '',
      passed: r.status !== 'failed',
    }))
    onProceed(outcome, dialogueHistory, utteranceAnalyses, sceneGoal)
  }, [outcome, utteranceAnalyses, onProceed, sceneGoal])

  const activeAnalysis = activeAnalysisId ? utteranceAnalyses.find((a) => a.id === activeAnalysisId) : undefined

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }} className="bg-[#F9FAFB] relative">
      <CoverageCard rubric={rubric} coveredOnce={coveredOnce} coveredAfterHint={coveredAfterHint} evidence={evidenceByQa} />
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {messages.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-[#6B7280] text-sm">等待对话开始...</div>
        ) : (
          <>
            {messages.map((msg) => {
              const analysis = msg.analysisId ? utteranceAnalyses.find((a) => a.id === msg.analysisId) : undefined
              return <MessageBubble key={msg.id} message={msg} analysisStatus={analysis?.status} onOpenAnalysis={analysis ? () => setActiveAnalysisId(analysis.id) : undefined} />
            })}
            {/* 草稿气泡取代了输入框下方的字幕条：说话内容只出现在对话流里，
                定稿后直接由真正的消息气泡接管，位置不跳。 */}
            {(isRecording || isRecognizing) && interimTranscript && <InterimBubble text={interimTranscript} />}
            {isAITyping && hasEmptyAiPlaceholder && <TypingBubble />}
            {isComplete && <DialogueSummary summaryText={summaryText} coverage={'已覆盖 ' + (coveredOnce.size + coveredAfterHint.size) + ' / ' + rubric.length + ' 个功能点'} onProceed={handleProceed} />}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>
      <AnimatePresence>
        {activeAnalysis && (
          <UtteranceAnalysisSheet
            // 每个分析一条独立实例：替代表达、选中的 tab 都只对当前这句成立。
            // 复用同一个实例会让"上一条发言的更地道说法"留在这一条下面。
            key={activeAnalysis.id}
            analysis={activeAnalysis}
            onClose={() => setActiveAnalysisId(null)}
            subSceneId={subSceneId}
            sceneGoal={sceneGoal}
            // 子场景链路的身份来自量规与 QA，弹层只需要场景语境：
            // 传 undefined 会让"更地道说法"退回通用口语口径，语域建议随之失准。
            context={{ sceneContext: sceneName }}
          />
        )}
      </AnimatePresence>
      {!isComplete && (
        <AudioInputBar
          isRecording={isRecording}
          isRecognizing={isRecognizing}
          onStartRecording={startVoiceRecording}
          onStopRecording={stopVoiceRecording}
          onSendText={handleUserSubmit}
          isGeneratingResponse={isAITyping || isProcessingRef.current}
          audioLevel={audioLevel}
          className="border-t border-gray-200 bg-white"
        />
      )}
    </div>
  )
}