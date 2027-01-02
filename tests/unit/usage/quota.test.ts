import { describe, expect, it } from 'vitest'
import {
  capabilityOfDimension,
  currentMonthRange,
  dimensionsOf,
  isPaidApiPath,
  monthlyLimit,
  parseQuotaValue,
  quotaDimensionOf,
  quotaMatchersOf,
} from '@/lib/usage/quota'

describe('三维额度：付费路由映射与参数校验', () => {
  it('付费路由按维度映射，混合路由返回多个维度', () => {
    expect(dimensionsOf('/api/translate')).toEqual(['llmTokens'])
    expect(dimensionsOf('/api/practice/attempt')).toEqual(['llmTokens'])
    expect(dimensionsOf('/api/vocab/explain')).toEqual(['llmTokens'])
    expect(dimensionsOf('/api/open-test/speech')).toEqual(['ttsChars'])
    expect(dimensionsOf('/api/speech/recognize')).toEqual(['asrSeconds'])
    expect(dimensionsOf('/api/shadowing/evaluate')).toEqual(['asrSeconds'])
    expect(dimensionsOf('/api/open-test/chat')).toEqual(['llmTokens', 'ttsChars'])
    expect(dimensionsOf('/api/open-test/initiate')).toEqual(['llmTokens', 'ttsChars'])
    expect(dimensionsOf('/api/sub-scenes/s1/ai-dialogue')).toEqual(['llmTokens', 'ttsChars'])
    expect(dimensionsOf('/api/sub-scenes/s1/review')).toEqual(['llmTokens'])
    // warmup：不落账，但按 tts 维度拦截（防 ttsChars=0 绕过）
    expect(dimensionsOf('/api/open-test/speech/warmup')).toEqual(['ttsChars'])
    expect(isPaidApiPath('/api/open-test/speech/warmup')).toBe(true)
  })

  it('动态子场景路由精确匹配：不误伤免费读接口', () => {
    expect(dimensionsOf('/api/sub-scenes/s1')).toBeNull()
    expect(dimensionsOf('/api/sub-scenes/s1/practice')).toBeNull()
    expect(dimensionsOf('/api/sub-scenes/s1/practice/attempts')).toBeNull()
    expect(dimensionsOf('/api/sub-scenes/s1/ai-dialogue/extra')).toBeNull()
  })

  it('非付费的路由不被拦截', () => {
    const free = [
      '/api/scenes',
      '/api/topics/t1',
      '/api/dictionaries',
      '/api/vocab/lookup',
      '/api/vocab/book',
      '/api/admin/overview',
      '/api/admin/users',
      '/api/auth/sign-in/email-otp',
      '/api/audio/proxy',
    ]
    for (const p of free) expect(isPaidApiPath(p), p).toBe(false)
  })

  it('额度解析：null/空串=不限，0=禁止，1..1000000 通过，其余拒绝', () => {
    expect(parseQuotaValue(null)).toBeNull()
    expect(parseQuotaValue(undefined)).toBeNull()
    expect(parseQuotaValue('')).toBeNull()
    expect(parseQuotaValue(0)).toBe(0)
    expect(parseQuotaValue(100)).toBe(100)
    expect(parseQuotaValue(-1)).toBe('invalid')
    expect(parseQuotaValue(1.5)).toBe('invalid')
    expect(parseQuotaValue('100')).toBe('invalid')
    expect(parseQuotaValue(1_000_001)).toBe('invalid')
  })

  it('monthlyLimit 按维度取值，缺省视作不限（null）', () => {
    const limits = { quotaLlmTokens: 100, quotaTtsChars: 0, quotaAsrSeconds: null }
    expect(monthlyLimit(limits, 'llmTokens')).toBe(100)
    expect(monthlyLimit(limits, 'ttsChars')).toBe(0)
    expect(monthlyLimit(limits, 'asrSeconds')).toBeNull()
    expect(monthlyLimit({} as never, 'llmTokens')).toBeNull()
  })

  it('维度到 grants capability 的映射', () => {
    expect(capabilityOfDimension('llmTokens')).toBe('llm')
    expect(capabilityOfDimension('ttsChars')).toBe('tts')
    expect(capabilityOfDimension('asrSeconds')).toBe('asr')
  })

  it('自然月区间为左闭右开', () => {
    const { start, end } = currentMonthRange(new Date('2027-01-15T10:00:00Z'))
    expect(start.toISOString()).toBe('2027-01-01T00:00:00.000Z')
    expect(end.toISOString()).toBe('2027-02-01T00:00:00.000Z')
  })

  it('账本事件归维度：只计 tokens/chars/seconds，tokens_est/calls 不计额度', () => {
    expect(quotaDimensionOf('llm', 'tokens')).toBe('llmTokens')
    expect(quotaDimensionOf('tts', 'chars')).toBe('ttsChars')
    expect(quotaDimensionOf('asr', 'seconds')).toBe('asrSeconds')
    expect(quotaDimensionOf('pronunciation', 'seconds')).toBe('asrSeconds')
    expect(quotaDimensionOf('llm', 'tokens_est')).toBeNull()
    expect(quotaDimensionOf('llm', 'calls')).toBeNull()
    expect(quotaDimensionOf('asr', 'calls')).toBeNull()
    expect(quotaMatchersOf('llmTokens')).toEqual([{ capability: 'llm', unit: 'tokens' }])
    expect(quotaMatchersOf('asrSeconds').map((m) => m.capability)).toEqual(['asr', 'pronunciation'])
    expect(quotaMatchersOf('asrSeconds').every((m) => m.unit === 'seconds')).toBe(true)
  })
})
