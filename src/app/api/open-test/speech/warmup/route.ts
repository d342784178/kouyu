import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { warmUpSpeech } from '../../utils/speechGenerator'

/**
 * POST /api/open-test/speech/warmup —— 预热 TTS 连接池。
 *
 * 第一性原理：Azure 合成的首包延迟几乎全部来自「建立合成会话」的握手。
 * 页面进入时用户还没开口，这段时间是纯空档；在这里把连接建好，
 * 第一句合成的首包就能落在 ~0.3–0.5s，而不是 1.3–7.7s。
 *
 * 幂等：池里已有热实例、或正在预热，直接返回，不会重复占连接。
 * 失败不报错：预热只是优化，语音链路自身仍会按需建连。
 */
export const POST = withAuth(async (request, _user) => {
  try {
    const body = await request.json().catch(() => ({} as { voice?: string }))
    const voice = typeof body?.voice === 'string' && body.voice ? body.voice : undefined
    const warmed = await warmUpSpeech(voice)
    return NextResponse.json({ warmed: warmed > 0, count: warmed })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : '预热失败'
    return NextResponse.json({ warmed: false, count: 0, error: errorMessage })
  }
})
