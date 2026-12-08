import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  detectAsrCapability,
  isNativeApiBroken,
  getSpeechRecognitionCtor,
} from '@/lib/scene-learning/asr-capability'

/** 把 window/navigator/location 装到 global，模拟一次"设备"。 */
function stubEnv(opts: {
  hasNativeApi?: boolean
  hasUserMedia?: boolean
  secure?: boolean
  ua?: string
}) {
  const { hasNativeApi = true, hasUserMedia = true, secure = true, ua = 'Mozilla/5.0 Chrome/120' } = opts
  const w: any = {
    isSecureContext: secure,
    SpeechRecognition: hasNativeApi ? function SR() {} : undefined,
    webkitSpeechRecognition: undefined,
  }
  ;(globalThis as any).window = w
  // Node 21+ 的 globalThis.navigator 是只读 getter（指向内置 Navigator），
  // 直接赋值在严格模式下抛 "has only a getter"。必须用 defineProperty 覆盖。
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      userAgent: ua,
      mediaDevices: hasUserMedia ? { getUserMedia: () => {} } : undefined,
    },
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: secure ? 'https:' : 'http:', hostname: 'example.com' },
    configurable: true,
    writable: true,
  })
}

const saved: Record<string, any> = {}
beforeEach(() => {
  saved.window = (globalThis as any).window
  saved.navigator = (globalThis as any).navigator
  saved.location = (globalThis as any).location
})
afterEach(() => {
  ;(globalThis as any).window = saved.window
  ;(globalThis as any).navigator = saved.navigator
  ;(globalThis as any).location = saved.location
})

describe('asr-capability', () => {
  it('原生可用时选原生引擎', () => {
    stubEnv({ hasNativeApi: true })
    const cap = detectAsrCapability()
    expect(cap.engine).toBe('native')
    expect(cap.isSupported).toBe(true)
    expect(cap.hasNativeApi).toBe(true)
  })

  it('没有原生 API 时选云端，且仍算支持（只要有麦克风）', () => {
    stubEnv({ hasNativeApi: false })
    const cap = detectAsrCapability()
    expect(cap.engine).toBe('cloud')
    expect(cap.isSupported).toBe(true)
    expect(cap.unsupportedReason).toBeUndefined()
  })

  it('夸克即使暴露了原生 API 也降级到云端', () => {
    stubEnv({ hasNativeApi: true, ua: 'Mozilla/5.0 Quark/6.0 Mobile' })
    expect(isNativeApiBroken('Mozilla/5.0 Quark/6.0 Mobile')).toBe(true)
    const cap = detectAsrCapability('Mozilla/5.0 Quark/6.0 Mobile')
    expect(cap.engine).toBe('cloud')
    expect(cap.isSupported).toBe(true)
  })

  it('小米浏览器同样降级', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 13) MiuiBrowser/16.0'
    stubEnv({ hasNativeApi: true, ua })
    expect(detectAsrCapability(ua).engine).toBe('cloud')
  })

  it('普通 Chrome Mobile 不被误判为小米（旧正则 /mi/i 的坑）', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 Chrome Mobile Safari/537.36'
    expect(isNativeApiBroken(ua)).toBe(false)
    stubEnv({ hasNativeApi: true, ua })
    expect(detectAsrCapability(ua).engine).toBe('native')
  })

  it('非安全上下文直接判定不支持', () => {
    stubEnv({ hasNativeApi: true, secure: false })
    ;(globalThis as any).location = { protocol: 'http:', hostname: 'example.com' }
    ;(globalThis as any).window.isSecureContext = false
    const cap = detectAsrCapability()
    expect(cap.isSupported).toBe(false)
    expect(cap.unsupportedReason).toContain('HTTPS')
  })

  it('没有 getUserMedia 判定不支持', () => {
    stubEnv({ hasNativeApi: true, hasUserMedia: false })
    const cap = detectAsrCapability()
    expect(cap.isSupported).toBe(false)
    expect(cap.unsupportedReason).toContain('麦克风')
  })

  it('getSpeechRecognitionCtor 兼容两个前缀', () => {
    stubEnv({ hasNativeApi: false })
    ;(globalThis as any).window.webkitSpeechRecognition = function WSR() {}
    expect(getSpeechRecognitionCtor()).toBeTypeOf('function')
  })
})
