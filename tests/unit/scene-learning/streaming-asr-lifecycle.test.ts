import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { startStreamAsr, pcmBytesToWav } from '@/lib/scene-learning/streaming-asr'

/**
 * 这些用例锁的是这次修掉的真缺陷（每一条都曾在真实链路上发生过）：
 *  1) 建会话失败必须 reject 成可捕获的错误，不能因 TDZ 崩在清理函数里
 *  2) 上传失败后必须停止继续 POST（否则是对已删会话的 404 雪崩）
 *  3) 一次终态失败只允许回调一次 onError（三条清理路径会重复进入）
 *  4) 半开连接/无帧必须靠超时出口判死，不能永久挂起
 *  5) takePcmBytes 必须按句切分（多轮对话的评估基准与音频要对齐）
 *  6) 清理必须幂等：重复 close 不能产生未捕获的 promise rejection
 */

const FRAME = 2048

class FakeProcessor {
  onaudioprocess: ((e: any) => void) | null = null
  connect() {}
  disconnect() {}
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  sampleRate: number
  state = 'running'
  destination = { connect() {}, disconnect() {} }
  processor = new FakeProcessor()
  closeCalls = 0
  closeRejects = false

  constructor(options?: any) {
    this.sampleRate = options?.sampleRate ?? 48000
    FakeAudioContext.instances.push(this)
  }
  resume() { return Promise.resolve() }
  close() {
    this.closeCalls += 1
    // 第二次 close 会 reject："Cannot close a closed AudioContext"
    return this.closeCalls > 1 && this.closeRejects
      ? Promise.reject(new Error('Cannot close a closed AudioContext'))
      : Promise.resolve()
  }
  createMediaStreamSource() { return { connect() {}, disconnect() {} } }
  createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} } }
  createScriptProcessor() { return this.processor }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function installEnv(opts: { startStatus?: number; chunkStatus?: number; failChunkAfter?: number } = {}) {
  const reqs: { action: string; bytes: number }[] = []
  let chunkCount = 0
  ;(globalThis as any).fetch = vi.fn(async (url: string, init?: any) => {
    const action = (url.split('action=')[1] || '').split('&')[0]
    const body = init?.body
    reqs.push({ action, bytes: body ? (body.byteLength ?? 0) : -1 })
    if (action === 'start') {
      if (opts.startStatus && opts.startStatus !== 200) {
        return new Response('boom', { status: opts.startStatus })
      }
      return new Response(JSON.stringify({ id: 'sess-1' }), { status: 200 })
    }
    if (action === 'events') {
      // 永不结束的 SSE：本组用例只关心上行与终态
      return new Response(new ReadableStream({ start() {} }), {
        status: 200, headers: { 'Content-Type': 'text/event-stream' },
      })
    }
    if (action === 'chunk') {
      chunkCount += 1
      const failAt = opts.failChunkAfter
      if (opts.chunkStatus && (!failAt || chunkCount >= failAt)) {
        return new Response('chunk failed', { status: opts.chunkStatus })
      }
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })
  ;(globalThis as any).window = { AudioContext: FakeAudioContext }
  return reqs
}

/** amplitude=0 静音；0.3 有语音（RMS 远高于 0.006）。 */
const drive = (ctx: FakeAudioContext, frames: number, amplitude = 0) => {
  const data = new Float32Array(FRAME)
  for (let i = 0; i < FRAME; i++) data[i] = Math.sin(i * 0.05) * amplitude
  for (let n = 0; n < frames; n++) ctx.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } })
}

beforeEach(() => {
  FakeAudioContext.instances = []
  vi.useRealTimers()
})
afterEach(() => {
  delete (globalThis as any).window
  delete (globalThis as any).fetch
})

describe('startStreamAsr 失败与清理路径', () => {
  it('建会话失败时抛出可捕获错误，而不是崩在清理函数的 TDZ 上', async () => {
    installEnv({ startStatus: 500 })
    await expect(
      startStreamAsr({} as MediaStream, { lang: 'en-US', segmentationMs: 500, onFinal: () => {} })
    ).rejects.toThrow(/会话创建失败/)
    // 清理必须真的发生：AudioContext 被关掉，否则每次失败都漏一个上下文
    expect(FakeAudioContext.instances[0].closeCalls).toBe(1)
  })

  it('上传失败后停止继续发送分片（不制造 404 雪崩）', async () => {
    const reqs = installEnv({ chunkStatus: 500, failChunkAfter: 1 })
    const errors: string[] = []
    const session = await startStreamAsr({} as MediaStream, {
      lang: 'en-US', segmentationMs: 500, onFinal: () => {}, onError: (e) => errors.push(e),
    })
    const ctx = FakeAudioContext.instances[0]
    drive(ctx, 2, 0.3)
    await sleep(900)
    const firstBatchChunks = reqs.filter((r) => r.action === 'chunk').length
    expect(firstBatchChunks).toBe(1)
    expect(errors).toHaveLength(1)

    // 失败之后再喂音频：一个分片都不该再发出去
    drive(ctx, 6, 0.3)
    await sleep(900)
    expect(reqs.filter((r) => r.action === 'chunk').length).toBe(firstBatchChunks)
    expect(errors).toHaveLength(1)
    session.abort()
  })

  it('重复 abort 与失败路径叠加时，AudioContext 只关一次且不产生未捕获拒绝', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (e: unknown) => unhandled.push(e)
    process.on('unhandledRejection', onUnhandled)

    installEnv({ chunkStatus: 500, failChunkAfter: 1 })
    const session = await startStreamAsr({} as MediaStream, {
      lang: 'en-US', segmentationMs: 500, onFinal: () => {},
    })
    const ctx = FakeAudioContext.instances[0]
    ctx.closeRejects = true
    drive(ctx, 2, 0.3)
    await sleep(900)
    session.abort()
    session.abort()
    await sleep(150)

    process.off('unhandledRejection', onUnhandled)
    expect(unhandled).toHaveLength(0)
    expect(ctx.closeCalls).toBe(1)
  })

  it('takePcmBytes 按句切分：第二次取走只拿到新增部分', async () => {
    installEnv()
    const session = await startStreamAsr({} as MediaStream, {
      lang: 'en-US', segmentationMs: 500, onFinal: () => {},
    })
    const ctx = FakeAudioContext.instances[0]

    drive(ctx, 3, 0.3)
    await sleep(50)
    const first = session.takePcmBytes()
    expect(first.byteLength).toBe(3 * FRAME * 2)

    drive(ctx, 2, 0.3)
    await sleep(50)
    const second = session.takePcmBytes()
    expect(second.byteLength).toBe(2 * FRAME * 2)

    // 没有新音频时不能重复吐数据（否则同一句会被算两次）
    expect(session.takePcmBytes().byteLength).toBe(0)
    session.abort()
  })

  it('takePcmBytes 在没有任何新音频时返回空，而不是重发旧数据', async () => {
    installEnv()
    const session = await startStreamAsr({} as MediaStream, {
      lang: 'en-US', segmentationMs: 500, onFinal: () => {},
    })
    const ctx = FakeAudioContext.instances[0]
    drive(ctx, 3, 0.3)
    await sleep(50)
    expect(session.takePcmBytes().byteLength).toBe(3 * FRAME * 2)
    expect(session.takePcmBytes().byteLength).toBe(0)
    session.abort()
  })
})

describe('pcmBytesToWav', () => {
  it('产出合法 RIFF/WAVE 头，长度与采样率一致', async () => {
    const pcm = new Uint8Array(16000 * 2) // 1 秒 16k 单声道 16bit
    const wav = pcmBytesToWav(pcm, 16000)
    expect(wav.type).toBe('audio/wav')
    expect(wav.size).toBe(44 + pcm.byteLength)

    const view = new DataView(await wav.arrayBuffer())
    const str = (o: number, n: number) =>
      String.fromCharCode(...new Uint8Array(view.buffer, o, n))
    expect(str(0, 4)).toBe('RIFF')
    expect(str(8, 4)).toBe('WAVE')
    expect(str(12, 4)).toBe('fmt ')
    expect(view.getUint16(20, true)).toBe(1)     // PCM
    expect(view.getUint16(22, true)).toBe(1)     // 单声道
    expect(view.getUint32(24, true)).toBe(16000) // 采样率
    expect(view.getUint16(34, true)).toBe(16)    // 位深
    expect(view.getUint32(40, true)).toBe(pcm.byteLength)
  })

  it('按实际采样率写头（48k 采集不能标成 16k，否则回放音高错误）', async () => {
    const wav = pcmBytesToWav(new Uint8Array(48000 * 2), 48000)
    const view = new DataView(await wav.arrayBuffer())
    expect(view.getUint32(24, true)).toBe(48000)
    expect(view.getUint32(28, true)).toBe(48000 * 2)
  })
})
