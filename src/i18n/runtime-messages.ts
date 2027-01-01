/**
 * Runtime feedback from browser/network events.
 *
 * Hooks keep stable semantic source messages internally for state and callbacks.
 * Before display, `localizeRuntimeMessage` resolves them through the injected
 * `runtime` catalog translator (namespace of messages/<locale>/runtime.json).
 * Unregistered raw server/browser diagnostics pass through verbatim; the hooks
 * never branch on a locale, so adding a language only adds catalog data.
 */
import type { TextTranslator } from '@/i18n/translator'
import { translateRuntimeEnglish } from '@/lib/i18n/default-runtime-translator'

/** Canonical legacy hook phrases -> semantic catalog keys. */
const KNOWN: Record<string, string> = {
  '这段音频播放失败，请检查网络后重试': 'audio.playFailed',
  '这段录音暂不可用': 'audio.recordingUnavailable',
  '发音暂时不可用，请稍后再试': 'audio.pronunciationUnavailable',
  '发音评估失败': 'pronunciation.assessmentFailed',
  '语音识别失败，请重试': 'speechRecognition.failedRetry',
  '语音识别失败': 'speechRecognition.failed',
  '处理失败': 'recording.processingFailed',
  '无法访问麦克风，请检查麦克风权限和设备': 'mic.accessFailedCheckDevice',
  '无法访问麦克风': 'mic.accessFailed',
  '麦克风权限被拒绝，请在浏览器设置中允许访问麦克风': 'mic.permissionDenied',
  '网络错误，语音识别服务不可用': 'speechRecognition.networkUnavailable',
  '未检测到语音，请重试': 'speechRecognition.noSpeech',
  '未检测到录音数据，请重试': 'recording.noData',
  '未找到麦克风设备': 'mic.notFound',
  '未找到麦克风设备，请连接麦克风后重试': 'mic.notFoundCheck',
  '麦克风设备被占用或故障，请检查是否有其他应用正在使用麦克风': 'mic.busyCheck',
  '麦克风被其他应用占用': 'mic.busy',
  '浏览器不支持麦克风访问': 'mic.browserUnsupportedAccess',
  '语音识别初始化失败，请刷新页面重试': 'speechRecognition.initFailed',
  '您的浏览器不支持语音识别': 'speechRecognition.browserUnsupported',
  '需要 HTTPS 环境才能使用麦克风功能': 'mic.httpsRequired',
  '浏览器不支持麦克风访问，请使用 Chrome、Edge 或 Safari 浏览器': 'mic.browserUnsupportedUseModern',
}

/** A source phrase becomes a semantic descriptor; raw diagnostics never get rewritten. */
export function runtimeMessageDescriptor(message: string): { key: string; values?: Record<string, string | number> } | null {
  const known = KNOWN[message]
  if (known) return { key: known }
  let m = message.match(/^语音识别失败: (.+)$/)
  if (m) return { key: 'speechRecognition.failedDetail', values: { detail: m[1] } }
  m = message.match(/^语音识别失败 \(HTTP (\d+)\)$/)
  if (m) return { key: 'speechRecognition.failedHttp', values: { status: Number(m[1]) } }
  m = message.match(/^发音评估失败 \(HTTP (\d+)\)$/)
  if (m) return { key: 'pronunciation.assessmentFailedHttp', values: { status: Number(m[1]) } }
  return null
}

export function localizeRuntimeMessage(message: string, t: TextTranslator = translateRuntimeEnglish): string {
  if (!message) return message
  const descriptor = runtimeMessageDescriptor(message)
  return descriptor ? t(descriptor.key, descriptor.values) : message
}
