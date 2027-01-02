import { writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import * as sdk from "microsoft-cognitiveservices-speech-sdk"
import { generateSSML, normalizeDifficultyLevel, type DifficultyLevel } from '@/lib/conversation/difficulty-classifier'
import { resolveTargetVoice, TARGET_SPEECH } from '@/i18n/target-speech'
import { recordUsage } from '@/lib/usage/context'

interface SpeechOptions {
  text: string
  voice?: string
  difficultyLevel?: DifficultyLevel
}

interface SpeechResult {
  audioUrl: string
  text: string
  voice: string
  difficultyLevel: DifficultyLevel
  warning?: string
}

const DEFAULT_VOICE = TARGET_SPEECH.defaultVoice
const OUTPUT_FORMAT = sdk.SpeechSynthesisOutputFormat.Audio16Khz32KBitRateMonoMp3
/** 诊断开关：DEBUG_TTS=1 时打印池命中与合成耗时。 */
const DEBUG = process.env.DEBUG_TTS === '1'

/**
 * 合成器连接池。
 *
 * 第一性原理：断流的直接原因是「第 N 句的音频还没合成好，第 N-1 句已经播完」。
 * 决定合成快慢的关键不是文本长度，而是合成会话是否已建立：
 * 每次 new SpeechSynthesizer 都要重新握手，实测首包 1.3–7.7s 且抖动极大；
 * 复用同一实例后首包稳定在 0.27–0.47s，差一个数量级。
 *
 * 所以「一句一个 synthesizer + 用完 close」是根本问题，必须池化：
 *  - 实例按 voice 维度复用（语速由 SSML 的 prosody 决定，不改变实例配置）；
 *  - 用 null AudioConfig 让音频进 result.audioData，实例与输出文件解耦，
 *    同一实例才能服务任意句子；
 *  - 一个实例同一时刻只服务一个请求（SDK 不支持并发 speak）；
 *  - 合成出错即销毁，绝不把可能已断连的实例放回池子。
 *
 * 池状态挂在 globalThis：Next dev 会因按需编译重建服务端模块图，
 * 模块级 Map 会被重新求值归零，池就白建了（/api/speech/recognize 已有同款教训）。
 */

/**
 * 每个 voice 的实例上限。
 * 客户端并发 3 句（见 streaming-narration 的 maxConcurrent），服务端留 1 个余量给
 * 其它调用方（initiate / chat 的整段合成），所以取 4。
 */
const POOL_MAX = 4

/**
 * 预热实例数：与客户端并发合成上限一致（一次回复通常 3 句）。
 * 预热时并行握手，把这三个并发位一次备齐。
 */
const WARMUP_INSTANCES = 3

interface TtsGlobals {
  __ttsPool?: {
    idle: Map<string, sdk.SpeechSynthesizer[]>
    live: Map<string, number>
    waiters: Array<() => void>
    /** 每个 voice 正在预热中的实例数。 */
    warming: Map<string, number>
    fileSeq: number
  }
}
const ttsGlobals = globalThis as unknown as TtsGlobals
const pool = (ttsGlobals.__ttsPool ??= {
  idle: new Map<string, sdk.SpeechSynthesizer[]>(),
  live: new Map<string, number>(),
  waiters: [] as Array<() => void>,
  warming: new Map<string, number>(),
  fileSeq: 0,
})

function assertConfig(): void {
  if (!process.env.AZURE_SPEECH_KEY || !process.env.AZURE_SPEECH_REGION) {
    throw new Error('Azure Speech SDK配置缺失：请在.env.local文件中设置AZURE_SPEECH_KEY和AZURE_SPEECH_REGION')
  }
}

function createSynthesizer(voice: string): sdk.SpeechSynthesizer {
  assertConfig()
  const config = sdk.SpeechConfig.fromSubscription(
    process.env.AZURE_SPEECH_KEY as string,
    process.env.AZURE_SPEECH_REGION as string,
  )
  config.speechSynthesisVoiceName = voice
  config.speechSynthesisOutputFormat = OUTPUT_FORMAT
  // null AudioConfig：音频写入 result.audioData，不绑定文件，实例才能复用。
  return new sdk.SpeechSynthesizer(config, null as unknown as sdk.AudioConfig)
}

/** 合成一段 SSML，返回完整音频字节。 */
function speakSsml(synth: sdk.SpeechSynthesizer, ssml: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    synth.speakSsmlAsync(
      ssml,
      (result) => {
        if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted && result.audioData?.byteLength) {
          resolve(result.audioData)
          return
        }
        reject(new Error(
          `语音合成失败: ${result.reason}${result.errorDetails ? ', 错误细节: ' + result.errorDetails : ''}`,
        ))
      },
      (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
    )
  })
}

async function acquire(voice: string): Promise<sdk.SpeechSynthesizer> {
  for (;;) {
    const idle = pool.idle.get(voice)
    if (idle && idle.length > 0) {
      if (DEBUG) console.log('[tts] pool hit, remaining=', idle.length - 1)
      return idle.pop() as sdk.SpeechSynthesizer
    }
    const live = pool.live.get(voice) ?? 0
    if (live < POOL_MAX) {
      pool.live.set(voice, live + 1)
      if (DEBUG) console.log('[tts] pool miss -> new synthesizer, live=', live + 1)
      return createSynthesizer(voice)
    }
    await new Promise<void>((resolve) => pool.waiters.push(resolve))
  }
}

function release(voice: string, synth: sdk.SpeechSynthesizer): void {
  let idle = pool.idle.get(voice)
  if (!idle) {
    idle = []
    pool.idle.set(voice, idle)
  }
  idle.push(synth)
  pool.waiters.shift()?.()
}

/** 出错实例直接销毁：连接可能已断，回池只会把故障传给下一句。 */
function discard(voice: string, synth: sdk.SpeechSynthesizer): void {
  try { synth.close() } catch { /* 已关闭 */ }
  pool.live.set(voice, Math.max(0, (pool.live.get(voice) ?? 1) - 1))
  pool.waiters.shift()?.()
}

/**
 * 预热：真正合成一次极短文本，把合成会话（WebSocket）建好。
 *
 * 为什么必须真合成：握手发生在第一次 speak 时，new 一个实例并不等于「热」。
 * 为什么要在用户开口前做：握手实测 1.3–7.7s 且抖动极大，而热实例首包只有
 * 0.27–0.47s。页面进入时是纯空档，不利用就白等一次握手。
 *
 * 为什么要并行预热多个实例：客户端一次回复会并发合成 3 句（见 streaming-narration
 * 的 maxConcurrent）。只预热 1 个实例时，第 2、3 句仍要现建连接，依然会慢。
 * 所以这里按 count 并行握手，把并发位一次备齐。
 *
 * 幂等：已有热实例 + 预热中的实例达到 count 就直接返回。
 */
export async function warmUpSpeech(
  requestedVoice: string = DEFAULT_VOICE,
  count: number = WARMUP_INSTANCES,
): Promise<number> {
  const voice = resolveTargetVoice(requestedVoice)
  const target = Math.max(1, Math.min(count, POOL_MAX))
  const idle = pool.idle.get(voice)?.length ?? 0
  const warming = pool.warming.get(voice) ?? 0
  const need = target - idle - warming
  if (need <= 0) return 0

  const tasks: Array<Promise<boolean>> = []
  for (let i = 0; i < need; i++) tasks.push(warmOne(voice))
  const results = await Promise.all(tasks)
  return results.filter(Boolean).length
}

async function warmOne(voice: string): Promise<boolean> {
  if ((pool.live.get(voice) ?? 0) >= POOL_MAX) return false
  pool.live.set(voice, (pool.live.get(voice) ?? 0) + 1)
  pool.warming.set(voice, (pool.warming.get(voice) ?? 0) + 1)
  let synth: sdk.SpeechSynthesizer
  try {
    synth = createSynthesizer(voice)
  } catch {
    pool.live.set(voice, Math.max(0, (pool.live.get(voice) ?? 1) - 1))
    pool.warming.set(voice, Math.max(0, (pool.warming.get(voice) ?? 1) - 1))
    return false
  }
  try {
    await speakSsml(synth, generateSSML('a.', 'medium', voice))
    release(voice, synth)
    if (DEBUG) console.log('[tts] warmup ok, idle=', (pool.idle.get(voice) ?? []).length)
    return true
  } catch (err) {
    discard(voice, synth)
    if (DEBUG) console.log('[tts] warmup failed:', err instanceof Error ? err.message : err)
    return false
  } finally {
    pool.warming.set(voice, Math.max(0, (pool.warming.get(voice) ?? 1) - 1))
  }
}

/**
 * 生成语音。
 * 根据难度等级自动调整语速
 */
export async function generateSpeech({
  text,
  voice: requestedVoice = DEFAULT_VOICE,
  difficultyLevel: rawDifficultyLevel = 'medium'
}: SpeechOptions): Promise<SpeechResult> {
  if (!text || text.trim() === '') {
    throw new Error('Text is required')
  }

  // 调用方可能来自 HTTP body 或数据库：非三档值时按 medium 处理，避免读配置抛错。
  const difficultyLevel = normalizeDifficultyLevel(rawDifficultyLevel)
  // TTS is always English target speech. Rejecting/falling back here covers
  // direct library callers as well as every HTTP endpoint.
  const voice = resolveTargetVoice(requestedVoice)
  const ssml = generateSSML(text, difficultyLevel, voice)

  const t0 = Date.now()
  const synthesizer = await acquire(voice)
  let audio: ArrayBuffer
  try {
    audio = await speakSsml(synthesizer, ssml)
    if (DEBUG) console.log('[tts] synth ms=', Date.now() - t0, 'chars=', text.length)
    await recordUsage({
      capability: 'tts',
      unit: 'chars',
      quantity: text.length,
      route: 'tts.generateSpeech',
      provider: 'azure',
      model: voice,
      status: 'success',
    })
  } catch (error) {
    await recordUsage({
      capability: 'tts',
      unit: 'chars',
      quantity: text.length,
      route: 'tts.generateSpeech',
      provider: 'azure',
      model: voice,
      status: 'error',
    })
    discard(voice, synthesizer)
    throw error
  }
  // 先还池再落盘：下一句可以立刻开始合成，不被文件 IO 挡住。
  release(voice, synthesizer)

  if (audio.byteLength < 100) {
    throw new Error('语音文件生成失败')
  }

  pool.fileSeq = (pool.fileSeq + 1) % 100000
  const id = `${Date.now()}_${pool.fileSeq}`
  writeFileSync(join(tmpdir(), `speech_${id}.mp3`), Buffer.from(audio))

  return {
    audioUrl: `/api/open-test/audio/${id}`,
    text,
    voice,
    difficultyLevel,
  }
}

/** 仅供测试/诊断：关闭并清空池。 */
export function resetSpeechPool(): void {
  for (const list of pool.idle.values()) {
    for (const synth of list) {
      try { synth.close() } catch { /* 已关闭 */ }
    }
  }
  pool.idle.clear()
  pool.live.clear()
  pool.warming.clear()
  pool.waiters.length = 0
}
