import type { DifficultyLevel } from '@/lib/conversation/difficulty-classifier'

/**
 * 朗读的「声音属性」。
 *
 * 第一性原理：凡是会改变合成音频内容的参数（音色、语速/难度），都必须整体
 * 参与缓存键——同一句文本在 easy 与 hard 下是两段不同的 mp3。若只按 text+voice
 * 缓存，难度一改就命中旧音频，语速永远停在第一次合成的那一档。
 * 所以这里不把 difficultyLevel 当可选旁路参数，而是让 profile 成为调用方
 * 必须显式给出的一等输入，缓存与请求都从同一个 profile 派生。
 */
export interface SpeechProfile {
  voice?: string
  difficultyLevel?: DifficultyLevel
}

export const DEFAULT_SPEECH_VOICE = 'en-US-AriaNeural'
export const DEFAULT_DIFFICULTY: DifficultyLevel = 'medium'

export function normalizeSpeechProfile(profile: SpeechProfile = {}): Required<SpeechProfile> {
  return {
    voice: profile.voice || DEFAULT_SPEECH_VOICE,
    difficultyLevel: profile.difficultyLevel || DEFAULT_DIFFICULTY,
  }
}

/** profile 的稳定序列化，供缓存键使用。 */
export function speechProfileKey(profile: SpeechProfile = {}): string {
  const n = normalizeSpeechProfile(profile)
  return n.voice + '\u0000' + n.difficultyLevel
}

/**
 * 预热服务端 TTS 连接池（幂等）。
 *
 * 为什么要有它：Azure 合成的耗时几乎全在「建立合成会话」的握手（实测首包
 * 1.3–7.7s，复用连接后 0.27–0.47s）。页面进入时用户还没开口，是纯空档，
 * 用它把连接建好，第一句就能立刻开口。失败静默——预热只是优化。
 */
export async function warmUpSpeech(voice?: string): Promise<boolean> {
  try {
    const res = await fetch('/api/open-test/speech/warmup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(voice ? { voice } : {}),
      // 预热不该影响页面其它请求，也不该被 abort 牵连。
      keepalive: true,
    })
    if (!res.ok) return false
    const data = await res.json()
    return Boolean(data?.warmed)
  } catch {
    return false
  }
}

/** 调用 TTS API 生成老师发音，返回可播放的 audioUrl；失败返回 null */
export async function generateSpeech(
  text: string,
  profile: SpeechProfile = {},
): Promise<string | null> {
  const { voice, difficultyLevel } = normalizeSpeechProfile(profile)
  try {
    const res = await fetch('/api/open-test/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, difficultyLevel }),
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.audioUrl || null
  } catch (err) {
    console.warn('[tts-client] TTS 请求失败:', err)
    return null
  }
}
