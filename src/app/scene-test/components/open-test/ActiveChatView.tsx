'use client'

import { useRef, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Play, Pause, CheckCircle, Volume2, Languages } from 'lucide-react'
import { ActiveChatViewProps } from './types'
import AudioInputBar from '@/components/AudioInputBar'
import UtteranceAnalysisSheet from '@/app/scene/[sceneId]/learn/[subSceneId]/components/UtteranceAnalysisSheet'

export default function ActiveChatView({
  messages,
  currentRound,
  maxRounds,
  isRecording,
  isRecognizing,
  isAssessing,
  isGeneratingResponse,
  playingMessageIndex,
  error,
  isRoundLimitReached,
  onStartRecording,
  onStopRecording,
  onPlayAudio,
  onSendText,
  onSubmitEvaluation,
  messagesEndRef,
  onBack,
  interimTranscript
}: ActiveChatViewProps & { interimTranscript?: string }) {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [activeAnalysis, setActiveAnalysis] = useState<import('@/types').UtteranceAnalysis | null>(null)
  const [playingUserIndex, setPlayingUserIndex] = useState<number | null>(null)
  const userAudioRef = useRef<HTMLAudioElement | null>(null)
  const [translations, setTranslations] = useState<Record<number, string>>({})
  const [translatingIndex, setTranslatingIndex] = useState<number | null>(null)

  const toggleTranslation = async (text: string, index: number) => {
    if (translations[index] !== undefined) {
      setTranslations((prev) => { const next = { ...prev }; delete next[index]; return next })
      return
    }
    setTranslatingIndex(index)
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (!res.ok) throw new Error('translate failed')
      const data = await res.json()
      setTranslations((prev) => ({ ...prev, [index]: data.translation }))
    } catch (err) {
      console.warn('[ActiveChatView] 翻译失败:', err)
    } finally {
      setTranslatingIndex(null)
    }
  }

  const playUserAudio = (url: string, index: number) => {
    if (playingUserIndex === index) {
      userAudioRef.current?.pause()
      setPlayingUserIndex(null)
      return
    }
    userAudioRef.current?.pause()
    const audio = new Audio(url)
    audio.onended = () => setPlayingUserIndex(null)
    userAudioRef.current = audio
    audio.play().then(() => setPlayingUserIndex(index)).catch(() => setPlayingUserIndex(null))
  }

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight
    }
  }, [messages, isGeneratingResponse, interimTranscript])

  return (
    <div className="flex flex-col h-[calc(100vh-150px)] bg-[#F5F6FA] px-6">

      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto  py-6 space-y-5 min-h-0"
      >
        {messages.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[#6B7280] text-sm">
            等待对话开始...
          </div>
        ) : (
          <>
            {messages.map((message, index) => (
              <motion.div
                key={index}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
                className={`flex ${message.role === 'assistant' ? 'justify-start' : 'justify-end'}`}
              >
                <div className="max-w-[85%]">
                  <div className={`text-[10px] mb-1 ${message.role === 'assistant' ? 'text-gray-400' : 'text-right text-gray-400'}`}>
                    {message.role === 'assistant' ? 'AI 助手' : '我'}
                  </div>
                  
                  <div className={`px-5 py-4 rounded-2xl text-sm shadow-sm transition-all duration-300 ${
                    message.role === 'assistant' 
                      ? 'bg-white border border-gray-100 text-[#1F2937] rounded-bl-md hover:shadow-md' 
                      : 'bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8] text-white rounded-br-md shadow-md hover:shadow-lg'
                  }`}>
                    <p className="leading-relaxed">{message.content}</p>
                    {message.role === 'assistant' && translations[index] !== undefined && (
                      <div className="mt-2.5 pt-2.5 border-t border-gray-200/70 text-[13px] leading-relaxed text-[#6B7280]">
                        {translations[index]}
                      </div>
                    )}
                  </div>
                  {/* 气泡下方工具条：沿用 TalkMe 的排布，保留我们的视觉风格 */}
                  <div className={`flex items-center gap-1.5 mt-1.5 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    {message.role === 'user' && message.isAnalyzing && (
                      <span className="flex items-center gap-1 mr-1" aria-label="分析中">
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                      </span>
                    )}
                    {message.role === 'user' && message.utteranceAnalysis && (
                      <button
                        type="button"
                        title={message.utteranceAnalysis.status === 'pass' ? '查看单句分析' : '还能说得更好，点我看纠错建议'}
                        onClick={() => setActiveAnalysis(message.utteranceAnalysis!)}
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shadow-sm transition-transform hover:scale-110 ${
                          message.utteranceAnalysis.status === 'pass'
                            ? 'bg-green-100 text-green-600 border border-green-200'
                            : 'bg-amber-100 text-amber-600 border border-amber-200'
                        }`}
                      >
                        {message.utteranceAnalysis.status === 'pass' ? '✓' : '!'}
                      </button>
                    )}
                    {message.role === 'user' && message.utteranceAnalysis?.recordingUrl && (
                      <button
                        type="button"
                        title="播放我的录音"
                        onClick={() => playUserAudio(message.utteranceAnalysis!.recordingUrl!, index)}
                        className={`w-7 h-7 rounded-full flex items-center justify-center shadow-sm bg-gray-50 hover:bg-gray-100 ${
                          playingUserIndex === index ? 'text-[#4F7CF0]' : 'text-gray-500'
                        }`}
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {message.role === 'assistant' && (
                      <button
                        type="button"
                        title={translations[index] !== undefined ? '收起翻译' : '翻译成中文'}
                        onClick={() => toggleTranslation(message.content, index)}
                        disabled={translatingIndex === index}
                        className={`w-7 h-7 rounded-full flex items-center justify-center shadow-sm ${
                          translations[index] !== undefined
                            ? 'bg-[#4F7CF0] text-white'
                            : 'bg-gray-50 text-gray-500 hover:bg-gray-100'
                        } disabled:opacity-50`}
                      >
                        {translatingIndex === index ? (
                          <span className="w-3 h-3 border-2 border-gray-300 border-t-[#4F7CF0] rounded-full animate-spin" />
                        ) : (
                          <Languages className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    {message.role === 'assistant' && message.audioUrl && (
                      <button
                        type="button"
                        title="播放 AI 语音"
                        onClick={() => onPlayAudio(message.audioUrl!, index)}
                        className={`w-7 h-7 rounded-full flex items-center justify-center shadow-sm bg-blue-50 hover:bg-blue-100 ${
                          playingMessageIndex === index ? 'text-[#7B5FE8]' : 'text-[#4F7CF0]'
                        }`}
                      >
                        {playingMessageIndex === index ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            ))}
            
            {isRecording && interimTranscript && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex justify-end"
              >
                <div className="max-w-[80%]">
                  <div className="text-[10px] text-right text-gray-400 mb-1">识别中...</div>
                  <div className="px-4 py-3 rounded-2xl text-sm bg-gray-100 text-gray-500 rounded-br-md border border-dashed border-gray-300">
                    <p className="leading-relaxed">{interimTranscript}</p>
                  </div>
                </div>
              </motion.div>
            )}
            
            <div ref={messagesEndRef} />
          </>
        )}

        {isGeneratingResponse && (
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex justify-start"
          >
            <div className="max-w-[85%] px-4 py-3 rounded-2xl bg-white border border-gray-100 text-[#1F2937] rounded-bl-md shadow-sm">
              <div className="flex items-center space-x-2">
                <div className="flex space-x-1">
                  <div className="w-2 h-2 bg-[#4F7CF0] rounded-full animate-bounce" style={{ animationDelay: '0s' }}></div>
                  <div className="w-2 h-2 bg-[#4F7CF0] rounded-full animate-bounce" style={{ animationDelay: '0.1s' }}></div>
                  <div className="w-2 h-2 bg-[#4F7CF0] rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></div>
                </div>
                <span className="text-xs text-[#4F7CF0] font-medium">AI 正在输入...</span>
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {activeAnalysis && (
        <UtteranceAnalysisSheet analysis={activeAnalysis} onClose={() => setActiveAnalysis(null)} />
      )}

      <div className="shrink-0 border-t border-gray-100 px-2 py-3 pb-4">
        <div className="text-center text-xs text-gray-500 mb-3">
          第 {currentRound} / {maxRounds} 轮
        </div>

        {isRoundLimitReached ? (
          <div className="flex flex-col items-center gap-3">
            <div className="text-center">
              <p className="text-sm font-medium text-[#1F2937] mb-1">
                对话已完成
              </p>
              <p className="text-xs text-[#6B7280]">
                点击按钮提交对话进行评测
              </p>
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
            interimTranscript={interimTranscript}
            disabledReason={error}
          />
        )}
      </div>
    </div>
  )
}
