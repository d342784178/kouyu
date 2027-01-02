'use client'
import { useAutoT } from '@/i18n/use-auto-t'
import { getClientLocale } from '@/lib/i18n/client-locale'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { useRouter } from '@/i18n/navigation'
import { AnimatePresence } from 'framer-motion'
import EmptyState from '@/components/ui/EmptyState'
import BottomToast from '@/components/ui/BottomToast'
import CircleButton from '@/components/ui/CircleButton'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import PageShell from '@/components/ui/PageShell'
import TopBar from '@/components/ui/TopBar'
import TestAnalysis from '@/app/_shared/scene-test/[id]/[testId]/TestAnalysis'
import PreparingPractice from '@/app/_shared/scene-test/components/open-test/PreparingPractice'
import {
  InitializingView,
  ActiveChatView,
  CompletedView,
  OpenDialogueContent
} from '@/app/_shared/scene-test/components/open-test'
import { useVoiceTurn } from '@/lib/chat/useVoiceTurn'
import { type DialogueContext } from '@/lib/scene-learning/utterance-context'
import { normalizeDifficultyLevel } from '@/lib/conversation/difficulty-classifier'
import { useVoicePractice } from '@/lib/scene-learning/useVoicePractice'
import { handleQuotaResponse } from '@/lib/auth/client-guard'
import {
  createConversationStore,
  DEFAULT_MAX_ROUNDS,
  type ConversationMessage,
} from '@/lib/scene-learning/conversation/conversation-store'
import { useConversationStore } from '@/lib/scene-learning/conversation/use-conversation-store'
// 页面不再自己读 SSE、不再自己拼分析载荷：机制在 lib/chat 的能力层，
// 页面只决定「什么时候发、拿到之后按业务怎么用」。
import { useChatStreamTurn } from '@/lib/chat/useChatStreamTurn'
import { openTestTransport, type OpenTestDone } from '@/lib/chat/transports'
import type { TurnResult } from '@/lib/chat/types'
import { useTurnAnalysis } from '@/lib/chat/useTurnAnalysis'
import { useUndoLastTurn } from '@/lib/chat/useUndoLastTurn'
import { useUndoToast } from '@/lib/chat/useUndoToast'
import {
  resolveUndoAvailability,
  type InputPrefill,
  type UndoSnapshot,
} from '@/lib/chat/undo-turn'
import { ACTIVE_STATES } from '@/lib/scene-learning/call/call-session'
import { newMessageId } from '@/lib/chat/message'
import CallOverlay from '@/components/practice/CallOverlay'
import { DEFAULT_SPEECH_VOICE } from '@/lib/scene-learning/tts-client'
import { useVoiceCall, type VoiceCallProfile } from '@/hooks/useVoiceCall'

interface SceneInfo {
  id: string
  name: string
  category: string
  /** 服务端按字典解析出的中文分类名；LLM 提示词继续吃中文，展示层仍用 key 走 useDict().t() */
  categoryName?: string
  difficulty?: string
  difficultyName?: string
  description: string
}

interface PracticeContent {
  scene: SceneInfo
  testContent: OpenDialogueContent
}

/**
 * 语音通话入口 feature flag。
 * 默认开启；线上若适配器异常，改为 false 即可整段回滚到半双工，
 * 页面其余逻辑（按钮、录音、评分、报告）完全不受影响。
 */
const VOICE_CALL_ENABLED = true

type ChatStatus = 'loading' | 'initializing' | 'active' | 'completed'

/** 中止标记：区分「用户主动中止」与「流式失败」，两者的界面收尾完全不同。 */
const TURN_ABORTED = '__turn_aborted__'

export default function ChatPage() { const __t = useAutoT();
  const params = useParams<{ sceneId: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const sceneId = params.sceneId || ''

  const selectedRole = searchParams.get('role') || 'role_0'
  /**
   * 难度必须从边界上就被归一，不能靠 as 断言。
   *
   * URL 是外部输入，history 里那份 ?difficulty=beginner 之类的旧链接依然会进来：
   * 用 `as DifficultyLevel` 只是告诉编译器"相信我"，运行时它仍是那串字符串，
   * 一路传到 /api/open-test/speech 才被严格校验打回 400——而 400 又被合成层吞成 null，
   * 表现为"整段朗读没有声音、界面毫无提示"（这正是 audioUrls 恒为空的那次故障）。
   * 归一放在入口，非法值落到默认档，链路下游拿到的永远是三档之一。
   */
  const difficultyLevel = normalizeDifficultyLevel(searchParams.get('difficulty'))
  /**
   * 默认朗读；只有角色页明确关掉（?voice=false）才静默。
   *
   * 这里不判 === 'true'：那样刷新、收藏、从历史记录重进（都没有 query）
   * 都会退回 false，表现为 AI 回复照常出字却一声不响，界面上没有任何提示。
   * 少一个参数不该等于用户选择了关闭。
   */
  const voiceEnabled = searchParams.get('voice') !== 'false'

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
      userRole: roles[selectedRoleIndex]?.name || __t("a_9ba763ea3423"),
      aiRole: roles[aiRoleIndex]?.name || __t("a_0b0d44e7ec7a"),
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
  /** 同步单飞：normal 与 regenerate 共用；不能依赖 isGeneratingResponse 的渲染延迟。 */
  const isSubmittingRef = useRef(false)
  const prefillTokenRef = useRef(0)
  const [prefill, setPrefill] = useState<InputPrefill | undefined>()
  /** 撤销成功 Toast：快照 + 5 秒寿命收在 L1（useUndoToast），与 AI 对话页同一份实现。 */
  const undoToast = useUndoToast()
  /** 延迟播放统一收口：撤销时清定时器并提升代际，晚到回调不再出声。 */
  const playbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const playbackEpochRef = useRef(0)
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

  const isInitializedRef = useRef<boolean>(false)
  // 卸载时停掉朗读队列，避免切页后继续 Audio/setState 泄漏。
  // 在途 SSE 由 useChatStreamTurn 自己 abort（它持有 controller），
  // 页面再存一份 controller 就会出现「谁负责中止」两个答案。
  useEffect(() => () => { stopSpeech() }, [stopSpeech])

  function cancelScheduledPlayback(): void {
    if (playbackTimerRef.current !== null) {
      clearTimeout(playbackTimerRef.current)
      playbackTimerRef.current = null
    }
    playbackEpochRef.current += 1
  }

  /**
   * assistant 与开场白的 500ms 延迟播放只走这一个入口：
   * 撤销时必须同时清掉两个来源的定时器，否则消息已删、声音还会响。
   */
  function schedulePlayback(audioUrl: string, text: string, messageId: string): void {
    if (playbackTimerRef.current !== null) clearTimeout(playbackTimerRef.current)
    const epoch = playbackEpochRef.current
    playbackTimerRef.current = setTimeout(() => {
      playbackTimerRef.current = null
      if (epoch !== playbackEpochRef.current) return
      if (!conversation.snapshot().messages.some((m) => m.id === messageId)) return
      playAudio([audioUrl], text, messageId)
    }, 500)
  }

  /**
   * 本轮流式请求的「现场」。
   *
   * 为什么用 ref 而不是直接给 Hook 传 options：request/narration 是点下去那一刻
   * 才存在的（要带上本轮历史与刚启动的朗读流水线），而 Hook 的 options 只在渲染时刷新。
   * 直接传会在「刚 append 消息、还没触发重渲染」的窗口里拿到上一轮的 request，
   * 表现为带着旧历史再问一次。所以这里把每轮现场放进 ref，Hook 侧只放稳定的委托者。
   */
  const turnSpecRef = useRef<{
    request: (signal: AbortSignal) => Promise<Response>
    narration: ReturnType<typeof startStreaming> | null
    onText: (fullText: string) => void
    parseDone: (data: OpenTestDone) => TurnResult
  } | null>(null)

  // 朗读代理：始终转发到"当前这一轮"的流水线实例。
  // 之所以不把 narration 直接传进 Hook：它每轮都是新对象，而 Hook 只在渲染时读 options；
  // 代理对象身份稳定，方法内部再取现场，就不会漏掉「这一轮刚启动的朗读」。
  const narrationProxyRef = useRef({
    push: (chunk: string) => { turnSpecRef.current?.narration?.push(chunk) },
    finish: () => turnSpecRef.current?.narration?.finish() ?? Promise.resolve(),
    abort: () => { turnSpecRef.current?.narration?.abort() },
    isAborted: () => turnSpecRef.current?.narration?.isAborted() ?? false,
  })

  const streamTurn = useChatStreamTurn<OpenTestDone>({
    request: (signal) => {
      const spec = turnSpecRef.current
      // 没有现场说明是误调用（例如 abort 之后的残留回调），按中止处理即可。
      if (!spec) return Promise.reject(new Error('本轮请求已失效'))
      return spec.request(signal)
    },
    narration: narrationProxyRef.current,
    onText: (fullText) => { turnSpecRef.current?.onText(fullText) },
    parseDone: (data) => {
      const spec = turnSpecRef.current
      if (!spec) throw new Error('本轮请求已失效')
      return spec.parseDone(data)
    },
  })

  const handleVoiceInput = async (transcript: string) => {
    const trimmed = transcript.trim()
    if (!trimmed) return
    // 同步单飞：第二次点击在 append 之前返回，不能把 isGeneratingResponse 当闸门
    // （它要等渲染，双击会漏）。
    if (isSubmittingRef.current) return
    // 轮次闸门必须在「收录发言」之前判定：上限是不变量，不是回复完成后的结论。
    if (isRoundLimitReached || conversation.snapshot().round >= maxRounds) {
      setIsRoundLimitReached(true)
      return
    }
    // 正常提交即宣告「刚撤销的那条路」结束：提示已经过期，收起它。
    undoToast.clear()

    isSubmittingRef.current = true
    const userText = transcript
    try {
      const userMessage: ConversationMessage = {
        id: newMessageId(),
        role: 'user',
        content: userText,
        timestamp: Date.now(),
        isAnalyzing: true,
      }
      // 计轮由 store.appendUser 内部完成（round ≡ 用户发言条数）。
      try {
        appendUser(userMessage)
      } catch {
        // 这一轮没进真源：音频若留在 pending，会被下一轮的 bindPending 认领，
        // 表现为「我说的上一句，评估的却是另一次录音」。
        voice.captured.discardPending()
        setIsRoundLimitReached(true)
        return
      }
      // 音频归属：识别回调先给音频、后给定稿文本，这里钉到刚建好的消息 id 上。
      // 不给键时音频留在 pending；appending 之后立刻 bind，避免两条同文本的轮次
      // 在同一个 Map 键上互相覆盖（那是按文本归档的老毛病）。
      voice.captured.bindPending(userMessage.id)
      // 该句若有语音捕获，异步补做发音评估（自对齐）；取用即删保证只评估一次。
      const pronunciationPromise = voice.assessOnce(userMessage.id, { transcript: userText })
      const nextRound = conversation.snapshot().round
      if (nextRound >= maxRounds) setIsRoundLimitReached(true)

      setIsGeneratingResponse(true)

      try {
        const { message: assistantMessage, isEnd } = await generateAssistantMessage()

        const pronunciationResult = await pronunciationPromise
        // 竞态守卫：这一轮可能已被撤销/回滚，消息不存在时不得写回。
        if (conversation.snapshot().messages.some((m) => m.id === userMessage.id)) {
          patchMessage(userMessage.id, {
            pronunciationAssessment: pronunciationResult?.pronunciation,
            recordingUrl: pronunciationResult?.recordingUrl,
            isAnalyzing: false,
          })
          void runAnalysis(userMessage.id)
        }

        if (assistantMessage.audioUrl && voiceEnabled) {
          schedulePlayback(assistantMessage.audioUrl, assistantMessage.content, assistantMessage.id)
        }

        if (isEnd || nextRound >= maxRounds) {
          setIsRoundLimitReached(true)
        }
      } catch (err) {
        // 中止不是错误：用户主动收回这一轮时，既不该弹错，也不该写"分析中"。
        if (!(err instanceof Error && err.message === TURN_ABORTED)) {
          console.error('处理语音输入失败:', err)
          const errorMessage = err instanceof Error ? err.message : __t("a_ff1871d623bf")
          setError(errorMessage)
          patchMessage(userMessage.id, { isAnalyzing: false })
        }
      } finally {
        setIsGeneratingResponse(false)
      }
    } finally {
      isSubmittingRef.current = false
    }
  }

  /**
   * 单句分析：机制（组载荷 / 请求 / 合并发音 / 写回 / 幂等）全部在 useTurnAnalysis。
   *
   * 页面只保留"什么时候调"这个策略：对方回应落地后自动调一次（见 handleVoiceInput），
   * 气泡按钮点击时走同一个入口重试。为什么时机不能下沉：
   * 判"这句该不该这么说、有没有达成目的"需要"对方接没接住"这个事实，
   * 而对方回应是否已经落地，是编排层才知道的事。
   */
  const turnAnalysis = useTurnAnalysis({
    context: dialogueContext,
    // store 的字段叫 content，分析层要的是 text：映射写在调用点而不是让能力层
    // 认识两种命名——否则能力层就得同时兼容页面与 store 两套结构。
    getMessages: () =>
      conversation.snapshot().messages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.content,
        pronunciationAssessment: message.pronunciationAssessment,
        recordingUrl: message.recordingUrl,
        utteranceAnalysis: message.utteranceAnalysis,
      })),
    patchMessage,
  })
  const runAnalysis = turnAnalysis.analyze

  /** 点击气泡上的分析按钮：已有结论直接返回，否则补跑一次（可能带上了对方回应）。 */
  const handleRequestAnalysis = runAnalysis

  const undoStateRef = useRef({ undoing: false })
  /** useVoiceTurn 在本文件后段声明；撤销清理通过 ref 取缓冲，避免提前引用。 */
  const voiceBufferRef = useRef<{
    discardPending: () => void
    discard: (key: string) => void
  } | null>(null)

  const buildUndoAvailability = (undoing: boolean) =>
    resolveUndoAvailability({
      loading: status === 'loading' || status === 'initializing',
      hasUserTurn: messages.some((m) => m.role === 'user'),
      generating: isGeneratingResponse,
      recording: isRecording || isRecognizing,
      callActive: ACTIVE_STATES.has(voiceCall.state) || voiceCall.state === 'suspended',
      reportLocked: status === 'completed' || showAnalysis,
      undoing,
      // 练习页没有覆盖账本：store 是唯一真源，round 与消息都从它派生，
      // 不存在「账本比消息多一条」这种错位形态。AI 页那边要全量对齐，
      // 是因为消息与账本分属两份真源。置 false 是结论，不是漏写。
      inconsistent: false,
    })

  /**
   * 撤销适配器：prepare（peek + 校验）→ commit（store 原子删除）→
   * cleanup（播放/分析/语音缓冲/界面态，每步独立容错）。
   */
  const applyUndo = useCallback((target?: number): UndoSnapshot | null => {
    const before = conversation.snapshot()
    // 缺省 = 撤销最后一轮（保持既有调用点语义）；显式值 = 回到第 target 轮开始。
    const turnIndex = target ?? before.round
    // 同理只用 removeFromTurn：缺省值就是当前轮，与 removeLastTurn 等价。
    const removed = conversation.removeFromTurn(turnIndex)
    if (!removed) return null

    const removedIds = removed.removed.map((m) => m.id)
    try { cancelScheduledPlayback() } catch (err) { console.warn('[undo] 取消延迟播放失败:', err) }
    try { turnAnalysis.invalidate(removedIds) } catch (err) { console.warn('[undo] invalidate 失败:', err) }
    try { stopSpeech() } catch (err) { console.warn('[undo] stopSpeech 失败:', err) }
    try {
      voiceBufferRef.current?.discardPending()
      // 缓冲键是消息 id（与 AI 页同一口径），所以多轮撤销按被删消息逐条丢。
      // 按转写文本丢的话，两条同文本的轮次会互相误删在用录音——评估静默拿不到音频。
      for (const id of removedIds) voiceBufferRef.current?.discard(id)
    } catch (err) { console.warn('[undo] discard 失败:', err) }

    // 这三步都是界面态（无派生写回），失败只记日志：真源已删，抛错会让调用方
    // 把「已删一轮」当成「没撤销」，反而丢掉快照。
    try {
      turnSpecRef.current = null
      setIsRoundLimitReached(false)
      setError(null)
    } catch (err) {
      console.warn('[undo] 清理界面态失败:', err)
    }

    const snapshot: UndoSnapshot = {
      turnIndex,
      removedTurnCount: removed.removed.filter((m) => m.role === 'user').length,
    }
    // 只有键盘输入模式才回填原话：语音模式下输入框替身是「按住说话」，
    // 塞进去的文本用户看不见，等他开口还会被识别结果覆盖——只剩一个假的
    // 「有草稿」信号（确认层据此提示「会被替换」）。
    if (inputMode === 'text') {
      try {
        const token = (prefillTokenRef.current += 1)
        setPrefill({ token, text: removed.user.content, focus: false })
      } catch (err) {
        // 回填失败不影响撤销成立（store 已原子删除），只是少一次便利。
        console.warn('[undo] 回填输入框失败:', err)
      }
    }
    undoToast.showUndo(snapshot)
    return snapshot
  }, [conversation, stopSpeech, turnAnalysis, undoToast])

  const undo = useUndoLastTurn({
    readAvailability: () => buildUndoAvailability(undoStateRef.current.undoing),
    applyUndo,
  })
  undoStateRef.current.undoing = undo.undoing

  const handleUndoConfirm = useCallback((target?: number) => {
    undo.confirmUndo(target)
  }, [undo])

  const handleError = useCallback((errorMsg: string) => {
    setError(errorMsg)
  }, [])

  // 语音轮次机制（采集 → 归档 → 单次评估 → 释放）收在 useVoiceTurn：
  // 本页只声明差异——按识别文本归档，因为此刻还没有消息 id 可当键。
  // 强制走服务端录音路径以拿到 PCM（enablePronunciationAssessment），
  // 页面自己用 PCM 做自对齐发音评估；文字输入与语音输入共用 handleVoiceInput。
  const {
    voice,
    isSupported: recognitionSupported,
    isRecording,
    isRecognizing,
    isAssessing,
    interimTranscript,
    interimConfirmedChars,
    startRecording: hookStartRecording,
    stopRecording: hookStopRecording,
  } = useVoiceTurn({
    // 与 AI 页同一口径：音频先到、消息后建，由页面 bindPending 钉到消息 id。
    // 曾经这里按识别文本归档，两条同文本的轮次会写同一个键——撤销其中一轮时
    // 另一轮的待评估音频会被一起丢掉，且没有任何报错。
    captureKey: 'pending',
    onTurn: (text) => { void handleVoiceInput(text) },
    onError: handleError,
    enablePronunciationAssessment: true,
  })
  voiceBufferRef.current = voice.captured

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

        const response = await fetch(`/api/scenes/${sceneId}/practice-content?locale=${getClientLocale()}`)

        if (!response.ok) {
          if (response.status === 404) {
            setError(__t("a_8c3ecf8fe3e3"))
          } else {
            setError(__t("a_611b751f6c63"))
          }
          return
        }

        const data: PracticeContent = await response.json()
        setPracticeContent(data)
        
        setStatus('initializing')
        await initializeChat(data)
      } catch {
        setError(__t("a_0e3a4790c853"))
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
      const aiRoleName = data.testContent.roles[aiRoleIndex]?.name || __t("a_0b0d44e7ec7a")
      const userRoleName = data.testContent.roles[selectedRoleIndex]?.name || __t("a_9ba763ea3423")

      const initRequest = {
        sceneId,
        testId: `practice_${sceneId}`,
        scene: data.scene.categoryName || data.scene.category,
        aiRole: aiRoleName,
        userRole: userRoleName,
        dialogueGoal: data.testContent.description,
        difficultyLevel,
        suggestedOpening: data.testContent.suggested_opening,
        locale: getClientLocale()
      }

      const response = await fetch('/api/open-test/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(initRequest),
      })

      if (await handleQuotaResponse(response)) {
        throw new Error('本月额度已用完')
      }
      const responseData = await response.json()

      if (!response.ok) {
        throw new Error(responseData.error || '初始化对话失败')
      }

      const initialMessage: ConversationMessage = {
        id: newMessageId(),
        role: 'assistant',
        content: responseData.message || data.testContent.suggested_opening,
        audioUrl: responseData.audioUrl,
        timestamp: Date.now(),
      }

      resetConversation({ messages: [initialMessage] })
      setStatus('active')

      if (initialMessage.audioUrl && voiceEnabled) {
        schedulePlayback(initialMessage.audioUrl, initialMessage.content, initialMessage.id)
      }
    } catch (err) {
      console.error('初始化对话失败:', err)
      if (data) {
        const initialMessage: ConversationMessage = {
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
   *
   * 页面在这里只做三件事：拼这一轮的业务入参（协议适配交给 openTestTransport）、
   * 决定这一轮要不要朗读、把结果按业务含义解释（isEnd 是否等于轮次到顶）。
   * 读流、打字机驱动、分段回收、abort 生命周期都在 useChatStreamTurn 里，
   * 页面不再自己建 controller、不再自己解释 done。
   */
  const generateAssistantMessage = async (): Promise<{
    message: ConversationMessage
    isEnd: boolean
    isComplete?: boolean
  }> => {
    setIsGeneratingResponse(true)
    const messageId = newMessageId()

    try {
      const updatedHistory = conversation.historyForLLM()

      const selectedRoleIndex = parseInt(selectedRole.replace('role_', ''))
      const aiRoleIndex = selectedRoleIndex === 0 ? 1 : 0
      const aiRoleName = practiceContent?.testContent.roles[aiRoleIndex]?.name || __t("a_0b0d44e7ec7a")

      // 协议适配器只做「请求体 + done 映射」，两条链路共用一份读取逻辑。
      const transport = openTestTransport({
        sceneId,
        testId: `practice_${sceneId}`,
        conversation: updatedHistory,
        round: conversation.roundForRequest(),
        maxRounds,
        scene: practiceContent?.scene.categoryName || practiceContent?.scene.category || practiceContent?.testContent.topic,
        aiRole: aiRoleName,
        userRole: selectedRole || __t("a_9ba763ea3423"),
        dialogueGoal: practiceContent?.testContent.description,
        difficultyLevel,
      })

      // 先插入空 assistant 消息作为打字机容器
      appendAssistant({ id: messageId, role: 'assistant', content: '', timestamp: Date.now() })

      const updateText = (fullText: string) => patchMessage(messageId, { content: fullText })

      // 分段录音清单要挂回这条消息：一条回复被切句后就是多段 mp3，
      // 只留一个地址会让「重听」只剩第一句；不写回则按钮干脆没有音频可播。
      const narration = voiceEnabled
        ? startStreaming(updateText, {
            onSegments: (urls) => patchMessage(messageId, { audioUrls: [...urls] }),
            owner: messageId,
          })
        : null

      // 本轮请求与朗读实例按轮注入：Hook 的 options 只在渲染时刷新，
      // 而这两样是「点下去的这一刻」才存在的，所以走每轮重建的 spec。
      turnSpecRef.current = {
        request: transport.request,
        narration,
        onText: updateText,
        parseDone: transport.parseDone,
      }

      const result = await streamTurn.run()
      // abort 是用户意图，不是失败：不产出结论，也不该把容器写成错误文案。
      if (!result) throw new Error(TURN_ABORTED)
      return {
        message: { id: messageId, role: 'assistant', content: result.text, timestamp: Date.now() },
        isEnd: result.complete,
        isComplete: result.serverComplete,
      }
    } catch (err) {
      // 中止不算失败：不写错误文案，打字机容器保持空内容由消息区跳过，
      // 否则用户主动中止会收到一句"回复生成失败"，把意图说成了故障。
      if (!(err instanceof Error && err.message === TURN_ABORTED)) {
        console.error('生成助手消息失败:', err)
        // 流式失败：打字机容器不能留成空气泡或半截文本，改为可见错误提示。
        patchMessage(messageId, { content: __t("a_823fa7494386") })
      }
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
    const aiName = roles[aiRoleIndex]?.name || __t("a_0b0d44e7ec7a")
    const userName = roles[selectedRoleIndex]?.name || __t("a_9ba763ea3423")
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
      scene: practiceContent.scene.categoryName || practiceContent.scene.category,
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
    router.push(`/scene/${sceneId}/open-practice/role-selection`)
  }

  const handleComplete = () => {
    router.push(`/scene/${sceneId}/overview`)
  }

  if (isLoading || status === 'loading') {
    return (
      <PreparingPractice />
    )
  }

  if (error && !practiceContent) {
    return (
      <PageShell>
        <TopBar onBack={handleBack} kicker={__t("a_5bc523a6d83e")} title={__t("a_1ac2fc2c2080")} />
        <div className="px-5 pt-4">
          <EmptyState
            icon={<Icon name="alert" size={22} />}
            title={error || __t("a_f6b7a41e5600")}
            desc={__t("a_3e1d95861f7c")}
            action={
              <InkPill size="sm" onClick={handleBack}>
                {__t("a_11d024154013")}</InkPill>
            }
          />
        </div>
      </PageShell>
    )
  }

  return (
    /**
     * 高度一次算清楚：PageShell 内层自带底部让位 pb-[var(--bottom-reserve)]，
     * 这里给 h-[100dvh]（border-box，让位算在高度内），合起来正好等于改造前的
     * calc(100dvh - var(--bottom-reserve))，不用在内层再写一遍同样的算式。
     * 这一屏不滚动：消息区自己滚，输入区永远落在这一列的底部。
     */
    <PageShell className="flex h-[100dvh] flex-col">
      {/* 场景名做 kicker、本题主题做标题：原来两行都挤在返回箭头右边，标题比正文还小 */}
      {/* 原型 11 屏 .page-top：kicker「对话练习」+ 衬线场景名，右侧 X 与返回同义
          （都是离开这一轮对话回角色选择），不是新增一条退出路径。 */}
      <TopBar
        onBack={handleBack}
        kicker={__t("a_1ac2fc2c2080")}
        title={practiceContent?.scene.name || __t("a_1ac2fc2c2080")}
        trailing={
          <CircleButton ariaLabel={__t("a_0bf3cf5ff0a7")} onClick={handleBack}>
            <Icon name="close" size={16} />
          </CircleButton>
        }
        className="shrink-0"
      />

      <div className="flex min-h-0 flex-1 flex-col">
        {/* 内层不再写 max-w-[430px]：栏宽已经由 PageShell 提供，重复写一遍只会
            在窄屏上变成两层居中，两边各留一半内边距 */}
        <div className="flex h-full min-h-0 w-full flex-col">
          {status === 'initializing' && (
            <InitializingView
              message={__t("a_1e92432312af")}
              subMessage={__t("a_6d3b49b73f1d")}
            />
          )}

          {status === 'active' && (
            <ActiveChatView
              messages={messages}
              sceneId={sceneId}
              sceneName={practiceContent?.scene?.name}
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
              // 意图面板的朗读是 toggle：再点同一句要能停。停的实现在 L1，页面只递进去。
              onStopAudio={stopSpeech}
              onSendText={handleVoiceInput}
              onStartVoiceCall={VOICE_CALL_ENABLED ? handleStartVoiceCall : undefined}
              onSubmitEvaluation={endTest}
              interimTranscript={interimTranscript}
              interimConfirmedChars={interimConfirmedChars}
              sceneGoal={practiceContent?.testContent.description}
              inputMode={inputMode}
              onInputModeChange={setInputMode}
              voiceSuspended={voiceCall.state === 'suspended'}
              onRequestAnalysis={handleRequestAnalysis}
              analysisContext={dialogueContext}
              undoAvailability={buildUndoAvailability(undo.undoing)}
              onUndoLastTurn={handleUndoConfirm}
              prefill={prefill}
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

      {status === 'active' && undoToast.notice && (
        <BottomToast message={undoToast.notice} testId="undo-turn-toast" />
      )}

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
            sceneName={practiceContent?.scene.name ?? __t("a_2578cb16594f")}
            aiRoleName={callProfile.aiRole || __t("a_0b0d44e7ec7a")}
            subtitlesOn={callSubtitlesOn}
            slowHint={voiceCall.slowHint}
            onToggleSubtitles={() => setCallSubtitlesOn((prev) => !prev)}
            onHangup={handleHangupCall}
            onUseTyping={handleUseTyping}
          />
        )}
      </AnimatePresence>
    </PageShell>
  )
}
