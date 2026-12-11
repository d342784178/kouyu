/**
 * 音频字节预取（L0）。
 *
 * 第一性原理：TTS 合成返回的是 URL，不是字节。浏览器要等 `new Audio(url)`
 * 那一刻才发起 GET，于是「上一段播完 → 下一段出声」之间固定夹着一次网络往返。
 * 而合成完成通常比播放早数秒（实测 3.4–10.4s），这段空档正好用来把字节取到手。
 * 本模块只做一件事：httpUrl → blobUrl，让播放侧同步拿到已就绪的本地地址。
 *
 * 与 speech-player 的分工：它仍是「唯一 new Audio 的地方」；本模块不碰媒体元素，
 * 只负责字节的取、存、淘汰。
 *
 * 三条硬边界：
 *  1) 只预取同源 `/api/` 开头的 URL。COS/跨域音频 fetch 会被 CORS 拒绝，
 *     blob:/data: 本来就在本地，都不该走这里。
 *  2) 失败可重试：进行中的 Promise 在成功与失败后都从表里删除；失败结果不缓存。
 *  3) 淘汰不得 revoke 正在播的 blob——revoke 会让后续 seek/重播失败。
 *     因此淘汰回调由调用方注入「这个 blob 是否还在活动音频上」。
 *
 * 非浏览器环境（SSR / node 单测）一律返回 null，不抛错。
 */

import { decodeMonoSamples, detectSilenceBounds, type AudioTrim } from './audio-trim'

export interface AudioBytesOptions {
  /** 条目上限。默认 60。 */
  maxEntries?: number
  /** 字节上限。默认 4MB——长句单段可到 100KB，只按条数限制会放大到数 MB。 */
  maxBytes?: number
  /** 该 blob 是否正在播放；淘汰时必须跳过。 */
  isActive?: (blobUrl: string) => boolean
}

const DEFAULT_MAX_ENTRIES = 60
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024

interface CachedBytes {
  blobUrl: string
  bytes: number
  /** 有声区间。解码失败时缺省——播放侧退回原样播放。 */
  trim?: AudioTrim
}

/** 插入顺序 = 近似 LRU 顺序；命中时重新插入以刷新位置。 */
const cache = new Map<string, CachedBytes>()
/** httpUrl → 进行中的预取，用于并发去重。 */
const inflight = new Map<string, Promise<string | null>>()
let totalBytes = 0
/** 清空代数：clear 之后，旧任务完成也不得回写缓存。 */
let generation = 0

/** 浏览器能力探测：缺任何一项就不预取，避免在 SSR / node 测试里抛错。 */
function canPrefetch(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  )
}

/**
 * 只有同源 `/api/` 才预取。
 *
 * 相对路径直接放行（同源）；绝对地址必须 origin 相同且 pathname 落在 /api/。
 * 跨域（COS / Vercel Blob）会被 CORS 挡住，跳过而不是留一堆失败日志。
 */
function isPrefetchable(url: string): boolean {
  if (!url) return false
  if (url.startsWith('/api/')) return true
  if (typeof window === 'undefined') return false
  try {
    const parsed = new URL(url, window.location.href)
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

function revive(key: string, entry: CachedBytes): void {
  // 命中即刷新 LRU 位置：Map 的迭代顺序就是淘汰顺序。
  cache.delete(key)
  cache.set(key, entry)
}

function evict(options: AudioBytesOptions): void {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  while (cache.size > maxEntries || totalBytes > maxBytes) {
    let victim: string | null = null
    for (const [key, entry] of cache) {
      // 正在播的那一段不能 revoke：它还要负责 seek / 重播。
      if (options.isActive?.(entry.blobUrl)) continue
      victim = key
      break
    }
    // 全都在播：宁可暂时超限，也不破坏当前播放。
    if (!victim) return
    const entry = cache.get(victim)
    if (!entry) return
    cache.delete(victim)
    totalBytes -= entry.bytes
    try { URL.revokeObjectURL(entry.blobUrl) } catch { /* 已释放 */ }
  }
}

/**
 * 预取一个音频 URL 的字节，返回可播放的 blob URL；失败返回 null。
 *
 * 调用方不应 await 它：预取的收益恰恰在于「不等」。命中或已在预取时返回同一个 Promise。
 */
export function prefetchAudioBytes(url: string, options: AudioBytesOptions = {}): Promise<string | null> {
  if (!isPrefetchable(url) || !canPrefetch()) return Promise.resolve(null)

  const hit = cache.get(url)
  if (hit) {
    revive(url, hit)
    return Promise.resolve(hit.blobUrl)
  }
  const running = inflight.get(url)
  if (running) return running

  const myGeneration = generation
  const task = (async (): Promise<string | null> => {
    try {
      const res = await fetch(url)
      if (!res.ok) return null
      const blob = await res.blob()
      if (!blob.size) return null
      const blobUrl = URL.createObjectURL(blob)
      /**
       * 顺手算一次有声区间。
       *
       * 解码只在这里做一次并随缓存复用：播放那一刻没有时间为每段现解码。
       * 失败不影响播放，只是退回「首尾静音不动」的旧行为。
       */
      let trim: AudioTrim | undefined
      try {
        const decoded = await decodeMonoSamples(await blob.arrayBuffer())
        if (decoded) trim = detectSilenceBounds(decoded.samples, decoded.sampleRate)
      } catch { /* 解码失败：不裁 */ }
      if (myGeneration !== generation) {
        // 期间缓存被清空：这个结果已经没人要了，直接释放。
        try { URL.revokeObjectURL(blobUrl) } catch { /* 已释放 */ }
        return null
      }
      cache.set(url, { blobUrl, bytes: blob.size, trim })
      totalBytes += blob.size
      evict(options)
      return blobUrl
    } catch {
      // 网络/解码失败：不缓存失败结果，下一次调用会重试。
      return null
    } finally {
      inflight.delete(url)
    }
  })()
  inflight.set(url, task)
  return task
}

export interface PrefetchedAudio {
  url: string
  /** 有声区间；缺失表示不裁静音。 */
  trim?: AudioTrim
}

/** 同步取已就绪的 blob 与裁切参数；未就绪返回 null（调用方退回原 URL）。 */
export function getPrefetchedAudio(url: string): PrefetchedAudio | null {
  const hit = cache.get(url)
  if (!hit) return null
  revive(url, hit)
  return { url: hit.blobUrl, trim: hit.trim }
}

/** 同步取已就绪的 blob URL；未就绪返回 null（调用方退回原 URL）。 */
export function getPrefetchedAudioBytes(url: string): string | null {
  return getPrefetchedAudio(url)?.url ?? null
}

/** 仅供诊断/测试：当前缓存条目数。 */
export function audioBytesCacheSize(): number {
  return cache.size
}

/**
 * 清空缓存。
 *
 * `isActive` 命中的条目不 revoke（仍在播），但从表里移除——它的生命周期
 * 已经交给播放器，不再受预取缓存管理。
 */
export function clearAudioBytesCache(options: Pick<AudioBytesOptions, 'isActive'> = {}): void {
  generation += 1
  for (const entry of cache.values()) {
    if (options.isActive?.(entry.blobUrl)) continue
    try { URL.revokeObjectURL(entry.blobUrl) } catch { /* 已释放 */ }
  }
  cache.clear()
  totalBytes = 0
  inflight.clear()
}
