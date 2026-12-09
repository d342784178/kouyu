'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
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
import { buildPayloadForMessage, type DialogueContext } from '@/lib/scene-learning/utterance-context'
import { attachPronunciation } from '@/lib/scene-learning/utterance-analysis'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { createConversationStore, DEFAULT_MAX_ROUNDS } from '@/lib/scene-learning/conversation/conversation-store'
import { useConversationStore } from '@/lib/scene-learning/conversation/use-conversation-store'
import { runStreamingNarration } from '@/lib/scene-learning/streaming-narration-client'
import { newMessageId } from '@/lib/chat/message'
import CallOverlay from '@/components/practice/CallOverlay'
import { DEFAULT_SPEECH_VOICE } from '@/lib/scene-learning/tts-client'
import { useVoiceCall, type VoiceCallProfile } from '@/hooks/useVoiceCall'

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
  const [conversation] = useState(() => createConversationStore({ maxRounds: DEFAULT_MAX_ROUNDS }))
  const {
    snapshot: conversationSnapshot,
    appendUser,
    appendAssistant,
    patch: patchMessage,
    reset: resetConversation,
  } = useConversationStore(conversation)
  const messages = conversationSnapshot.messages
  // store 的 round 是「用户已发言轮次」，开场白不计轮（改造前 currentRound 是
  // 「含开场白的轮次」，初始 1、每发一句 +1）。因此：
  //  - 报告与轮次判定用 currentRound（=已发言数，与通话层 D4-A 口径一致）；
  //  - 界面「第 N / 7 轮」用 displayRound = round + 1，与改造前观感完全一致。
  const currentRound = conversationSnapshot.round
  const maxRounds = conversationSnapshot.maxRounds
  const displayRound = Math.min(maxRounds, currentRound + 1)
  /**
   * 身份上下文：分析、通话、报告共用这一份。
   *
   * 改造前每条链路各拼一次 sceneContext，且都漏了角色与目的——于是"对前台说
   * Give me a room"被判成语法正确、表达地道。判断一句话得不得体，必须知道
   * 说话人是谁、对方是谁、要办成什么事，这三件事只有一个来源。
   */
  const dialogueContext = useMemo<DialogueContext>(() => {
    if (!practiceContent) return { difficultyLevel }
    const roles = practiceContent.testContent.roles
    const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''), 10) || 0
    const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
    return {
      sceneContext:
        practiceContent.scene.name +
        '：' +
        (practiceContent.scene.description || practiceContent.testContent.topic),
      userRole: roles[selectedRoleIndex]?.name || '用户',
      aiRole: roles[aiRoleIndex]?.name || 'AI助手',
      dialogueGoal: practiceContent.testContent.description,
      difficultyLevel,
    }
  }, [difficultyLevel, practiceContent, selectedRole])
  // 能力层：自动朗读（播放互斥与状态由 useVoicePractice 统一管理）
  const {
    playUrl,
    speak,
    playSequence,
    startStreaming,
    stop: stopSpeech,
    playingId: playingMessageId,
    loadingId: loadingMessageId,
  } = useVoicePractice({ difficultyLevel })
  // 通话会话所有权在页面：组件挂载/卸载 ≠ 会话生死，StrictMode 的模拟卸载不会误杀通话。
  const voiceCall = useVoiceCall()
  const [isGeneratingResponse, setIsGeneratingResponse] = useState(false)
  const [showAnalysis, setShowAnalysis] = useState(false)
  const [isRoundLimitReached, setIsRoundLimitReached] = useState(false)
  // 通话 Overlay：profile 在开启瞬间冻结，避免通话中 messages 变化触发重开会话
  const [isCallOpen, setIsCallOpen] = useState(false)
  // 输入形态是用户显式意图，由页面持有真源；不从通话状态反推
  // （suspend 可能因 adapter 为空而没进 suspended，反推会让输入框消失）。
  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice')
  const [callProfile, setCallProfile] = useState<VoiceCallProfile | null>(null)
  // 字幕默认关闭：通话的主任务是「听懂并开口」，文字会抢走注意力。
  // 需要时由顶部按钮或空格显式打开。
  const [callSubtitlesOn, setCallSubtitlesOn] = useState(false)
  // 收尾幂等标记：同一通会话只收尾一次。挂断可能由多处触发（用户挂断 / 轮次上限 /
  // 暂停超时），重复收尾会重复补跑分析（重复计费），必须收敛成一次。
  const callClosedRef = useRef(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const isInitializedRef = useRef<boolean>(false)
  // 语音捕获的 PCM 按识别文本缓存（发音评估异步，用文本对上 analysis）
  const audioByTextRef = useRef<Map<string, { pcmBlob: Blob; playableUrl?: string; sampleRate?: number }>>(new Map())
  const abortRef = useRef<AbortController | null>(null)

  // 卸载时中止在途 SSE 请求并停掉朗读队列，避免切页后继续读取/Audio/setState 泄漏。
  useEffect(() => () => { abortRef.current?.abort(); stopSpeech() }, [stopSpeech])

  const handleVoiceInput = async (transcript: string) => {
    if (!transcript.trim()) return
    // 轮次闸门必须在「收录发言」之前判定：上限是不变量，不是回复完成后的结论。
    // 旧实现把判定放在 await 回复之后，第 7 句流式期间仍可发出第 8 句（E2E 7.8 复现）。
    if (isRoundLimitReached || conversation.snapshot().round >= maxRounds) {
      setIsRoundLimitReached(true)
      return
    }

    // 该句若有语音捕获，异步补做发音评估（自对齐）。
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
    // 计轮由 store.appendUser 内部完成（round ≡ 用户发言条数），这里只读结果：
    // 请求 round、界面「第 N / 7 轮」、报告轮次三者永远同源，调用方漏调也不会脱节。
    try {
      appendUser(userMessage)
    } catch {
      // store 是上限的最终防线：超出 maxRounds 的发言被拒，这里只做收束。
      setIsRoundLimitReached(true)
      return
    }
    const nextRound = conversation.snapshot().round
    // 计轮即收束：第 7 句一落地就锁定输入，不依赖回复是否回来、也不依赖服务端 isEnd。
    if (nextRound >= maxRounds) setIsRoundLimitReached(true)

    setIsGeneratingResponse(true)

    try {
      const { message: assistantMessage, isEnd, isComplete } = await generateAssistantMessage()

      // assistant 消息已由 generateAssistantMessage 以打字机容器插入并逐字更新，
      // 此处不再追加，避免同一条消息出现两次。

      // 发音与文本是两条时机不同的链路：音频必须在采集那一刻就送去评估，
      // 文本则等对方回应落地后才有判据（见 runAnalysis）。
      const pronunciationResult = await pronunciationPromise
      patchMessage(userMessage.id, {
        pronunciationAssessment: pronunciationResult?.pronunciation,
        recordingUrl: pronunciationResult?.recordingUrl,
        isAnalyzing: false,
      })

      // 对方已经回应，现在才具备判"这句该不该这么说、有没有达成目的"的全部事实。
      // 不 await：分析失败不能拖住对话继续，气泡按钮仍可点击重试。
      void runAnalysis(userMessage.id)

      if (assistantMessage.audioUrl && voiceEnabled) {
        setTimeout(() => {
          playAudio([assistantMessage.audioUrl!], assistantMessage.content, assistantMessage.id)
        }, 500)
      }

      if (isEnd || nextRound >= maxRounds) {
        setIsRoundLimitReached(true)
      }
    } catch (err) {
      console.error('处理语音输入失败:', err)
      const errorMessage = err instanceof Error ? err.message : '处理输入失败，请重试'
      setError(errorMessage)
      patchMessage(userMessage.id, { isAnalyzing: false })
    } finally {
      setIsGeneratingResponse(false)
    }
  }

  /**
   * 对某一句跑一次文本分析（语法 / 语用 / 表达）。
   *
   * 唯一入口：自动触发与点击重试都走这里，上下文只组装一次。
   * 之所以能在 assistant 落地后调用：载荷里的 aiResponse 由
   * buildPayloadForMessage 从"这句之后对方的第一句"取——只有这时
   * "对方接没接住"才是可观测的事实，早一步只能靠猜。
   */
  const runAnalysis = useCallback(async (messageId: string) => {
    const snapshot = conversation.snapshot()
    const message = snapshot.messages.find((m) => m.id === messageId)
    if (!message) return null
    // 已有真实结论就不再请求；evaluated === false 是"上次没算出来"，
    // 必须允许重试，否则这句永远停在"无结论"。
    if (message.utteranceAnalysis && message.utteranceAnalysis.evaluated !== false) {
      return message.utteranceAnalysis
    }

    const payload = buildPayloadForMessage({
      messages: snapshot.messages,
      targetId: messageId,
      context: dialogueContext,
    })
    if (!payload) return null

    const analysis = await analyzeUtterance(payload)
    // 没拿到结论就不写回：把"分析失败"缓存成一条 evaluated=false 的记录，
    // 学生再点也只会看到同一句"没有结果"，而重试本来是可以成功的。
    if (!analysis) return null

    const merged = attachPronunciation(
      analysis,
      {
        pronunciationAssessment: message.pronunciationAssessment,
        recordingUrl: message.recordingUrl,
      },
      message.content,
    )
    patchMessage(messageId, { utteranceAnalysis: merged })
    return merged
  }, [conversation, dialogueContext, patchMessage])

  /** 点击气泡上的分析按钮：已有结论直接返回，否则补跑一次（可能带上了对方回应）。 */
  const handleRequestAnalysis = runAnalysis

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

      resetConversation({ messages: [initialMessage] })
      setStatus('active')

      if (initialMessage.audioUrl && voiceEnabled) {
        setTimeout(() => {
          playAudio([initialMessage.audioUrl!], initialMessage.content, initialMessage.id)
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
        resetConversation({ messages: [initialMessage] })
        setStatus('active')
      }
    }
  }

  /**
   * 流式生成助手消息：LLM 逐字 → 打字机上屏 → 按句 TTS → 按序播放，三段重叠。
   */
  const generateAssistantMessage = async (): Promise<{ message: Message; isEnd: boolean; isComplete?: boolean }> => {
    setIsGeneratingResponse(true)
    const messageId = newMessageId()

    try {
      const updatedHistory = conversation.historyForLLM()

      const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''))
      const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
      const aiRoleName = practiceContent?.testContent.roles[aiRoleIndex]?.name || 'AI助手'

      const apiRequest = {
        sceneId,
        testId: `practice_${sceneId}`,
        conversation: updatedHistory,
        round: conversation.roundForRequest(),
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
      appendAssistant({ id: messageId, role: 'assistant', content: '', timestamp: Date.now() })

      const updateText = (fullText: string) => {
        streamedText = fullText
        patchMessage(messageId, { content: fullText })
      }

      // 分段录音清单要挂回这条消息：一条回复被切句后就是多段 mp3，
      // 只留一个地址会让「重听」只剩第一句；不写回则按钮干脆没有音频可播。
      const narration = voiceEnabled
        ? startStreaming(updateText, {
            onSegments: (urls) => patchMessage(messageId, { audioUrls: [...urls] }),
            owner: messageId,
          })
        : null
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
      patchMessage(messageId, { content: '抱歉，回复生成失败，请再试一次。' })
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

  /**
   * 播放一条 AI 消息。
   *
   * 三种来源，优先级从「已经付过合成费」到「需要现做」：
   *  1. audioUrls：流式朗读时按句合成好的分段，按原顺序播（不触发任何合成）；
   *  2. audioUrl：单段音频（开场白由 initiate 直接给）；
   *  3. text：兜底现合成（旧消息/合成失败过才有这种情况）。
   */
  const playAudio = (audioUrls: string[], text: string, messageId: string) => {
    // 不因 voiceEnabled=false 早退：那个开关管的是「AI 回复要不要自动朗读」，
    // 而这里是一次明确的点击——用户的显式意图强于默认策略。
    // 早退会让按钮变成死链：点了什么都没发生，也没有任何解释。
    if (audioUrls.length > 0) {
      playSequence(audioUrls, messageId)
      return
    }
    void speak(text, messageId)
  }

  /** 打开语音通话：先收掉半双工的录音/朗读，避免两套采集与播放叠加。 */
  const handleStartVoiceCall = useCallback(() => {
    if (!VOICE_CALL_ENABLED || !practiceContent || isGeneratingResponse || isRoundLimitReached) return
    if (isRecording) hookStopRecording()
    stopSpeech()

    // 已暂停的通话：恢复同一条会话，不重播开场、不重置历史与轮次。
    // 这是「切回打字 → 再点语音」的唯一正确路径——重开 start() 会换会话 id，
    // 前一轮的 TTS/ASR 代次全部作废，用户会听到开场白。
    if (voiceCall.state === 'suspended') {
      setIsCallOpen(true)
      setInputMode('voice')
      callClosedRef.current = false
      voiceCall.resume()
      return
    }

    const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''), 10)
    const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
    const roles = practiceContent.testContent.roles
    const aiName = roles[aiRoleIndex]?.name || 'AI助手'
    const userName = roles[selectedRoleIndex]?.name || '用户'
    // 开场白必须固定为本次练习的初始开场（第一条 assistant），不能取最后一条：
    // 二次通话时最后一条是上一通的收尾台词，会把旧字幕/旧音频带进新通话（P2）。
    const openingMessage = conversation.snapshot().messages.find((m) => m.role === 'assistant')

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
    setIsCallOpen(true)
    setInputMode('voice')
    callClosedRef.current = false
    // store 引用透传给通话层（唯一真源）：Step 3 由适配器据此继承文字轮次与历史，
    // 页面不复制任何一份 messages/round；当前 hook 仅持有引用、尚未向下传递。
    void voiceCall.start(profile, conversation)
  }, [conversation, difficultyLevel, hookStopRecording, isGeneratingResponse, isRecording, isRoundLimitReached, maxRounds, practiceContent, sceneId, selectedRole, stopSpeech, voiceCall.resume, voiceCall.start, voiceCall.state])

  /**
   * 通话结束：只做收尾。
   *
   * Step 4：通话与文字共用同一个 ConversationStore，通话期间每条消息已实时写入，
   * 这里不再「并回」任何消息、也不再自造轮次相加——那两件事本身就是两份状态的产物。
   *
   * 也不再补跑文本分析：分析改为点击触发后，挂断时补跑等于又退回"每句都自动计费"，
   * 而且那批分析同样缺少"对方回应"这个证据。挂断只收尾。
   */
  const handleCallClose = useCallback((limitReached: boolean) => {
    if (callClosedRef.current) return
    callClosedRef.current = true
    setIsCallOpen(false)
    setCallProfile(null)
    if (limitReached) setIsRoundLimitReached(true)

    const snapshot = conversation.snapshot()
    if (snapshot.round >= maxRounds) setIsRoundLimitReached(true)

  }, [conversation, maxRounds])

  // 适配器自然结束（含挂断回包、轮次上限、暂停超时）：以 report.messages 为终稿收尾。
  // 不以 isCallOpen 为前提：暂停态下超时挂断时 Overlay 早已关闭，但收尾仍必须发生，
  // 否则轮次上限不会传导到页面（通话结束后停在输入框，与文字路径不一致）。
  useEffect(() => {
    if (voiceCall.state !== 'ended') return
    handleCallClose(voiceCall.limitReached)
  }, [handleCallClose, voiceCall.limitReached, voiceCall.state])

  const handleHangupCall = useCallback(() => {
    voiceCall.hangup()
  }, [voiceCall.hangup])

  /**
   * 切回打字：暂停通话（保留会话与麦克风释放），**不挂断**。
   *
   * 第一性原理：输入形态可以换，会话不该重开。挂断会产出 ended 与报告、
   * 释放 CallSession；用户下一句打字接不上刚才的语音上下文。
   * 降级（degraded）是例外：那条链路本身不可用，必须走结束。
   */
  const handleUseTyping = useCallback(() => {
    if (voiceCall.degraded) {
      voiceCall.hangup()
      handleCallClose(voiceCall.limitReached)
      return
    }
    setIsCallOpen(false)
    setInputMode('text')
    voiceCall.suspend()
  }, [handleCallClose, voiceCall.degraded, voiceCall.hangup, voiceCall.limitReached, voiceCall.messages, voiceCall.suspend])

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
    <div className="h-[calc(100vh-150px)] bg-gradient-to-b from-[#FAFBFC] to-[#F0F4F8] flex flex-col" >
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
              currentRound={displayRound}
              maxRounds={maxRounds}
              isRecording={isRecording}
              isRecognizing={isRecognizing}
              isAssessing={isAssessing}
              isGeneratingResponse={isGeneratingResponse}
              playingMessageId={playingMessageId}
              loadingMessageId={loadingMessageId}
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
              inputMode={inputMode}
              onInputModeChange={setInputMode}
              voiceSuspended={voiceCall.state === 'suspended'}
              onRequestAnalysis={handleRequestAnalysis}
              analysisContext={dialogueContext}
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
                  currentRound={displayRound}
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
            messages={voiceCall.messages}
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
