import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { startStreamAsr } from '@/lib/scene-learning/streaming-asr'

/**
 * 这些用例锁的是"传输形态"，不是某个实现细节：
 *  - 请求数由发送节奏决定，不由帧边界决定（帧再密也不能一帧一请求）
 *  - 静音期的请求要被攒批（这是降请求数的关键）
 *  - 上报的采样率就是采集的实际采样率（不能是写死的常量）
 * 之所以要单测：真机环境下 AudioContext 可能恒为 suspended（无音频输出设备），
 * onaudioprocess 一次都不触发，浏览器里根本观察不到分片行为。
 */

const FRAME = 2048
const BYTES_PER_FRAME = FRAME * 2
const FRAME_MS = (FRAME / 16000) * 1000   // 128ms

class FakeProcessor {
  onaudioprocess: ((e: any) => void) | null = null
  connect() {}
  disconnect() {}
}

class FakeAudioContext {
  static lastOptions: any = null
  static created: FakeAudioContext[] = []
  sampleRate: number
  state = 'running'
  destination = { connect() {}, disconnect() {} }
  processor = new FakeProcessor()

  constructor(options?: any) {
    FakeAudioContext.lastOptions = options
    this.sampleRate = options?.sampleRate ?? 48000
    FakeAudioContext.created.push(this)
  }
  resume() { return Promise.resolve() }
  close() { return Promise.resolve() }
  createMediaStreamSource() { return { connect() {}, disconnect() {} } }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} } }
  createScriptProcessor() { return this.processor }
}

type Req = { action: string; bytes: number; rate: string }

function installEnv() {
  const reqs: Req[] = []
  ;(globalThis as any).fetch = vi.fn(async (url: string, init?: any) => {
    const action = (url.split('action=')[1] || '').split('&')[0]
    const rate = (url.split('rate=')[1] || '').split('&')[0]
    const body = init?.body
    reqs.push({ action, rate, bytes: body ? (body.byteLength ?? body.size ?? -1) : -1 })
    if (action === 'start') return new Response(JSON.stringify({ id: 'sess-1' }), { status: 200 })
    if (action === 'events') {
      // 永不结束的 SSE：测试只关心上行，收尾靠 abort()
      return new Response(new ReadableStream({ start() {} }), {
        status: 200, headers: { 'Content-Type': 'text/event-stream' },
      })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })
  ;(globalThis as any).window = { AudioContext: FakeAudioContext }
  return reqs
}

/** amplitude=0 模拟静音；0.3 模拟正常说话（RMS≈0.21，远高于 0.006 阈值）。 */
const drive = (ctx: FakeAudioContext, frames: number, amplitude = 0) => {
  const data = new Float32Array(FRAME)
  for (let i = 0; i < FRAME; i++) data[i] = Math.sin(i * 0.05) * amplitude
  for (let n = 0; n < frames; n++) ctx.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const chunks = (reqs: Req[]) => reqs.filter((r) => r.action === 'chunk')

const open = () => startStreamAsr({} as MediaStream, {
  lang: 'en-US', segmentationMs: 500, onFinal: () => {},
})

describe('startStreamAsr 上行分片', () => {
  beforeEach(() => { FakeAudioContext.created = []; FakeAudioContext.lastOptions = null })
  afterEach(() => { delete (globalThis as any).window; delete (globalThis as any).fetch })

  it('多帧合并成一个请求，帧边界不决定请求数', async () => {
    const reqs = installEnv()
    const session = await open()
    const ctx = FakeAudioContext.created[0]

    drive(ctx, 3, 0.3)                       // 384ms 语音
    await sleep(900)                         // 越过语音段 800ms 的发送点
    expect(chunks(reqs)).toHaveLength(1)
    expect(chunks(reqs)[0].bytes).toBe(3 * BYTES_PER_FRAME)
    session.abort()
  })

  it('静音期攒批：短时间内的静音不立刻发', async () => {
    const reqs = installEnv()
    const session = await open()
    const ctx = FakeAudioContext.created[0]

    drive(ctx, 3)                            // 384ms 静音
    await sleep(1000)                        // 离 3000ms 的攒批上限还很远
    expect(chunks(reqs)).toHaveLength(0)

    await sleep(2400)                        // 越过 3000ms
    expect(chunks(reqs)).toHaveLength(1)
    session.abort()
  })

  it('同样的帧数，语音发得比静音快', async () => {
    const reqs = installEnv()
    const session = await open()
    const ctx = FakeAudioContext.created[0]

    // 先静音：3 帧（384ms）在 1000ms 内不该发出去
    drive(ctx, 3)
    await sleep(1000)
    expect(chunks(reqs)).toHaveLength(0)

    // 再语音：同样 3 帧，900ms 内必须发出去（静音那批被并进同一次请求）
    drive(ctx, 3, 0.3)
    await sleep(900)
    expect(chunks(reqs)).toHaveLength(1)
    session.abort()
  })

  it('说过话之后的静音要抢时间（这段决定断句延迟）', async () => {
    const reqs = installEnv()
    const session = await open()
    const ctx = FakeAudioContext.created[0]

    drive(ctx, 2, 0.3)          // 说话
    await sleep(900)
    expect(chunks(reqs)).toHaveLength(1)

    // 说完之后的静音：按 300ms 的断句节奏发，而不是 3000ms 的攒批节奏
    drive(ctx, 2)
    await sleep(400)
    expect(chunks(reqs)).toHaveLength(2)
    session.abort()
  })

  it('一帧都没有时不发空请求', async () => {
    const reqs = installEnv()
    const session = await open()
    await sleep(1500)
    expect(chunks(reqs)).toHaveLength(0)
    session.abort()
  })

  it('申请 16k 采集，并把实际采样率随请求上报', async () => {
    const reqs = installEnv()
    const session = await open()
    expect(FakeAudioContext.lastOptions).toEqual({ sampleRate: 16000 })
    expect(session.sampleRate).toBe(16000)
    expect(reqs[0]).toMatchObject({ action: 'start', rate: '16000' })
    session.abort()
  })

  it('浏览器不支持 sampleRate 选项时退回默认率，链路不中断', async () => {
    const reqs = installEnv()
    const StrictCtx = class extends FakeAudioContext {
      constructor(options?: any) {
        if (options && options.sampleRate) throw new TypeError('sampleRate not supported')
        super()
      }
    }
    ;(globalThis as any).window = { AudioContext: StrictCtx }
    const session = await open()
    expect(session.sampleRate).toBe(48000)
    expect(reqs[0]).toMatchObject({ action: 'start', rate: '48000' })
    session.abort()
  })
})
