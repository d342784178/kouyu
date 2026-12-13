'use client'

/**
 * 语音识别引擎能力层（单一真源）。
 *
 * 第一性原理：选哪个引擎，只取决于"这台设备现在能不能真的把话转成字"，
 * 与页面无关。所以判定只在能力层发生一次，hook / 组件一律消费它的结果，
 * 不再各自维护"有没有原生 API""是不是夸克"这类判断。
 *
 * 判定分两级，因为"能不能真的用"在启动前无法探测：
 *  1) 能力探测：是否有原生 API、是否有 getUserMedia、是否安全上下文。
 *  2) 已知失效黑名单：某些国产浏览器（夸克/小米）会暴露 API 但实例化后
 *     既不回结果也不报错。这类只能按品牌排除，且必须真的能"选择性地否认 API 存在"。
 */

export type AsrEngine = 'native' | 'cloud'

export interface AsrCapability {
  /** 是否暴露了原生 SpeechRecognition / webkitSpeechRecognition */
  hasNativeApi: boolean
  /** 是否有 navigator.mediaDevices.getUserMedia */
  hasUserMedia: boolean
  /** 是否安全上下文（HTTPS / localhost） */
  isSecureContext: boolean
  /** 这台设备最终能否做语音识别 */
  isSupported: boolean
  /** 应该优先使用的引擎 */
  engine: AsrEngine
  /** 不支持时给用户看的原因 */
  unsupportedReason?: string
}

interface SpeechRecognitionCtor {
  new (): any
}

/**
 * 原生 API 存在但实例化后不工作的浏览器。
 * 只放确证过的；猜测性的 UA 判断会把能用的浏览器误降级到云端，代价更大。
 */
const BROKEN_NATIVE_API_UAS: { pattern: RegExp; name: string }[] = [
  { pattern: /Quark/i, name: '夸克' },
  { pattern: /MiuiBrowser|XiaomiBrowser/i, name: '小米' },
]

function getWindow(): (Window & typeof globalThis) | null {
  return typeof window === 'undefined' ? null : window
}

/** 是否命中"有 API 但不工作"的黑名单。 */
export function isNativeApiBroken(ua?: string): boolean {
  // 直取全局 navigator：浏览器里 window.navigator 与它同源，但测试/SSR 期
  // window 可能只是个裸对象，从 window 上取会静默拿到空串、把黑名单判断变成永远不命中。
  const userAgent = ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  return BROKEN_NATIVE_API_UAS.some((b) => b.pattern.test(userAgent))
}

/** 取原生 SpeechRecognition 构造器；取不到返回 null。 */
export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = getWindow() as any
  if (!w) return null
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** 探测当前设备的能力与推荐引擎。纯函数式读取，不做任何副作用。 */
export function detectAsrCapability(ua?: string): AsrCapability {
  const w = getWindow() as any
  const hasNativeApi = !!getSpeechRecognitionCtor()
  const hasUserMedia = !!(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia)
  const isSecureContext = !!(
    w?.isSecureContext ||
    (typeof location !== 'undefined' &&
      (location.protocol === 'https:' ||
        location.hostname === 'localhost' ||
        location.hostname === '127.0.0.1'))
  )

  const base = { hasNativeApi, hasUserMedia, isSecureContext }

  if (!isSecureContext) {
    return {
      ...base,
      isSupported: false,
      engine: 'cloud',
      unsupportedReason: '需要 HTTPS 环境才能使用麦克风功能',
    }
  }

  if (!hasUserMedia) {
    return {
      ...base,
      isSupported: false,
      engine: 'cloud',
      unsupportedReason: '浏览器不支持麦克风访问，请使用 Chrome、Edge 或 Safari 浏览器',
    }
  }

  // 有原生 API 且不在黑名单 → 原生引擎（浏览器自带端点检测，无需服务端）
  if (hasNativeApi && !isNativeApiBroken(ua)) {
    return { ...base, isSupported: true, engine: 'native' }
  }

  // 没有原生 API，或原生 API 已知不工作 → 云端流式引擎
  return { ...base, isSupported: true, engine: 'cloud' }
}