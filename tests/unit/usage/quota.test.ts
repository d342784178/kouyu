import { describe, expect, it } from 'vitest'
import { currentMonthRange, isPaidApiPath, parseMonthlyQuota } from '@/lib/usage/quota'

describe('月度额度：付费路由判定与参数校验', () => {
  it('付费路由覆盖 LLM/批改/TTS/ASR/发音/翻译/释义', () => {
    const paid = [
      '/api/translate',
      '/api/practice/attempt',
      '/api/vocab/explain',
      '/api/open-test/chat',
      '/api/open-test/speech/warmup',
      '/api/speech/recognize',
      '/api/shadowing/evaluate',
      '/api/sub-scenes/[subSceneId]/ai-dialogue',
      '/api/sub-scenes/s1/ai-dialogue',
      '/api/sub-scenes/s1/review',
      '/api/test/role-play',
    ]
    for (const p of paid) expect(isPaidApiPath(p), p).toBe(true)
  })

  it('非付费的目录/查词/个人数据/后台接口不被额度拦截', () => {
    const free = [
      '/api/scenes',
      '/api/topics/t1',
      '/api/dictionaries',
      '/api/vocab/lookup',
      '/api/vocab/book',
      '/api/admin/overview',
      '/api/admin/users',
      '/api/sub-scenes/s1',
      '/api/sub-scenes/s1/practice',
      '/api/sub-scenes/s1/practice/attempts',
      '/api/sub-scenes/s1/ai-dialogue/extra',
      '/api/auth/sign-in/email-otp',
      '/api/audio/proxy',
    ]
    for (const p of free) expect(isPaidApiPath(p), p).toBe(false)
  })

  it('额度解析：null 不限额、0 禁止、合法整数通过、其余拒绝', () => {
    expect(parseMonthlyQuota(null)).toBeNull()
    expect(parseMonthlyQuota('')).toBeNull()
    expect(parseMonthlyQuota(0)).toBe(0)
    expect(parseMonthlyQuota(100)).toBe(100)
    expect(parseMonthlyQuota(-1)).toBe('invalid')
    expect(parseMonthlyQuota(1.5)).toBe('invalid')
    expect(parseMonthlyQuota('100')).toBe('invalid')
    expect(parseMonthlyQuota(1_000_001)).toBe('invalid')
  })

  it('自然月区间为左闭右开', () => {
    const { start, end } = currentMonthRange(new Date('2027-01-15T10:00:00Z'))
    expect(start.toISOString()).toBe('2027-01-01T00:00:00.000Z')
    expect(end.toISOString()).toBe('2027-02-01T00:00:00.000Z')
  })
})
