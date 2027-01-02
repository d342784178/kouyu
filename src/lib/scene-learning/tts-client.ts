import type { DifficultyLevel } from '@/lib/conversation/difficulty-classifier'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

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

/**
 * 朗读失败的诊断账本。
 *
 * 第一性原理：朗读是**增强能力**——它挂了对话照常可用，所以不能抛错把主流程打断；
 * 但「整段朗读都不可用」与「这句话本来就没有音频」在返回值上完全一样（都是 null），
 * 静默之后用户只听到没声音、开发者只看到一串 400，两边都不知道这属于同一件事。
 * 所以失败必须留下可辨识的痕迹：计数 + 最后一次原因，并且只报一次摘要，不逐句刷屏。
 *
 * 计数放在模块作用域：一次 AI 回复会被切成多句、跨越多次 generateSpeech 调用，
 * 「偶发一句失败」与「整段全失败」只能靠跨调用的累计次数区分。
 */
export interface SpeechFailure {
  /** 失败原因：优先用服务端稳定 code（如 INVALID_DIFFICULTY），否则 HTTP 状态或网络错误。 */
  reason: string
  /** 累计失败次数（从 1 起）；同一段回复里持续增长说明是链路故障而非单句问题。 */
  count: number
  /** 触发失败的文本片段（截断），用于对照是谁在合成。 */
  text: string
}

let speechFailureCount = 0
let lastSpeechFailure: SpeechFailure | null = null

/** 读最近一次朗读失败（无失败为 null）。仅用于排查与单测，渲染不依赖它。 */
export function getSpeechFailure(): SpeechFailure | null {
  return lastSpeechFailure
}

/** 仅供测试：清空失败账本。 */
export function resetSpeechFailureForTest(): void {
  speechFailureCount = 0
  lastSpeechFailure = null
}

/**
 * 记一次失败，并按「首句必报、之后每 10 次补一条进度」的密度打日志。
 *
 * 为什么不是每句都报：一次回复十几句时，整段失效会刷出十几条同样的 warn，
 * 反而把真正的第一因（第一条 400 的 status/code）埋掉；
 * 为什么不是只报一次：长会话里前后两次故障会被并成一条，排查时无法判断是否复发。
 */
function recordSpeechFailure(reason: string, text: string): void {
  speechFailureCount += 1
  lastSpeechFailure = { reason, count: speechFailureCount, text: text.slice(0, 60) }
  if (speechFailureCount === 1 || speechFailureCount % 10 === 0) {
    console.warn(
      '[tts-client] 朗读合成失败（朗读是增强能力，对话继续）:',
      JSON.stringify({ reason, count: speechFailureCount, text: lastSpeechFailure.text }),
    )
  }
}

/**
 * 调用 TTS API 生成老师发音，返回可播放的 audioUrl；失败返回 null。
 *
 * 失败路径必须区分「服务端拒绝」（4xx/5xx，带稳定 code）与「网络/解析异常」：
 * 前者通常是调用方把非法难度之类的东西带到了边界上，后者是链路抖动，
 * 两者的排查方向完全不同，混成一个 null 就等于把线索丢掉。
 */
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
    if (!res.ok) {
      if (await handleQuotaResponse(res)) {
        recordSpeechFailure('QUOTA_EXCEEDED', text)
        return null
      }
      // 服务端错误体是稳定结构 { error, code }；读不到就退回状态码，绝不静默。
      const payload = await res.json().catch(() => null)
      const code = typeof payload?.code === 'string' ? payload.code : `HTTP_${res.status}`
      recordSpeechFailure(code, text)
      return null
    }
    const data = await res.json()
    if (!data?.audioUrl) {
      recordSpeechFailure('MISSING_AUDIO_URL', text)
      return null
    }
    return data.audioUrl
  } catch (err) {
    recordSpeechFailure('NETWORK_' + (err instanceof Error ? err.message : String(err)), text)
    return null
  }
}
