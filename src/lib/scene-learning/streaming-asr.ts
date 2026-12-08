'use client'

/**
 * 流式 ASR 客户端：AudioContext 采集 PCM → 分片 HTTP 上传 → SSE 接收识别结果。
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
 *     SSE 并行回推 interim/final，语义相同，
 *     h1/h2 都能跑，所以这里只保留这一条传输路径。
 */

export interface StreamAsrHandlers {
  lang: string
  /** ASR 端点判定阈值：静音多久算一句话说完（毫秒），直传服务端 */
  segmentationMs: number
  onStarted?: () => void
  onInterim?: (transcript: string) => void
  onFinal: (transcript: string) => void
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
 * 上行节奏。三个值对应"这段音频有多急着送到"，不是一个固定周期。
 *
 * 为什么必须分情况：请求数 = 录音时长 ÷ 发送间隔，而不同音频的时效性差了一个数量级。
 *  - 有语音：延迟主要来自 ASR 自己出 interim 的节奏，不是上传。实测同一段 10s 长句，
 *    800ms 分片与 400ms 分片的 interim 条数（20 vs 24）和首个 interim 时刻（1.5s vs 2.1s）
 *    没有可辨差异，请求数却差一倍。所以语音段取 800ms——再快只是在喂服务端冗余。
 *  - 刚说完、等端点：这一段不能压。它直接进端点检测器，压着不发就是把断句往后推。
 *    实测（segmentationMs=500，尾部 3s 静音）：静音分片 300ms→断句延迟 320~1176ms；
 *    600ms→792ms；1200ms→570ms；2000ms→2229ms。单次测量被 Azure 侧抖动主导
 *    （同一参数重跑能差 3 倍），只能看出"2000ms 一定更慢"这条趋势。
 *    取 300ms 的依据不是测量值，而是"分片间隔不应大于端点阈值的 60%"这个下界：
 *    再大就可能出现"静音已经够判停、但字节还压在本地"的情况。
 *  - 开头还没开口 / 一句说完之后的空档：这段静音只有"占位时长"的意义，没有信息量。
 *    攒到 3000ms 发一次完全等价——检测器收到的静音时长一样，区别只是分几次给。
 *    这里必须够大：一次 3s 空档只发 1 个请求，而不是 3 个。
 *
 * 实测汇总（16k 单声道）：改前一帧一请求 703/min；250ms 固定 469/min；
 * 400/300/1200 约 100~156/min；800/300/3000 约 49~118/min。
 */
const SPEECH_FLUSH_MS = 800
/** 说完话后的静音：这段直接决定断句延迟，不能压。 */
const ENDPOINT_FLUSH_MS = 300
/** 没在等断句的静音（开头空档、句间长停顿）：攒批发。 */
const IDLE_FLUSH_MS = 3000
/**
 * 判定"这一帧有语音"的 RMS 阈值（已归一化到 [-1,1]）。
 * 只用来选发送节奏，不参与任何音频处理——判错了最多多花几个请求或少攒一会儿，
 * 不会影响识别结果。0.006 大致是安静房间底噪之上、轻声说话之下。
 */
const SPEECH_RMS = 0.006
/** 攒批上限：兜住 VAD 判错或回调异常导致 pending 无限增长。跟着 IDLE 走。 */
const MAX_BATCH_MS = 3000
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
/** started 之后多久没有任何帧就判死。 */
const IDLE_TIMEOUT_MS = 12000
/** stop 之后最迟等多久还没 done 就判死（覆盖服务端尾垫 + 端点检测）。 */
const DONE_TIMEOUT_MARGIN_MS = 3000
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
  // 16k 下 2048 样本 = 128ms，足够逼近 300/400/1200 三个目标值；
  // 4096（256ms）会把 300ms 的目标量化成 512ms，白白多等 200ms 断句。
  const processor = ctx.createScriptProcessor(FRAME_SAMPLES, 1, 1)
  const mute = ctx.createGain()
  mute.gain.value = 0

  const sampleRate = ctx.sampleRate
  const chunks: Int16Array[] = []

  // ---- 可变状态：集中声明 ----------------------------------------------------
  // 硬规则：清理路径（fail / stop / abort / release）会读下面每一个变量，
  // 所以它们必须在任何清理出口被"调用之前"完成初始化。
  // 违反这条不是风格问题：建会话失败时 release() 就会被调用，读到未初始化变量会抛 TDZ，
  // 把一次"可恢复的失败"变成不可捕获的崩溃，且崩溃点落在清理函数里，看起来完全不像根因。
  /** 停止采集（stop 与 fail 都会置位），但残留分片仍可能要继续上传 */
  let stopped = false
  /** 调用方放弃：丢弃后续帧，不再回调任何 handler */
  let aborted = false
  /** 终态（done / error）已经回调过，保证只回调一次 */
  let settledDone = false
  /**
   * 上行是否已彻底停止。
   * 不能拿 stopped 代指：stop() 也会置 stopped，而 stop() 之后**恰恰**还要把残留分片发完
   * 再封口。用同一个标志会把"用户点停止"变成"尾部音频永远丢失"
   * （表现为最后一句被截断、或短音频直接收尾超时）。
   */
  let uploadHalted = false
  /** 资源已释放：release() 幂等，重复调用不产生二次 close 的未捕获拒绝 */
  let released = false
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let doneTimer: ReturnType<typeof setTimeout> | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  /** 已交付给调用方的 PCM 字节数（见 takePcmBytes） */
  let pcmCursor = 0

  const eventsAbort = new AbortController()
  const linkAbort = () => { try { eventsAbort.abort() } catch (_) {} }
  // ---- 可变状态结束 ----------------------------------------------------------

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

  const clearTimers = () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
    if (doneTimer) { clearTimeout(doneTimer); doneTimer = null }
  }

  const fail = (message: string) => {
    if (aborted || settledDone) return
    settledDone = true
    clearTimers()
    // 失败即收摊：成功路径由 stop() 的 release() 关上下文，失败路径此前没有对应出口，
    // 于是一次上传 500 会把这个 AudioContext 和采集图留到组件卸载为止。
    stopped = true
    uploadHalted = true
    // 终态失败不需要再收事件：主动断 SSE，别让读循环挂到服务端空闲回收（30s）
    linkAbort()
    release()
    opts.onError?.(message)
  }

  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    if (aborted || settledDone) return
    idleTimer = setTimeout(() => fail('语音识别超时，请重试'), IDLE_TIMEOUT_MS)
  }

  // ---- 1. 建会话 ------------------------------------------------------------
  const base =
    '/api/speech/recognize' +
    '?lang=' + encodeURIComponent(opts.lang) +
    '&segmentationMs=' + opts.segmentationMs +
    '&rate=' + sampleRate

  const startResp = await fetch(base + '&action=start', { method: 'POST', signal: opts.signal })
  if (!startResp.ok) {
    release()
    throw new Error('语音识别会话创建失败 (' + startResp.status + ')')
  }
  const { id } = (await startResp.json()) as { id?: string }
  if (!id) {
    release()
    throw new Error('语音识别会话创建失败：响应缺少 id')
  }

  // ---- 2. 开 SSE 接收（先订阅再推音频，前几帧不会丢） ------------------------
  let pending: ArrayBuffer[] = []
  let pendingBytes = 0
  let pendingHasSpeech = false
  /** 本句是否已经听到过语音：决定"当前这段静音要不要抢时间"。final 到达即复位。 */
  let heardSpeech = false
  // 上传必须严格串行：分片乱序到达会让 SDK 的 pushStream 先收到后半段；
  // 更要紧的是 end 必须在全部分片落库之后才发出，否则服务端会先 close
  // pushStream，后续 chunk 直接 500 "Stream closed"，尾巴整段丢失。
  let chain: Promise<void> = Promise.resolve()

  const sendChunk = async (buf: ArrayBuffer) => {
    // 只有"终止"才停发：abort()（客户端放弃）与 fail()（上游已失败）都会置 uploadHalted。
    // 不认 uploadHalted 的话，一次上传 500 之后剩余分片会继续 POST 到已被服务端删除的会话（404 雪崩）。
    if (uploadHalted || aborted) return
    const r = await fetch(base + '&action=chunk&id=' + encodeURIComponent(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf,
      signal: opts.signal,
    })
    if (!r.ok) {
      const detail = await r.text().catch(() => '')
      fail('音频上传失败 (' + r.status + ')' + (detail ? '：' + detail.slice(0, 80) : ''))
    }
  }

  /**
   * 把攒下的所有帧合并成**一片**再发。
   *
   * 这里曾经是"一帧一请求"：onaudioprocess 每 4096 样本触发一次（48k 下 85ms），
   * 而发送逻辑只是把队列里的每一帧各发一次，于是实际请求数是 48000/4096 ≈ 11.7/s，
   * 一分钟 700 个 POST——比"每 150ms 一片"的直觉值高一个量级，且每片只有 8KB，
   * 请求头开销占比接近 9%。合并后请求数只由发送节奏决定，与帧边界无关。
   */
  const flush = () => {
    if (!pending.length) return
    const batch = pending
    const total = pendingBytes
    pending = []
    pendingBytes = 0
    pendingHasSpeech = false
    const merged = new Uint8Array(total)
    let off = 0
    for (const buf of batch) {
      const view = new Uint8Array(buf)
      merged.set(view, off)
      off += view.byteLength
    }
    chain = chain.then(() => sendChunk(merged.buffer)).catch(() => {})
  }

  /**
   * 下一次该等多久。按"攒了多少毫秒音频"和"这段音频急不急"算，
   * 而不是按固定周期——固定周期会让静音期白白多发请求，让语音期又不够快。
   */
  const nextFlushDelay = () => {
    const pendingMs = (pendingBytes / (sampleRate * 2)) * 1000
    if (pendingMs >= MAX_BATCH_MS) return 0
    if (pendingHasSpeech) return Math.max(0, SPEECH_FLUSH_MS - pendingMs)
    const limit = heardSpeech ? ENDPOINT_FLUSH_MS : IDLE_FLUSH_MS
    return Math.max(0, limit - pendingMs)
  }

  /** 重新排一次发送。每来一帧都调，所以阈值一到就立刻发，不会等满一个周期。 */
  const scheduleFlush = () => {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    // 队列空就不必挂着定时器：下一帧进来时会重新排。
    if (stopped || aborted || !pending.length) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (stopped || aborted) return
      flush()
      scheduleFlush()
    }, nextFlushDelay())
  }

  /** 冲掉积压并等到链上所有分片真正发完。 */
  const drain = async () => {
    flush()
    await chain
  }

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
    if (Math.sqrt(sumSq / input.length) > SPEECH_RMS) {
      pendingHasSpeech = true
      heardSpeech = true
    }
    chunks.push(pcm)
    // 入队即返回：采集线程不能被网络背压拖慢
    const buf = pcm.buffer as ArrayBuffer
    pending.push(buf)
    pendingBytes += buf.byteLength
    armIdleTimer()
    scheduleFlush()
  }

  src.connect(processor)
  processor.connect(mute)
  mute.connect(ctx.destination)

  scheduleFlush()

  // ---- 3. 读 SSE ------------------------------------------------------------
  ;(async () => {
    try {
      const resp = await fetch(base + '&action=events&id=' + encodeURIComponent(id), {
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
        signal: eventsAbort.signal,
      })
      if (!resp.ok || !resp.body) throw new Error('识别结果流连接失败 (' + resp.status + ')')
      armIdleTimer()
      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (aborted) return
        buf += decoder.decode(value, { stream: true })
        const parts = buf.split('\n\n')
        buf = parts.pop() || ''
        for (const part of parts) {
          const line = part.split('\n').find((l) => l.startsWith('data:'))
          if (!line) continue
          let msg: any
          try { msg = JSON.parse(line.slice(5).trim()) } catch (_) { continue }
          armIdleTimer()
          if (msg.type === 'started') opts.onStarted?.()
          else if (msg.type === 'interim') opts.onInterim?.(msg.transcript || '')
          else if (msg.type === 'final' && msg.transcript) {
            // 一句已定稿：接下来的静音不再是"等断句"，可以按慢节奏攒批
            heardSpeech = false
            opts.onFinal(msg.transcript)
          }
          else if (msg.type === 'error') { fail(msg.error || '识别失败'); return }
          else if (msg.type === 'done') {
            if (settledDone) return
            settledDone = true
            clearTimers()
            opts.onDone?.()
          }
        }
      }
      // 连接正常结束但没收到 done：不能让调用方悬着
      if (!aborted && !settledDone) {
        settledDone = true
        clearTimers()
        opts.onDone?.()
      }
    } catch (err) {
      if (aborted || eventsAbort.signal.aborted) return
      if (opts.signal?.aborted) return
      fail(err instanceof Error ? err.message : String(err))
    }
  })()

  // ---- 4. 清理 --------------------------------------------------------------
  // 幂等：fail() / stop() / abort() 三条终态路径都调它，且可能连续发生
  // （上传失败 → 调用方紧接着 abort）。AudioContext.close() 第二次会返回 rejected promise，
  // 而 reject 是异步的，外面那层 try/catch 抓不到——表现为全局 unhandledrejection
  // "Cannot close a closed AudioContext"。所以用标志位把"已释放"钉死，并吞掉 close 的 rejection。
  function release() {
    if (released) return
    released = true
    clearTimers()
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    try { processor.disconnect() } catch (_) {}
    try { src.disconnect() } catch (_) {}
    try { mute.disconnect() } catch (_) {}
    try {
      const p = ctx.close()
      if (p && typeof (p as Promise<void>).catch === 'function') void (p as Promise<void>).catch(() => {})
    } catch (_) {}
  }

  return {
    sampleRate,
    stop: () => {
      if (stopped) return
      stopped = true
      try { processor.disconnect() } catch (_) {}
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
      // 收尾：冲掉残留分片 → 通知服务端封口 → 等 done
      ;(async () => {
        // 先等所有分片真正发完，再封口——顺序反了服务端会以 "Stream closed" 拒绝尾部分片
        await drain()
        try {
          await fetch(base + '&action=end&id=' + encodeURIComponent(id), { method: 'POST', signal: opts.signal })
        } catch (_) {}
      })()
      release()
      // 服务端还要跑端点检测：给 done 一个兜底期限
      doneTimer = setTimeout(() => {
        if (aborted || settledDone) return
        settledDone = true
        opts.onError?.('语音识别收尾超时，请重试')
      }, opts.segmentationMs + DONE_TIMEOUT_MARGIN_MS)
    },
    abort: () => {
      if (aborted) return
      aborted = true
      stopped = true
      uploadHalted = true
      settledDone = true
      pending = []
      pendingBytes = 0
      linkAbort()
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
 * 一旦引入 await，URL 与文本的交付顺序就无法保证（见 getPcmBytes 的注释）。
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
