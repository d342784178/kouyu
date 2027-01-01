/**
 * CallSession —— 语音通话 P2 编排层。
 *
 * 第一性原理：全双工 = 并发 × 仲裁 × 净化。本文件只负责仲裁：
 *  - 状态机只有一条写入口 `transition()`；
 *  - `epoch` 隔离“回合代次”，`asrGen` 隔离“识别代次”，二者都在异步回调入口校验；
 *  - 断句唯一权威是 ASR final，VAD 只做 barge-in 候选与 UI 语义；
 *  - 关闭路径对每个在途 promise 做兜底，任何端口失败都必须能收敛到 ended。
 *
 * 本文件不依赖 React / DOM / window / fetch；时间与遥测全部来自注入端口。
 */
import type {
  AsrEvent,
  AsrSession,
  AsrSessionLost,
  AsrStatus,
  AudioFrame,
  AudioSource,
  Clock,
  Telemetry,
  TtsEndReason,
  TtsHandle,
  TtsProfile,
  TtsSink,
  TurnEvent,
  TurnRunner,
  Unsub,
  Vad,
  VadDecision,
} from './ports'
import { TARGET_SPEECH } from '@/i18n/target-speech'

export type CallState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'userSpeaking'
  | 'thinking'
  | 'speaking'
  | 'reconnecting'
  /** 用户切回打字：会话仍在，但麦克风与 ASR 已释放，可 resume。 */
  | 'suspended'
  | 'closing'
  | 'ended'
  | 'degraded'

export type ErrorScope = 'asr' | 'tts' | 'turn' | 'audio' | 'unknown'

export interface HistoryItem {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type CallEvent =
  | { type: 'state'; state: CallState; reason: string; epoch: number }
  | { type: 'partial'; text: string; epoch: number; utteranceId: string }
  | {
      type: 'user'
      text: string
      pcm: Int16Array
      epoch: number
      utteranceId: string
    }
  | { type: 'assistant-delta'; text: string; epoch: number }
  | { type: 'assistant'; text: string; epoch: number }
  | {
      type: 'barge-in'
      epoch: number
      latencyMs: number
      seedSamples: number
    }
  | { type: 'backchannel'; text: string; epoch: number }
  | { type: 'error'; error: Error; scope: ErrorScope; epoch: number }
  | { type: 'ended'; reason: string; epoch: number }

/**
 * PreRoll 的最小依赖面。
 *
 * P3 的 `PcmPreRoll` 暴露的是 `tail(ms)`，任务文本要求的是 `snapshot()`。
 * 这里同时接受两种形态：优先 `snapshot()`，否则退化为 `tail(preRollMs)`。
 * 不修改 ports.ts / pre-roll.ts，P4 不需要额外适配。
 */
export interface CallPreRoll {
  append(frame: Int16Array): void
  tail?(ms: number): Int16Array
  snapshot?(): Int16Array
  clear(): void
}

export interface CallSessionOptions {
  asr: AsrSession
  tts: TtsSink
  turn: TurnRunner
  vad: Vad
  preRoll: CallPreRoll
  clock: Clock
  telemetry: Telemetry
  audioSource?: AudioSource
  language?: string
  voice?: string
  rate?: number
  ttsProfile?: TtsProfile
  bargeInMinMs?: number
  bargeInRatio?: number
  /**
   * barge-in 的绝对电平下限（归一化 RMS）。
   *
   * 不变量：打断的门槛必须 ≥ VAD 的绝对起点下限，否则“播放期冻结的底噪”
   * 会把远低于人声门限的抖动算成打断（静音期假 barge-in 的根因）。
   */
  bargeInAbsRms?: number
  preRollMs?: number
  closeTimeoutMs?: number
  maxAsrFailures?: number
  backchannelWords?: readonly string[]
  initialHistory?: readonly HistoryItem[]
  /**
   * 历史真源提供者。给了就以它为准，每回合实时读取，不再用构造期快照。
   *
   * 为什么需要：通话可以被暂停、期间用户切回打字继续聊，那些轮次只写进
   * ConversationStore，不会进 CallSession 的私有副本。若只在构造时拷一次，
   * resume 后首个回合送给 LLM 的历史就少了打字那几轮（E2E 4.6 复现）。
   * store 是唯一真源，编排层不该再持有第二份会过期的副本。
   */
  historyProvider?: () => readonly HistoryItem[]
  /**
   * 回合准入闸门（业务上限）。
   *
   * 返回 false 时，新的 user final 一律丢弃：不 bump epoch、不记 history、
   * 不 emit user、不启动 TurnRunner，也不打断当前正在播放的 AI 回复。
   * 轮次 / 服务端结束的业务判断属于 PracticeTurn；编排层只执行闸门结论。
   *
   * 不变量：用户发言数永远不超过业务上限；收束由上层在回复播完后执行。
   */
  canStartTurn?: () => boolean
}

const DEFAULTS = {
  language: TARGET_SPEECH.language,
  voice: TARGET_SPEECH.defaultVoice,
  bargeInMinMs: 150,
  bargeInRatio: 3.0,
  /** 与 vad.ts 的 absStartRms 对齐：低于此值不可能是人声起点。 */
  bargeInAbsRms: 0.01,
  preRollMs: 1500,
  closeTimeoutMs: 2000,
  maxAsrFailures: 3,
} as const

const DEFAULT_BACKCHANNEL: readonly string[] = [
  'uh-huh', 'mm-hmm', 'yeah', 'right', 'got it', 'sure', 'ok', 'okay',
]

/**
 * 会消费音频帧的状态。
 *
 * 不变量：suspended 不在其中——暂停期间既不该把帧送进 ASR，也不该让 VAD
 * 参与 barge-in 判定，否则「切回打字」后打字的按键声会变成打断候选。
 */
/** 正在消费音频帧的状态集合（suspended/closing 不在内）。供呈现层复用，避免语义副本。 */
export const ACTIVE_STATES: ReadonlySet<CallState> = new Set<CallState>([
  'connecting',
  'listening',
  'userSpeaking',
  'thinking',
  'speaking',
  'reconnecting',
])

const ALLOWED: Record<CallState, readonly CallState[]> = {
  idle: ['connecting', 'closing', 'degraded'],
  connecting: [
    'listening',
    'userSpeaking',
    'thinking',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  listening: [
    'userSpeaking',
    'thinking',
    'speaking',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  userSpeaking: [
    'listening',
    'thinking',
    'speaking',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  thinking: [
    'thinking',
    'speaking',
    'userSpeaking',
    'listening',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  speaking: [
    'listening',
    'thinking',
    'userSpeaking',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  reconnecting: [
    'listening',
    'thinking',
    'userSpeaking',
    'reconnecting',
    'suspended',
    'closing',
    'degraded',
    'ended',
  ],
  // 暂停是「可逆的离开」：进来后只能回到 listening（resume），或直接收尾。
  suspended: ['listening', 'closing', 'degraded', 'ended'],
  closing: ['ended', 'degraded'],
  degraded: ['closing', 'ended'],
  ended: [],
}

interface BargeCandidate {
  epoch: number
  startMs: number
  lastRms: number
}

const MAX_UTTERANCE_SAMPLES = 16000 * 30
const NOISE_MIN = 0.002
const NOISE_MAX = 0.08
const NOISE_INITIAL = 0.005

export class CallSession {
  private readonly asr: AsrSession
  private readonly tts: TtsSink
  private readonly turn: TurnRunner
  private readonly vad: Vad
  private readonly preRoll: CallPreRoll
  private readonly clock: Clock
  private readonly telemetry: Telemetry
  private readonly audioSource: AudioSource | undefined
  private readonly language: string
  private readonly ttsProfile: TtsProfile
  private readonly bargeInMinMs: number
  private readonly bargeInRatio: number
  private readonly bargeInAbsRms: number
  private readonly preRollMs: number
  private readonly closeTimeoutMs: number
  private readonly maxAsrFailures: number
  private readonly backchannel: ReadonlySet<string>
  private readonly canStartTurn: () => boolean

  private state: CallState = 'idle'
  private epoch = 0
  private asrGen = 0
  private asrOpenCount = 0
  private failedStreak = 0
  private reopening = false
  private started = false
  private endedEmitted = false
  /** suspend/resume 交错代次：关闭动作的收尾只属于发起它的那次暂停。 */
  private suspendToken = 0
  private closePromise: Promise<void> | null = null
  private inBargeInCycle = false

  private readonly listeners = new Set<(e: CallEvent) => void>()
  private unsubs: Unsub[] = []

  private turnController: AbortController | null = null
  private turnPromise: Promise<void> | null = null
  private ttsHandle: TtsHandle | null = null

  private candidate: BargeCandidate | null = null
  private bargeTimerId: number | null = null

  private noiseFloor = NOISE_INITIAL
  private lastRms = 0
  private lastFrameTMs: number | null = null

  private readonly history: HistoryItem[]
  private readonly historyProvider?: () => readonly HistoryItem[]
  private utteranceChunks: Int16Array[] = []
  private utteranceSamples = 0

  private finalAtMs = 0
  private firstResponseReported = false

  constructor(options: CallSessionOptions) {
    this.asr = options.asr
    this.tts = options.tts
    this.turn = options.turn
    this.vad = options.vad
    this.preRoll = options.preRoll
    this.clock = options.clock
    this.telemetry = options.telemetry
    this.audioSource = options.audioSource

    this.language = options.language ?? DEFAULTS.language
    this.ttsProfile =
      options.ttsProfile ??
      ({
        voice: options.voice ?? DEFAULTS.voice,
        ...(options.rate === undefined ? {} : { rate: options.rate }),
      } satisfies TtsProfile)
    this.bargeInMinMs = options.bargeInMinMs ?? DEFAULTS.bargeInMinMs
    this.bargeInRatio = options.bargeInRatio ?? DEFAULTS.bargeInRatio
    this.bargeInAbsRms = options.bargeInAbsRms ?? DEFAULTS.bargeInAbsRms
    this.preRollMs = options.preRollMs ?? DEFAULTS.preRollMs
    this.closeTimeoutMs = options.closeTimeoutMs ?? DEFAULTS.closeTimeoutMs
    this.maxAsrFailures = options.maxAsrFailures ?? DEFAULTS.maxAsrFailures
    this.backchannel = new Set(
      (options.backchannelWords ?? DEFAULT_BACKCHANNEL).map(normalizeBackchannel),
    )
    this.history = [...(options.initialHistory ?? [])]
    this.historyProvider = options.historyProvider
    this.canStartTurn = options.canStartTurn ?? (() => true)
  }

  getState(): CallState {
    return this.state
  }

  getEpoch(): number {
    return this.epoch
  }

  getAsrGen(): number {
    return this.asrGen
  }

  onEvent(cb: (e: CallEvent) => void): Unsub {
    this.listeners.add(cb)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.listeners.delete(cb)
    }
  }

  async start(): Promise<void> {
    if (this.started || this.state !== 'idle') return
    this.started = true
    this.transition('connecting', 'start')
    this.subscribePorts()

    if (this.audioSource) {
      try {
        await this.audioSource.start()
      } catch (error) {
        this.emitError('audio', toError(error, 'audio start failed'))
        this.transition('degraded', 'audio-start-failed')
        return
      }
    }

    // 让 connecting 期间同步推入的帧先落到 PreRoll，再作为 seedPcm 一次性注入。
    await Promise.resolve()

    if (this.getState() !== 'connecting') return

    try {
      await this.openAsr(this.snapshotPreRoll())
    } catch (error) {
      this.emitError('asr', toError(error, 'asr open failed'))
      this.transition('degraded', 'asr-open-failed')
      return
    }

    if (this.getState() === 'connecting') this.transition('listening', 'asr-open')
  }

  /**
   * 注入一帧音频。P2 不拥有 AudioSource 时可由此入口驱动；
   * 若注入了 AudioSource，则 start() 会把它 onFrame 接到同一路径。
   */
  ingestFrame(frame: AudioFrame): void {
    if (!this.started || this.isTerminal() || this.state === 'closing') return

    this.appendPreRoll(frame.pcm)
    this.appendUtterance(frame.pcm)
    this.updateNoise(frame)

    try {
      this.vad.push(frame)
    } catch (error) {
      this.telemetryEvent('portError', {
        port: 'vad',
        message: toError(error, 'vad push failed').message,
      })
    }

    // connecting / reconnecting / 重开会话期间：帧只进 PreRoll，不送旧会话。
    if (
      this.state === 'connecting' ||
      this.state === 'reconnecting' ||
      this.reopening
    ) {
      return
    }
    if (!ACTIVE_STATES.has(this.state)) return

    try {
      this.asr.push(frame.pcm)
    } catch (error) {
      this.telemetryEvent('portError', {
        port: 'asr',
        message: toError(error, 'asr push failed').message,
      })
    }
  }

  /**
   * 挂断。所有在途操作（turn / tts / asr / audio）都有 try/catch，
   * 并由注入 Clock 的 2s 兜底保证最终进入 ended。
   */
  stop(reason = 'user-hangup'): Promise<void> {
    if (this.state === 'ended') {
      this.finishEnded(reason)
      return Promise.resolve()
    }
    if (this.closePromise) return this.closePromise
    if (this.state === 'closing') return Promise.resolve()

    this.transition('closing', reason)
    this.bumpEpoch('stop')
    this.cancelBargeCandidate()
    this.cancelBargeTimer()

    this.abortTurn()

    const tasks: Promise<unknown>[] = [this.closeAsrSafe(), this.abortTtsSafe()]
    if (this.turnPromise) tasks.push(this.turnPromise)
    if (this.audioSource) {
      try {
        this.audioSource.stop()
      } catch {
        // 音频停止失败不阻塞收敛。
      }
    }

    this.closePromise = this.finalizeClose(tasks, reason)
    return this.closePromise
  }

  /**
   * 暂停（切回打字）：释放麦克风与 ASR，但**保留会话**。
   *
   * 第一性原理：切回打字不是结束，只是换了输入形态。所以这里不能走 stop()——
   * stop() 会 bumpEpoch、关 ASR、进 closing 并最终 ended，等于把通话判死，
   * 再回来只能重开一整通（用户会看到开场白、丢上下文）。
   *
   * 不变量：
   *  - 暂停期间 state='suspended'，不在 ACTIVE_STATES 内 → 帧不进 ASR、VAD 不判打断；
   *  - 音频端口 stop() 释放麦克风（浏览器地址栏的红点必须熄灭）；
   *  - ASR 会话关闭但可重开；恢复时用 PreRoll 作 seed，避免漏掉刚说出的半句；
   *  - 在途 turn / TTS 一律中止：暂停后继续播放是错的，用户已经离开通话界面。
   */
  async suspend(reason = 'user-suspend'): Promise<void> {
    if (!this.started || this.isTerminal() || this.state === 'closing') return
    if (this.state === 'suspended') return

    this.transition('suspended', reason)
    this.bumpEpoch('suspend')
    const token = ++this.suspendToken
    this.cancelBargeCandidate()
    this.cancelBargeTimer()
    this.inBargeInCycle = false

    this.abortTurn()
    // 先停采集再关 ASR：麦克风红点必须立即熄灭，不等 ASR 的 closeGraceMs。
    try {
      this.audioSource?.stop()
    } catch {
      // 释放麦克风失败不改变「已暂停」的事实。
    }
    // 暂停时残留的半句不属于下一轮发音评估，也不应作为 resume 的 seed。
    this.resetUtterance()
    this.clearPreRoll()
    await Promise.all([this.closeAsrSafe(), this.abortTtsSafe()])
    // 交错防护：期间若已 resume（或再次 suspend），本次收尾不再是当前会话的事实。
    // 没有这道代次守卫，慢 close 的收尾会关掉新会话的麦克风。
    if (token !== this.suspendToken) return
  }

  /**
   * 恢复（从打字切回语音）：重开采集与 ASR，不重播开场、不重置历史。
   *
   * PreRoll 在暂停期间没有新帧（采集已停），所以 seed 只可能来自暂停瞬间
   * 残留的尾巴——这正是「刚开口就切走」时不该丢的那一小段。
   */
  async resume(): Promise<void> {
    if (this.state !== 'suspended') return
    // 作废尚未完成的 suspend 收尾：它不能再触碰 resume 后新开的麦克风与 ASR。
    this.suspendToken++
    this.transition('listening', 'resume')
    this.bumpEpoch('resume')

    if (this.audioSource) {
      try {
        await this.audioSource.start()
      } catch (error) {
        this.emitError('audio', toError(error, 'audio resume failed'))
        this.degrade('audio-resume-failed')
        return
      }
    }

    if (this.getState() !== 'listening') return

    try {
      await this.openAsr(this.snapshotPreRoll())
    } catch (error) {
      this.emitError('asr', toError(error, 'asr resume failed'))
      this.degrade('asr-resume-failed')
    }
  }

  // ───────────────────────── 状态机 ─────────────────────────

  private transition(next: CallState, reason: string): void {
    if (next !== this.state && !ALLOWED[this.state].includes(next)) {
      this.telemetryEvent('invalidTransition', { from: this.state, to: next, reason })
      return
    }
    const leavingSpeaking = this.state === 'speaking' && next !== 'speaking'
    this.state = next
    if (leavingSpeaking || next === 'listening' || next === 'ended' || next === 'degraded') {
      this.cancelBargeTimer()
      this.candidate = null
    }
    this.emit({ type: 'state', state: next, reason, epoch: this.epoch })
  }

  private bumpEpoch(reason: string): number {
    this.epoch += 1
    this.telemetryEvent('epoch', { epoch: this.epoch, reason })
    return this.epoch
  }

  private isTerminal(): boolean {
    return this.state === 'ended' || this.state === 'degraded'
  }

  // ───────────────────────── 端口订阅 ─────────────────────────

  private subscribePorts(): void {
    this.unsubs.push(
      this.asr.onEvent((e) => this.onAsrEvent(e)),
      this.asr.onStatus((s) => this.onAsrStatus(s)),
      this.asr.onSessionLost((info) => this.onAsrSessionLost(info)),
      this.vad.onDecision((d) => this.onVadDecision(d)),
    )
    if (this.audioSource) {
      this.unsubs.push(
        this.audioSource.onFrame((f) => this.ingestFrame(f)),
        this.audioSource.onError((e) => {
          this.emitError('audio', e)
          this.degrade('audio-error')
        }),
      )
    }
  }

  private unsubscribeAll(): void {
    const list = this.unsubs
    this.unsubs = []
    for (const unsub of list) {
      try {
        unsub()
      } catch {
        // Unsub 幂等由端口保证；这里只防止异常打断收尾。
      }
    }
  }

  // ───────────────────────── ASR ─────────────────────────

  private onAsrEvent(event: AsrEvent): void {
    if (this.isTerminal() || this.state === 'closing') {
      this.drop('asr', 'terminal')
      return
    }
    if (event.asrGen !== this.asrGen) {
      this.drop('asr', 'asr-gen')
      return
    }

    if (event.type === 'error') {
      this.emitError('asr', event.error ?? new Error('asr error'))
      return
    }

    const text = (event.text ?? '').trim()
    if (!text) {
      this.drop('asr', 'empty-text')
      return
    }

    if (event.type === 'partial') {
      this.emit({
        type: 'partial',
        text,
        epoch: this.epoch,
        utteranceId: event.utteranceId,
      })
      return
    }

    this.handleFinal(event, text)
  }

  private handleFinal(event: AsrEvent, text: string): void {
    const backchannel = this.isBackchannel(text)

    // speaking 中的“嗯/对/好”只是附和，不打断正在播放的内容。
    if (this.state === 'speaking' && backchannel) {
      this.emit({ type: 'backchannel', text, epoch: this.epoch })
      this.telemetryEvent('backchannel', { phase: 'speaking' })
      return
    }

    // barge-in 已发生，随后新会话给出的 final 是附合：记一次误打断，不启动新轮。
    if (this.inBargeInCycle && backchannel) {
      this.inBargeInCycle = false
      this.emit({ type: 'backchannel', text, epoch: this.epoch })
      this.telemetryEvent('falseBargeIn', { source: 'vad', phase: 'final' })
      return
    }

    // 轮次闸门：业务已结束（rounds >= maxRounds 或 serverEnded）时，任何新 final
    // 都必须在这里被拒绝。拒绝发生在 abort 旧回合之前，所以第 8 句既不会覆盖
    // 第 7 轮的 AI 回复，也不会进入 history / 报告，更不会启动新回合。
    if (!this.canStartTurn()) {
      this.telemetryEvent('turnRejected', { reason: 'limit', state: this.state })
      return
    }

    // 新 final 取代旧回合：先 abort 旧 turn/旧 TTS，再只 bump 一次 epoch。
    if (this.turnController) this.abortTurn()
    if (this.ttsHandle) void this.abortTtsSafe()

    this.inBargeInCycle = false
    this.cancelBargeCandidate()
    this.cancelBargeTimer()

    const pcm = this.takeUtterancePcm()
    const epoch = this.bumpEpoch('final')
    this.history.push({ role: 'user', content: text })
    this.emit({
      type: 'user',
      text,
      pcm,
      epoch,
      utteranceId: event.utteranceId,
    })

    this.finalAtMs = this.safeNow()
    this.firstResponseReported = false
    this.transition('thinking', 'final')
    this.startTurn(text, epoch)
  }

  private onAsrStatus(status: AsrStatus): void {
    if (this.isTerminal() || this.state === 'closing') return
    // 暂停期识别会话是我方主动关闭的：此后上报的任何状态都是旧会话残响，
    // 既不能判死通话，也不能触发重连。resume() 会重新打开会话并产出新的 open。
    if (this.state === 'suspended') return

    switch (status) {
      case 'reconnecting': {
        if (this.state !== 'reconnecting') {
          this.transition('reconnecting', 'asr-reconnecting')
        }
        return
      }
      case 'open': {
        // 只是“新会话已建立”的事实回报：恢复动作由 onSessionLost 决定，
        // 这里不再二次触发 open（那会让一次丢会话变成两次建会话）。
        if (this.reopening) return
        this.failedStreak = 0
        return
      }
      case 'failed': {
        this.failedStreak += 1
        this.telemetryEvent('asrFailed', { streak: this.failedStreak })
        if (this.failedStreak >= this.maxAsrFailures) {
          this.degrade('asr-failed')
          return
        }
        if (this.state !== 'reconnecting') {
          this.transition('reconnecting', 'asr-failed')
        }
        return
      }
      case 'closed': {
        // 'closed' = 某一代识别会话正常封口（服务端 done），不是通话结束。
        // 通话的生死由状态机自己决定（stop/hangup/degrade）；端口只报告
        // 「这条路断了」，对应的动作是像会话丢失那样重开，而不是判死整通。
        if (this.state === 'reconnecting') return
        void this.reopenFromStatus(this.snapshotPreRoll())
        return
      }
      default:
        return
    }
  }

  /**
   * 识别会话丢失（服务端 404/410、上传失败、断流）。
   *
   * 不变量：会话丢失 = 换会话，不是通话失败。
   *  - 播放中（speaking）静默换会话，不打断 TTS、不改状态；
   *  - 其它状态进入 reconnecting，用 PreRoll 作 seed 重开，成功后回 listening；
   *  - 重开失败才计入 failedStreak，连续 maxAsrFailures 次才降级。
   */
  private onAsrSessionLost(info: AsrSessionLost): void {
    if (this.isTerminal() || this.state === 'closing') return
    // 暂停期的会话丢失是主动关闭的副作用，不是传输故障：不 bumpEpoch、不重开。
    if (this.state === 'suspended') return
    this.telemetryEvent('asrLost', {
      reason: info.reason,
      status: info.status ?? 0,
      state: this.state,
    })

    if (this.state === 'speaking') {
      void this.reopenFromStatus(this.snapshotPreRoll())
      return
    }
    if (this.state !== 'reconnecting') this.transition('reconnecting', 'asr-lost')
    this.bumpEpoch('asr-lost')
    void this.reopenFromStatus(this.snapshotPreRoll())
  }

  private async reopenFromStatus(seedPcm: Int16Array): Promise<void> {
    if (this.isTerminal() || this.state === 'closing') return
    try {
      await this.openAsr(seedPcm)
      if (this.state === 'reconnecting') {
        this.transition('listening', 'asr-reopened')
      }
    } catch (error) {
      this.emitError('asr', toError(error, 'asr reopen failed'))
      this.onAsrStatus('failed')
    }
  }

  /**
   * 打开（或重开）一次 ASR 逻辑会话。
   *
   * seedPcm 在 open 时一次性注入；PreRoll 在调用前清空，open 期间新到的帧
   * 积在 PreRoll，open 成功后补推给新会话——同一段 PCM 只进一个 asrGen。
   */
  private async openAsr(seedPcm: Int16Array | undefined): Promise<void> {
    if (this.reopening) return
    this.reopening = true
    const gen = ++this.asrOpenCount
    this.asrGen = gen
    const seed = seedPcm && seedPcm.length > 0 ? seedPcm : undefined
    this.clearPreRoll()

    try {
      await this.asr.open({ language: this.language, seedPcm: seed })
      const pending = this.snapshotPreRoll()
      if (pending.length > 0) {
        try {
          this.asr.push(pending)
        } catch (error) {
          this.telemetryEvent('portError', {
            port: 'asr',
            message: toError(error, 'asr flush failed').message,
          })
        }
      }
      this.clearPreRoll()
      this.telemetryEvent('asrReopen', {
        asrGen: gen,
        seedSamples: seed?.length ?? 0,
      })
    } finally {
      this.reopening = false
    }
  }

  // ───────────────────────── VAD / barge-in ─────────────────────────

  private onVadDecision(decision: VadDecision): void {
    if (this.isTerminal() || this.state === 'closing') return
    this.lastRms = decision.rms

    if (decision.kind === 'level') {
      if (this.candidate) this.candidate.lastRms = decision.rms
      return
    }

    // start
    if (this.state === 'speaking') {
      this.startBargeCandidate(decision)
      return
    }
    if (this.state === 'thinking') {
      // 咳嗽/环境声不应误杀正在生成的回合：只进入 userSpeaking 等 final。
      this.transition('userSpeaking', 'vad-start-thinking')
      return
    }
    if (this.state === 'listening') {
      this.transition('userSpeaking', 'vad-start')
    }
  }

  private startBargeCandidate(decision: VadDecision): void {
    // 上限已到：不再允许 barge-in 切断最后一轮 AI 回复，等它自然播完后收束。
    if (!this.canStartTurn()) {
      this.telemetryEvent('bargeInSuppressed', { reason: 'limit' })
      return
    }
    this.cancelBargeTimer()
    const candidate: BargeCandidate = {
      epoch: this.epoch,
      startMs: this.safeNow(),
      lastRms: decision.rms,
    }
    this.candidate = candidate

    let timerId = -1
    timerId = this.clock.setTimeout(() => {
      if (this.bargeTimerId !== timerId) return
      this.bargeTimerId = null
      if (this.candidate !== candidate) return
      this.candidate = null
      if (this.state !== 'speaking' || candidate.epoch !== this.epoch) return

      // 绝对下限压过自适应比值：播放期的 noiseFloor 是冻结的（避免把 TTS 回声
      // 学成底噪），仅靠 ratio 会把 0.006 级别的数字抖动当成人声。
      const threshold = Math.max(this.bargeInAbsRms, this.noiseFloor * this.bargeInRatio)
      if (!(candidate.lastRms > threshold)) {
        this.telemetryEvent('falseBargeIn', { source: 'vad', phase: 'threshold' })
        return
      }
      void this.performBargeIn(candidate.startMs)
    }, this.bargeInMinMs)
    this.bargeTimerId = timerId
  }

  private cancelBargeTimer(): void {
    if (this.bargeTimerId === null) return
    const id = this.bargeTimerId
    this.bargeTimerId = null
    try {
      this.clock.clearTimeout(id)
    } catch {
      // 定时器清理失败不影响状态机。
    }
  }

  private cancelBargeCandidate(): void {
    this.candidate = null
    this.cancelBargeTimer()
  }

  private async performBargeIn(startMs: number): Promise<void> {
    if (this.state !== 'speaking') return

    const epoch = this.bumpEpoch('barge-in')
    this.cancelBargeCandidate()
    this.abortTurn()
    const abortPromise = this.abortTtsSafe()
    const latencyMs = this.safeNow() - startMs
    const seed = this.snapshotPreRoll()
    this.resetUtterance()

    this.inBargeInCycle = true
    this.emit({ type: 'barge-in', epoch, latencyMs, seedSamples: seed.length })
    this.telemetryEvent('bargeInLatencyMs', { ms: latencyMs })

    // 不等待可能悬挂的 abort promise：它交给 stop() 的兜底收敛。
    void abortPromise

    try {
      await this.openAsr(seed)
      if (epoch === this.epoch && this.state === 'speaking') {
        this.transition('listening', 'barge-in-complete')
      }
    } catch (error) {
      this.emitError('asr', toError(error, 'barge-in reopen failed'))
      this.degrade('barge-in-reopen-failed')
    }
  }

  // ───────────────────────── TTS / TurnRunner ─────────────────────────

  /**
   * 本轮送给 TurnRunner 的历史。有 provider 就以它为唯一真源（store 已含
   * 通话外的打字轮次），没有才退回私有副本——保证不出现两份互不同步的历史。
   */
  private resolveHistory(): HistoryItem[] {
    if (this.historyProvider) {
      try {
        return [...this.historyProvider()]
      } catch (error) {
        this.telemetryEvent('portError', {
          port: 'history',
          message: toError(error, 'history provider failed').message,
        })
      }
    }
    return this.history.slice()
  }

  private startTurn(text: string, epoch: number): void {
    let handle: TtsHandle
    try {
      handle = this.tts.open(this.ttsProfile)
    } catch (error) {
      this.emitError('tts', toError(error, 'tts open failed'))
      this.transition('listening', 'tts-open-failed')
      return
    }
    this.ttsHandle = handle

    handle.onStart(() => {
      if (!this.accept(epoch, 'tts', 'start')) return
      if (!this.firstResponseReported) {
        this.firstResponseReported = true
        this.telemetryEvent('firstResponseMs', {
          ms: this.safeNow() - this.finalAtMs,
        })
      }
      if (this.state === 'thinking' || this.state === 'userSpeaking') {
        this.transition('speaking', 'tts-start')
      }
    })

    handle.onEnd((reason, error) => {
      if (!this.accept(epoch, 'tts', 'end')) return
      if (this.ttsHandle === handle) this.ttsHandle = null
      this.handleTtsEnd(reason, error)
    })

    const controller = new AbortController()
    this.turnController = controller
    let turnPromise: Promise<void> | null = null

    turnPromise = (async () => {
      const full: string[] = []
      try {
        for await (const event of this.turn.run(
          { text, history: this.resolveHistory() },
          controller.signal,
        )) {
          if (!this.accept(epoch, 'turn', event.type)) break

          if (event.type === 'delta') {
            full.push(event.text)
            this.emit({ type: 'assistant-delta', text: event.text, epoch })
            this.pushTts(handle, event.text)
          } else if (event.type === 'error') {
            this.emitError('turn', event.error)
            void this.abortTtsSafe()
            if (this.state !== 'closing' && this.state !== 'ended') {
              this.transition('listening', 'turn-error')
            }
            break
          } else {
            // done：isEnd 归业务判断（C4），P2 只当作流结束。
            break
          }
        }

        if (this.accept(epoch, 'turn', 'complete')) {
          const answer = full.join('')
          this.history.push({ role: 'assistant', content: answer })
          this.emit({ type: 'assistant', text: answer, epoch })
          try {
            handle.end()
          } catch (error) {
            this.emitError('tts', toError(error, 'tts end failed'))
          }
        }
      } catch (error) {
        if (!controller.signal.aborted && this.accept(epoch, 'turn', 'throw')) {
          this.emitError('turn', toError(error, 'turn failed'))
          void this.abortTtsSafe()
          if (this.state !== 'closing' && this.state !== 'ended') {
            this.transition('listening', 'turn-failed')
          }
        }
      } finally {
        if (this.turnController === controller) this.turnController = null
        if (this.turnPromise === turnPromise) this.turnPromise = null
      }
    })()
    this.turnPromise = turnPromise
  }

  private handleTtsEnd(reason: TtsEndReason, error?: Error): void {
    if (reason === 'aborted') return

    if (reason === 'failed') {
      this.emitError('tts', error ?? new Error('tts failed'))
    }

    if (
      this.state === 'closing' ||
      this.state === 'ended' ||
      this.state === 'degraded' ||
      this.state === 'reconnecting'
    ) {
      return
    }

    if (this.state === 'speaking' || this.state === 'thinking' || this.state === 'userSpeaking') {
      this.transition('listening', reason === 'ended' ? 'tts-ended' : 'tts-failed')
    }
  }

  private pushTts(handle: TtsHandle, delta: string): void {
    if (!delta) return
    try {
      handle.push(delta)
    } catch (error) {
      this.emitError('tts', toError(error, 'tts push failed'))
      void this.abortTtsSafe()
    }
  }

  private abortTurn(): void {
    const controller = this.turnController
    this.turnController = null
    if (!controller) return
    try {
      controller.abort()
    } catch {
      // AbortController.abort 理论上不抛；防御端口替换实现。
    }
  }

  /**
   * abort 立即调用；若适配器额外返回 thenable（例如内部播放队列的收尾 promise），
   * 一并纳入 stop() 的等待集合，但不阻塞正常打断路径。
   */
  private abortTtsSafe(): Promise<void> {
    const handle = this.ttsHandle
    this.ttsHandle = null
    if (!handle) return Promise.resolve()
    try {
      const result = (handle.abort as unknown as () => unknown)()
      if (isThenable(result)) {
        return Promise.resolve(result).then(
          () => undefined,
          () => undefined,
        )
      }
    } catch {
      // 端口失败时仍按已 abort 处理，epoch 已隔离迟到回调。
    }
    return Promise.resolve()
  }

  private closeAsrSafe(): Promise<void> {
    try {
      return Promise.resolve(this.asr.close()).then(
        () => undefined,
        () => undefined,
      )
    } catch {
      return Promise.resolve()
    }
  }

  // ───────────────────────── 关闭 / 降级 ─────────────────────────

  private async finalizeClose(tasks: Promise<unknown>[], reason: string): Promise<void> {
    await this.raceTimeout(Promise.allSettled(tasks), this.closeTimeoutMs)
    this.finishEnded(reason)
  }

  private raceTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false
      let timerId = -1
      const settle = (): void => {
        if (settled) return
        settled = true
        try {
          this.clock.clearTimeout(timerId)
        } catch {
          // 清理失败不改变已收敛的事实。
        }
        resolve()
      }
      timerId = this.clock.setTimeout(() => {
        if (settled) return
        this.telemetryEvent('closeTimeout', { ms })
        settle()
      }, ms)
      promise.then(settle, settle)
    })
  }

  private finishEnded(reason: string): void {
    if (this.state !== 'ended') {
      this.transition('ended', reason)
    }
    if (this.endedEmitted) return
    this.endedEmitted = true
    this.emit({ type: 'ended', reason, epoch: this.epoch })
    this.cancelBargeCandidate()
    this.abortTurn()
    void this.abortTtsSafe()
    this.unsubscribeAll()
  }

  private degrade(reason: string): void {
    if (this.state === 'degraded' || this.state === 'ended') return
    this.cancelBargeCandidate()
    this.abortTurn()
    void this.abortTtsSafe()
    this.transition('degraded', reason)
    this.telemetryEvent('degraded', { reason })
  }

  // ───────────────────────── 帧缓冲 / 时钟 / 遥测 ─────────────────────────

  private appendPreRoll(pcm: Int16Array): void {
    if (!pcm || pcm.length === 0) return
    try {
      this.preRoll.append(pcm)
    } catch (error) {
      this.telemetryEvent('portError', {
        port: 'preRoll',
        message: toError(error, 'preRoll append failed').message,
      })
    }
  }

  private snapshotPreRoll(): Int16Array {
    try {
      if (typeof this.preRoll.snapshot === 'function') {
        return this.preRoll.snapshot()
      }
      if (typeof this.preRoll.tail === 'function') {
        return this.preRoll.tail(this.preRollMs)
      }
    } catch (error) {
      this.telemetryEvent('portError', {
        port: 'preRoll',
        message: toError(error, 'preRoll snapshot failed').message,
      })
    }
    return new Int16Array(0)
  }

  private clearPreRoll(): void {
    try {
      this.preRoll.clear()
    } catch (error) {
      this.telemetryEvent('portError', {
        port: 'preRoll',
        message: toError(error, 'preRoll clear failed').message,
      })
    }
  }

  private appendUtterance(pcm: Int16Array): void {
    if (!pcm || pcm.length === 0) return
    if (this.utteranceSamples >= MAX_UTTERANCE_SAMPLES) return
    const room = MAX_UTTERANCE_SAMPLES - this.utteranceSamples
    const chunk = pcm.length > room ? pcm.subarray(0, room) : pcm
    this.utteranceChunks.push(chunk.slice())
    this.utteranceSamples += chunk.length
  }

  private takeUtterancePcm(): Int16Array {
    if (this.utteranceSamples === 0) return new Int16Array(0)
    const out = new Int16Array(this.utteranceSamples)
    let offset = 0
    for (const chunk of this.utteranceChunks) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    this.resetUtterance()
    return out
  }

  private resetUtterance(): void {
    this.utteranceChunks = []
    this.utteranceSamples = 0
  }

  private updateNoise(frame: AudioFrame): void {
    // 播放期间不更新底噪，避免把 TTS 回声当成环境噪声（D2-A 无软件 AEC）。
    if (this.state === 'speaking') return
    const dt =
      this.lastFrameTMs === null
        ? frame.pcm.length > 0
          ? (frame.pcm.length / 16000) * 1000
          : 64
        : Math.min(500, Math.max(0, frame.tMs - this.lastFrameTMs))
    this.lastFrameTMs = frame.tMs
    if (!(dt > 0)) return
    const rms = Number.isFinite(frame.rms) ? Math.max(0, frame.rms) : 0
    const alpha = 1 - Math.exp(-dt / 1500)
    this.noiseFloor = Math.min(
      NOISE_MAX,
      Math.max(NOISE_MIN, this.noiseFloor + (rms - this.noiseFloor) * alpha),
    )
  }

  private isBackchannel(text: string): boolean {
    const normalized = normalizeBackchannel(text)
    if (!normalized) return false
    // Short acknowledgement tokens only. English acknowledgements such as
    // "uh-huh" / "got it" are longer than one Chinese character, so the cap
    // counts normalized letters rather than assuming a CJK one-syllable reply.
    if (Array.from(normalized).length > 10) return false
    return this.backchannel.has(normalized)
  }

  private accept(epoch: number, source: 'asr' | 'tts' | 'turn', reason: string): boolean {
    if (epoch === this.epoch && !this.isTerminal() && this.state !== 'closing') {
      return true
    }
    this.drop(source, reason)
    return false
  }

  private drop(source: 'asr' | 'tts' | 'turn', reason: string): void {
    this.telemetryEvent('droppedEvents', {
      source,
      reason,
      epoch: this.epoch,
    })
  }

  private safeNow(): number {
    try {
      const value = this.clock.now()
      return Number.isFinite(value) ? value : 0
    } catch {
      return 0
    }
  }

  private telemetryEvent(
    name: string,
    data?: Record<string, number | string | boolean>,
  ): void {
    try {
      this.telemetry.event(name, data)
    } catch {
      // 遥测不能反向影响通话。
    }
  }

  private emit(event: CallEvent): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event)
      } catch {
        // 单个订阅者失败不影响其它订阅者与状态机。
      }
    }
  }

  private emitError(scope: ErrorScope, error: Error): void {
    this.emit({ type: 'error', error, scope, epoch: this.epoch })
    this.telemetryEvent('error', { scope, message: error.message })
  }
}

function normalizeBackchannel(text: string): string {
  return text
    .replace(/[\s，。！？、,.!?~～…·]/g, '')
    .toLowerCase()
}

function toError(value: unknown, fallback: string): Error {
  if (value instanceof Error) return value
  return new Error(typeof value === 'string' ? value : fallback)
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}
