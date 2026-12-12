'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle, PhoneCall } from 'lucide-react'
import { motion } from 'framer-motion'
import type { UtteranceAnalysis } from '@/types'
import { ActiveChatViewProps } from './types'
import UtteranceAnalysisSheet from '@/app/scene/[sceneId]/learn/[subSceneId]/components/UtteranceAnalysisSheet'
import ReplyIntentSheet from '@/components/chat/ReplyIntentSheet'
import { AiMessage, UserMessage, type AnalysisState } from '@/components/chat/message'
import { ChatSurface, ConversationStage, InputDock } from '@/components/chat/stage'
import { toUiMessages, type UiMessage } from '@/lib/chat/types'
import { buildTurnIndex } from '@/lib/chat/undo-turn'
import { selectReplaySource } from '@/lib/chat/useMessageReplay'
import { useTranslation } from '@/lib/chat/useTranslation'
import { useReplyIntent } from '@/lib/chat/useReplyIntent'
import { buildReplyIntentRequest } from '@/lib/chat/reply-intent'
import { playAudioUrl } from '@/lib/scene-learning/speech-player'
import UndoLastTurnControl from '@/components/chat/UndoLastTurnControl'

/**
 * 自主练习的对话视图。
 *
 * 第一性原理：这一屏的职责只剩「装配」——把 L3 骨架摆出来，把 L2 的一条消息
 * 接到 L1 算好的状态上。它自己不再实现任何机制，因为那些机制在两条链路上是同一件事：
 *   · 滚动到底      → ChatSurface 内部 useAutoScroll（滚动宿主只有消息区知道）；
 *   · 译文缓存      → useTranslation（按 id 缓存，收起不删缓存）；
 *   · 用户录音播放  → speech-player（owner 身份 + toggle，界面状态由播放器回调给出，
 *                     组件再存一份 playingUserId 就会出现「按钮亮着但没声音」）；
 *   · AI 重听选源   → useMessageReplay.selectReplaySource（分段优先，没有现成音频才现合成，
 *                     这条规则写在这里就会与 AI 对话页的副本漂移，听感对不上）；
 *   · 分析请求态    → 消息上的 isAnalyzing（由 useTurnAnalysis 经 patchMessage 写入，
 *                     视图只读不算——连点去重因此也只有一处实现）。
 *
 * 留下的都是本页特有的编排：轮次文案、轮次上限后的收束、语音通话入口、分析弹层。
 * 它们通过 InputDock 的插槽与 ConversationStage 的 overlaySlot 注入，
 * 而不是在容器里加 isPractice 之类的开关。
 */
export default function ActiveChatView({
  messages,
  currentRound,
  maxRounds,
  isRecording,
  isRecognizing,
  isAssessing,
  isGeneratingResponse,
  playingMessageId,
  loadingMessageId = null,
  error,
  isRoundLimitReached,
  onStartRecording,
  onStopRecording,
  onPlayAudio,
  onStopAudio,
  onSendText,
  onStartVoiceCall,
  onSubmitEvaluation,
  interimTranscript,
  interimConfirmedChars,
  sceneGoal,
  inputMode = 'voice',
  onInputModeChange,
  voiceSuspended = false,
  onRequestAnalysis,
  analysisContext,
  undoAvailability,
  onUndoLastTurn,
  prefill,
}: ActiveChatViewProps) {
  /** 弹层当前展示的结论。它是「看哪一条」的界面选择，不是消息状态。 */
  const [activeAnalysis, setActiveAnalysis] = useState<UtteranceAnalysis | null>(null)
  /**
   * 这次点击没拿到结论的消息 id。
   *
   * 为什么只记失败、不记「请求中」：请求在途由消息自己的 isAnalyzing 表达
   * （useTurnAnalysis 在发出请求时写回、结束时收掉），视图再存一份就会有两个真源，
   * 两个真源迟早不同步——表现是按钮永远转圈，或请求结束了按钮还挡着不让点。
   * 而「点了没结果」是一次性事件，L1 刻意不写回（失败不该被缓存成永久结论），
   * 所以只能由离用户最近的这一层记住，并给一个可重试的按钮。
   */
  const [failedAnalysisIds, setFailedAnalysisIds] = useState<Record<string, true>>({})
  /** 正在播放录音的用户消息 id：由播放器回调驱动，不额外维护。 */
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null)

  /**
   * 意图面板里的「快速发送」何时禁用。
   *
   * 这两条不是界面口味，是页面既有的两条硬闸门（handleVoiceInput 的单飞与轮次上限）：
   * 面板不显示原因、只把按钮灰掉，用户会当成按钮坏了；而放开让页面自己拒绝，
   * 又是「点了没反应」——所以把原因搬到按钮上（title / aria-label）。
   */
  const intentSendBlockedReason = isRoundLimitReached
    ? '本轮已达轮次上限'
    : isGeneratingResponse
      ? '正在生成回复，稍后再发'
      : null

  const translation = useTranslation()
  /**
   * 意图分析（💡）：与翻译同层——按 id 缓存、点一次拿结论、失败可重试。
   * 失败态唯一真源在 store（isFailed），页面不另存失败集合：
   * 两份真源迟早不同步（failedAnalysisIds 那份就是教训）。
   */
  const intent = useReplyIntent()
  /** 当前展开的意图分析面板对应的消息 id；null = 关着。与 activeAnalysis 同型：界面选择，不是消息状态。 */
  const [activeIntentId, setActiveIntentId] = useState<string | null>(null)
  /**
   * 「最后一次点击」序号。面板该显示哪一条由**点击顺序**决定，不由响应到达顺序决定。
   *
   * 竞态现场：点 A（请求在途）→ 点 B（B 有缓存，面板立刻开 B）→ A 的响应回来，
   * 若无守卫会执行 setActiveIntentId('A')，把用户刚打开的 B 顶掉。用户点的是 B，
   * 看到的是 A，而且再也说不清是哪一步错了。有缓存那条路径同样要占号：
   * 它也是「一次点击」，晚到的旧请求不该越过它。
   */
  const intentSeqRef = useRef(0)

  /**
   * 页面消息 → 能力层消息视图。
   *
   * 必须走 toUiMessage 这一个转换口：它的字段映射（content → text、role 归一）已经被
   * 两页共用并有测试覆盖；在这里再写一遍 map，就会出现某处漏传 audioUrls
   * 而「重听只剩第一句」的缺陷。
   *
   * 用 useMemo 固定引用：ChatSurface 把 messages 当作滚动依赖，
   * 每次渲染都产生新数组会让自动滚动在没有新消息时也触发。
   */
  const uiMessages = useMemo(() => toUiMessages(messages), [messages])
  /**
   * 每条用户消息 → 轮次号（1 起）。撤销入口挂在**每一条**用户气泡上：
   * 点第 k 轮 = 回到第 k 轮重新说（第 k 轮及之后一起消失）。
   * 计数规则在 L0（buildTurnIndex），两条链路共用同一份口径。
   */
  const turnIndexByUserMessage = useMemo(() => buildTurnIndex(uiMessages), [uiMessages])
  /** 总轮数：确认层文案要说明「会一起删掉几轮」。 */
  const totalTurns = turnIndexByUserMessage.size

  /** 最新消息 id 集合：晚到分析结果写回前先查它，撤销后不得复活失败标记。 */
  const messageIdsRef = useRef<Set<string>>(new Set())
  messageIdsRef.current = new Set(uiMessages.map((m) => m.id))
  /** 上一轮渲染的消息 id：用于在撤销后清理译文缓存与界面态。 */
  const knownIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const current = new Set(uiMessages.map((m) => m.id))
    const removed: string[] = []
    for (const id of knownIdsRef.current) {
      if (!current.has(id)) removed.push(id)
    }
    knownIdsRef.current = current
    if (removed.length > 0) {
      translation.forget(removed)
      intent.forget(removed)
    }
    setActiveIntentId((prev) => (prev && !current.has(prev) ? null : prev))
    // analysis.id 是分析层自己的 id，不是消息 id；只能按对象身份确认它仍挂在某条现存消息上。
    setActiveAnalysis((prev) =>
      prev && !uiMessages.some((m) => m.utteranceAnalysis === prev) ? null : prev,
    )
    setPlayingRecordingId((prev) => (prev && !current.has(prev) ? null : prev))
    setFailedAnalysisIds((prev) => {
      const stale = Object.keys(prev).filter((id) => !current.has(id))
      if (stale.length === 0) return prev
      const next = { ...prev }
      for (const id of stale) delete next[id]
      return next
    })
  }, [translation, intent, uiMessages])

  /** 正在上屏的那一条：只有它该显示流式光标，否则每条历史回复都挂一个光标。 */
  const streamingId = isGeneratingResponse
    ? [...uiMessages].reverse().find((m) => m.role === 'assistant')?.id ?? null
    : null

  /**
   * 开场白按 id 排除：initiate 的开场恒为首条 assistant（practice/chat/page.tsx
   * 两条路径都 resetConversation({ messages: [initialMessage] })）。开场白不是
   * 「对你上一句的回应」，没有可接的话头，分析它只白烧一次请求。
   *
   * id 只在「首条是 assistant」的那一刻**冻结一次**，而不是每帧重新按位置取：
   * 位置判定依赖「开场白永远是第 0 条」这条隐式契约，将来若在头部插入系统提示
   * 或中断气泡，开场白会突然多出一个 💡（判定失效时是静默的，不会报错）。
   * 冻结之后列表怎么变都不影响；新一轮会话（messages 清空）时重置。
   * 练习页用 openingIdRef 在创建点记录（AIDialogueStage.tsx:691/703），同一个思路。
   */
  const openingIdRef = useRef<string | null>(null)
  if (uiMessages.length === 0) {
    openingIdRef.current = null
  } else if (openingIdRef.current === null && uiMessages[0].role === 'assistant') {
    openingIdRef.current = uiMessages[0].id
  }
  const openingMessageId = openingIdRef.current ?? undefined

  /**
   * 分析按钮的四种状态（由 L2 约定，这里只负责算）。
   *
   * 判定顺序有讲究：结论在握手前到达时，「有结论」必须压过「失败过」，
   * 否则用户点成功了仍然看到「重试」。
   */
  const analysisStateOf = (message: UiMessage): AnalysisState => {
    if (message.isAnalyzing) return 'requesting'
    if (message.utteranceAnalysis) return 'ready'
    if (failedAnalysisIds[message.id]) return 'failed'
    return 'idle'
  }

  /**
   * 点分析：有结论就直接开弹层（不再请求，避免重复计费）；没有才请求一次。
   * 语义判断放在这里而不是 L2，因为「已有没有结论」属于会话事实。
   */
  const handleOpenAnalysis = async (message: UiMessage) => {
    if (message.utteranceAnalysis) {
      setActiveAnalysis(message.utteranceAnalysis)
      return
    }
    if (!onRequestAnalysis) return
    const analysis = await onRequestAnalysis(message.id)
    // 晚到守卫：撤销后消息已不存在，不得再写失败集合或打开弹层。
    if (!messageIdsRef.current.has(message.id)) return
    if (analysis) {
      setActiveAnalysis(analysis)
      setFailedAnalysisIds((prev) => {
        if (!prev[message.id]) return prev
        const next = { ...prev }
        delete next[message.id]
        return next
      })
      return
    }
    if (!messageIdsRef.current.has(message.id)) return
    setFailedAnalysisIds((prev) => ({ ...prev, [message.id]: true }))
  }

  /**
   * 💡 意图分析的四值状态：真源全在 store（isLoading/isFailed/get），
   * 页面不自建失败集合——判定顺序同 analysisStateOf：在手的结论压过失败过。
   */
  const intentStateOf = (message: UiMessage): AnalysisState => {
    if (intent.isLoading(message.id)) return 'requesting'
    if (intent.get(message.id)) return 'ready'
    if (intent.isFailed(message.id)) return 'failed'
    return 'idle'
  }

  /**
   * 点「分析」：有结论直接开面板（同 handleOpenAnalysis 口径，不重复请求）；
   * 没有才请求一次。历史窗口与身份字段的组装收敛在 L0 buildReplyIntentRequest，
   * 页面只给「完整会话 + 目标 id + 身份上下文」。
   */
  const handleAnalyzeIntent = async (message: UiMessage) => {
    // 每次点击先占号：之后的 setActiveIntentId 只在号仍是最新时才执行。
    const seq = (intentSeqRef.current += 1)
    if (intent.get(message.id)) {
      setActiveIntentId(message.id)
      return
    }
    const request = buildReplyIntentRequest({
      messages: uiMessages.map((m) => ({ id: m.id, role: m.role, content: m.text })),
      targetId: message.id,
      context: {
        ...analysisContext,
        // 交际目标由 sceneGoal 兜底；analysisContext 五项齐全时以它为准。
        dialogueGoal: analysisContext?.dialogueGoal ?? sceneGoal,
      },
    })
    // null = 接线错误（目标不在会话里 / 不是 assistant），不是用户可重试的失败：不请求也不置失败。
    if (!request) return
    const result = await intent.analyze(message.id, request)
    // 两道晚到守卫，缺一不可：
    //   1) 消息已被撤销 → 面板没有对象可指（store 侧 fail-closed 已拦写回）；
    //   2) 期间用户又点了别的 → 这一条已经不是他要看的那条。
    if (!result || !messageIdsRef.current.has(message.id)) return
    if (seq !== intentSeqRef.current) return
    setActiveIntentId(message.id)
  }

  /**
   * AI 重听：播什么交给 selectReplaySource 判（分段优先、没有才现合成），
   * 播的实现在页面（它持有朗读队列与 streaming 现场），所以这里只把参数递过去。
   */
  const handleReplay = (message: UiMessage) => {
    const source = selectReplaySource(message)
    if (source.kind === 'sequence') {
      onPlayAudio([...source.urls], message.text, message.id)
      return
    }
    // 空数组是页面的「没有现成音频，请用文本现合成」约定。
    onPlayAudio([], message.text, message.id)
  }

  /**
   * 用户录音：单段现成音频，没有「分段还是合成」的选择，直接交给播放器。
   * owner 用消息 id，播放器因此能把「同一条再点一次」判成暂停而不是从头再播，
   * 并把真实播放态回调回来——组件不自己记 playingUserId，就不会出现假亮。
   */
  const handlePlayRecording = (message: UiMessage) => {
    const url = message.recordingUrl ?? message.utteranceAnalysis?.recordingUrl
    if (!url) return
    playAudioUrl(url, { owner: message.id, onStateChange: setPlayingRecordingId })
  }

  /** 展开中的意图分析结论；消息被撤销后 forget 会删缓存，get 返回 null → 面板自动合上。 */
  const activeIntent = activeIntentId ? intent.get(activeIntentId) : null

  return (
    <ConversationStage
      // 高度交给外层页面：这里再写一遍 100vh-150px，等于在已扣过导航带的容器里
      // 又扣一次，输入区会被顶到视口外（键盘一弹就彻底看不见）。
      //
      // 左右内边距不在这里加：骨架是全宽的，内边距只加在「消息区」上——
      // 与 AI 对话页同一个写法（ChatSurface 带 px-4，输入条保持通栏）。
      // 把 px 写在骨架上会让输入条也跟着内缩，两页的输入条左沿就对不齐了。
      className="flex-1 min-h-0 bg-[#F5F6FA]"
      inputSlot={
        <>
          {/* 分析失败提示贴输入区上沿：它属于「刚才那次点击」的反馈，
              离开视线的位置（例如消息旁边）会被漏看。 */}
          {Object.keys(failedAnalysisIds).length > 0 && (
            <div className="px-4 pb-1">
              <button
                type="button"
                onClick={() => setFailedAnalysisIds({})}
                className="w-full text-left text-[11px] text-amber-600 bg-amber-50 rounded-lg px-3 py-1.5"
              >
                这句话暂时没能分析出来，可以再点一次重试
              </button>
            </div>
          )}

          <InputDock
            leading={
              <>
                第 {currentRound} / {maxRounds} 轮
              </>
            }
            voiceEntry={
              onStartVoiceCall && !isRoundLimitReached ? (
                <button
                  type="button"
                  onClick={onStartVoiceCall}
                  // 纯图标入口：这一行右侧只有一个「进通话」的动作，文字标签在
                  // 每次进入都要读一遍、却从不提供额外信息；留成圆形图标既省宽度
                  // （窄屏下文字胶囊会把左侧轮次挤断行），也让「打电话」这个语义
                  // 直接由电话图标承担。可读名字仍在 aria-label 上，无障碍不降级。
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[#4F7CF0]/30 bg-white text-[#4F7CF0] shadow-sm transition-colors hover:bg-[#4F7CF0]/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CF0]/40"
                  data-testid="voice-entry-button"
                  aria-label={voiceSuspended ? '继续语音通话' : '进入语音通话模式'}
                  title={voiceSuspended ? '继续语音通话' : '语音通话'}
                >
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : undefined
            }
            notice={
              isRoundLimitReached ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="text-center">
                    <p className="text-sm font-medium text-[#1F2937] mb-1">对话已完成</p>
                    <p className="text-xs text-[#6B7280]">点击按钮提交对话进行评测</p>
                  </div>
                  <motion.button
                    whileTap={{ scale: 0.98 }}
                    className="w-full h-12 rounded-2xl font-semibold text-sm transition-all shadow-md flex items-center justify-center gap-2 bg-[#10b981] text-white hover:shadow-lg"
                    onClick={onSubmitEvaluation}
                  >
                    <CheckCircle className="h-5 w-5" />
                    提交评测
                  </motion.button>
                  {onUndoLastTurn && undoAvailability && (
                    <UndoLastTurnControl
                      availability={undoAvailability}
                      // 收束区只能撤销最后一轮：这里没有「点哪条气泡」这个信号，
                      // 让它去猜第几轮就会给出一个用户没选过的目标。
                      targetTurn={totalTurns}
                      removingTurns={1}
                      onConfirm={onUndoLastTurn}
                      variant="notice"
                    />
                  )}
                </div>
              ) : undefined
            }
            inputBarProps={{
              isRecording,
              isRecognizing: isRecognizing || false,
              isAssessing,
              onStartRecording,
              onStopRecording,
              onSendText,
              isGeneratingResponse,
              disabledReason: error,
              defaultMode: inputMode,
              onModeChange: onInputModeChange,
              prefill,
            }}
          />
        </>
      }
      overlaySlot={
        <>
          {activeAnalysis ? (
            <UtteranceAnalysisSheet
              key={activeAnalysis.id}
              analysis={activeAnalysis}
              onClose={() => setActiveAnalysis(null)}
              sceneGoal={sceneGoal}
              context={analysisContext}
            />
          ) : null}
          {activeIntent ? (
            <ReplyIntentSheet
              // 每条结论一个独立实例：复制反馈只对当前这条成立。
              key={activeIntent.id}
              intent={activeIntent}
              label={analysisContext?.aiRole}
              onClose={() => setActiveIntentId(null)}
              // 朗读与发送都上抛给页面：speak 与「发送即开一轮」的语义都在 L1/L3，
              // 面板自己拿不到也不该拿到（boundary-check.sh 对组件内播放实现判红）。
              onSpeak={(text, key) => onPlayAudio([], text, key)}
              onStopSpeak={onStopAudio}
              speakingKey={playingMessageId}
              loadingKey={loadingMessageId}
              onSend={onSendText}
              sendBlockedReason={intentSendBlockedReason}
            />
          ) : null}
        </>
      }
    >
      <ChatSurface
        className="px-4"
        messages={uiMessages}
        isStreaming={isGeneratingResponse}
        interimTranscript={interimTranscript}
        interimConfirmedChars={interimConfirmedChars}
        isCapturing={isRecording || Boolean(isRecognizing)}
        renderMessage={(message) =>
          message.role === 'assistant' ? (
            <AiMessage
              message={message}
              isStreaming={message.id === streamingId}
              onReplay={handleReplay}
              replayState={
                playingMessageId === message.id
                  ? 'playing'
                  : loadingMessageId === message.id
                    ? 'loading'
                    : 'idle'
              }
              onTranslate={(target) => void translation.toggle(target.text, target.id)}
              translation={translation.translations[message.id]}
              translating={translation.translatingId === message.id}
              // 流式生成中与开场白不给入口：undefined = 不渲染按钮（AiMessage 约定）。
              onAnalyzeIntent={
                message.id === streamingId || message.id === openingMessageId
                  ? undefined
                  : handleAnalyzeIntent
              }
              intentState={intentStateOf(message)}
            />
          ) : (
            <UserMessage
              message={message}
              // 没有回调就不渲染分析按钮：一个点了没反应的按钮比没有按钮更糟。
              onOpenAnalysis={onRequestAnalysis ? handleOpenAnalysis : undefined}
              analysisState={analysisStateOf(message)}
              onPlayRecording={handlePlayRecording}
              playingRecording={playingRecordingId === message.id}
              // 撤销与「分析这句话 / 播放我的录音」同类同属主：都挂在这条消息的动作行里。
              // 到上限/已提交时不给入口，收束区另有 notice 一份，避免出现两个。
              actions={
                onUndoLastTurn &&
                undoAvailability &&
                !isRoundLimitReached &&
                turnIndexByUserMessage.has(message.id) ? (
                  <UndoLastTurnControl
                    availability={undoAvailability}
                    targetTurn={turnIndexByUserMessage.get(message.id)}
                    removingTurns={totalTurns - (turnIndexByUserMessage.get(message.id) ?? 1) + 1}
                    onConfirm={onUndoLastTurn}
                    variant="action"
                  />
                ) : undefined
              }
            />
          )
        }
      />
    </ConversationStage>
  )
}
