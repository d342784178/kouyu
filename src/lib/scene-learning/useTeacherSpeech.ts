'use client'

import { useState, useCallback } from 'react'
import { generateSpeech } from '@/lib/scene-learning/tts-client'

/**
 * 老师发音（TTS）播放 hook：同一文本缓存 URL，避免重复合成。
 * 供分析卡的整句复读和单词教练卡共用。
 */
export function useTeacherSpeech() {
  const [urlMap, setUrlMap] = useState<Record<string, string>>({})
  const [loadingKey, setLoadingKey] = useState<string | null>(null)

  const playTeacher = useCallback(async (text: string, rate = 1) => {
    if (!text.trim()) return
    setLoadingKey(text)
    try {
      let url: string | null = urlMap[text] ?? null
      if (!url) {
        url = await generateSpeech(text)
        if (!url) return
        setUrlMap((prev) => ({ ...prev, [text]: url! }))
      }
      const audio = new Audio(url)
      audio.playbackRate = rate
      await audio.play()
    } catch (err) {
      console.warn('[useTeacherSpeech] 老师发音播放失败:', err)
    } finally {
      setLoadingKey(null)
    }
  }, [urlMap])

  return { playTeacher, loadingKey }
}
