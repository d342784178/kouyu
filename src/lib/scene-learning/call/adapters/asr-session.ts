/**
 * AsrSession 适配器（P4）：端口 → `transport/asr-transport` 的会话核心。
 *
 * 第一性原理：编排层只关心「一段 PCM 进了哪个 asrGen、哪句话 final」，
 * 不关心会话 id、分片 HTTP、SSE 帧。本文件只做三件事：
 *  1. 把 open() 的一次性语义（含 seedPcm）落到会话创建上；
 *  2. 把连续 push() 的帧按 flush-policy 攒批，避免一帧一请求；
 *  3. 把传输事件翻译成端口事件，并维护 asrGen / utteranceId。
 *
 * 本文件不做采集、不做 VAD、不做断句（断句唯一权威是服务端 final）。
 */
import { startSession, type AsrSessionHandle, type StartSessionOptions } from '../transport/asr-transport'
import { decideFlush, frameHasSpeech } from '../transport/flush-policy'
import { rmsOfInt16 } from '../pcm'
import type { AsrEvent, AsrSession, AsrSessionLost, AsrStatus, Clock, Unsub } from '../ports'
import { systemClock } from '../ports'
import { TARGET_SPEECH } from '@/i18n/target-speech'

/** 只暴露适配器需要的那一个传输入口，便于单测替换为假实现（不触网）。 */
export interface AsrTransport {
  startSession(opts: StartSessionOptions): Promise<AsrSessionHandle>
}

export const defaultAsrTransport: AsrTransport = { startSession }

export interface TransportAsrSessionOptions {
  /** 识别语言，固定英语目标语；不随界面 locale 改变。 */
  language?: string
  /** 服务端端点检测窗口；只影响服务端断句，不参与客户端计时（D1-A）。 */
  segmentationMs?: number
  /** 上行采样率。AudioSource 已统一重采样到 16k。 */
  sampleRate?: number
  transport?: AsrTransport
  clock?: Clock
}

const DEFAULTS = {
  language: TARGET_SPEECH.language,
  segmentationMs: 500,
  sampleRate: 16000,
  /** close() 后等待 done 的兜底；CallSession 自身还有 2s 收尾兜底。 */
  closeGraceMs: 200,
} as const

export class TransportAsrSession implements AsrSession {
  private readonly language: string
  private readonly segmentationMs: number
  private readonly sampleRate: number
  private readonly transport: AsrTransport
  private readonly clock: Clock

  private handle: AsrSessionHandle | null = null
  private closing = false
  /**
   * 识别代次计数器。
   *
   * 必须与 CallSession 内部的 `++asrOpenCount` 逐次对齐：两边都从 1 开始、
   * 每成功发起一次 open() 递增一次。CallSession 用自己那份过滤事件，
   * 这里用同一规则打标；任何一边改了起点，事件会被整批丢弃。
   * （call-session.test.ts 与本文件的单测各锁一次。）
   */
  private asrGen = 0
  private openSeq = 0
  private utteranceSeq = 0
  private utteranceId = ''

  private readonly eventListeners = new Set<(e: AsrEvent) => void>()
  private readonly statusListeners = new Set<(s: AsrStatus) => void>()
  private readonly lostListeners = new Set<(info: AsrSessionLost) => void>()

  private chunks: Int16Array[] = []
  private pendingSamples = 0
  private pendingHasSpeech = false
  /** 本批含「这一句的开口」：送到服务端后立即复位，只影响一次调度。 */
  private speechJustStarted = false
  /** 本句是否已经听到过语音；final 到达即复位（只影响攒批节奏）。 */
  private heardSpeech = false
  private flushTimer: number | null = null

  constructor(options: TransportAsrSessionOptions = {}) {
    this.language = options.language ?? DEFAULTS.language
    this.segmentationMs = options.segmentationMs ?? DEFAULTS.segmentationMs
    this.sampleRate = options.sampleRate ?? DEFAULTS.sampleRate
    this.transport = options.transport ?? defaultAsrTransport
    this.clock = options.clock ?? systemClock
  }

  /** 当前代次，供测试与遥测读取。 */
  get gen(): number {
    return this.asrGen
  }

  async open(o: { language: string; seedPcm?: Int16Array }): Promise<void> {
    const seq = ++this.openSeq
    this.closing = false
    this.discardSession()

    // 先递增再 await：open 期间（startSession 未返回）到达的事件也必须属于新代次。
    this.asrGen += 1
    const gen = this.asrGen
    this.utteranceSeq = 0
    this.utteranceId = this.nextUtteranceId(gen)
    this.chunks = []
    this.pendingSamples = 0
    this.pendingHasSpeech = false
    this.heardSpeech = false

    let handle: AsrSessionHandle
    try {
      handle = await this.transport.startSession({
        lang: o.language || this.language,
        segmentationMs: this.segmentationMs,
        sampleRate: this.sampleRate,
        onFatal: (message) => this.onTransportLost(gen, { reason: message }),
        onSessionLost: (info) => this.onTransportLost(gen, info),
      })
    } catch (error) {
      if (seq === this.openSeq) {
        this.emitStatus('failed')
      }
      throw error
    }

    // open 期间又被 open()/close() 打断：放弃这次结果，避免两条会话并存。
    if (seq !== this.openSeq || this.closing) {
      try { handle.abort() } catch { /* 已终止 */ }
      handle.dispose()
      return
    }

    this.handle = handle
    // 契约要求先 readEvents 再推第一帧。
    handle.readEvents((event) => this.onTransportEvent(gen, event))

    const seed = o.seedPcm
    if (seed && seed.length > 0) {
      // D3-A：seedPcm 是 open 参数，作为首片一次性上传，绝不再走 push 通道，
      // 否则同一段 PCM 会进两个发送批次、被二次识别。
      handle.pushChunk(seed, true)
      this.heardSpeech = true
    }

    if (seq === this.openSeq) this.emitStatus('open')
  }

  push(pcm: Int16Array): void {
    if (!this.handle || this.closing || !pcm || pcm.length === 0) return

    const rms = rmsOfInt16(pcm)
    if (frameHasSpeech(rms)) {
      // 语音从无到有的第一帧：标记本批为「开口」，让它跳过攒批直接发。
      if (!this.heardSpeech) this.speechJustStarted = true
      this.pendingHasSpeech = true
      this.heardSpeech = true
    }
    // 复制一份：调用方的帧数组可能被复用，攒批会跨越多个事件循环。
    this.chunks.push(pcm.slice())
    this.pendingSamples += pcm.length
    this.scheduleFlush()
  }

  async close(): Promise<void> {
    this.closing = true
    this.clearFlushTimer()
    this.chunks = []
    this.pendingSamples = 0
    this.pendingHasSpeech = false

    const handle = this.handle
    this.handle = null
    if (handle) {
      try {
        handle.endSession()
      } catch {
        // 收口失败不阻塞关闭。
      }
      // 给服务端 done 一点时间做自然收尾；不依赖它（可能永远不来）。
      await new Promise<void>((resolve) => {
        this.clock.setTimeout(resolve, DEFAULTS.closeGraceMs)
      })
      handle.dispose()
    }
    // 主动 close() 不上报 'closed'：关闭是我们自己发起的动作，再向编排层
    // 回执一次「已关闭」会把「我方主动关闭」与「服务端自然 done」混成同一个事件，
    // 编排层只能靠 state==='suspended' 这类补丁去猜来源。'closed' 仅由服务端
    // done 上报，编排层收到即可安全判定为识别会话自然终结。
  }

  onEvent(cb: (e: AsrEvent) => void): Unsub {
    this.eventListeners.add(cb)
    return onceUnsub(this.eventListeners, cb)
  }

  onStatus(cb: (s: AsrStatus) => void): Unsub {
    this.statusListeners.add(cb)
    return onceUnsub(this.statusListeners, cb)
  }

  onSessionLost(cb: (info: AsrSessionLost) => void): Unsub {
    this.lostListeners.add(cb)
    return onceUnsub(this.lostListeners, cb)
  }

  // ───────────────────────── 攒批 ─────────────────────────

  private scheduleFlush(): void {
    this.clearFlushTimer()
    if (!this.handle || this.pendingSamples === 0) return

    const decision = decideFlush({
      pendingMs: (this.pendingSamples / this.sampleRate) * 1000,
      pendingHasSpeech: this.pendingHasSpeech,
      heardSpeech: this.heardSpeech,
      speechStart: this.speechJustStarted,
    })
    if (decision.sendNow || decision.nextDelayMs <= 0) {
      this.flush()
      return
    }
    this.flushTimer = this.clock.setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, decision.nextDelayMs)
  }

  private flush(): void {
    this.clearFlushTimer()
    if (!this.handle || this.pendingSamples === 0) return

    const merged = mergeChunks(this.chunks, this.pendingSamples)
    const hasSpeech = this.pendingHasSpeech
    this.chunks = []
    this.pendingSamples = 0
    this.pendingHasSpeech = false
    // 「开口」只影响这一次调度：送出去之后本句回到稳态节奏。
    this.speechJustStarted = false

    try {
      this.handle.pushChunk(merged, hasSpeech)
    } catch (error) {
      this.emit({
        type: 'error',
        error: toError(error, 'ASR 分片发送失败'),
        asrGen: this.asrGen,
        utteranceId: this.utteranceId,
      })
    }
  }

  private clearFlushTimer(): void {
    if (this.flushTimer === null) return
    const id = this.flushTimer
    this.flushTimer = null
    try { this.clock.clearTimeout(id) } catch { /* 定时器已释放 */ }
  }

  // ───────────────────────── 事件映射 ─────────────────────────

  private onTransportEvent(
    gen: number,
    event: { type: 'started' | 'interim' | 'final' | 'done'; transcript?: string },
  ): void {
    if (gen !== this.asrGen || this.closing) return

    if (event.type === 'interim') {
      const text = (event.transcript ?? '').trim()
      if (text) {
        this.emit({ type: 'partial', text, asrGen: gen, utteranceId: this.utteranceId })
      }
      return
    }

    if (event.type === 'final') {
      const text = (event.transcript ?? '').trim()
      if (!text) return
      const utteranceId = this.utteranceId
      this.emit({ type: 'final', text, asrGen: gen, utteranceId })
      // 每次 final 开启新的句子身份；partial/final 只在句内共享 utteranceId。
      this.utteranceId = this.nextUtteranceId(gen)
      this.heardSpeech = false
      this.pendingHasSpeech = false
      return
    }

    if (event.type === 'done') {
      // 服务端封口：本代会话已结束，如实上报。
      this.handle?.dispose()
      this.handle = null
      this.emitStatus('closed')
    }
    // 'started' 不额外上报：open() 成功时已经发过 open。
  }

  /**
   * 会话失效的唯一入口（404/410、上传失败、断流、收尾超时）。
   *
   * 为什么不再伪发一次 'open'：'open' 的语义是“新会话已建立”，
   * 用它冒充“请重开”会让状态机在同一拍内既当结果又当请求，
   * 只能靠 setTimeout(0) 把时序掰回来——这正是不可测的脏点。
   * 现在显式发 onSessionLost：事件 = 事实，恢复 = 编排层的决定。
   */
  private onTransportLost(gen: number, info: AsrSessionLost): void {
    if (gen !== this.asrGen || this.closing) return
    this.discardSession()
    this.emitStatus('reconnecting')
    for (const cb of Array.from(this.lostListeners)) {
      try { cb(info) } catch { /* 订阅者异常不影响传输 */ }
    }
  }

  private discardSession(): void {
    this.clearFlushTimer()
    const handle = this.handle
    this.handle = null
    if (!handle) return
    try { handle.abort() } catch { /* 已终止 */ }
    handle.dispose()
  }

  private nextUtteranceId(gen: number): string {
    this.utteranceSeq += 1
    return 'asr-' + gen + '-' + this.utteranceSeq
  }

  private emit(event: AsrEvent): void {
    for (const cb of Array.from(this.eventListeners)) {
      try { cb(event) } catch { /* 订阅者异常不影响传输 */ }
    }
  }

  private emitStatus(status: AsrStatus): void {
    for (const cb of Array.from(this.statusListeners)) {
      try { cb(status) } catch { /* 同上 */ }
    }
  }
}

function mergeChunks(chunks: Int16Array[], total: number): Int16Array {
  if (chunks.length === 1 && chunks[0].length === total) return chunks[0]
  const out = new Int16Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function onceUnsub<T>(set: Set<T>, cb: T): Unsub {
  let active = true
  return () => {
    if (!active) return
    active = false
    set.delete(cb)
  }
}

function toError(value: unknown, fallback: string): Error {
  return value instanceof Error ? value : new Error(typeof value === 'string' ? value : fallback)
}
