import { describe, expect, it } from 'vitest'
import { TransportAsrSession, type AsrTransport } from './asr-session'
import type {
  AsrSessionHandle,
  AsrEvent as TransportEvent,
  StartSessionOptions,
} from '../transport/asr-transport'
import type { AsrEvent, AsrSessionLost, AsrStatus, Clock } from '../ports'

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

class FakeHandle implements AsrSessionHandle {
  readonly sessionId = 'fake-session'
  readonly chunks: Array<{ pcm: Int16Array; hasSpeech: boolean }> = []
  aborted = false
  ended = false
  disposed = false
  private onEvent: ((event: TransportEvent) => void) | null = null
  private onFatal: ((message: string) => void) | undefined
  private onLost: ((info: AsrSessionLost) => void) | undefined

  constructor(private readonly options: StartSessionOptions) {
    this.onFatal = options.onFatal
    this.onLost = options.onSessionLost
  }

  pushChunk(bytes: ArrayBuffer | Uint8Array | Int16Array, hasSpeech = false): void {
    const view = bytes instanceof Int16Array ? bytes : new Int16Array(bytes as ArrayBuffer)
    this.chunks.push({ pcm: view.slice(), hasSpeech })
  }

  readEvents(onEvent: (event: TransportEvent) => void): void {
    this.onEvent = onEvent
  }

  endSession(): void { this.ended = true }
  abort(): void { this.aborted = true }
  armDoneTimeout(): void {}
  dispose(): void { this.disposed = true }

  fire(event: TransportEvent): void { this.onEvent?.(event) }
  fatal(message: string): void { this.onFatal?.(message) }
  lost(info: AsrSessionLost): void { this.onLost?.(info) }
}

class FakeTransport implements AsrTransport {
  readonly handles: FakeHandle[] = []

  startSession(options: StartSessionOptions): Promise<AsrSessionHandle> {
    const handle = new FakeHandle(options)
    this.handles.push(handle)
    return Promise.resolve(handle)
  }
}

function frame(value = 1000, length = 1024): Int16Array {
  const pcm = new Int16Array(length)
  pcm.fill(value)
  return pcm
}

function setup() {
  const clock = new FakeClock()
  const transport = new FakeTransport()
  const session = new TransportAsrSession({ transport, clock })
  const events: AsrEvent[] = []
  const statuses: AsrStatus[] = []
  session.onEvent((e) => events.push(e))
  session.onStatus((s) => statuses.push(s))
  return { clock, transport, session, events, statuses }
}

describe('TransportAsrSession', () => {
  it('把 seedPcm 作为首片上传且只上传一次', async () => {
    const { clock, transport, session } = setup()
    const seed = frame(1234, 3200)
    await session.open({ language: 'zh-CN', seedPcm: seed })

    const handle = transport.handles[0]
    expect(handle.chunks).toHaveLength(1)
    expect(Array.from(handle.chunks[0].pcm)).toEqual(Array.from(seed))
    expect(handle.chunks[0].hasSpeech).toBe(true)

    const next = frame(2222, 1024)
    session.push(next)
    clock.advance(1000)

    expect(handle.chunks).toHaveLength(2)
    // 第二片只包含 push 的帧，绝不包含 seed 的二次上传。
    expect(Array.from(handle.chunks[1].pcm)).toEqual(Array.from(next))
  })

  it('开口第一帧立即发送，不等攒批（首字延迟由它决定）', async () => {
    // 首条字幕取决于服务端第一次出 interim，而 interim 只在音频到达后才可能产生。
    // 把开口那 800ms 压在本地，换不来任何请求节省（这批迟早要发），只增加首字延迟。
    const { clock, transport, session } = setup()
    await session.open({ language: 'zh-CN' })
    const handle = transport.handles[0]

    session.push(frame())
    expect(handle.chunks).toHaveLength(1)
    expect(handle.chunks[0].pcm).toHaveLength(1024)
    void clock
  })

  it('稳态语音仍按 decideFlush 攒批，不做到达即发', async () => {
    const { clock, transport, session } = setup()
    // 带 seedOpen：heardSpeech 已为真，后续帧不再是「开口」，走稳态节奏。
    await session.open({ language: 'zh-CN', seedPcm: frame(1500, 512) })
    const handle = transport.handles[0]
    const seedChunks = handle.chunks.length

    session.push(frame())
    // 64ms 语音帧：语音节奏 800ms - 已攒 64ms = 736ms
    clock.advance(735)
    expect(handle.chunks).toHaveLength(seedChunks)
    clock.advance(1)
    expect(handle.chunks).toHaveLength(seedChunks + 1)
    expect(handle.chunks[seedChunks].pcm).toHaveLength(1024)
  })

  it('asrGen 从 1 起按 open 次序递增，旧代事件被丢弃', async () => {
    const { transport, session, events } = setup()
    await session.open({ language: 'zh-CN' })
    expect(session.gen).toBe(1)

    const first = transport.handles[0]
    first.fire({ type: 'interim', transcript: '你' })
    first.fire({ type: 'final', transcript: '你好' })

    expect(events.map((e) => [e.type, e.asrGen])).toEqual([
      ['partial', 1],
      ['final', 1],
    ])

    await session.open({ language: 'zh-CN' })
    expect(session.gen).toBe(2)

    // 旧会话的迟到事件必须被按代次丢弃。
    first.fire({ type: 'interim', transcript: '旧' })
    transport.handles[1].fire({ type: 'interim', transcript: '新' })

    expect(events).toHaveLength(3)
    expect(events[2]).toMatchObject({ type: 'partial', text: '新', asrGen: 2 })
  })

  it('每次 final 后生成新的 utteranceId', async () => {
    const { transport, session, events } = setup()
    await session.open({ language: 'zh-CN' })
    const handle = transport.handles[0]

    handle.fire({ type: 'interim', transcript: '你' })
    handle.fire({ type: 'final', transcript: '你好' })
    handle.fire({ type: 'interim', transcript: '再' })

    const [partialA, finalA, partialB] = events
    expect(partialA.utteranceId).toBe(finalA.utteranceId)
    expect(partialB.utteranceId).not.toBe(finalA.utteranceId)
  })

  it('会话丢失：只报 reconnecting + onSessionLost，绝不伪发 open', async () => {
    const { transport, session, statuses } = setup()
    const lost: AsrSessionLost[] = []
    session.onSessionLost((info) => lost.push(info))
    await session.open({ language: 'zh-CN' })
    statuses.length = 0

    transport.handles[0].lost({ reason: 'asr-session-404', status: 404 })

    expect(statuses).toEqual(['reconnecting'])
    expect(lost).toEqual([{ reason: 'asr-session-404', status: 404 }])
    expect(transport.handles[0].aborted).toBe(true)
  })

  it('传输 fatal 也走 sessionLost（不直接报错、不降级）', async () => {
    const { transport, session, statuses, events } = setup()
    const lost: AsrSessionLost[] = []
    session.onSessionLost((info) => lost.push(info))
    await session.open({ language: 'zh-CN' })
    statuses.length = 0

    transport.handles[0].fatal('断流')

    expect(statuses).toEqual(['reconnecting'])
    expect(lost).toHaveLength(1)
    expect(events.some((e) => e.type === 'error')).toBe(false)
  })

  it('close 封口会话且不向编排层伪报 closed', async () => {
    const { clock, transport, session, statuses } = setup()
    await session.open({ language: 'zh-CN' })
    const handle = transport.handles[0]

    const closing = session.close()
    clock.advance(200)
    await closing

    expect(handle.ended).toBe(true)
    // 主动 close 是我方动作，不是服务端 done；上报 closed 会让编排层
    // 把「切回打字」误判成识别会话自然终结，进而判死整通电话。
    expect(statuses).not.toContain('closed')
  })
})
