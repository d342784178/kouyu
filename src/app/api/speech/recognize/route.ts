import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import * as sdk from 'microsoft-cognitiveservices-speech-sdk'
import { TARGET_SPEECH } from '@/i18n/target-speech'
import { audioSecondsFromPcm, recordUsage } from '@/lib/usage/context'
import { clampSampleRate } from '@/lib/usage/sampling'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 流式语音识别。两种传输形态，共用同一套识别器：
 *
 *  A. duplex（stream=1）：请求体本身就是 PCM 流，适合 HTTP/2+。浏览器只允许在
 *     h2/h3 上发送 ReadableStream 请求体；在 HTTP/1.1 上 fetch 直接 TypeError:
 *     Failed to fetch，连一个字节都到不了服务端。所以它不能是唯一路径。
 *
 *  B. session（action=start/chunk/end + action=events）：把"一条长连接"拆成
 *     "一个会话 + 多次短 POST + 一条 SSE GET"。HTTP/1.1 下同样能做真流式——
 *     chunk 每 200ms 上推，SSE 并行回推 interim/final。
 *
 * 采样率不做转换：浏览器给什么就报什么，SDK 的 getWaveFormatPCM 接受任意采样率。
 * 手写降采样是无抗混叠抽取，会把高频能量折叠进语音带，属于净损失。
 */

interface RecognizerHandle {
  pushStream: sdk.PushAudioInputStream
  hasFinal: () => boolean
  stop: (cb: () => void) => void
  close: () => void
}

function createRecognizer(
  lang: string,
  segmentationMs: number,
  sampleRate: number,
  send: (obj: Record<string, unknown>) => void,
  onTerminal: () => void
): RecognizerHandle | null {
  const subscriptionKey = process.env.AZURE_SPEECH_KEY
  const serviceRegion = process.env.AZURE_SPEECH_REGION || 'eastus'
  if (!subscriptionKey) return null

  const speechConfig = sdk.SpeechConfig.fromSubscription(subscriptionKey, serviceRegion)
  speechConfig.speechRecognitionLanguage = lang
  speechConfig.setProperty(sdk.PropertyId.Speech_SegmentationSilenceTimeoutMs, String(segmentationMs))

  const pushStream = sdk.AudioInputStream.createPushStream(
    sdk.AudioStreamFormat.getWaveFormatPCM(sampleRate, 16, 1)
  ) as unknown as sdk.PushAudioInputStream
  const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream)
  const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig)

  let sawFinal = false
  ;(recognizer as any).recognized = (_s: unknown, e: any) => {
    if (e?.result?.reason === sdk.ResultReason.RecognizedSpeech) {
      const text = (e.result.text || '').trim()
      if (text) {
        sawFinal = true
        send({ type: 'final', transcript: text })
      }
    }
  }
  ;(recognizer as any).recognizing = (_s: unknown, e: any) => {
    if (e?.result?.reason === sdk.ResultReason.RecognizingSpeech) {
      send({ type: 'interim', transcript: e.result.text || '' })
    }
  }
  ;(recognizer as any).canceled = () => {
    // 取消只说明“这个识别器结束”，不代表整通识别结束：
    // 会话层会在同一 id 下重建识别器（见 attachRecognizer）。
    // 这里不发 error，否则 SSE 终态会关流、客户端只能降级。
    onTerminal()
  }

  ;(recognizer as any).startContinuousRecognitionAsync(
    () => send({ type: 'started' }),
    (err: unknown) => {
      send({ type: 'error', error: String(err) })
      onTerminal()
    }
  )

  return {
    pushStream,
    hasFinal: () => sawFinal,
    stop: (cb) => { try { (recognizer as any).stopContinuousRecognitionAsync(cb, cb) } catch (_) { cb() } },
    close: () => { try { recognizer.close() } catch (_) {} },
  }
}

function readParams(request: NextRequest) {
  // Recognition targets English only; the support locale never selects ASR language.
  const lang = TARGET_SPEECH.language
  // Speech_SegmentationSilenceTimeoutMs 的服务端合法区间是 100~5000ms
  const rawSeg = Number(request.nextUrl.searchParams.get('segmentationMs'))
  const segmentationMs = Number.isFinite(rawSeg) ? Math.max(100, Math.min(5000, rawSeg)) : 800
  const sampleRate = clampSampleRate(request.nextUrl.searchParams.get('rate'))
  return { lang, segmentationMs, sampleRate }
}

const sseHeaders = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
}

function errorStream(message: string) {
  return new Response('data: ' + JSON.stringify({ type: 'error', error: message }) + '\n\n', {
    status: 200,
    headers: sseHeaders,
  })
}

/** A：duplex 直连（仅 h2/h3 可用） */
function handleDuplex(request: NextRequest, userId: string): Response {
  const { lang, segmentationMs, sampleRate } = readParams(request)
  const encoder = new TextEncoder()
  let closed = false
  let usageRecorded = false
  const recordStreamUsage = (status: 'success' | 'error' | 'aborted') => {
    if (usageRecorded) return
    usageRecorded = true
    void recordUsage({
      userId,
      capability: 'asr',
      unit: 'calls',
      quantity: 1,
      route: '/api/speech/recognize?stream=1',
      provider: 'azure',
      status,
    })
  }
  let bodyReader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let handle: RecognizerHandle | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (obj: Record<string, unknown>) => {
        if (closed) return
        try { controller.enqueue(encoder.encode('data: ' + JSON.stringify(obj) + '\n\n')) } catch (_) {}
      }
      const finish = () => {
        if (closed) return
        closed = true
        try { controller.close() } catch (_) {}
        handle?.close()
      }

      handle = createRecognizer(lang, segmentationMs, sampleRate, send, finish)
      if (!handle) { recordStreamUsage('error'); send({ type: 'error', error: 'Azure Speech 密钥未配置' }); finish(); return }

      ;(async () => {
        try {
          const reader = request.body?.getReader()
          if (!reader) throw new Error('请求体为空')
          bodyReader = reader
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value && value.byteLength) {
              handle!.pushStream.write(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
            }
          }
          handle!.pushStream.close()
          // 留一段尾巴让 Azure 完成端点检测；已出 final 则立即收尾
          setTimeout(() => {
            handle!.stop(() => { recordStreamUsage('success'); send({ type: 'done' }); finish() })
          }, handle!.hasFinal() ? 0 : segmentationMs + 400)
        } catch (err) {
          recordStreamUsage('error')
          send({ type: 'error', error: err instanceof Error ? err.message : String(err) })
          finish()
        }
      })()
    },
    cancel() {
      // 客户端断开：先断读循环，再关 pushStream，最后停识别。
      recordStreamUsage('aborted')
      closed = true
      try { bodyReader?.cancel() } catch (_) {}
      try { handle?.pushStream.close() } catch (_) {}
      handle?.stop(() => {})
      handle?.close()
    },
  })

  return new Response(stream, { headers: sseHeaders })
}

/** B：会话式分片上传（HTTP/1.1 也能真流式） */
interface AsrSession {
  id: string
  userId: string
  handle: RecognizerHandle | null
  events: Array<Record<string, unknown>>
  flush: ((obj: Record<string, unknown>) => void) | null
  /** SSE 端的强制关闭口：超时回收时由它把挂着的响应断掉 */
  closeStream: (() => void) | null
  closed: boolean
  dropEvents: boolean
  /** 客户端已经显式 end：识别器结束不再重建。 */
  ending: boolean
  /** 识别器重建次数（会话 id 不变）。 */
  restarts: number
  lastSeen: number
}

/**
 * 会话表必须挂在 globalThis 上，不能是模块作用域变量。
 *
 * 根因证据（Next dev + 真机验收）：通话进行到约 11s 时按需编译另一条路由
 * （/api/open-test/speech），Next 重建服务端模块图并把本模块重新求值，
 * 日志出现同 pid 的第二条 module-init，紧接着同一个会话的 chunk 就 404。
 * 模块级 Map 随模块实例归零，而客户端手里的会话 id 没有变。
 *
 * 推论（第一性原理）：会话的归属单位必须是“进程”，不是“模块实例”。
 * 生产里同样可能有多个 bundle 副本（route / middleware / 灰度实例），
 * 单进程用 globalThis 兜住；跨进程由客户端 onSessionLost 自愈。
 */
interface AsrGlobals {
  __asrSessions?: Map<string, AsrSession>
  __asrSweeper?: ReturnType<typeof setInterval> | null
}
const asrGlobals = globalThis as unknown as AsrGlobals
const sessions = (asrGlobals.__asrSessions ??= new Map<string, AsrSession>())
const SESSION_IDLE_TTL_MS = 30000
/** 识别器被上游取消后的重建上限：只换识别器，不换会话 id。 */
const MAX_RECOGNIZER_RESTARTS = 5

/**
 * 会话终态的唯一出口。
 * 为什么必须收敛成一个函数：会话有三条终止路径（正常 done / 客户端断开 / 空闲超时），
 * 每条都要同时做四件事——关 SSE、关 pushStream、关 recognizer、从表里摘掉。
 * 之前散在四处各写一半，空闲超时那条只摘表不关流，于是响应永远挂着。
 */
function terminate(session: AsrSession, _why = 'unknown') {
  session.dropEvents = true
  session.closed = true
  // 先断 SSE，再关底层：反过来会让 emit 撞上一个已 close 的 controller
  try { session.closeStream?.() } catch (_) {}
  try { session.handle?.pushStream.close() } catch (_) {}
  try { session.handle?.close() } catch (_) {}
  sessions.delete(session.id)
}
function ensureSweeper() {
  // 同样挂在 globalThis：模块重建后不得再起第二个 sweeper（否则旧表被扫、
  // 新表没人扫；两个 interval 还会互相清理各自的句柄）。
  if (asrGlobals.__asrSweeper) return
  const timer = setInterval(() => {
    const now = Date.now()
    for (const s of sessions.values()) {
      if (now - s.lastSeen < SESSION_IDLE_TTL_MS) continue
      terminate(s, 'sweeper')
    }
    if (!sessions.size && asrGlobals.__asrSweeper === timer) {
      clearInterval(timer)
      asrGlobals.__asrSweeper = null
    }
  }, 10000)
  // 不要让定时器把 Node 进程钉住
  ;(timer as any)?.unref?.()
  asrGlobals.__asrSweeper = timer
}

function startSession(request: NextRequest, userId: string): Response {
  const { lang, segmentationMs, sampleRate } = readParams(request)
  const id = (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2))

  const session: AsrSession = {
    id, userId, handle: null, events: [], flush: null, closeStream: null, closed: false, dropEvents: false,
    ending: false, restarts: 0, lastSeen: Date.now(),
  }
  const send = (obj: Record<string, unknown>) => {
    if (session.closed || session.dropEvents) return
    if (session.flush) session.flush(obj)
    else session.events.push(obj)
  }

  /**
   * 识别器装配：可重建，会话 id 不变（D3-A 常驻）。
   *
   * 不变量：HTTP 会话的生命周期 = 一次通话的生命周期，只由 endSession 或
   * 空闲 TTL 结束；Azure recognizer 只是会话内的可替换部件。
   * 因此“识别器结束”绝不能删表 —— 删表正是 404 的来源。
   */
  const attachRecognizer = () => {
    let finished = false
    const onTerminal = () => {
      if (finished) return
      finished = true
      try { session.handle?.close() } catch (_) {}
      session.handle = null
      // 客户端已挂断 / 已 end：不再重建。
      if (session.closed || session.dropEvents || session.ending) return
      if (session.restarts >= MAX_RECOGNIZER_RESTARTS) {
        send({ type: 'error', error: '识别服务多次中断' })
        return
      }
      session.restarts += 1
      attachRecognizer()
    }
    session.handle = createRecognizer(lang, segmentationMs, sampleRate, send, onTerminal)
  }

  attachRecognizer()
  if (!session.handle) return NextResponse.json({ error: 'Azure Speech 密钥未配置' }, { status: 500 })

  sessions.set(id, session)
  ensureSweeper()
  return NextResponse.json({ id })
}

async function pushChunk(request: NextRequest): Promise<Response> {
  const id = request.nextUrl.searchParams.get('id') || ''
  const session = sessions.get(id)
  if (!session) { return NextResponse.json({ error: '会话不存在或已过期' }, { status: 404 }) }
  session.lastSeen = Date.now()
  const buf = Buffer.from(await request.arrayBuffer())
  if (!buf.length) return NextResponse.json({ ok: true, bytes: 0 })
  // 识别器重建的空窗期：这一片丢掉即可，会话仍在、客户端不会降级。
  if (!session.handle) return NextResponse.json({ ok: true, bytes: buf.length, dropped: true })
  try {
    session.handle.pushStream.write(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
  return NextResponse.json({ ok: true, bytes: buf.length })
}

async function endSession(request: NextRequest): Promise<Response> {
  const { segmentationMs } = readParams(request)
  const id = request.nextUrl.searchParams.get('id') || ''
  const session = sessions.get(id)
  if (!session) return NextResponse.json({ ok: true, note: '会话已回收' })

  session.ending = true
  try { session.handle?.pushStream.close() } catch (_) {}
  const settle = () => {
    session.handle?.stop(() => {
      // flush 存在 = SSE 还连着，直接把 done 推给它；不存在 = 客户端还没订阅，
      // 留在 events 里等它来取。
      // 这里不能写 `session.flush?.(...) || events.push(...)`：flush 返回 undefined，
      // 右侧永远会执行，done 会被推两遍（客户端 settledDone 兜住了，但语义是错的）。
      if (!session.dropEvents) {
        if (session.flush) session.flush({ type: 'done' })
        else session.events.push({ type: 'done' })
      }
      session.handle?.close()
      void recordUsage({
        userId: session.userId,
        capability: 'asr',
        unit: 'calls',
        quantity: 1,
        route: '/api/speech/recognize?action=end',
        provider: 'azure',
        status: 'success',
      })
      setTimeout(() => sessions.delete(id), 5000)
    })
  }
  setTimeout(settle, session.handle?.hasFinal() ? 0 : segmentationMs + 400)
  return NextResponse.json({ ok: true })
}

function attachEvents(request: NextRequest): Response {
  const id = request.nextUrl.searchParams.get('id') || ''
  const session = sessions.get(id)
  if (!session) return errorStream('会话不存在或已过期')

  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        let ended = false
        const close = () => {
          if (ended) return
          ended = true
          session.closed = true
          session.closeStream = null
          try { controller.close() } catch (_) {}
        }
        session.closeStream = close
        const emit = (obj: Record<string, unknown>) => {
          if (ended) return
          try { controller.enqueue(encoder.encode('data: ' + JSON.stringify(obj) + '\n\n')) } catch (_) {}
          // done / error 是事件流的终态，终态之后必须关流。
          // 不关的话客户端 reader.read() 永久挂起：实测 done 1525ms 到达，
          // 流 90s 后仍未结束 —— 每录一次泄漏一条连接，h1 同域 6 条上限，第 7 次全站卡住。
          if (obj.type === 'done' || obj.type === 'error') close()
        }
        session.flush = emit
        for (const evt of session.events) emit(evt)
        session.events.length = 0
      },
      cancel() {
        // 客户端断开：本会话已经没有接收方，直接收摊（不留在表里等超时）
        terminate(session, 'sse-cancel')
      },
    }),
    { headers: sseHeaders }
  )
}

/**
 * 语音识别 API（非流式，兼容原有调用）
 * POST /api/speech/recognize
 * Body: FormData { audio: Blob(.pcm), sampleRate: string }
 */
export const POST = withAuth(async (request, user) => {
  const usageBase = { userId: user.id, capability: 'asr' as const, provider: 'azure', route: '/api/speech/recognize' }
  const action = request.nextUrl.searchParams.get('action')
  // 流式形态的回调不继承 ALS，必须在 handler 入口同步捕获 userId 并显式透传。
  if (action === 'start') return startSession(request, user.id)
  if (action === 'chunk') return pushChunk(request)
  if (action === 'end') return endSession(request)
  if (request.nextUrl.searchParams.get('stream') === '1') return handleDuplex(request, user.id)

  const { lang } = readParams(request)

  try {
    const formData = await request.formData()
    const audioFile = formData.get('audio') as File | null
    const sampleRate = clampSampleRate(formData.get('sampleRate'))

    if (!audioFile) {
      return NextResponse.json({ error: '音频数据不能为空' }, { status: 400 })
    }

    const subscriptionKey = process.env.AZURE_SPEECH_KEY
    const serviceRegion = process.env.AZURE_SPEECH_REGION || 'eastus'

    if (!subscriptionKey) {
      return NextResponse.json({ error: 'Azure Speech 密钥未配置' }, { status: 500 })
    }

    const pcmBuffer = Buffer.from(await audioFile.arrayBuffer())
    console.log('[语音识别] 收到 PCM 数据，大小:', pcmBuffer.length, 'bytes，采样率:', sampleRate)

    const maxAudioSize = 10 * 1024 * 1024
    if (pcmBuffer.length > maxAudioSize) {
      console.error('[语音识别] 音频数据过大:', pcmBuffer.length)
      return NextResponse.json({ error: '音频数据过大，请录制更短的内容' }, { status: 400 })
    }

    const speechConfig = sdk.SpeechConfig.fromSubscription(subscriptionKey, serviceRegion)
    // 语言必须跟着调用方走：这条分支此前硬编码 en-US，
    // 发音评估/整段识别一旦用于其它语种会静默识别成英文乱码（结果非空、但完全不对）。
    // 优先用 FormData 显式声明的 lang，其次用 query，最后才回落 en-US。
    const formLang = (formData.get('lang') as string | null)?.trim()
    speechConfig.speechRecognitionLanguage = formLang || lang

    const pushStream = sdk.AudioInputStream.createPushStream(
      sdk.AudioStreamFormat.getWaveFormatPCM(sampleRate, 16, 1)
    )
    pushStream.write(pcmBuffer.buffer.slice(pcmBuffer.byteOffset, pcmBuffer.byteOffset + pcmBuffer.byteLength))
    pushStream.close()

    const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream)
    const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig)

    const result = await new Promise<sdk.SpeechRecognitionResult>((resolve, reject) => {
      recognizer.recognizeOnceAsync(
        (res) => { recognizer.close(); resolve(res) },
        (err) => { recognizer.close(); reject(new Error(String(err))) }
      )
    })

    console.log('[语音识别] 结果:', result.reason, result.text)
    await recordUsage({
      ...usageBase,
      unit: 'seconds',
      quantity: audioSecondsFromPcm(pcmBuffer.length, sampleRate),
      status: result.reason === sdk.ResultReason.RecognizedSpeech || result.reason === sdk.ResultReason.NoMatch ? 'success' : 'error',
    })

    if (result.reason === sdk.ResultReason.RecognizedSpeech) {
      return NextResponse.json({ success: true, transcript: result.text || '' })
    } else if (result.reason === sdk.ResultReason.NoMatch) {
      return NextResponse.json({ success: false, transcript: '', error: '未识别到语音' })
    } else {
      console.error('[语音识别] 失败:', result.errorDetails)
      return NextResponse.json(
        { success: false, transcript: '', error: result.errorDetails || '识别失败' },
        { status: 422 }
      )
    }
  } catch (error) {
    await recordUsage({ ...usageBase, unit: 'calls', quantity: 1, status: 'error' })
    console.error('[语音识别] 服务异常:', error)
    const errorMessage = error instanceof Error ? error.message : '语音识别服务不可用'
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
})

export const GET = withAuth(async (request, _user) => {
  if (request.nextUrl.searchParams.get('action') === 'events') return attachEvents(request)
  return NextResponse.json({ error: '未知操作' }, { status: 400 })
})
