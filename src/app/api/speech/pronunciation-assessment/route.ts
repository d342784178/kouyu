import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { TARGET_SPEECH } from '@/i18n/target-speech'
import * as sdk from 'microsoft-cognitiveservices-speech-sdk'
import type { PronunciationAssessmentResult, WordFeedback } from '@/types'
import { audioSecondsFromPcm, recordUsage } from '@/lib/usage/context'
import { clampSampleRate } from '@/lib/usage/sampling'

export const runtime = 'nodejs'

/**
 * 发音评估 API
 * 使用 Azure Speech SDK 的 Pronunciation Assessment 功能评估用户发音
 * POST /api/speech/pronunciation-assessment
 * Body: FormData { audio: Blob(.pcm), referenceText: string, sampleRate?: string }
 */
export const POST = withAuth(async (request, user) => {
  const usageBase = { userId: user.id, capability: 'pronunciation' as const, provider: 'azure', route: '/api/speech/pronunciation-assessment' }
  try {
    const formData = await request.formData()
    const audioFile = formData.get('audio') as File | null
    const referenceText = formData.get('referenceText') as string | null
    const sampleRate = clampSampleRate(formData.get('sampleRate'))

    if (!audioFile) {
      return NextResponse.json({ error: '音频数据不能为空' }, { status: 400 })
    }

    if (!referenceText || !referenceText.trim()) {
      return NextResponse.json({ error: '目标文本不能为空' }, { status: 400 })
    }

    const subscriptionKey = process.env.AZURE_SPEECH_KEY
    const serviceRegion = process.env.AZURE_SPEECH_REGION || 'eastus'

    if (!subscriptionKey) {
      return NextResponse.json({ error: 'Azure Speech 密钥未配置' }, { status: 500 })
    }

    const pcmBuffer = Buffer.from(await audioFile.arrayBuffer())
    console.log('[发音评估] 收到 PCM 数据，大小:', pcmBuffer.length, 'bytes，采样率:', sampleRate)
    console.log('[发音评估] 目标文本:', referenceText)

    // 验证音频数据大小
    const minAudioSize = 10 * 1024  // 最小 10KB
    const maxAudioSize = 1000 * 1024  // 最大 1000KB
    
    if (pcmBuffer.length < minAudioSize) {
      console.error('[发音评估] 音频数据过小:', pcmBuffer.length/1024, 'KB')
      return NextResponse.json({ error: '语音长度过短，请重新输入' }, { status: 400 })
    }
    
    if (pcmBuffer.length > maxAudioSize) {
      console.error('[发音评估] 音频数据过大:', pcmBuffer.length/1024, 'KB')
      return NextResponse.json({ error: `音频数据过大，请录制不超过 ${maxAudioSize/1024}KB 的内容, 当前大小: ${pcmBuffer.length/1024}KB` }, { status: 400 })
    }

    // 创建 SDK 配置
    const speechConfig = sdk.SpeechConfig.fromSubscription(subscriptionKey, serviceRegion)
    speechConfig.speechRecognitionLanguage = TARGET_SPEECH.language
    // 设置 10 秒超时
    speechConfig.setProperty(sdk.PropertyId.SpeechServiceConnection_InitialSilenceTimeoutMs, '10000')
    speechConfig.setProperty(sdk.PropertyId.SpeechServiceConnection_EndSilenceTimeoutMs, '10000')

    // 创建发音评估配置
    const pronunciationConfig = new sdk.PronunciationAssessmentConfig(
      referenceText.trim(),
      sdk.PronunciationAssessmentGradingSystem.HundredMark,
      sdk.PronunciationAssessmentGranularity.Phoneme,
      true // enableMiscue - 启用错读检测
    )
    pronunciationConfig.phonemeAlphabet = 'IPA'

    // 创建 push stream，接收原始 PCM（16kHz 单声道 16bit）
    const pushStream = sdk.AudioInputStream.createPushStream(
      sdk.AudioStreamFormat.getWaveFormatPCM(sampleRate, 16, 1)
    )
    pushStream.write(pcmBuffer.buffer.slice(pcmBuffer.byteOffset, pcmBuffer.byteOffset + pcmBuffer.byteLength))
    pushStream.close()

    const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream)
    const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig)

    // 应用发音评估配置
    pronunciationConfig.applyTo(recognizer)

    const result = await new Promise<sdk.SpeechRecognitionResult>((resolve, reject) => {
      recognizer.recognizeOnceAsync(
        (res) => { recognizer.close(); resolve(res) },
        (err) => { recognizer.close(); reject(new Error(String(err))) }
      )
    })

    console.log('[发音评估] 结果:', result.reason === sdk.ResultReason.RecognizedSpeech)
  console.log('[发音评估] 结果:', result.json)
    await recordUsage({
      ...usageBase,
      unit: 'seconds',
      quantity: audioSecondsFromPcm(pcmBuffer.length, sampleRate),
      status: result.reason === sdk.ResultReason.RecognizedSpeech ? 'success' : 'error',
    })
    if (result.reason === sdk.ResultReason.RecognizedSpeech) {
      // 解析发音评估结果
      const pronunciationResult = sdk.PronunciationAssessmentResult.fromResult(result)
      
      // 获取详细结果
      const detailResult = result.properties.getProperty(
        sdk.PropertyId.SpeechServiceResponse_JsonResult
      )
      
      let wordFeedback: WordFeedback[] = []
      let prosodyScore = 0
      
      try {
        const detailJson = JSON.parse(detailResult)
        const words = detailJson.NBest?.[0]?.Words || []
        
        // 从详细结果中获取韵律评分
        prosodyScore = detailJson.NBest?.[0]?.PronunciationAssessment?.ProsodyScore || 0
        
        wordFeedback = words.map((word: any) => ({
          word: word.Word || '',
          accuracyScore: word.PronunciationAssessment?.AccuracyScore || 0,
          errorType: word.PronunciationAssessment?.ErrorType || 'None',
          // Azure 的 Offset/Duration 单位是 100ns tick，换算成毫秒
          // Offset 是词在音频中的起始位置，为词级裁剪/定位提供数据基础
          offset: word.Offset ? Math.round(word.Offset / 10000) : undefined,
          duration: word.Duration ? Math.round(word.Duration / 10000) : undefined,
          // 音素级反馈：TalkMe 式逐音素打分的基础。Azure 在 Word.Phonemes[] 返回 IPA 音素。
          phonemeFeedback: Array.isArray(word.Phonemes)
            ? word.Phonemes.map((ph: any) => ({
                phoneme: ph.Phoneme || '',
                score: ph.PronunciationAssessment?.AccuracyScore || 0,
                duration: ph.Duration ? Math.round(ph.Duration / 10000) : undefined,
              })).filter((ph: any) => ph.phoneme)
            : undefined,
          feedback: word.PronunciationAssessment?.Feedback || undefined,
        }))
      } catch (parseError) {
        console.warn('[发音评估] 解析详细结果失败:', parseError)
      }

      const assessmentResult: PronunciationAssessmentResult = {
        accuracyScore: isNaN(pronunciationResult.accuracyScore) ? 0 : pronunciationResult.accuracyScore,
        fluencyScore: isNaN(pronunciationResult.fluencyScore) ? 0 : pronunciationResult.fluencyScore,
        prosodyScore: isNaN(prosodyScore || pronunciationResult.prosodyScore || 0) ? 0 : (prosodyScore || pronunciationResult.prosodyScore || 0),
        completenessScore: isNaN(pronunciationResult.completenessScore) ? 0 : pronunciationResult.completenessScore,
        pronunciationScore: isNaN(pronunciationResult.pronunciationScore) ? 0 : pronunciationResult.pronunciationScore,
        wordFeedback
      }

      console.log('[发音评估] 评分:', {
        accuracy: assessmentResult.accuracyScore,
        fluency: assessmentResult.fluencyScore,
        completeness: assessmentResult.completenessScore,
        pronunciation: assessmentResult.pronunciationScore
      })

      return NextResponse.json({
        success: true,
        ...assessmentResult,
        recognizedText: result.text || ''
      })
    } else if (result.reason === sdk.ResultReason.NoMatch) {
      return NextResponse.json({ 
        success: false, 
        error: '未识别到语音，请确保麦克风正常工作并大声说话' 
      }, { status: 422 })
    } else {
      console.error('[发音评估] 失败:', result.errorDetails)
      return NextResponse.json(
        { success: false, error: result.errorDetails || '发音评估失败' },
        { status: 422 }
      )
    }

  } catch (error) {
    await recordUsage({ ...usageBase, unit: 'calls', quantity: 1, status: 'error' })
    console.error('[发音评估] 服务异常:', error)
    const errorMessage = error instanceof Error ? error.message : '发音评估服务不可用'
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
})
