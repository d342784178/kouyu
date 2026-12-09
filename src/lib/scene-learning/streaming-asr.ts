'use client'

/**
 * 流式 ASR 客户端：AudioContext 采集 PCM → 分片 HTTP 上传 → SSE 接收识别结果。
 *
 * 本文件只负责"采集"：麦克风、AudioContext、帧切分、RMS、按句 PCM 游标。
 * 传输（会话创建 / 分片 POST / SSE / 发送节奏 / 终态收口）已抽到
 * call/transport/asr-transport.ts，节奏策略在 call/transport/flush-policy.ts。
 * 导出 API 与拆分前完全一致，页面与 hook 不受影响。
 *
 * 四条第一性原则（前三条是这次重构的结论，第四条是踩出来的坑）：
 *
 *  1) 断句归 ASR（Azure Speech_SegmentationSilenceTimeoutMs），前端不做静音计时。
 *  2) 不手写重采样，但要主动申请目标采样率。ASR 模型的特征本身跑在 16kHz 上，
 *     48kHz 传上去只是被服务端再降一次，多出的 2/3 字节对识别率零贡献。正确做法是
 *     创建 AudioContext 时就要 16k，让浏览器自带的 SRC（带抗混叠）完成转换；
 *     绝不能自己按步长抽点——那是无抗混叠抽取，会把 8~24kHz 能量折叠进语音带。
 *     浏览器忽略该参数时 ctx.sampleRate 仍是原值，实际值随请求上报，服务端照此喂 SDK。
 *  3) 任何"没有帧"都必须有超时出口。SSE 只给 error 帧是不够的：弱网/TCP 半开时
 *     读循环会永久挂起，调用方永远等不到 done。
 *  4) **不要用 ReadableStream 当 fetch 的请求体。** 浏览器只允许在 HTTP/2+ 上发送
 *     流式请求体；在 HTTP/1.1 上 fetch 直接抛 "TypeError: Failed to fetch"，
 *     一个字节都到不了服务端。本项目的 Next dev server 就是 HTTP/1.1，于是
 *     "边录边发"在本地永远失败。等价且通用的形态是"会话 + 分片 POST + SSE GET"：
 *     chunk 按语音状态自适应推（有语音 800ms / 等断句 300ms / 空档 3000ms），
 *     SSE 并行回推 interim/final，语义相同，h1/h2 都能跑，所以这里只保留这一条传输路径。
 */

import { frameHasSpeech } from './call/transport/flush-policy'
import { startSession, type AsrEvent, type AsrSessionHandle } from './call/transport/asr-transport'

export interface StreamAsrHandlers {
  lang: string
  /** ASR 端点判定阈值：静音多久算一句话说完（毫秒），直传服务端 */
  segmentationMs: number
  onStarted?: () => void
  onInterim?: (transcript: string) => void
  onFinal: (transcript: string) => void
  /**
   * 采集侧的「有没有人在说话」，来自逐帧 RMS，仅在状态翻转时回调。
   *
   * 为什么必须有这条信号：ASR 的 final 只意味着「Azure 判定这一小段说完了」，
   * 它和「用户这一轮说完了」是两件事。用户停顿 400ms 思考时 Azure 就会切句，
   * 若拿 final 当收轮依据，人还在说就会被判定为结束。
   * 只有采集端知道麦克风此刻是不是真的静音，所以由它来驱动收尾计时。
   */
  onVoiceActivity?: (speaking: boolean) => void
  /** 服务端收尾完毕（无论是否出过 final） */
  onDone?: () => void
  onError?: (error: string) => void
  signal?: AbortSignal
}

export interface StreamAsrSession {
  /** 停止采集并封口上传流，触发服务端收尾（final/done 仍会回来） */
  stop: () => void
  /** 立即中止：断开连接、丢弃后续帧、不再回调任何 handler */
  abort: () => void
  /**
   * 取走"自上次取走之后"新增的 PCM 字节（同步），并推进游标。
   *
   * 为什么必须同步：调用方要在"提交文本"的同一帧里打包 WAV。Blob.arrayBuffer() 是异步的，
   * 一旦异步，按 transcript 索引取音频的那一侧就一定先跑、一定取空。
   *
   * 为什么必须按句切：一次录音里可能说好几轮，每轮各自提交一次；
   * 发音评估只应该看这一轮的声音。用整段 PCM 去做第 2 轮的评估，
   * 对齐基准是第 2 轮的文本、音频却是"第 1 轮 + 第 2 轮"，
   * Azure 会把第 1 轮当漏读/多读，分数直接报废——而且接口 200，静默出错。
   */
  takePcmBytes: () => Uint8Array
  /** 本次采集的实际采样率 */
  sampleRate: number
}

/**
 * 每帧样本数。发送节奏的精度上限就是它——节奏按"攒够多少毫秒"算，
 * 而攒只能按帧发生，所以帧长越小，实际发送间隔越贴近目标值。
 */
const FRAME_SAMPLES = 2048
/**
 * 采集目标采样率。
 * 为什么要主动降：ASR 模型本身跑在 16kHz 特征上，48kHz 传上去也是被重采样，
 * 多出来的 2/3 字节对识别率零贡献。让 AudioContext 直接在 16k 上跑，
 * 重采样由浏览器的 SRC 完成（有抗混叠），不是手写抽点那种有损降采样。
 * 注意：这是"请求浏览器给 16k"，不是"自己降"。浏览器忽略该参数时
 * ctx.sampleRate 仍是原值，此时照原样上报，链路依然正确。
 */
const TARGET_SAMPLE_RATE = 16000
/**
 * 等 AudioContext 从 suspended 恢复的上限。
 * 为什么必须有上限：resume() 在无音频输出设备、无用户手势、被自动播放策略拒绝等
 * 环境下可能永不 resolve。若在这里无限等待，整条链路会静默卡死——麦克风已开、
 * 会话没建、一个请求都不发，UI 上却显示"正在录音"，且因为没有 session 可 abort，
 * 离开页面时上下文也关不掉。实测量到过：3 个 AudioContext 常驻 suspended。
 */
const RESUME_TIMEOUT_MS = 300

export async function startStreamAsr(
  mediaStream: MediaStream,
  opts: StreamAsrHandlers
): Promise<StreamAsrSession> {
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
  // 优先申请 16k；不支持 sampleRate 选项的浏览器会抛，退回默认率继续跑。
  // 判断依据是 ctx.sampleRate 的实际值，不是"有没有抛错"——有的实现静默忽略该参数。
  let ctx: AudioContext
  try {
    ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE })
  } catch (_) {
    ctx = new AudioCtx()
  }

  // Safari/iOS：AudioContext 若在用户手势之外创建会是 suspended，ScriptProcessor
  // 永远不触发 onaudioprocess，表现是"UI 正常但服务端一个 final 都没有"。
  if (ctx.state === 'suspended') {
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS)),
    ])
  }

  const src = ctx.createMediaStreamSource(mediaStream)
  // 帧长决定发送节奏的精度：节奏是"攒够 N 毫秒就发"，而攒的动作只能按帧发生。
  // 16k 下 2048 样本 = 128ms，足够逼近 300/800/3000 三个目标值；
  // 4096（256ms）会把 300ms 的目标量化成 512ms，白白多等 200ms 断句。
  const processor = ctx.createScriptProcessor(FRAME_SAMPLES, 1, 1)
  const mute = ctx.createGain()
  mute.gain.value = 0

  const sampleRate = ctx.sampleRate
  const chunks: Int16Array[] = []

  // ---- 可变状态：集中声明 ----------------------------------------------------
  // 硬规则：清理路径（release）会读下面每一个变量，
  // 所以它们必须在任何清理出口被"调用之前"完成初始化。
  // 违反这条不是风格问题：建会话失败时 release() 就会被调用，读到未初始化变量会抛 TDZ，
  // 把一次"可恢复的失败"变成不可捕获的崩溃，且崩溃点落在清理函数里，看起来完全不像根因。
  /** 停止采集（stop 与 fail 都会置位），但残留分片仍可能要继续上传 */
  let stopped = false
  /** 调用方放弃：丢弃后续帧，不再回调任何 handler */
  let aborted = false
  /** 资源已释放：release() 幂等，重复调用不产生二次 close 的未捕获拒绝 */
  let released = false
  /** 已交付给调用方的 PCM 字节数（见 takePcmBytes） */
  let pcmCursor = 0
  /** 传输句柄；建会话成功前为 null，release 可能在建会话失败时被调用 */
  let transport: AsrSessionHandle | null = null
  /** 上一帧是否检测到人声：只在翻转时向调用方汇报（见 onVoiceActivity） */
  let lastVoiceActive = false

  /**
   * 把已采集的帧拼成连续字节，跳过前 fromByte 字节。
   * 返回的缓冲是独立且长度精确的（恰好等于未被跳过的字节数）。
   */
  const collectBytes = (fromByte: number): Uint8Array => {
    let total = 0
    for (const c of chunks) total += c.byteLength
    const from = Math.min(fromByte, total)
    const out = new Uint8Array(total - from)
    let chunkStart = 0
    let written = 0
    for (const c of chunks) {
      const chunkEnd = chunkStart + c.byteLength
      if (chunkEnd > from) {
        const skip = Math.max(0, from - chunkStart)
        out.set(new Uint8Array(c.buffer as ArrayBuffer, c.byteOffset + skip, c.byteLength - skip), written)
        written += c.byteLength - skip
      }
      chunkStart = chunkEnd
    }
    return out
  }

  // ---- 清理 ----------------------------------------------------------------
  // 幂等：fail() / stop() / abort() 三条终态路径都调它，且可能连续发生
  // （上传失败 → 调用方紧接着 abort）。AudioContext.close() 第二次会返回 rejected promise，
  // 而 reject 是异步的，外面那层 try/catch 抓不到——表现为全局 unhandledrejection
  // "Cannot close a closed AudioContext"。所以用标志位把"已释放"钉死，并吞掉 close 的 rejection。
  // 传输层的定时器也在这里统一清掉。
  function release() {
    if (released) return
    released = true
    if (transport) transport.dispose()
    try { processor.disconnect() } catch (_) {}
    try { src.disconnect() } catch (_) {}
    try { mute.disconnect() } catch (_) {}
    try {
      const p = ctx.close()
      if (p && typeof (p as Promise<void>).catch === 'function') void (p as Promise<void>).catch(() => {})
    } catch (_) {}
  }

  // ---- 1. 建会话 ------------------------------------------------------------
  let session: AsrSessionHandle
  try {
    session = await startSession({
      lang: opts.lang,
      segmentationMs: opts.segmentationMs,
      sampleRate,
      signal: opts.signal,
      onFatal: (message) => {
        // 传输层已完成自清理（停发、断 SSE）；这里补上采集侧收摊与回调。
        stopped = true
        release()
        opts.onError?.(message)
      },
    })
  } catch (err) {
    release()
    throw err
  }
  transport = session

  // ---- 2. 开 SSE 接收（先订阅再推音频，前几帧不会丢） ------------------------
  session.readEvents((event: AsrEvent) => {
    if (event.type === 'started') opts.onStarted?.()
    else if (event.type === 'interim') opts.onInterim?.(event.transcript)
    else if (event.type === 'final') opts.onFinal(event.transcript)
    else if (event.type === 'done') opts.onDone?.()
  })

  // ---- 3. 采集 --------------------------------------------------------------
  processor.onaudioprocess = (e: AudioProcessingEvent) => {
    if (stopped || aborted) return
    const input = e.inputBuffer.getChannelData(0)
    const pcm = new Int16Array(input.length)
    let sumSq = 0
    for (let i = 0; i < input.length; i++) {
      const raw = input[i] || 0
      sumSq += raw * raw
      const s = Math.max(-1, Math.min(1, raw))
      pcm[i] = s < 0 ? s * 32768 : s * 32767
    }
    // RMS 顺路算掉：这一帧本来就要遍历一遍，不额外多一次循环。
    // 只用于挑发送节奏，不参与音频处理，所以不需要更精细的 VAD。
    const hasSpeech = frameHasSpeech(Math.sqrt(sumSq / input.length))
    chunks.push(pcm)
    // 入队即返回：采集线程不能被网络背压拖慢
    session.pushChunk(pcm.buffer as ArrayBuffer, hasSpeech)
    // 只在翻转时通知：每帧都回调会让调用方每 128ms 重置一次定时器，毫无意义。
    if (hasSpeech !== lastVoiceActive) {
      lastVoiceActive = hasSpeech
      opts.onVoiceActivity?.(hasSpeech)
    }
  }

  src.connect(processor)
  processor.connect(mute)
  mute.connect(ctx.destination)

  return {
    sampleRate,
    stop: () => {
      if (stopped) return
      stopped = true
      try { processor.disconnect() } catch (_) {}
      // 收尾：冲掉残留分片 → 通知服务端封口 → 等 done
      session.endSession()
      release()
      // 服务端还要跑端点检测：给 done 一个兜底期限
      session.armDoneTimeout()
    },
    abort: () => {
      if (aborted) return
      aborted = true
      stopped = true
      session.abort()
      release()
    },
    takePcmBytes: () => {
      const fresh = collectBytes(pcmCursor)
      pcmCursor += fresh.byteLength
      return fresh
    },
  }
}

/**
 * 把裸 PCM 字节包成 WAV，供 <audio> 回放。
 * 同步实现：调用方要在提交文本的同一帧内拿到可播放 URL，
 * 一旦引入 await，URL 与文本的交付顺序就无法保证（见 takePcmBytes 的注释）。
 */
export function pcmBytesToWav(pcmBytes: Uint8Array, sampleRate = 16000): Blob {
  const header = new ArrayBuffer(44)
  const view = new DataView(header)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + pcmBytes.length, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, pcmBytes.length, true)
  return new Blob([header, toOwnedBuffer(pcmBytes)], { type: 'audio/wav' })
}

/**
 * 复制成独立的、长度精确的 ArrayBuffer，用于构造 Blob。
 *
 * 两个理由，缺一不可：
 *  1) 采集仍在继续，视图指向的底层缓冲会被后续帧改写，Blob 必须先拿到自己的副本；
 *  2) 直接返回 ArrayBuffer 满足 BlobPart 的类型要求，调用处不必再写断言。
 */
export function toOwnedBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(out).set(bytes)
  return out
}

/** 裸 PCM 字节 → audio/pcm Blob（供发音评估直接上传）。 */
export function pcmBytesToBlob(pcmBytes: Uint8Array): Blob {
  return new Blob([toOwnedBuffer(pcmBytes)], { type: 'audio/pcm' })
}
