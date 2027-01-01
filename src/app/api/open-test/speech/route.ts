import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { generateSpeech } from '../utils/speechGenerator'
import { resolveTargetVoice } from '@/i18n/target-speech'
import type { DifficultyLevel } from '@/lib/conversation/difficulty-classifier'

interface SpeechRequest {
  text: string
  voice?: string
  difficultyLevel?: string
}

const DIFFICULTY_LEVELS: readonly DifficultyLevel[] = ['easy', 'medium', 'hard']

function parseDifficulty(value: string | undefined): DifficultyLevel | null {
  if (value === undefined || value === '') return 'medium'
  return (DIFFICULTY_LEVELS as readonly string[]).includes(value) ? (value as DifficultyLevel) : null
}

export const POST = withAuth(async (request, _user) => {
  try {
    const body: SpeechRequest = await request.json()
    const { text } = body
    const voice = resolveTargetVoice(body.voice)

    if (!text || text.trim() === '') {
      return NextResponse.json(
        { error: 'Text is required', code: 'EMPTY_TEXT' },
        { status: 400 }
      )
    }

    // 未知难度直接报错：静默回落到 medium 会让「难度选了没生效」再现一次。
    //
    // error 是给人看的，code 是给机器看的：客户端要把失败记进朗读诊断账本
    // （tts-client.getSpeechFailure），只有把原因写成稳定标识，
    // 「非法难度导致的整段静音」才不会被记成一句不可检索的自然语言。
    const difficultyLevel = parseDifficulty(body.difficultyLevel)
    if (!difficultyLevel) {
      return NextResponse.json(
        { error: `Invalid difficultyLevel: ${body.difficultyLevel}`, code: 'INVALID_DIFFICULTY' },
        { status: 400 }
      )
    }

    const result = await generateSpeech({ text, voice, difficultyLevel })
    return NextResponse.json(result)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : '语音处理失败'
    console.log('语音处理API错误:', errorMessage)
    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    )
  }
})
