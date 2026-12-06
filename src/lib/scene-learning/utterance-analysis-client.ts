import type { UtteranceAnalysis, PronunciationAssessmentResult } from '@/types'

export interface AnalyzeUtterancePayload {
  userText: string
  sceneContext?: string
  aiMessage?: string
  conversationHistory?: { role: string; content: string }[]
  pronunciation?: PronunciationAssessmentResult
  pronunciationBasis?: 'self' | 'target'
  recordingUrl?: string
}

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
      body: JSON.stringify(payload),
    })
    if (!res.ok) return null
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
}

/**
 * 用捕获到的 PCM 做发音评估，返回可合并进 UtteranceAnalysis 的字段。
 * 第一性原理：自由回答没有标准答案，用用户自己识别出的文本做自对齐；
 * 极短音频（<10KB）降级跳过，避免 Azure 误判。
 * 这是 AIDialogueStage 已验证模式的共享版，供各对话页面复用。
 */
export async function assessPronunciationFromAudio(
  input: PronunciationAudioInput
): Promise<Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'> | null> {
  const { pcmBlob, transcript, playableUrl } = input
  const base = { recordingUrl: playableUrl }
  if (pcmBlob.size < 10 * 1024) {
    console.log('[assessPronunciation] 音频过短，跳过发音评估:', pcmBlob.size)
    return base
  }
  try {
    const formData = new FormData()
    formData.append('audio', pcmBlob, 'recording.pcm')
    formData.append('referenceText', transcript)
    formData.append('sampleRate', '16000')
    const res = await fetch('/api/speech/pronunciation-assessment', { method: 'POST', body: formData })
    if (!res.ok) return base
    const result = await res.json()
    if (result.pronunciationScore === undefined) return base
    const pronunciation: PronunciationAssessmentResult = {
      accuracyScore: result.accuracyScore,
      fluencyScore: result.fluencyScore,
      prosodyScore: result.prosodyScore || 0,
      completenessScore: result.completenessScore,
      pronunciationScore: result.pronunciationScore,
      wordFeedback: result.wordFeedback || [],
    }
    return { pronunciation, pronunciationBasis: 'self', recordingUrl: playableUrl }
  } catch (err) {
    console.warn('[assessPronunciation] 发音评估失败，降级仅保留表达分析:', err)
    return base
  }
}
