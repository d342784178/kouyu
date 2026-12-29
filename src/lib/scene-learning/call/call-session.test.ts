import { describe, expect, it } from 'vitest'
import { CallSession, type CallEvent, type CallState } from './call-session'
import type {
  AsrEvent,
  AudioSource,
  AsrSession,
  AsrSessionLost,
  AsrStatus,
  AudioFrame,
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

const FRAME_SAMPLES = 1024

// ───────────────────────── 假端口 ─────────────────────────

class FakeClock implements Clock {
  private current = 0
  private seq = 0
  private readonly timers = new Map<number, { at: number; fn: () => void }>()

  now(): number {
    return this.current
  }

  setTimeout(fn: () => void, ms: number): number {
    const id = ++this.seq
    this.timers.set(id, { at: this.current + ms, fn })
    return id
  }

  clearTimeout(id: number): void {
    this.timers.delete(id)
  }

  advance(ms: number): void {
    const target = this.current + ms
    for (;;) {
      let nextId: number | null = null
      let nextAt = Number.POSITIVE_INFINITY
      for (const [id, timer] of this.timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at
          nextId = id
        }
      }
      if (nextId === null) break
      const timer = this.timers.get(nextId)
      this.timers.delete(nextId)
      if (!timer) break
      this.current = timer.at
      timer.fn()
    }
    this.current = target
  }
}

class FakeTelemetry implements Telemetry {
  readonly events: Array<{
    name: string
    data?: Record<string, number | string | boolean>
  }> = []

  event(name: string, data?: Record<string, number | string | boolean>): void {
    this.events.push({ name, data })
  }

  count(name: string): number {
    return this.events.filter((e) => e.name === name).length
  }

  find(name: string): Array<Record<string, number | string | boolean> | undefined> {
    return this.events.filter((e) => e.name === name).map((e) => e.data)
  }
}

class FakeVad implements Vad {
  private readonly listeners = new Set<(d: VadDecision) => void>()
  readonly pushed: AudioFrame[] = []

  push(frame: AudioFrame): void {
    this.pushed.push(frame)
  }

  reset(): void {
    this.pushed.length = 0
  }

  onDecision(cb: (d: VadDecision) => void): Unsub {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  emitStart(rms: number, tMs: number): void {
    for (const cb of Array.from(this.listeners)) cb({ kind: 'start', rms, tMs })
  }

  emitLevel(rms: number, tMs: number): void {
    for (const cb of Array.from(this.listeners)) cb({ kind: 'level', rms, tMs })
  }
}

class FakePreRoll {
  private frames: Int16Array[] = []
  readonly appends: Int16Array[] = []
  cleared = 0

  append(frame: Int16Array): void {
    this.frames.push(frame.slice())
    this.appends.push(frame.slice())
  }

  snapshot(): Int16Array {
    return concat(this.frames)
  }

  clear(): void {
    this.frames = []
    this.cleared += 1
  }
}

class FakeAsr implements AsrSession {
  gen = 0
  readonly openCalls: Array<{ language: string; seedPcm?: Int16Array }> = []
  readonly pushCalls: Int16Array[] = []
  closeCalls = 0
  failOpen = false
  /** 可控的慢关闭：resolveClose() 后才完成，用来模拟 200ms closeGraceMs 窗口。 */
  closeHangs = false
  private resolveClose: (() => void) | null = null

  finishClose(): void {
    this.resolveClose?.()
    this.resolveClose = null
  }

  private readonly eventListeners = new Set<(e: AsrEvent) => void>()
  private readonly statusListeners = new Set<(s: AsrStatus) => void>()
  private readonly lostListeners = new Set<(info: AsrSessionLost) => void>()

  async open(options: { language: string; seedPcm?: Int16Array }): Promise<void> {
    this.openCalls.push(options)
    this.gen += 1
    if (this.failOpen) throw new Error('asr open failed')
  }

  push(pcm: Int16Array): void {
    this.pushCalls.push(pcm)
  }

  close(): Promise<void> {
    this.closeCalls += 1
    if (this.closeHangs) {
      return new Promise<void>((resolve) => { this.resolveClose = resolve })
    }
    return Promise.resolve()
  }

  onEvent(cb: (e: AsrEvent) => void): Unsub {
    this.eventListeners.add(cb)
    return () => this.eventListeners.delete(cb)
  }

  onStatus(cb: (s: AsrStatus) => void): Unsub {
    this.statusListeners.add(cb)
    return () => this.statusListeners.delete(cb)
  }

  onSessionLost(cb: (info: AsrSessionLost) => void): Unsub {
    this.lostListeners.add(cb)
    return () => this.lostListeners.delete(cb)
  }

  emitLost(info: AsrSessionLost): void {
    for (const cb of Array.from(this.lostListeners)) cb(info)
  }

  emitFinal(text: string, utteranceId = 'u1'): void {
    const event: AsrEvent = {
      type: 'final',
      text,
      asrGen: this.gen,
      utteranceId,
    }
    for (const cb of Array.from(this.eventListeners)) cb(event)
  }

  emitPartial(text: string, utteranceId = 'u1'): void {
    const event: AsrEvent = {
      type: 'partial',
      text,
      asrGen: this.gen,
      utteranceId,
    }
    for (const cb of Array.from(this.eventListeners)) cb(event)
  }

  emitFinalWithGen(text: string, asrGen: number): void {
    for (const cb of Array.from(this.eventListeners)) {
      cb({ type: 'final', text, asrGen, utteranceId: 'old' })
    }
  }

  emitStatus(status: AsrStatus): void {
    for (const cb of Array.from(this.statusListeners)) cb(status)
  }
}

class FakeTtsHandle implements TtsHandle {
  readonly pushes: string[] = []
  started = false
  ended = false
  aborted = false
  abortResult: Promise<void> | null = null

  private readonly startListeners = new Set<() => void>()
  private readonly endListeners = new Set<(r: TtsEndReason, err?: Error) => void>()

  push(delta: string): void {
    this.pushes.push(delta)
  }

  end(): void {
    this.ended = true
  }

  abort(): Promise<void> | void {
    this.aborted = true
    this.emitEnd('aborted')
    return this.abortResult ?? undefined
  }

  onStart(cb: () => void): Unsub {
    this.startListeners.add(cb)
    return () => this.startListeners.delete(cb)
  }

  onEnd(cb: (r: TtsEndReason, err?: Error) => void): Unsub {
    this.endListeners.add(cb)
    return () => this.endListeners.delete(cb)
  }

  emitStart(): void {
    this.started = true
    for (const cb of Array.from(this.startListeners)) cb()
  }

  emitEnd(reason: TtsEndReason, err?: Error): void {
    for (const cb of Array.from(this.endListeners)) cb(reason, err)
  }
}

class FakeTtsSink implements TtsSink {
  readonly handles: FakeTtsHandle[] = []
  hangAbort = false

  open(_profile: TtsProfile): TtsHandle {
    const handle = new FakeTtsHandle()
    if (this.hangAbort) handle.abortResult = new Promise<void>(() => undefined)
    this.handles.push(handle)
    return handle
  }
}

class FakeAudioSource implements AudioSource {
  startCalls = 0
  stopCalls = 0
  startFails = false
  readonly frames: Array<(f: AudioFrame) => void> = []
  sampleRate = 16000

  async start(): Promise<void> {
    this.startCalls += 1
    if (this.startFails) throw new Error('mic denied')
  }

  stop(): void {
    this.stopCalls += 1
  }

  dispose(): void {
    this.stop()
  }

  onFrame(cb: (f: AudioFrame) => void): Unsub {
    this.frames.push(cb)
    return () => undefined
  }

  onError(): Unsub {
    return () => undefined
  }
}

class FakeTurnCall {
  readonly input: {
    text: string
    history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  }
  readonly signal: AbortSignal
  private readonly events: TurnEvent[] = []
  private waiters: Array<() => void> = []
  private closed = false

  constructor(
    input: {
      text: string
      history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    },
    signal: AbortSignal,
  ) {
    this.input = input
    this.signal = signal
  }

  push(event: TurnEvent): void {
    this.events.push(event)
    this.wake()
  }

  finish(): void {
    this.closed = true
    this.wake()
  }

  async *[Symbol.asyncIterator](): AsyncIterator<TurnEvent> {
    for (;;) {
      if (this.events.length > 0) {
        yield this.events.shift() as TurnEvent
        continue
      }
      if (this.closed) return
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
  }

  private wake(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const resolve of waiters) resolve()
  }
}

class FakeTurnRunner implements TurnRunner {
  readonly calls: FakeTurnCall[] = []

  run(
    input: {
      text: string
      history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    },
    signal: AbortSignal,
  ): AsyncIterable<TurnEvent> {
    const call = new FakeTurnCall(input, signal)
    this.calls.push(call)
    return call
  }
}

// ───────────────────────── 测试工具 ─────────────────────────

interface Env {
  session: CallSession
  clock: FakeClock
  telemetry: FakeTelemetry
  vad: FakeVad
  preRoll: FakePreRoll
  asr: FakeAsr
  tts: FakeTtsSink
  turn: FakeTurnRunner
  audioSource: FakeAudioSource
  events: CallEvent[]
}

function setup(options: {
  preRollMs?: number
  bargeInMinMs?: number
  closeTimeoutMs?: number
  canStartTurn?: () => boolean
  initialHistory?: { role: 'system' | 'user' | 'assistant'; content: string }[]
  historyProvider?: () => { role: 'system' | 'user' | 'assistant'; content: string }[]
} = {}): Env {
  const clock = new FakeClock()
  const telemetry = new FakeTelemetry()
  const vad = new FakeVad()
  const preRoll = new FakePreRoll()
  const asr = new FakeAsr()
  const tts = new FakeTtsSink()
  const turn = new FakeTurnRunner()
  const audioSource = new FakeAudioSource()
  const events: CallEvent[] = []

  const session = new CallSession({
    asr,
    tts,
    turn,
    vad,
    preRoll,
    clock,
    telemetry,
    audioSource,
    ...options,
  })
  session.onEvent((event) => events.push(event))

  return { session, clock, telemetry, vad, preRoll, asr, tts, turn, audioSource, events }
}

function frame(seed: number, rms = 0.2, tMs = 0): AudioFrame {
  const pcm = new Int16Array(FRAME_SAMPLES)
  pcm.fill(seed)
  return { pcm, rms, tMs }
}

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve()
}

async function toSpeaking(env: Env): Promise<void> {
  env.asr.emitFinal('你好')
  await flush()
  env.turn.calls[0].push({ type: 'delta', text: '你好呀' })
  await flush()
  env.tts.handles[0].emitStart()
  await flush()
  expect(env.session.getState()).toBe('speaking')
}

function concat(frames: Int16Array[]): Int16Array {
  let total = 0
  for (const frame of frames) total += frame.length
  const out = new Int16Array(total)
  let offset = 0
  for (const frame of frames) {
    out.set(frame, offset)
    offset += frame.length
  }
  return out
}

function stateReasons(events: CallEvent[]): string[] {
  return events
    .filter((e): e is Extract<CallEvent, { type: 'state' }> => e.type === 'state')
    .map((e) => e.reason)
}

// ───────────────────────── T1–T12 ─────────────────────────

describe('CallSession 状态机与竞态', () => {
  it('T1 connecting 建会话失败 → degraded', async () => {
    const env = setup()
    env.asr.failOpen = true

    await env.session.start()

    expect(env.session.getState()).toBe('degraded')
    expect(env.events.some((e) => e.type === 'error' && e.scope === 'asr')).toBe(true)
    expect(env.asr.pushCalls.length).toBe(0)
  })

  it('T2 connecting 期间用户说话 → 帧进 preRoll 且 open 时作 seed', async () => {
    const env = setup()
    const first = frame(1, 0.2, 64)
    const second = frame(2, 0.2, 128)

    const started = env.session.start()
    // start() 在 open 前让出一拍：connecting 期间的帧应落进 PreRoll。
    env.session.ingestFrame(first)
    env.session.ingestFrame(second)
    await started

    expect(env.session.getState()).toBe('listening')
    expect(env.asr.openCalls).toHaveLength(1)
    const seed = env.asr.openCalls[0].seedPcm
    expect(seed).toBeDefined()
    expect(seed?.length).toBe(FRAME_SAMPLES * 2)
    expect(seed?.[0]).toBe(1)
    expect(seed?.[FRAME_SAMPLES]).toBe(2)
    // connecting 期间不得把帧推给尚未打开的 ASR。
    expect(env.asr.pushCalls.length).toBe(0)
  })

  it('T3 listening 误触发 start 但无 final → 不提交', async () => {
    const env = setup()
    await env.session.start()

    env.vad.emitStart(0.5, 64)
    await flush()

    expect(env.session.getState()).toBe('userSpeaking')
    expect(env.events.some((e) => e.type === 'user')).toBe(false)
    expect(env.turn.calls.length).toBe(0)
    expect(env.asr.emitFinalWithGen).toBeTypeOf('function')
  })

  it('T4 thinking 中 ASR final → 旧 turn abort、epoch 递增、新轮启动', async () => {
    const env = setup()
    await env.session.start()

    env.asr.emitFinal('第一轮')
    await flush()
    expect(env.session.getState()).toBe('thinking')
    const firstCall = env.turn.calls[0]
    const firstEpoch = env.session.getEpoch()

    env.asr.emitFinal('第二轮')
    await flush()

    expect(firstCall.signal.aborted).toBe(true)
    expect(env.session.getEpoch()).toBe(firstEpoch + 1)
    expect(env.turn.calls).toHaveLength(2)
    expect(env.turn.calls[1].input.text).toBe('第二轮')
    expect(env.events.filter((e) => e.type === 'user')).toHaveLength(2)
    expect(env.session.getState()).toBe('thinking')
  })

  it('T5 speaking 中 Vad start 未达 150ms → 不打断', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)

    env.vad.emitStart(0.5, 64)
    env.clock.advance(100)
    await flush()

    expect(env.tts.handles[0].aborted).toBe(false)
    expect(env.session.getState()).toBe('speaking')
    expect(env.events.some((e) => e.type === 'barge-in')).toBe(false)
  })

  it('T6 达阈值 → 停播 + seedPcm 注入新会话', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)

    const spoken = frame(7, 0.5, 200)
    env.session.ingestFrame(spoken)
    env.vad.emitStart(0.5, 200)
    env.clock.advance(150)
    await flush()

    expect(env.tts.handles[0].aborted).toBe(true)
    expect(env.asr.openCalls).toHaveLength(2)
    const seed = env.asr.openCalls[1].seedPcm
    expect(seed?.length).toBe(FRAME_SAMPLES)
    expect(seed?.[0]).toBe(7)
    expect(env.session.getAsrGen()).toBe(2)
    expect(env.session.getState()).toBe('listening')
    expect(env.events.some((e) => e.type === 'barge-in')).toBe(true)
    expect(env.telemetry.count('bargeInLatencyMs')).toBe(1)
  })

  it('T7 speaking 中 backchannel final → 不停播', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)
    const epochBefore = env.session.getEpoch()

    env.asr.emitFinal('uh-huh')
    await flush()

    expect(env.tts.handles[0].aborted).toBe(false)
    expect(env.session.getState()).toBe('speaking')
    expect(env.session.getEpoch()).toBe(epochBefore)
    expect(env.events.some((e) => e.type === 'backchannel')).toBe(true)
  })

  it('T8 播放自然结束与 barge-in 同帧 → barge-in 优先且旧 onEnd 被 epoch 丢弃', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)

    env.vad.emitStart(0.5, 64)
    env.clock.advance(150)
    // 同帧：barge-in 已 bump epoch 并 abort；旧句柄此时才报自然结束。
    const oldHandle = env.tts.handles[0]
    oldHandle.emitEnd('ended')
    await flush()

    expect(oldHandle.aborted).toBe(true)
    expect(stateReasons(env.events)).not.toContain('tts-ended')
    expect(stateReasons(env.events)).toContain('barge-in-complete')
    const dropped = env.telemetry.find('droppedEvents') ?? []
    expect(
      dropped.some((data) => data?.source === 'tts'),
    ).toBe(true)
  })

  it('T9 stop 时在途 TTS 未 resolve → 2s 后仍 ended', async () => {
    const env = setup()
    env.tts.hangAbort = true
    await env.session.start()
    await toSpeaking(env)

    const stopped = env.session.stop('hangup')
    await flush()
    expect(env.session.getState()).toBe('closing')
    expect(env.events.some((e) => e.type === 'ended')).toBe(false)

    env.clock.advance(2000)
    await stopped

    expect(env.session.getState()).toBe('ended')
    const ended = env.events.filter((e) => e.type === 'ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]).toMatchObject({ type: 'ended', reason: 'hangup' })
    expect(env.telemetry.count('closeTimeout')).toBe(1)
  })

  it('T10 会话丢失 → 用 preRoll 静默重开，不降级、不报错', async () => {
    const env = setup()
    await env.session.start()
    const pushesBefore = env.asr.pushCalls.length

    env.session.ingestFrame(frame(9, 0.3, 300))
    env.asr.emitLost({ reason: 'asr-session-404', status: 404 })
    expect(env.session.getState()).toBe('reconnecting')

    await flush()

    expect(env.asr.openCalls).toHaveLength(2)
    const seed = env.asr.openCalls[1].seedPcm
    expect(seed?.length).toBe(FRAME_SAMPLES)
    expect(seed?.[0]).toBe(9)
    expect(env.session.getAsrGen()).toBe(2)
    expect(env.session.getState()).toBe('listening')
    expect(env.telemetry.count('asrLost')).toBe(1)
    expect(env.telemetry.count('asrReopen')).toBeGreaterThanOrEqual(1)
    // 静默自愈：丢失不是错误事件，UI 不会弹“识别不可用”。
    expect(env.events.some((e) => e.type === 'error')).toBe(false)
    expect(env.session.getState()).not.toBe('degraded')
    expect(env.asr.pushCalls.length).toBeGreaterThanOrEqual(pushesBefore)
  })

  it('T10b 播放中丢失 → 不打断 TTS、状态仍为 speaking', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)

    env.asr.emitLost({ reason: 'asr-session-410', status: 410 })
    await flush()

    expect(env.tts.handles[0].aborted).toBe(false)
    expect(env.session.getState()).toBe('speaking')
    expect(env.asr.openCalls).toHaveLength(2)
    expect(env.events.some((e) => e.type === 'error')).toBe(false)
  })

  it('T10c 会话丢失未触发重复重开（open 回声不得二次建会话）', async () => {
    const env = setup()
    await env.session.start()

    env.asr.emitLost({ reason: 'asr-session-404', status: 404 })
    env.asr.emitStatus('open')
    await flush()

    expect(env.asr.openCalls).toHaveLength(2)
    expect(env.session.getState()).toBe('listening')
  })

  it('T13 播放期低于人声下限的抖动不触发 barge-in', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)

    // 远低于 VAD 绝对起点（0.01）的数字静音抖动：不得被比值门槛误判成人声。
    env.vad.emitStart(0.004, 200)
    env.clock.advance(150)
    await flush()

    expect(env.tts.handles[0].aborted).toBe(false)
    expect(env.session.getState()).toBe('speaking')
    expect(env.events.some((e) => e.type === 'barge-in')).toBe(false)
    expect(env.telemetry.count('falseBargeIn')).toBe(1)
  })

  it('T11 连续 3 次 failed → degraded', async () => {
    const env = setup()
    await env.session.start()

    env.asr.emitStatus('failed')
    expect(env.session.getState()).toBe('reconnecting')
    env.asr.emitStatus('failed')
    expect(env.session.getState()).toBe('reconnecting')
    env.asr.emitStatus('failed')

    expect(env.session.getState()).toBe('degraded')
    expect(env.telemetry.count('degraded')).toBe(1)
  })

  it('T14 轮次闸门关闭 → 新 final 不收 user、不启动 turn（P1-1）', async () => {
    const env = setup({ canStartTurn: () => false })
    await env.session.start()

    env.asr.emitFinal('第八句')
    await flush()

    expect(env.events.some((e) => e.type === 'user')).toBe(false)
    expect(env.turn.calls).toHaveLength(0)
    expect(env.session.getEpoch()).toBe(0)
    expect(env.session.getState()).toBe('listening')
    expect(env.telemetry.count('turnRejected')).toBe(1)
  })

  it('T15 上限后不再允许 barge-in 切断最后一轮回复', async () => {
    // 模拟第 7 句已收录后业务关闭闸门：在途的本轮仍继续，但不允许打断/新轮。
    let accepting = true
    const env = setup({ canStartTurn: () => accepting })
    await env.session.start()
    env.asr.emitFinal('第 7 句')
    await flush()
    accepting = false
    // 闸门关掉的是「新轮」，已经在途的本轮照常进入 speaking。
    env.turn.calls[0].push({ type: 'delta', text: '最后一轮回复' })
    await flush()
    env.tts.handles[0].emitStart()
    await flush()
    expect(env.session.getState()).toBe('speaking')

    env.vad.emitStart(0.6, 64)
    env.clock.advance(200)
    await flush()

    expect(env.tts.handles[0].aborted).toBe(false)
    expect(env.session.getState()).toBe('speaking')
    expect(env.telemetry.count('bargeInSuppressed')).toBe(1)
  })


  it('T16 suspend 释放麦克风与 ASR，但保留会话且不进入 ended', async () => {
    const env = setup()
    await env.session.start()
    expect(env.session.getState()).toBe('listening')
    expect(env.audioSource.startCalls).toBe(1)

    await env.session.suspend()

    expect(env.session.getState()).toBe('suspended')
    expect(env.audioSource.stopCalls).toBe(1)
    expect(env.asr.closeCalls).toBe(1)
    // 暂停不是结束：不得发 ended 事件，也不得进入 closing。
    expect(env.session.getState()).not.toBe('ended')
    expect(stateReasons(env.events)).toContain('user-suspend')
  })

  it('T17 暂停期间帧不进 ASR、VAD 不判打断', async () => {
    const env = setup()
    await env.session.start()
    await toSpeaking(env)
    const pushesBefore = env.asr.pushCalls.length

    await env.session.suspend()
    env.session.ingestFrame(frame(7, 0.9, 1000))
    env.vad.emitStart(0.9, 1000)
    env.clock.advance(500)
    await flush()

    expect(env.asr.pushCalls.length).toBe(pushesBefore)
    expect(env.session.getState()).toBe('suspended')
    // 暂停后不得再产生新的 barge-in 动作。
    expect(env.telemetry.count('bargeIn')).toBe(0)
  })

  it('T18 resume 重开采集与 ASR 并带 PreRoll seed，轮次与 epoch 递增', async () => {
    const env = setup()
    await env.session.start()
    const epochBefore = env.session.getEpoch()
    const openCallsBefore = env.asr.openCalls.length

    await env.session.suspend()
    await env.session.resume()

    expect(env.session.getState()).toBe('listening')
    expect(env.audioSource.startCalls).toBe(2)
    expect(env.asr.openCalls.length).toBe(openCallsBefore + 1)
    expect(env.session.getEpoch()).toBeGreaterThan(epochBefore)
    // resume 不得重播开场：会话内不存在任何 assistant 输出事件。
    expect(env.events.some((e) => e.type === 'assistant-delta')).toBe(false)
  })

  it('T19 resume 时麦克风失败 → degraded，不静默留在 listening', async () => {
    const env = setup()
    await env.session.start()
    await env.session.suspend()

    env.audioSource.startFails = true
    await env.session.resume()

    expect(env.session.getState()).toBe('degraded')
    expect(env.events.some((e) => e.type === 'error' && e.scope === 'audio')).toBe(true)
  })

  it('T20 暂停期 ASR 上报 closed 不得把通话判死', async () => {
    const env = setup()
    await env.session.start()
    await env.session.suspend()

    // suspend 内部会 closeAsrSafe()；真实适配器在关闭后如实上报 'closed'。
    env.asr.emitStatus('closed')
    await flush()

    expect(env.session.getState()).toBe('suspended')
    expect(stateReasons(env.events)).not.toContain('asr-closed')

    // 仍可正常 resume，说明会话没被判死。
    await env.session.resume()
    expect(env.session.getState()).toBe('listening')
  })

  it('T21 suspend 收尾未完成时 resume 不得停掉新会话的麦克风', async () => {
    const env = setup()
    await env.session.start()
    env.asr.closeHangs = true

    const suspending = env.session.suspend()
    await flush()
    // 用户立刻点「继续语音」：resume 不应被上一次 suspend 的迟到收尾打断。
    await env.session.resume()
    const stopsBefore = env.audioSource.stopCalls

    await flush()
    expect(env.session.getState()).toBe('listening')
    expect(env.audioSource.stopCalls).toBe(stopsBefore)
    env.asr.finishClose()
    await suspending
  })

  it('T22 resume 后迟到的 closed 不得判死整通电话', async () => {
    const env = setup()
    await env.session.start()
    env.asr.closeHangs = true

    const suspending = env.session.suspend()
    await flush()
    await env.session.resume()
    // 旧代次识别会话的关闭回执在 resume 之后才到。
    env.asr.emitStatus('closed')
    await flush()

    // 关键不变量：迟到的 closed 不得把通话判死（不得产生 ended 事件）。
    expect(env.session.getState()).toBe('listening')
    expect(env.events.some((e) => e.type === 'ended')).toBe(false)
    expect(stateReasons(env.events)).not.toContain('asr-closed')
    // 真实 TransportAsrSession 在 close() 后设 closing 标志，服务端迟到的 done
    // 根本不会上报；这里手动注入是为了验证状态机的健壮性——即便收到，也只是
    // 多换一次识别会话（不丢上下文），绝不能结束通话。
    expect(env.asr.openCalls.length).toBeGreaterThan(1)
    env.asr.finishClose()
    await suspending
  })

  it('T23 suspend 清理残留 PCM，下一句发音评估不带暂停前音频', async () => {
    const env = setup()
    await env.session.start()
    // 暂停前说了半句：既进 PreRoll 也进当前 utterance 缓冲。
    env.session.ingestFrame(frame(7, 0.9, 64))
    await flush()
    expect(env.preRoll.snapshot().length).toBeGreaterThan(0)

    await env.session.suspend()
    // suspend 必须清空 PreRoll 与 utterance 缓冲：否则残留音频会混进下一句评估。
    expect(env.preRoll.snapshot().length).toBe(0)

    await env.session.resume()
    // resume 是一次新的 ASR open，seed 应为空（暂停前的半句不继承）。
    const resumeSeed = env.asr.openCalls.at(-1)?.seedPcm
    expect(resumeSeed?.length ?? 0).toBe(0)

    env.asr.emitFinal('新一句')
    await flush()
    const userEvent = env.events.find((e) => e.type === 'user')
    expect(userEvent && userEvent.type === 'user' ? userEvent.pcm.length : -1).toBe(0)
  })

  it('T24 暂停期迟到的会话丢失不得重开 ASR、不得推进 epoch', async () => {
    const env = setup()
    await env.session.start()
    await env.session.suspend()
    const epochBefore = env.session.getEpoch()
    const openCallsBefore = env.asr.openCalls.length

    env.asr.emitLost({ reason: 'late-404', status: 404 })
    await flush()

    expect(env.session.getState()).toBe('suspended')
    expect(env.session.getEpoch()).toBe(epochBefore)
    expect(env.asr.openCalls.length).toBe(openCallsBefore)
  })

  it('T12 旧 epoch 的 delta 不得进入新轮', async () => {
    const env = setup()
    await env.session.start()

    env.asr.emitFinal('第一轮')
    await flush()
    const oldCall = env.turn.calls[0]

    env.asr.emitFinal('第二轮')
    await flush()
    const newEpoch = env.session.getEpoch()

    // 旧回合的流在 abort 后仍吐出一个 delta。
    oldCall.push({ type: 'delta', text: '旧回合迟到文本' })
    await flush()

    const deltas = env.events.filter(
      (e): e is Extract<CallEvent, { type: 'assistant-delta' }> =>
        e.type === 'assistant-delta',
    )
    expect(deltas.some((e) => e.text === '旧回合迟到文本')).toBe(false)
    expect(deltas.every((e) => e.epoch === newEpoch || e.epoch < newEpoch)).toBe(true)
    expect(env.session.getEpoch()).toBe(newEpoch)
    const dropped = env.telemetry.find('droppedEvents') ?? []
    expect(dropped.some((data) => data?.source === 'turn')).toBe(true)
  })

  it('T25 historyProvider 是唯一真源：暂停期间新增的历史必须进入下一回合', async () => {
    // 场景：进通话 → 暂停 → 用户切回打字聊了一轮（只写 store）→ 恢复 → 说话。
    // 若历史只用构造期快照，打字那轮会丢，LLM 拿到的是过期上下文（E2E 4.6）。
    const store: { role: 'user' | 'assistant'; content: string }[] = [
      { role: 'assistant', content: '开场白' },
      { role: 'user', content: '语音第一句' },
    ]
    const env = setup({ historyProvider: () => store })
    await env.session.start()

    // 暂停期间打字：只改 store，不经过 CallSession。
    store.push({ role: 'user', content: '打字这一轮' })
    store.push({ role: 'assistant', content: '打字这一轮的回答' })

    await env.session.suspend()
    await env.session.resume()

    env.asr.emitFinal('恢复后的一句')
    await flush()

    const sent = env.turn.calls.at(-1)
    expect(sent).toBeDefined()
    const contents = sent!.input.history.map((m) => m.content)
    expect(contents).toContain('打字这一轮')
    expect(contents).toContain('打字这一轮的回答')
    // 当前轮文本走 input.text（TurnRunner 内部才把它拼到 conversation 尾部），
    // 因此断言 history 里不含它、且 input.text 就是它。
    expect(sent!.input.text).toBe('恢复后的一句')
    expect(contents).not.toContain('恢复后的一句')
    // 顺序必须保持：store 顺序 = 对话发生顺序。
    expect(contents.indexOf('语音第一句')).toBeLessThan(contents.indexOf('打字这一轮'))
  })

  it('T26 historyProvider 抛错时退回私有副本，不中断回合', async () => {
    const env = setup({
      initialHistory: [{ role: 'assistant', content: '开场白' }],
      historyProvider: () => {
        throw new Error('store unavailable')
      },
    })
    await env.session.start()

    env.asr.emitFinal('你好')
    await flush()

    const sent = env.turn.calls.at(-1)
    expect(sent).toBeDefined()
    expect(sent!.input.history.map((m) => m.content)).toContain('你好')
    const portError = env.telemetry.find('portError') ?? []
    expect(portError.some((data) => data?.port === 'history')).toBe(true)
  })
})

// Type-only use keeps strict checking honest without runtime cost.
const _state: CallState = 'idle'
void _state
