'use client'

import { useRef, useEffect, useState } from 'react'
import { Play, Pause, CheckCircle, Volume2, Languages, PhoneCall } from 'lucide-react'
import { motion } from 'framer-motion'
import { ActiveChatViewProps } from './types'
import AudioInputBar from '@/components/AudioInputBar'
import UtteranceAnalysisSheet from '@/app/scene/[sceneId]/learn/[subSceneId]/components/UtteranceAnalysisSheet'
import {
  ChatBubble,
  TypingBubble,
  InterimBubble,
  ChatActionButton,
} from '@/components/chat/ChatBubble'

/**
 * 自主练习的对话视图。
 *
 * 第一性原理：这一屏只负责"把消息排好、把每条消息能做的动作挂上去"。
 * 气泡长什么样由 @/components/chat/ChatBubble 唯一决定，与 AI 对话页共用同一套；
 * 所有按消息索引的状态（译文、播放中）都用消息 id，不用数组下标。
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
  messagesEndRef,
  onBack,
  interimTranscript,
  sceneGoal,
  inputMode = 'voice',
  onInputModeChange,
  voiceSuspended = false,
  onRequestAnalysis,
  analysisContext,
}: ActiveChatViewProps & { interimTranscript?: string }) {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [activeAnalysis, setActiveAnalysis] = useState<import('@/types').UtteranceAnalysis | null>(null)
  // 按消息 id 记录"这一句正在请求分析"：分析是点击触发的网络请求，
  // 同一句被连点两次就会扣两次费用，必须按 id 挡住。
  const [analysisRequesting, setAnalysisRequesting] = useState<Record<string, boolean>>({})
  // 分析失败必须说出来：点了没反应与"分析出问题"在界面上不能是同一种表现，
  // 否则学生只会以为按钮坏了，反复点，反复扣费。
  const [analysisError, setAnalysisError] = useState<string | null>(null)

  const requestAnalysis = async (messageId: string) => {
    if (!onRequestAnalysis) return
    setAnalysisRequesting((prev) => ({ ...prev, [messageId]: true }))
    setAnalysisError(null)
    try {
      const analysis = await onRequestAnalysis(messageId)
      if (analysis) setActiveAnalysis(analysis)
      else setAnalysisError('这句话暂时没能分析出来，可以再点一次重试')
    } finally {
      setAnalysisRequesting((prev) => {
        const next = { ...prev }
        delete next[messageId]
        return next
      })
    }
  }
  const [playingUserId, setPlayingUserId] = useState<string | null>(null)
  const userAudioRef = useRef<HTMLAudioElement | null>(null)
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const [translatingId, setTranslatingId] = useState<string | null>(null)

  const toggleTranslation = async (text: string, id: string) => {
    if (translations[id] !== undefined) {
      setTranslations((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      return
    }
    setTranslatingId(id)
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (!res.ok) throw new Error('translate failed')
      const data = await res.json()
      setTranslations((prev) => ({ ...prev, [id]: data.translation }))
    } catch (err) {
      console.warn('[ActiveChatView] 翻译失败:', err)
    } finally {
      setTranslatingId(null)
    }
  }

  const playUserAudio = (url: string, id: string) => {
    if (playingUserId === id) {
      userAudioRef.current?.pause()
      setPlayingUserId(null)
      return
    }
    userAudioRef.current?.pause()
    const audio = new Audio(url)
    audio.onended = () => setPlayingUserId(null)
    userAudioRef.current = audio
    audio.play().then(() => setPlayingUserId(id)).catch(() => setPlayingUserId(null))
  }

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight
    }
  }, [messages, isGeneratingResponse, interimTranscript])

  // 流式占位容器：assistant 消息已插入但还没有任何文本。
  // 它既是「回复即将出现」的唯一标志，也用于让 TypingBubble 让位（见渲染处）。
  const isStreamingPlaceholder = messages.some(
    (m) => m.role === 'assistant' && m.content.trim() === '',
  )

  return (
    <div className="flex flex-col h-[calc(100vh-150px)] bg-[#F5F6FA] px-6">
      {/* data-generating 是「这一轮回复还没结束」的唯一机器可读信号。
          此前外部（E2E）靠"三个跳动圆点是否消失"推断，而圆点只在流式文本到达前存在，
          第一个 delta 一到就消失——推断立刻失真，快照会抓到半句话。
          状态既然由组件持有，就应当由组件显式暴露，而不是让观察者去猜视觉。 */}
      <div
        ref={scrollContainerRef}
        data-generating={isGeneratingResponse ? 'true' : 'false'}
        className="flex-1 overflow-y-auto py-6 space-y-5 min-h-0"
      >
        {messages.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[#6B7280] text-sm">
            等待对话开始...
          </div>
        ) : (
          <>
            {messages.map((message) => {
              const isAI = message.role === 'assistant'
              const analysis = message.utteranceAnalysis
              // 流式占位消息：页面先 appendAssistant 一条空内容作为打字机容器，
              // 真正的"正在输入"由下方 TypingBubble 表达。若这里照常渲染，
              // 空气泡与 TypingBubble 会同时出现——也就是"两个对话框"。
              // 容器消息内容为空时不占据视觉，等首个 delta 落地再显形。
              if (isAI && message.content.trim() === '') return null
              return (
                <ChatBubble
                  key={message.id}
                  role={isAI ? 'ai' : 'user'}
                  text={message.content}
                  actions={
                    <>
                      {!isAI && message.isAnalyzing && (
                        <span className="flex items-center gap-1 mr-1" aria-label="分析中">
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                          <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                        </span>
                      )}
                      {/* 分析按钮对每条用户发言都可见：已分析的展示判定，没分析的
                          展示"可点"，点了才真正请求。隐藏按钮等于让学生以为这句没得分析——
                          而"没分析"和"分析了没问题"是两件事。 */}
                      {!isAI && !message.isAnalyzing && (analysis || onRequestAnalysis) && (
                        <ChatActionButton
                          ariaLabel={
                            analysis
                              ? (analysis.status === 'pass' ? '查看单句分析' : '查看纠错建议')
                              : '分析这句话'
                          }
                          title={
                            analysis
                              ? (analysis.status === 'pass' ? '查看单句分析' : '还能说得更好，点我看纠错建议')
                              : '分析这句话（语用 / 语法 / 表达）'
                          }
                          tone={analysis ? (analysis.status === 'pass' ? 'pass' : 'warn') : 'neutral'}
                          loading={Boolean(analysisRequesting[message.id])}
                          disabled={Boolean(analysisRequesting[message.id])}
                          onClick={() => {
                            if (analysis) {
                              setActiveAnalysis(analysis)
                              return
                            }
                            void requestAnalysis(message.id)
                          }}
                        >
                          <span className="text-xs font-bold">
                            {analysis ? (analysis.status === 'pass' ? '✓' : '!') : '?'}
                          </span>
                        </ChatActionButton>
                      )}
                      {!isAI && (analysis?.recordingUrl || message.recordingUrl) && (
                        <ChatActionButton
                          ariaLabel="播放我的录音"
                          onClick={() => playUserAudio((analysis?.recordingUrl ?? message.recordingUrl)!, message.id)}
                          tone={playingUserId === message.id ? 'primary' : 'neutral'}
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </ChatActionButton>
                      )}
                      {isAI && (
                        <ChatActionButton
                          ariaLabel={translations[message.id] !== undefined ? '收起中文翻译' : '翻译成中文'}
                          onClick={() => toggleTranslation(message.content, message.id)}
                          disabled={translatingId === message.id}
                          loading={translatingId === message.id}
                          tone={translations[message.id] !== undefined ? 'primary' : 'neutral'}
                        >
                          <Languages className="h-3.5 w-3.5" />
                        </ChatActionButton>
                      )}
                      {/* 门槛从「有没有 audioUrl」改成「这句话有没有内容」：
                          开场白由 initiate 直接给 audioUrl，所以一直有按钮；
                          后续回复走句子级 TTS，音频按段记在 audioUrls 上——
                          之前从不回写，按钮就整条消失（音频明明已经播放过）。
                          只要这条消息说了话，它就该能被重听。 */}
                      {isAI && message.content.trim() !== '' && (
                        <ChatActionButton
                          ariaLabel={
                            loadingMessageId === message.id
                              ? '正在准备 AI 语音'
                              : playingMessageId === message.id
                                ? '暂停 AI 语音'
                                : '播放 AI 语音'
                          }
                          onClick={() => onPlayAudio(
                            message.audioUrls ?? (message.audioUrl ? [message.audioUrl] : []),
                            message.content,
                            message.id,
                          )}
                          loading={loadingMessageId === message.id}
                          tone="audio"
                        >
                          {playingMessageId === message.id ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                        </ChatActionButton>
                      )}
                    </>
                  }
                >
                  {isAI && translations[message.id] !== undefined && (
                    <div className="mt-2.5 pt-2.5 border-t border-gray-200/70 text-[13px] leading-relaxed text-[#6B7280]">
                      {translations[message.id]}
                    </div>
                  )}
                </ChatBubble>
              )
            })}

            {/* 草稿气泡：录音中与收尾识别中都显示。
                收尾那 1.6s 的窗口里 recording 已经变 false，若只按 isRecording 判断，
                文字会在"刚说完"的瞬间消失，看起来像这一轮被丢掉了。 */}
            {(isRecording || isRecognizing) && interimTranscript && <InterimBubble text={interimTranscript} />}

            <div ref={messagesEndRef} />
          </>
        )}

        {/* 打字指示只代表「回复还没开始到字」：占位容器存在且仍为空时显示。
            一旦首个 delta 落地，容器变成正常气泡并自己增长，这里必须让位——
            否则同一条回复会同时出现「文字气泡 + 三个点气泡」两个对话框。 */}
        {isGeneratingResponse && isStreamingPlaceholder && <TypingBubble />}
      </div>

      {activeAnalysis && (
        <UtteranceAnalysisSheet
        key={activeAnalysis.id}
        analysis={activeAnalysis}
        onClose={() => setActiveAnalysis(null)}
        sceneGoal={sceneGoal}
        context={analysisContext}
      />
      )}

      {analysisError && (
        <div className="shrink-0 px-4 pb-1">
          <button
            type="button"
            onClick={() => setAnalysisError(null)}
            className="w-full text-left text-[11px] text-amber-600 bg-amber-50 rounded-lg px-3 py-1.5"
          >
            {analysisError}
          </button>
        </div>
      )}

      <div className="shrink-0 border-t border-gray-100 px-2 py-3 pb-4">
        <div className="relative text-center text-xs text-gray-500 mb-3">
          第 {currentRound} / {maxRounds} 轮
          {onStartVoiceCall && !isRoundLimitReached && (
            <button
              type="button"
              onClick={onStartVoiceCall}
              className="absolute right-0 -top-2 flex h-8 items-center gap-1.5 rounded-full border border-[#4F7CF0]/30 bg-white px-3 text-xs font-medium text-[#4F7CF0] shadow-sm transition-colors hover:bg-[#4F7CF0]/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7CF0]/40"
              data-testid="voice-entry-button"
              aria-label={voiceSuspended ? '继续语音通话' : '进入语音通话模式'}
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              {voiceSuspended ? '继续语音' : '语音通话'}
            </button>
          )}
        </div>

        {isRoundLimitReached ? (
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
          </div>
        ) : (
          <AudioInputBar
            isRecording={isRecording}
            isRecognizing={isRecognizing || false}
            isAssessing={isAssessing}
            onStartRecording={onStartRecording}
            onStopRecording={onStopRecording}
            onSendText={onSendText}
            isGeneratingResponse={isGeneratingResponse}
            disabledReason={error}
            defaultMode={inputMode}
            onModeChange={onInputModeChange}
          />
        )}
      </div>
    </div>
  )
}
