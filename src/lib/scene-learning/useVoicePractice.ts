'use client'

import { useCallback, useState } from 'react'
import { ensureSpeechUrl, playAudioUrl, stopSpeech } from './speech-player'
import { assessPronunciationFromAudio, type PronunciationAudioInput } from './utterance-analysis-client'
import type { UtteranceAnalysis } from '@/types'

type PronunciationResult = Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'>

/**
 * 语音练习能力层：自动朗读 + 发音评估。
 *
 * 自主练习与 AI 对话共用同一个 hook，行为完全一致；
 * AI 对话多出来的覆盖判定/证据核实属于编排层，不进这里。
 */
export function useVoicePractice() {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [loadingId, setLoadingId] = useState<string | null>(null)

  /** 播放服务端已生成音频的 AI 回复。 */
  const playUrl = useCallback((audioUrl: string, id: string, rate = 1) => {
    playAudioUrl(audioUrl, { key: id, rate, onStateChange: setPlayingId })
  }, [])

  /** 文本 → TTS 合成 → 自动播放（未预生成音频的链路用）。 */
  const speak = useCallback(async (text: string, id: string, rate = 1) => {
    const key = text.trim()
    if (!key) return
    setLoadingId(id)
    try {
      const url = await ensureSpeechUrl(key)
      if (!url) return
      playAudioUrl(url, { key: id, rate, onStateChange: setPlayingId })
    } catch (err) {
      console.warn('[useVoicePractice] 朗读失败:', err)
    } finally {
      setLoadingId((cur) => (cur === id ? null : cur))
    }
  }, [])

  const stop = useCallback(() => { stopSpeech(); setPlayingId(null) }, [])

  /** 发音评估：references 为空时用识别文本自对齐，有值时按跟读目标对齐。 */
  const assess = useCallback(async (
    input: PronunciationAudioInput & { references?: string[] }
  ): Promise<PronunciationResult | null> => {
    return assessPronunciationFromAudio(input)
  }, [])

  return { playUrl, speak, stop, assess, playingId, loadingId }
}
