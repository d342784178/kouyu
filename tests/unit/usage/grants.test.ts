import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { subscribeQuotaNotice, emitQuotaExceeded, QUOTA_DIMENSION_LABEL } from '@/lib/usage/quota-notice'
import { createGrant } from '@/lib/usage/grants'

describe('临时额度（grants）发放校验', () => {
  it('非法 capability / amount / 有效期在入库前拒绝', async () => {
    const badCap = await createGrant({ userId: 'u', capability: 'video' as never, amount: 10, expiresAtDays: null, reason: null, createdBy: 'a' })
    expect(badCap).toEqual({ ok: false, error: 'INVALID_CAPABILITY' })
    const badAmt = await createGrant({ userId: 'u', capability: 'llm', amount: 0, expiresAtDays: null, reason: null, createdBy: 'a' })
    expect(badAmt).toEqual({ ok: false, error: 'INVALID_AMOUNT' })
    const badDays = await createGrant({ userId: 'u', capability: 'llm', amount: 10, expiresAtDays: 0, reason: null, createdBy: 'a' })
    expect(badDays).toEqual({ ok: false, error: 'INVALID_EXPIRY' })
  })
})

describe('额度提示事件通道（L0，仅分发不持有状态）', () => {
  it('emit 通知订阅者，退订后不再收到', () => {
    const seen: string[] = []
    const off = subscribeQuotaNotice((d) => seen.push(d))
    emitQuotaExceeded('llmTokens')
    off()
    emitQuotaExceeded('ttsChars')
    expect(seen).toEqual(['llmTokens'])
    expect(QUOTA_DIMENSION_LABEL.llmTokens).toBe('LLM')
  })
})

describe('付费调用点必须处理 QUOTA_EXCEEDED（静态守卫）', () => {
  // 覆盖所有检查付费接口 !ok 分支的客户端文件；新增付费客户端时补进此表并以 grep 为准。
  const PAID_CLIENT_FILES = [
    'src/lib/chat/useTranslation.ts',
    'src/lib/chat/useReplyIntent.ts',
    'src/lib/chat/expression-alternatives.ts',
    'src/lib/scene-learning/tts-client.ts',
    'src/lib/scene-learning/utterance-analysis-client.ts',
    'src/lib/scene-learning/streaming-narration-client.ts',
    'src/lib/scene-learning/call/adapters/turn-runner.ts',
    'src/lib/scene-learning/call/transport/asr-transport.ts',
    'src/hooks/useSpeechRecognition.ts',
    'src/hooks/useWordLookup.ts',
    'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/PracticeStage.tsx',
    'src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/components/ReviewStage.tsx',
    'src/app/[locale]/scene/[sceneId]/open-practice/chat/page.tsx',
    'src/app/_shared/scene-test/[id]/[testId]/TestAnalysis.tsx',
  ]

  it('每个付费客户端文件都引用 handleQuotaResponse', () => {
    const missing = PAID_CLIENT_FILES.filter((file) => {
      const src = fs.readFileSync(file, 'utf8')
      return !src.includes('handleQuotaResponse')
    })
    expect(missing).toEqual([])
  })
})
