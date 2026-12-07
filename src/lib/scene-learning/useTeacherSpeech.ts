'use client'

import { useCallback, useState } from 'react'
import { generateSpeech } from '@/lib/scene-learning/tts-client'

/**
 * 老师发音（TTS）播放 hook。
 *
 * 第一性原理：合成结果只取决于文本，与哪个组件实例、弹层开没开无关。
 * 所以缓存必须放在模块作用域，而不是组件 state——
 * 放在 state 里，弹层一关一开就是新的 Map，同一句话要重新合成一次（白花一次请求与等待）。
 *
 * 加载标记同理：加载态属于"被点的那一个按钮"，不属于"这段文本"。
 * 用文本当标记，页面上两处出现同一句时两个按钮会一起转圈；
 * 所以调用方传条目 id，hook 只认 id。
 */
const urlCache = new Map<string, string>()

export function useTeacherSpeech() {
  const [loadingId, setLoadingId] = useState<string | null>(null)

  const playTeacher = useCallback(async (text: string, rate = 1, id?: string) => {
    const key = text.trim()
    if (!key) return
    const marker = id || key
    setLoadingId(marker)
    try {
      let url = urlCache.get(key) ?? null
      if (!url) {
        url = await generateSpeech(key)
        if (!url) return
        urlCache.set(key, url)
      }
      const audio = new Audio(url)
      audio.playbackRate = rate
      await audio.play()
    } catch (err) {
      console.warn('[useTeacherSpeech] 老师发音播放失败:', err)
    } finally {
      setLoadingId((current) => (current === marker ? null : current))
    }
  }, [])

  /** 某个按钮是否正在合成中 */
  const isLoading = useCallback((id: string) => loadingId === id, [loadingId])

  return { playTeacher, loadingId, isLoading }
}
