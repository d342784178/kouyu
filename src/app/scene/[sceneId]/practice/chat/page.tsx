'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import Loading from '@/components/Loading'
import TestAnalysis from '@/app/scene-test/[id]/[testId]/TestAnalysis'
import {
  InitializingView,
  ActiveChatView,
  CompletedView,
  Message,
  DifficultyLevel,
  OpenDialogueContent
} from '@/app/scene-test/components/open-test'
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition'
import { analyzeUtterance, assessPronunciationFromAudio } from '@/lib/scene-learning/utterance-analysis-client'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'
import { newMessageId } from '@/lib/chat/message'
import CallOverlay from '@/components/practice/CallOverlay'
import { DEFAULT_SPEECH_VOICE } from '@/lib/scene-learning/tts-client'
import { useVoiceCall, type CallTranscriptMessage, type VoiceCallProfile } from '@/hooks/useVoiceCall'

interface SceneInfo {
  id: string
  name: string
  category: string
  description: string
}

interface PracticeContent {
  scene: SceneInfo
  testContent: OpenDialogueContent
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="返回"
      className="w-10 h-10 flex items-center justify-center rounded-full bg-white shadow-sm border border-gray-100 text-gray-600 hover:bg-gray-50 transition-colors"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m15 18-6-6 6-6" />
      </svg>
    </button>
  )
}

/**
 * 语音通话入口 feature flag。
 * 默认开启；线上若适配器异常，改为 false 即可整段回滚到半双工，
 * 页面其余逻辑（按钮、录音、评分、报告）完全不受影响。
 */
const VOICE_CALL_ENABLED = true

type ChatStatus = 'loading' | 'initializing' | 'active' | 'completed'

export default function ChatPage() {
  const params = useParams<{ sceneId: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const sceneId = params.sceneId || ''

  const selectedRole = searchParams.get('role') || 'role_0'
  const difficultyLevel = (searchParams.get('difficulty') || 'medium') as DifficultyLevel
  const voiceEnabled = searchParams.get('voice') === 'true'

  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [practiceContent, setPracticeContent] = useState<PracticeContent | null>(null)
  const [status, setStatus] = useState<ChatStatus>('loading')
  const [messages, setMessages] = useState<Message[]>([])
  const [currentRound, setCurrentRound] = useState(0)
  const [maxRounds] = useState(7)
  // 能力层：自动朗读（播放互斥与状态由 useVoicePractice 统一管理）
  const { playUrl, startStreaming, stop: stopSpeech, playingId: playingMessageId } = useVoicePractice({ difficultyLevel })
  // 通话会话所有权在页面：组件挂载/卸载 ≠ 会话生死，StrictMode 的模拟卸载不会误杀通话。
  const voiceCall = useVoiceCall()
  const [isGeneratingResponse, setIsGeneratingResponse] = useState(false)
  const [showAnalysis, setShowAnalysis] = useState(false)
  const [isRoundLimitReached, setIsRoundLimitReached] = useState(false)
  // 通话 Overlay：profile 在开启瞬间冻结，避免通话中 messages 变化触发重开会话
  const [isCallOpen, setIsCallOpen] = useState(false)
  const [callProfile, setCallProfile] = useState<VoiceCallProfile | null>(null)
  const [callSubtitlesOn, setCallSubtitlesOn] = useState(true)

  const messagesRef = useRef<Message[]>([])
  const currentRoundRef = useRef<number>(0)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const isInitializedRef = useRef<boolean>(false)
  // 语音捕获的 PCM 按识别文本缓存（发音评估异步，用文本对上 analysis）
  const audioByTextRef = useRef<Map<string, { pcmBlob: Blob; playableUrl?: string; sampleRate?: number }>>(new Map())
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    currentRoundRef.current = currentRound
  }, [currentRound])

  // 卸载时中止在途 SSE 请求并停掉朗读队列，避免切页后继续读取/Audio/setState 泄漏。
  useEffect(() => () => { abortRef.current?.abort(); stopSpeech() }, [stopSpeech])

  const handleVoiceInput = async (transcript: string) => {
    if (!transcript.trim()) return

    const currentMessages = messagesRef.current
    const currentRoundValue = currentRoundRef.current

    // 该句若有语音捕获，异步补做发音评估（自对齐），结果与文本分析合并。
    // hook 保证 onAudioCaptured 在 onResult 之前、同一个同步栈里完成，所以这里直接取；
    // 延后微任务只会掩盖顺序问题，顺序必须由生产侧保证。
    const pronunciationPromise = (async () => {
      const audio = audioByTextRef.current.get(transcript)
      if (!audio) return null
      audioByTextRef.current.delete(transcript)
      return assessPronunciationFromAudio({ ...audio, transcript })
    })()

    const userMessage: Message = {
      id: newMessageId(),
      role: 'user',
      content: transcript,
      timestamp: Date.now(),
      isAnalyzing: true,
    }
    const updatedMessages = [...currentMessages, userMessage]
    setMessages(updatedMessages)

    // 单句文本分析并行发起，不阻塞 AI 回复生成
    const analysisPromise = analyzeUtterance({
      userText: transcript,
      sceneContext: practiceContent
        ? practiceContent.scene.name + '：' + (practiceContent.scene.description || practiceContent.testContent.topic)
        : undefined,
      aiMessage: currentMessages.length > 0 ? currentMessages[currentMessages.length - 1].content : undefined,
      conversationHistory: currentMessages.map((m) => ({ role: m.role, content: m.content })),
    })

    setIsGeneratingResponse(true)

    try {
      const nextRound = currentRoundValue + 1
      const { message: assistantMessage, isEnd, isComplete } = await generateAssistantMessage(
        transcript,
        updatedMessages,
        nextRound
      )

      // assistant 消息已由 generateAssistantMessage 以打字机容器插入并逐字更新，
      // 此处不再追加，避免同一条消息出现两次。
      setCurrentRound(nextRound)

      // 合并文本分析 + 发音评估到对应用户消息（函数式更新避免与 setMessages 竞态）
      const [analysis, pronunciationResult] = await Promise.all([analysisPromise, pronunciationPromise])
      const merged = analysis ? {
        ...analysis,
        pronunciation: pronunciationResult?.pronunciation ?? analysis.pronunciation,
        pronunciationBasis: pronunciationResult?.pronunciationBasis ?? analysis.pronunciationBasis,
        recordingUrl: pronunciationResult?.recordingUrl ?? analysis.recordingUrl,
      } : null
      setMessages((prev) => prev.map((m) => (
        m.id === userMessage.id ? {
          ...m,
          pronunciationAssessment: pronunciationResult?.pronunciation ?? m.pronunciationAssessment,
          utteranceAnalysis: merged || undefined,
          isAnalyzing: false,
        } : m
      )))

      if (assistantMessage.audioUrl && voiceEnabled) {
        setTimeout(() => {
          playAudio(assistantMessage.audioUrl!, assistantMessage.id)
        }, 500)
      }

      if (isEnd || nextRound >= maxRounds) {
        setIsRoundLimitReached(true)
      }
    } catch (err) {
      console.error('处理语音输入失败:', err)
      const errorMessage = err instanceof Error ? err.message : '处理输入失败，请重试'
      setError(errorMessage)
      setMessages((prev) => prev.map((m) => m.id === userMessage.id ? { ...m, isAnalyzing: false } : m))
    } finally {
      setIsGeneratingResponse(false)
    }
  }

  const handleError = useCallback((errorMsg: string) => {
    setError(errorMsg)
  }, [])

  // 语音识别捕获到 PCM：按文本缓存，handleVoiceInput 里取用做发音评估
  const handleAudioCaptured = useCallback((pcmBlob: Blob, transcript: string, playableUrl?: string, sampleRate?: number) => {
    audioByTextRef.current.set(transcript, { pcmBlob, playableUrl, sampleRate })
  }, [])

  const {
    isSupported: recognitionSupported,
    isRecording,
    isRecognizing,
    isAssessing,
    interimTranscript,
    startRecording: hookStartRecording,
    stopRecording: hookStopRecording,
  } = useSpeechRecognition({
    onResult: handleVoiceInput,
    onError: handleError,
    silenceTimeout: 800,
    // 强制走服务端录音路径以拿到 PCM（无 referenceText 时 hook 走普通识别分支并回调 onAudioCaptured）；
    // 页面自己用 PCM 做自对齐发音评估
    enablePronunciationAssessment: true,
    onAudioCaptured: handleAudioCaptured,
  })

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    const fetchPracticeContent = async () => {
      if (!sceneId) return
      
      if (isInitializedRef.current) return
      isInitializedRef.current = true

      try {
        setIsLoading(true)
        setError(null)

        const storedData = sessionStorage.getItem(`practiceContent_${sceneId}`)
        if (storedData) {
          try {
            const data: PracticeContent = JSON.parse(storedData)
            setPracticeContent(data)
            
            sessionStorage.removeItem(`practiceContent_${sceneId}`)
            
            setStatus('initializing')
            await initializeChat(data)
            return
          } catch (parseError) {
            console.error('解析 sessionStorage 数据失败:', parseError)
          }
        }

        const response = await fetch(`/api/scenes/${sceneId}/practice-content`)

        if (!response.ok) {
          if (response.status === 404) {
            setError('场景不存在或暂无练习内容')
          } else {
            setError('加载失败，请重试')
          }
          return
        }

        const data: PracticeContent = await response.json()
        setPracticeContent(data)
        
        setStatus('initializing')
        await initializeChat(data)
      } catch {
        setError('网络错误，请检查连接后重试')
      } finally {
        setIsLoading(false)
      }
    }

    fetchPracticeContent()
  }, [sceneId])

  const initializeChat = async (data: PracticeContent) => {
    try {
      const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''))
      const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
      const aiRoleName = data.testContent.roles[aiRoleIndex]?.name || 'AI助手'
      const userRoleName = data.testContent.roles[selectedRoleIndex]?.name || '用户'

      const initRequest = {
        sceneId,
        testId: `practice_${sceneId}`,
        scene: data.scene.category,
        aiRole: aiRoleName,
        userRole: userRoleName,
        dialogueGoal: data.testContent.description,
        difficultyLevel,
        suggestedOpening: data.testContent.suggested_opening
      }

      const response = await fetch('/api/open-test/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(initRequest),
      })

      const responseData = await response.json()

      if (!response.ok) {
        throw new Error(responseData.error || '初始化对话失败')
      }

      const initialMessage: Message = {
        id: newMessageId(),
        role: 'assistant',
        content: responseData.message || data.testContent.suggested_opening,
        audioUrl: responseData.audioUrl,
        timestamp: Date.now(),
      }

      setMessages([initialMessage])
      setCurrentRound(1)
      setStatus('active')

      if (initialMessage.audioUrl && voiceEnabled) {
        setTimeout(() => {
          playAudio(initialMessage.audioUrl!, initialMessage.id)
        }, 500)
      }
    } catch (err) {
      console.error('初始化对话失败:', err)
      if (data) {
        const initialMessage: Message = {
          id: newMessageId(),
          role: 'assistant',
          content: data.testContent.suggested_opening,
          timestamp: Date.now(),
        }
        setMessages([initialMessage])
        setCurrentRound(1)
        setStatus('active')
      }
    }
  }

  /**
   * 流式生成助手消息：LLM 逐字 → 打字机上屏 → 按句 TTS → 按序播放，三段重叠。
   */
  const generateAssistantMessage = async (
    prompt: string,
    conversationHistory: Message[],
    round: number
  ): Promise<{ message: Message; isEnd: boolean; isComplete?: boolean }> => {
    setIsGeneratingResponse(true)
    const messageId = newMessageId()

    try {
      const updatedHistory = conversationHistory.map(msg => ({
        role: msg.role,
        content: msg.content
      }))

      const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''))
      const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
      const aiRoleName = practiceContent?.testContent.roles[aiRoleIndex]?.name || 'AI助手'

      const apiRequest = {
        sceneId,
        testId: `practice_${sceneId}`,
        conversation: updatedHistory,
        round,
        maxRounds,
        scene: practiceContent?.scene.category || practiceContent?.testContent.topic,
        aiRole: aiRoleName,
        userRole: selectedRole || '用户',
        dialogueGoal: practiceContent?.testContent.description,
        difficultyLevel
      }

      let streamedText = ''
      const errorBox: { message: string | null } = { message: null }
      // 用对象容器承载结果：TS 不会把闭包内赋值收窄成 never
      const resultBox: { value: { message: string; isEnd: boolean; isComplete?: boolean } | null } = { value: null }

      // 先插入空 assistant 消息作为打字机容器
      setMessages(prev => [...prev, {
        id: messageId, role: 'assistant', content: '', timestamp: Date.now(),
      }])

      const updateText = (fullText: string) => {
        streamedText = fullText
        setMessages(prev => prev.map(m => m.id === messageId ? { ...m, content: fullText } : m))
      }

      const narration = voiceEnabled ? startStreaming(updateText) : null
      const controller = new AbortController()
      abortRef.current = controller
      const response = await fetch('/api/open-test/continue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(apiRequest),
        signal: controller.signal,
      })

      await runStreamingNarration(
        response,
        {
          onDone: (data) => {
            resultBox.value = data
            updateText(data.message)
          },
          onError: (message) => {
            errorBox.message = message
            console.error('[chat] 流式生成失败:', message)
          },
        },
        narration ?? {
          push: (chunk: string) => updateText(streamedText + chunk),
          finish: async () => {},
          abort: () => {},
          isAborted: () => false,
        },
        controller.signal
      )

      // 只有拿到有效 done 才算成功；半截 delta 不能当完整回复，否则对话会带着残缺文本继续。
      if (!resultBox.value) throw new Error(errorBox.message || '未收到有效回复')
      return {
        message: { id: messageId, role: 'assistant', content: resultBox.value.message, timestamp: Date.now() },
        isEnd: resultBox.value.isEnd || false,
        isComplete: resultBox.value.isComplete || false,
      }
    } catch (err) {
      console.error('生成助手消息失败:', err)
      // 流式失败：打字机容器不能留成空气泡或半截文本，改为可见错误提示。
      setMessages(prev => prev.map(m => m.id === messageId
        ? { ...m, content: '抱歉，回复生成失败，请再试一次。' }
        : m))
      throw err
    } finally {
      setIsGeneratingResponse(false)
    }
  }

  const startRecording = useCallback(async () => {
    setError(null)
    await hookStartRecording()
  }, [hookStartRecording])

  const stopRecording = useCallback(() => {
    hookStopRecording()
  }, [hookStopRecording])

  const playAudio = (audioUrl: string, messageId: string) => {
    if (!voiceEnabled) return
    playUrl(audioUrl, messageId)
  }

  /** 打开语音通话：先收掉半双工的录音/朗读，避免两套采集与播放叠加。 */
  const handleStartVoiceCall = useCallback(() => {
    if (!VOICE_CALL_ENABLED || !practiceContent || isGeneratingResponse || isRoundLimitReached) return
    if (isRecording) hookStopRecording()
    stopSpeech()

    const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''), 10)
    const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
    const roles = practiceContent.testContent.roles
    const aiName = roles[aiRoleIndex]?.name || 'AI助手'
    const userName = roles[selectedRoleIndex]?.name || '用户'
    // 开场白必须固定为本次练习的初始开场（第一条 assistant），不能取最后一条：
    // 二次通话时最后一条是上一通的收尾台词，会把旧字幕/旧音频带进新通话（P2）。
    const openingMessage = messagesRef.current.find((m) => m.role === 'assistant')

    // role 用 role_0/role_1（适配器据此拼继续对话请求），aiRole 才是展示名，两者不能混用。
    const profile: VoiceCallProfile = {
      voice: DEFAULT_SPEECH_VOICE,
      difficulty: difficultyLevel,
      role: selectedRole,
      openingText: openingMessage?.content || practiceContent.testContent.suggested_opening,
      openingAudioUrl: openingMessage?.audioUrl,
      sceneId,
      scene: practiceContent.scene.category,
      aiRole: aiName,
      userRole: userName,
      dialogueGoal: practiceContent.testContent.description,
      testId: `practice_${sceneId}`,
      sceneContext: practiceContent.scene.name + '：' + (practiceContent.scene.description || practiceContent.testContent.topic),
      maxRounds,
    }
    setCallProfile(profile)
    setCallSubtitlesOn(true)
    setIsCallOpen(true)
    void voiceCall.start(profile)
  }, [difficultyLevel, hookStopRecording, isGeneratingResponse, isRecording, isRoundLimitReached, maxRounds, practiceContent, sceneId, selectedRole, stopSpeech, voiceCall.start])

  /**
   * 通话结束：把通话定稿消息并回现有 messages，复用同一套气泡与报告。
   * 只做追加；已存在的同角色同内容消息去重，避免开场白出现两次。
   */
  const handleCallClose = useCallback((transcript: CallTranscriptMessage[], limitReached: boolean) => {
    setIsCallOpen(false)
    setCallProfile(null)
    if (limitReached) setIsRoundLimitReached(true)
    if (transcript.length === 0) return

    const existing = messagesRef.current
    const seen = new Set(existing.map((m) => `${m.role}::${m.content.trim()}`))
    const additions: Message[] = []
    for (const item of transcript) {
      const content = item.content.trim()
      const key = `${item.role}::${content}`
      // 只与通话前已有消息去重（开场白）；通话内用户重复同一句必须保留。
      if (!content || seen.has(key)) continue
      // PracticeMessage 与页面 Message 结构兼容：分析/发音/录音字段原样带入报告。
      additions.push({ ...item, isAnalyzing: item.role === 'user' && !item.utteranceAnalysis })
    }
    if (additions.length === 0) return

    setMessages([...existing, ...additions])

    const userMessages = additions.filter((m) => m.role === 'user')
    const nextRound = Math.min(maxRounds, currentRoundRef.current + userMessages.length)
    setCurrentRound(nextRound)
    if (nextRound >= maxRounds) setIsRoundLimitReached(true)

    // 适配器已产出分析时直接复用；只有缺失（分析晚于挂断）才补跑，避免重复计费。
    for (const message of userMessages) {
      if (message.utteranceAnalysis) {
        setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, isAnalyzing: false } : m)))
        continue
      }
      analyzeUtterance({
        userText: message.content,
        sceneContext: practiceContent
          ? practiceContent.scene.name + '：' + (practiceContent.scene.description || practiceContent.testContent.topic)
          : undefined,
        conversationHistory: existing.map((m) => ({ role: m.role, content: m.content })),
      })
        .then((analysis) => {
          setMessages((prev) => prev.map((m) => (
            m.id === message.id ? { ...m, utteranceAnalysis: analysis ?? undefined, isAnalyzing: false } : m
          )))
        })
        .catch(() => {
          setMessages((prev) => prev.map((m) => (m.id === message.id ? { ...m, isAnalyzing: false } : m)))
        })
    }
  }, [maxRounds, practiceContent])

  // 适配器自然结束（含挂断回包、轮次上限）：以 report.messages 为终稿并回页面。
  useEffect(() => {
    if (!isCallOpen || voiceCall.state !== 'ended') return
    handleCallClose(voiceCall.messages, voiceCall.limitReached)
  }, [handleCallClose, isCallOpen, voiceCall.limitReached, voiceCall.messages, voiceCall.state])

  const handleHangupCall = useCallback(() => {
    voiceCall.hangup()
  }, [voiceCall.hangup])

  /** 降级出口：立即回页面，不等待适配器 ended；挂断只负责释放音频。 */
  const handleUseTyping = useCallback(() => {
    voiceCall.hangup()
    handleCallClose(voiceCall.messages, voiceCall.limitReached)
  }, [handleCallClose, voiceCall.hangup, voiceCall.limitReached, voiceCall.messages])

  const endTest = () => {
    setStatus('completed')
    setShowAnalysis(true)
  }

  const handleBack = () => {
    router.push(`/scene/${sceneId}/practice/role-selection`)
  }

  const handleComplete = () => {
    router.push(`/scene/${sceneId}/overview`)
  }

  if (isLoading || status === 'loading') {
    return (
      <Loading
        message="正在准备练习内容..."
        subMessage="AI 正在为您生成个性化对话场景"
        fullScreen
      />
    )
  }

  if (error && !practiceContent) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8]">
        <div className="max-w-[430px] mx-auto px-6 pt-6">
          <div className="flex items-center mb-6">
            <BackButton onClick={handleBack} />
            <h2 className="ml-3 text-base font-medium text-gray-600">对话练习</h2>
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-col items-center justify-center py-16 text-center"
          >
            <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mb-4">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#EF4444" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <p className="text-base font-semibold text-gray-700 mb-2">{error || '加载失败'}</p>
            <button
              type="button"
              onClick={handleBack}
              className="mt-2 px-5 py-2 rounded-full bg-[#4F7CF0] text-white text-sm font-medium"
            >
              返回
            </button>
          </motion.div>
        </div>
      </div>
    )
  }

  return (
    <div className="h-[calc(100vh-150px)] bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] flex flex-col">
      <div className="shrink-0 px-6 pt-6 pb-4 bg-[#F5F6FA]">
        <div className="flex items-center">
          <BackButton onClick={handleBack} />
          <div className="ml-3">
            <h2 className="text-base font-medium text-gray-900">{practiceContent?.scene.name}</h2>
            <p className="text-xs text-gray-500">对话练习</p>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        <div className="max-w-[430px] mx-auto h-[calc(100vh-150px)]">
          {status === 'initializing' && (
            <InitializingView
              message="正在初始化对话..."
              subMessage="AI 正在准备角色和场景设置"
            />
          )}

          {status === 'active' && (
            <ActiveChatView
              messages={messages}
              currentRound={currentRound}
              maxRounds={maxRounds}
              isRecording={isRecording}
              isRecognizing={isRecognizing}
              isAssessing={isAssessing}
              isGeneratingResponse={isGeneratingResponse}
              playingMessageId={playingMessageId}
              error={error || ''}
              isRoundLimitReached={isRoundLimitReached}
              onStartRecording={startRecording}
              onStopRecording={stopRecording}
              onPlayAudio={playAudio}
              onSendText={handleVoiceInput}
              onStartVoiceCall={VOICE_CALL_ENABLED ? handleStartVoiceCall : undefined}
              onSubmitEvaluation={endTest}
              messagesEndRef={messagesEndRef}
              interimTranscript={interimTranscript}
              sceneGoal={practiceContent?.testContent.description}
              onBack={handleBack}
            />
          )}

          {status === 'completed' && (
            <AnimatePresence mode="wait">
              {showAnalysis ? (
                <TestAnalysis
                  sceneId={sceneId}
                  testId={`practice_${sceneId}`}
                  conversation={messages}
                  rounds={currentRound}
                  onComplete={handleComplete}
                />
              ) : (
                <CompletedView
                  currentRound={currentRound}
                  sceneId={sceneId}
                  testId={`practice_${sceneId}`}
                  messages={messages}
                  onViewAnalysis={() => setShowAnalysis(true)}
                  onComplete={handleComplete}
                />
              )}
            </AnimatePresence>
          )}
        </div>
      </div>

      <AnimatePresence>
        {VOICE_CALL_ENABLED && isCallOpen && callProfile && (
          <CallOverlay
            state={voiceCall.state}
            level={voiceCall.level}
            partialText={voiceCall.partialText}
            assistantText={voiceCall.assistantText}
            elapsedMs={voiceCall.elapsedMs}
            degraded={voiceCall.degraded}
            error={voiceCall.error}
            sceneName={practiceContent?.scene.name ?? '练习场景'}
            aiRoleName={callProfile.aiRole || 'AI助手'}
            subtitlesOn={callSubtitlesOn}
            slowHint={voiceCall.slowHint}
            onToggleSubtitles={() => setCallSubtitlesOn((prev) => !prev)}
            onHangup={handleHangupCall}
            onUseTyping={handleUseTyping}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
