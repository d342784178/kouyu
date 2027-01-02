import type { UtteranceAnalysis, PronunciationAssessmentResult } from '@/types'
import { MIN_PCM_BYTES_FOR_ASSESSMENT, pickPronunciationReference } from './utterance'
import type { AnalyzeUtterancePayload } from './utterance-context'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

// 请求体的形状由 utterance-context 定义（与"分析需要什么上下文"同一处真源），
// 这里只做再导出，避免调用方出现第二份定义。
export type { AnalyzeUtterancePayload }

/**
 * 请求单句即时分析。分析失败返回 null，调用方据此决定是否降级，
 * 保证主对话流程不被分析接口的失败拖垮。
 */
export async function analyzeUtterance(
  payload: AnalyzeUtterancePayload
): Promise<UtteranceAnalysis | null> {
  try {
    const res = await fetch('/api/utterance-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, locale: getClientLocale() }),
    })
    if (!res.ok) {
      await handleQuotaResponse(res)
      return null
    }
    return (await res.json()) as UtteranceAnalysis
  } catch (error) {
    console.error('[analyzeUtterance] 分析请求失败:', error)
    return null
  }
}

export interface PronunciationAudioInput {
  pcmBlob: Blob
  transcript: string
  playableUrl?: string
  /** 跟读目标句列表；为空时用识别文本自对齐（自由回答）。 */
  references?: string[]
  /**
   * 这段 PCM 的实际采样率（默认 16000）。
   * 必须由采集端上报：AudioContext({sampleRate:16000}) 只是"请求"，浏览器可以忽略，
   * 真实值可能是 48000/44100。按 16k 解释 48k 字节 = 时长变 1/3、音高变 3 倍，
   * 评估分数会全错，而接口仍然是 200 —— 静默错误比报错更难发现。
   */
  sampleRate?: number
}

/**
 * 底层能力：发一次发音评估请求，返回原始响应（含 recognizedText）；失败抛错。
 * 这是 formData 拼装 + 结果解析的唯一真源。
 * - 对话页通过 assessPronunciationFromAudio 使用（吞错降级）
 * - 服务端识别模式（useSpeechRecognition）直接使用，因为它还要拿 recognizedText 并在失败时降级到普通识别
 */
export async function requestPronunciationAssessment(
  pcmBlob: Blob,
  referenceText: string,
  sampleRate = 16000,
): Promise<{ success: boolean; recognizedText?: string; assessment: PronunciationAssessmentResult | null; error?: string; status?: number }> {
  const formData = new FormData()
  formData.append('audio', pcmBlob, 'recording.pcm')
  formData.append('referenceText', referenceText)
  formData.append('sampleRate', String(sampleRate))
  const res = await fetch('/api/speech/pronunciation-assessment', { method: 'POST', body: formData })
  if (!res.ok) {
    const quotaExceeded = await handleQuotaResponse(res)
    let msg = quotaExceeded ? '语音额度已用完' : '发音评估失败'
    if (!quotaExceeded) {
      try {
        const data = await res.json()
        msg = data.error || msg
      } catch (_) {
        msg = '发音评估失败 (HTTP ' + res.status + ')'
      }
    }
    const err = new Error(msg) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  const result = await res.json()
  const assessment = toPronunciationAssessment(result)
  return {
    success: result.success === true && assessment !== null,
    recognizedText: typeof result.recognizedText === 'string' ? result.recognizedText : undefined,
    assessment,
    error: result.error,
  }
}

/** 把评估接口原始响应映射为强类型结果；无 pronunciationScore 返回 null。 */
export function toPronunciationAssessment(result: any): PronunciationAssessmentResult | null {
  if (!result || result.pronunciationScore === undefined) return null
  return {
    accuracyScore: result.accuracyScore,
    fluencyScore: result.fluencyScore,
    prosodyScore: result.prosodyScore || 0,
    completenessScore: result.completenessScore,
    pronunciationScore: result.pronunciationScore,
    wordFeedback: result.wordFeedback || [],
  }
}

/**
 * 发音评估能力层（单一真源）：所有对话页面共用。
 * 第一性原理：评估只取决于 PCM + 对齐基准，与页面无关。
 * - references 为空 → 用用户识别出的文本自对齐（basis='self'）
 * - references 非空 → pickPronunciationReference 选高度重合的目标句对齐（basis='target'）
 * 极短音频（<10KB）降级跳过，避免 Azure 误判。
 */
export async function assessPronunciationFromAudio(
  input: PronunciationAudioInput
): Promise<Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'> | null> {
  const { pcmBlob, transcript, playableUrl, references = [], sampleRate = 16000 } = input
  const base = { recordingUrl: playableUrl }
  if (pcmBlob.size < MIN_PCM_BYTES_FOR_ASSESSMENT) {
    console.log('[assessPronunciation] 音频过短，跳过发音评估:', pcmBlob.size)
    return base
  }
  const { text: referenceText, basis } = pickPronunciationReference(transcript, references)
  try {
    const { assessment } = await requestPronunciationAssessment(pcmBlob, referenceText, sampleRate)
    if (!assessment) return base
    return { pronunciation: assessment, pronunciationBasis: basis, recordingUrl: playableUrl }
  } catch (err) {
    console.warn('[assessPronunciation] 发音评估失败，降级仅保留表达分析:', err)
    return base
  }
}
