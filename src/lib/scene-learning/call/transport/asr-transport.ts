'use client'

import { decideFlush } from './flush-policy'
import { handleQuotaResponse } from '@/lib/auth/client-guard'

/**
 * ASR 传输核心：会话创建 / 分片 POST / SSE 读事件 / 发送节奏 / 终态收口。
 *
 * 这里刻意不碰 MediaStream、AudioContext、getUserMedia、RMS 与按句 PCM 游标——
 * 那些属于采集层。传输层只接受"已经算好的音频字节 + 这一帧有没有语音"。
 *
 * 协议与原 streaming-asr.ts 完全一致：会话 + 分片 POST + SSE GET，
 * 因为浏览器只在 HTTP/2+ 上允许流式请求体，而本项目 dev server 是 HTTP/1.1。
 */

/** started 之后多久没有任何帧就判死。 */
const IDLE_TIMEOUT_MS = 12000
/** stop 之后最迟等多久还没 done 就判死（覆盖服务端尾垫 + 端点检测）。 */
const DONE_TIMEOUT_MARGIN_MS = 3000

export type AsrEvent =
  | { type: 'started' }
  | { type: 'interim'; transcript: string }
  | { type: 'final'; transcript: string }
  | { type: 'done' }

export interface StartSessionOptions {
  lang: string
  segmentationMs: number
  sampleRate: number
  signal?: AbortSignal
  /**
   * 终态失败（上传失败 / 断流 / 收尾超时）。调用时传输层已完成自清理；
   * 采集资源由调用方释放。
   */
  onFatal?: (message: string) => void
  /**
   * 服务端已经不认这个会话（404/410）。与 onFatal 的区别是**可自愈**：
   * 上层应换一个新会话并用 PreRoll 补回断点前的音频，而不是降级整通。
   */
  onSessionLost?: (info: { reason: string; status?: number }) => void
}

export interface AsrSessionHandle {
  readonly sessionId: string
  /** 推入一帧音频。hasSpeech 由采集层按 RMS 判定后传入，只影响发送节奏。 */
  pushChunk(bytes: ArrayBuffer | Uint8Array | Int16Array, hasSpeech?: boolean): void
  /** 开始读 SSE。必须在推第一帧之前调用。 */
  readEvents(onEvent: (event: AsrEvent) => void): void
  /** 停止排发送、冲掉残留分片并通知服务端封口；done 仍会回来。 */
  endSession(): void
  /** 立即中止：断开连接、丢弃后续帧、不再回调任何 handler。 */
  abort(): void
  /** endSession 之后给 done 一个兜底期限（调用方在 release 之后再调）。 */
  armDoneTimeout(): void
  /** 释放全部定时器（清 idle / done / flush），供调用方统一清理。 */
  dispose(): void
}

type ChunkSource = ArrayBuffer | Uint8Array | Int16Array

function toArrayBuffer(bytes: ChunkSource): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes
  const view = bytes as Uint8Array
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength && view.buffer instanceof ArrayBuffer) {
    return view.buffer
  }
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer
}

/** 建会话。失败直接抛出，错误文案与原实现一致。 */
export async function startSession(opts: StartSessionOptions): Promise<AsrSessionHandle> {
  const base =
    '/api/speech/recognize' +
    '?lang=' + encodeURIComponent(opts.lang) +
    '&segmentationMs=' + opts.segmentationMs +
    '&rate=' + opts.sampleRate

  const startResp = await fetch(base + '&action=start', { method: 'POST', signal: opts.signal })
  if (!startResp.ok) {
    const quotaExceeded = await handleQuotaResponse(startResp)
    throw new Error(
      quotaExceeded ? '本月语音额度已用完，请联系管理员' : '语音识别会话创建失败 (' + startResp.status + ')',
    )
  }
  const { id } = (await startResp.json()) as { id?: string }
  if (!id) {
    throw new Error('语音识别会话创建失败：响应缺少 id')
  }

  return createHandle(id, base, opts)
}

function createHandle(id: string, base: string, opts: StartSessionOptions): AsrSessionHandle {
  /** 已调用 endSession：不再排新的发送 */
  let stopped = false
  /** 调用方放弃：丢弃后续帧，不再回调任何 handler */
  let aborted = false
  /** 上行是否已彻底停止（abort / fail）。stop 不算：stop 之后还要发完残留分片。 */
  let uploadHalted = false
  /** 终态（done / error）已经回调过，保证只回调一次 */
  let settledDone = false

  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let doneTimer: ReturnType<typeof setTimeout> | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  let pending: ArrayBuffer[] = []
  let pendingBytes = 0
  let pendingHasSpeech = false
  /** 本句是否已经听到过语音：决定"当前这段静音要不要抢时间"。final 到达即复位。 */
  let heardSpeech = false

  const eventsAbort = new AbortController()
  const linkAbort = () => { try { eventsAbort.abort() } catch (_) {} }

  // 上传必须严格串行：分片乱序到达会让 SDK 的 pushStream 先收到后半段；
  // 更要紧的是 end 必须在全部分片落库之后才发出，否则服务端会先 close
  // pushStream，后续 chunk 直接 500 "Stream closed"，尾巴整段丢失。
  let chain: Promise<void> = Promise.resolve()

  const clearTimers = () => {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
    if (doneTimer) { clearTimeout(doneTimer); doneTimer = null }
  }

  /**
   * 会话已失效：停止上行、断开 SSE，但不把错误抛给 UI。
   * 与 fail 共用收尾逻辑，区别只在收口事件。
   */
  const lose = (reason: string, status: number) => {
    if (aborted || settledDone) return
    settledDone = true
    clearTimers()
    stopped = true
    uploadHalted = true
    linkAbort()
    opts.onSessionLost?.({ reason, status })
  }

  const fail = (message: string) => {
    if (aborted || settledDone) return
    settledDone = true
    clearTimers()
    // 失败即收摊：停止上报，并主动断 SSE，别让读循环挂到服务端空闲回收（30s）
    stopped = true
    uploadHalted = true
    linkAbort()
    opts.onFatal?.(message)
  }

  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    if (aborted || settledDone) return
    idleTimer = setTimeout(() => fail('语音识别超时，请重试'), IDLE_TIMEOUT_MS)
  }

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
    if (r.status === 404 || r.status === 410) {
      // 不变量：会话不存在是“换会话”信号，不是“通话失败”信号。
      // 服务端会把仍在通话的会话常驻；这里兜住进程重启 / 多实例 / 部署切换。
      lose('asr-session-' + r.status, r.status)
      return
    }
    if (!r.ok) {
      const detail = await r.text().catch(() => '')
      fail('音频上传失败 (' + r.status + ')' + (detail ? '：' + detail.slice(0, 80) : ''))
    }
  }

  /**
   * 把攒下的所有帧合并成**一片**再发。
   * 请求数只由发送节奏决定，与帧边界无关。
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
   * 策略本身抽在 flush-policy.ts，可单测。
   */
  const nextFlushDelay = () => decideFlush({
    pendingMs: (pendingBytes / (opts.sampleRate * 2)) * 1000,
    pendingHasSpeech,
    heardSpeech,
  }).nextDelayMs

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

  return {
    sessionId: id,

    pushChunk(bytes, hasSpeech = false) {
      if (stopped || aborted) return
      if (hasSpeech) {
        pendingHasSpeech = true
        heardSpeech = true
      }
      const buf = toArrayBuffer(bytes)
      pending.push(buf)
      pendingBytes += buf.byteLength
      armIdleTimer()
      scheduleFlush()
    },

    readEvents(onEvent) {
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
              if (msg.type === 'started') onEvent({ type: 'started' })
              else if (msg.type === 'interim') onEvent({ type: 'interim', transcript: msg.transcript || '' })
              else if (msg.type === 'final' && msg.transcript) {
                // 一句已定稿：接下来的静音不再是"等断句"，可以按慢节奏攒批
                heardSpeech = false
                onEvent({ type: 'final', transcript: msg.transcript })
              }
              else if (msg.type === 'error') { fail(msg.error || '识别失败'); return }
              else if (msg.type === 'done') {
                if (settledDone) return
                settledDone = true
                clearTimers()
                onEvent({ type: 'done' })
              }
            }
          }
          // 连接正常结束但没收到 done：不能让调用方悬着
          if (!aborted && !settledDone) {
            settledDone = true
            clearTimers()
            onEvent({ type: 'done' })
          }
        } catch (err) {
          if (aborted || eventsAbort.signal.aborted) return
          if (opts.signal?.aborted) return
          fail(err instanceof Error ? err.message : String(err))
        }
      })()
    },

    endSession() {
      if (stopped) return
      stopped = true
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
      // 收尾：冲掉残留分片 → 通知服务端封口 → 等 done
      ;(async () => {
        // 先等所有分片真正发完，再封口——顺序反了服务端会以 "Stream closed" 拒绝尾部分片
        await drain()
        try {
          await fetch(base + '&action=end&id=' + encodeURIComponent(id), { method: 'POST', signal: opts.signal })
        } catch (_) {}
      })()
    },

    armDoneTimeout() {
      // 服务端还要跑端点检测：给 done 一个兜底期限
      doneTimer = setTimeout(() => {
        if (aborted || settledDone) return
        settledDone = true
        opts.onFatal?.('语音识别收尾超时，请重试')
      }, opts.segmentationMs + DONE_TIMEOUT_MARGIN_MS)
    },

    abort() {
      if (aborted) return
      aborted = true
      stopped = true
      uploadHalted = true
      settledDone = true
      pending = []
      pendingBytes = 0
      linkAbort()
      clearTimers()
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    },

    dispose() {
      clearTimers()
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    },
  }
}
