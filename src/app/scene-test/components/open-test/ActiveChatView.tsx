'use client'

import { useMemo, useRef } from 'react'
import { CheckCircle, PhoneCall } from 'lucide-react'
import { motion } from 'framer-motion'
import { ActiveChatViewProps } from './types'
import UtteranceAnalysisSheet from '@/app/scene/[sceneId]/learn/[subSceneId]/components/UtteranceAnalysisSheet'
import ReplyIntentSheet from '@/components/chat/ReplyIntentSheet'
import { AiMessage, UserMessage } from '@/components/chat/message'
import { ChatSurface, ConversationStage, InputDock } from '@/components/chat/stage'
import { toUiMessages, type UiMessage } from '@/lib/chat/types'
import { buildTurnIndex } from '@/lib/chat/undo-turn'
import { selectReplaySource } from '@/lib/chat/useMessageReplay'
import { useMessageActions } from '@/lib/chat/useMessageActions'
import UndoLastTurnControl from '@/components/chat/UndoLastTurnControl'

/**
 * 自主练习的对话视图。
 *
 * 第一性原理：这一屏的职责只剩「装配」——把 L3 骨架摆出来，把 L2 的一条消息
 * 接到 L1 算好的状态上。它自己不再实现任何机制，因为那些机制在两条链路上是同一件事：
 *   · 滚动到底      → ChatSurface 内部 useAutoScroll（滚动宿主只有消息区知道）；
 *   · 译文 / 💡 / 分析 / 录音 → useMessageActions（状态机在 L0 store，本页只接一次线）；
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
  onUndoLastTurn,
  prefill,
}: ActiveChatViewProps) {
  /**
   * 消息动作（翻译 / 💡 意图 / 句子分析 / 听录音）的界面态与竞态守卫全部收在
   * useMessageActions：两页过去各写一份，于是守卫与清理总有一边漏。
   * 这里只保留本页特有的编排——轮次文案、收束、通话入口、overlay 槽位。
   */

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
   * 消息动作控制器：入口是否给由页面决定（流式中的那条、开场白不给），
   * 请求、缓存、竞态、撤销清理都由它统一处理。
   */
  const actions = useMessageActions({
    messages: uiMessages,
    intentContext: analysisContext,
    intentGoal: sceneGoal,
    intentEnabled: (message) => message.id !== streamingId && message.id !== openingMessageId,
    onRequestAnalysis,
  })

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
          {actions.analysisFailed && (
            <div className="px-4 pb-1">
              <button
                type="button"
                onClick={actions.clearAnalysisFailures}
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
          {actions.activeAnalysis ? (
            <UtteranceAnalysisSheet
              key={actions.activeAnalysis.id}
              analysis={actions.activeAnalysis}
              onClose={actions.closeAnalysis}
              sceneGoal={sceneGoal}
              context={analysisContext}
            />
          ) : null}
          {actions.activeIntent ? (
            <ReplyIntentSheet
              // 每条结论一个独立实例：复制反馈只对当前这条成立。
              key={actions.activeIntent.id}
              intent={actions.activeIntent}
              label={analysisContext?.aiRole}
              onClose={actions.closeIntent}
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
              // 翻译 / 💡 / 分析三件套由控制器算好：页面只表达"哪些入口不给"。
              {...actions.aiActionProps(message)}
            />
          ) : (
            <UserMessage
              message={message}
              {...actions.userActionProps(message)}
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
