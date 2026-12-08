'use client'

import { useCallback, useRef, useState } from 'react'
import { ensureSpeechUrl, playAudioUrl, stopSpeech } from './speech-player'
import { createNarration, type Narration } from './streaming-narration'
import type { SpeechProfile } from './tts-client'
import { assessPronunciationFromAudio, type PronunciationAudioInput } from './utterance-analysis-client'
import type { UtteranceAnalysis } from '@/types'

type PronunciationResult = Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'>

/**
 * 语音练习能力层：自动朗读 + 发音评估。
 *
 * 自主练习与 AI 对话共用同一个 hook，行为完全一致；
 * AI 对话多出来的覆盖判定/证据核实属于编排层，不进这里。
 *
 * 朗读有两种形态，统一通过本 hook 管理，页面无需自己碰 Audio：
 *  - playUrl / speak：单条音频（服务端已生成 or 文本即时合成）
 *  - startStreaming：句子级流水线（切句→逐句合成→按序播放），供 LLM 流式回复用
 *
 * profile（音色+难度语速）由调用页面传入：难度是这次练习的属性，不是文本的属性，
 * 所以必须从页面一路传到合成请求与缓存键，不能各层各自默认。
 */
export function useVoicePractice(profile: SpeechProfile = {}) {
  const { voice, difficultyLevel } = profile
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const narrationRef = useRef<Narration | null>(null)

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
      const url = await ensureSpeechUrl(key, { voice, difficultyLevel })
      if (!url) return
      playAudioUrl(url, { key: id, rate, onStateChange: setPlayingId })
    } catch (err) {
      console.warn('[useVoicePractice] 朗读失败:', err)
    } finally {
      setLoadingId((cur) => (cur === id ? null : cur))
    }
  }, [voice, difficultyLevel])

  /**
   * 启动句子级流式朗读流水线。
   * @param onText 打字机回调，参数是累积全文
   * @returns Narration 控制器（push / finish / abort），交给 runStreamingNarration 驱动
   */
  const startStreaming = useCallback((onText: (fullText: string) => void): Narration => {
    narrationRef.current?.abort()
    const narration = createNarration({
      synthesize: async (sentence) => ensureSpeechUrl(sentence, { voice, difficultyLevel }),
      play: (url, onDone) => playAudioUrl(url, { key: url, onDone, onStateChange: setPlayingId }),
      clear: () => { stopSpeech(); setPlayingId(null) },
      onText,
    })
    narrationRef.current = narration
    return narration
  }, [voice, difficultyLevel])

  const stop = useCallback(() => {
    narrationRef.current?.abort()
    narrationRef.current = null
    stopSpeech()
    setPlayingId(null)
  }, [])

  /** 发音评估：references 为空时用识别文本自对齐，有值时按跟读目标对齐。 */
  const assess = useCallback(async (
    input: PronunciationAudioInput & { references?: string[] }
  ): Promise<PronunciationResult | null> => {
    return assessPronunciationFromAudio(input)
  }, [])

  return { playUrl, speak, startStreaming, stop, assess, playingId, loadingId }
}
