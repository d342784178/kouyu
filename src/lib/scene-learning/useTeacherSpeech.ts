'use client'

import { useCallback, useState } from 'react'
import { ensureSpeechUrl, playAudioUrl } from './speech-player'
import type { SpeechProfile } from './tts-client'

/**
 * 老师发音（TTS）播放 hook —— 单句分析弹层的手动点读入口。
 *
 * 能力层（缓存 + 播放互斥）在 speech-player.ts 单一真源，本 hook 只保留
 * "被点按钮的 loading 态"这一 UI 关注点：loading 属于条目 id，不属于文本，
 * 否则同页两处相同文本会一起转圈。
 */
export function useTeacherSpeech(profile: SpeechProfile = {}) {
  const { voice, difficultyLevel } = profile
  const [loadingId, setLoadingId] = useState<string | null>(null)

  const playTeacher = useCallback(async (text: string, rate = 1, id?: string) => {
    const key = text.trim()
    if (!key) return
    const marker = id || key
    setLoadingId(marker)
    try {
      const url = await ensureSpeechUrl(key, { voice, difficultyLevel })
      if (!url) return
      playAudioUrl(url, { key: marker, rate })
    } catch (err) {
      console.warn('[useTeacherSpeech] 老师发音播放失败:', err)
    } finally {
      setLoadingId((current) => (current === marker ? null : current))
    }
  }, [voice, difficultyLevel])

  /** 某个按钮是否正在合成中 */
  const isLoading = useCallback((id: string) => loadingId === id, [loadingId])

  return { playTeacher, loadingId, isLoading }
}
