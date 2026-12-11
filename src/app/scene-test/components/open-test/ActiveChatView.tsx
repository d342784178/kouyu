'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle, PhoneCall } from 'lucide-react'
import { motion } from 'framer-motion'
import type { UtteranceAnalysis } from '@/types'
import { ActiveChatViewProps } from './types'
import UtteranceAnalysisSheet from '@/app/scene/[sceneId]/learn/[subSceneId]/components/UtteranceAnalysisSheet'
import { AiMessage, UserMessage, type AnalysisState } from '@/components/chat/message'
import { ChatSurface, ConversationStage, InputDock } from '@/components/chat/stage'
import { toUiMessages, type UiMessage } from '@/lib/chat/types'
import { buildTurnIndex, truncateByCodePoints, EMPTY_ASSISTANT_TEXT } from '@/lib/chat/undo-turn'
import { selectReplaySource } from '@/lib/chat/useMessageReplay'
import { useTranslation } from '@/lib/chat/useTranslation'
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
  undoPreview,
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
  /** 输入框真实草稿：只由 AudioInputBar 上报，控件不猜内部 state。 */
  const [inputDraft, setInputDraft] = useState('')

  const translation = useTranslation()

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

  /**
   * 某一轮的确认层预览：这条用户消息 + 它的 AI 回复（与 L0 previewUndoTurn 同截断口径）。
   * 不能复用 undoPreview（那是「最后一轮」的缓存），多入口后每条气泡各看各的。
   */
  const previewUndoTurnFor = useCallback(
    (message: UiMessage) => {
      const turnIndex = turnIndexByUserMessage.get(message.id)
      if (!turnIndex) return null
      const userTurns = uiMessages.filter((m) => m.role === 'user')
      const nextUser = userTurns[turnIndex]
      const start = uiMessages.findIndex((m) => m.id === message.id)
      const end = nextUser ? uiMessages.findIndex((m) => m.id === nextUser.id) : uiMessages.length
      const assistant = uiMessages.slice(start + 1, end).find((m) => m.role === 'assistant')
      return {
        userText: truncateByCodePoints(message.text),
        assistantText: assistant?.text.trim()
          ? truncateByCodePoints(assistant.text)
          : EMPTY_ASSISTANT_TEXT,
      }
    },
    [turnIndexByUserMessage, uiMessages],
  )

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
    if (removed.length > 0) translation.forget(removed)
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
  }, [translation, uiMessages])

  /** 正在上屏的那一条：只有它该显示流式光标，否则每条历史回复都挂一个光标。 */
  const streamingId = isGeneratingResponse
    ? [...uiMessages].reverse().find((m) => m.role === 'assistant')?.id ?? null
    : null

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
                      preview={undoPreview ?? null}
                      hasDraft={inputDraft.trim().length > 0}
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
              onDraftChange: setInputDraft,
            }}
          />
        </>
      }
      overlaySlot={
        activeAnalysis ? (
          <UtteranceAnalysisSheet
            key={activeAnalysis.id}
            analysis={activeAnalysis}
            onClose={() => setActiveAnalysis(null)}
            sceneGoal={sceneGoal}
            context={analysisContext}
          />
        ) : null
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
                    preview={previewUndoTurnFor(message)}
                    hasDraft={inputDraft.trim().length > 0}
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
