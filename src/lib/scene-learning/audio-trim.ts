/**
 * 音频首尾静音裁切（L0，纯计算 + 一个浏览器解码封装）。
 *
 * 第一性原理：句间停顿有两个来源，必须分清——
 *   1) 网络/排队：轮到某段才下载、或那时还没合成完，属于传输层；
 *   2) 音频自带的静音：Azure TTS 每段固定输出 ~0.17s 头静音 + ~0.78s 尾静音，
 *      多段拼接时这段静音原样累加，听感就是「句子中间断了一下」。
 * 只修 1) 不会改变听感：实测同一批音频预取前后接缝都是 14–28ms，
 * 真正的空档主要来自 2)（每段 ≈0.95s）。
 *
 * 所以这里不猜固定时长，而是解码 PCM 后按能量阈值找真实有声区间：
 * 换 voice、换语速、换文本都不用改常量。
 */

export interface AudioTrim {
  /** 有声起点（秒），留了少量前导余量。 */
  start: number
  /** 有声终点（秒），留了少量尾部余量。 */
  end: number
}

export interface SilenceBoundsOptions {
  /** 判定为静音的振幅阈值（0–1）。默认 0.01 ≈ -40dB。 */
  threshold?: number
  /**
   * 前导余量（秒）：句首保留的静音。默认 0.15。
   *
   * 这个值同时承担两件事：不削掉起音的爆破/气声，以及凑出句间停顿的一部分。
   * 两段拼接时，上一段的尾部余量加上这一段的头部余量才是听感上的间隔。
   * 只留 0.02 会让句子连成一串，比原来 0.95s 的空档更不自然。
   */
  leadPadding?: number
  /**
   * 尾部余量（秒）：句尾保留的静音。默认 0.45。
   *
   * Azure 每段固定带 ~0.78s 尾静音，全裁掉会让接缝只剩几十毫秒。保留 0.45
   * 再加上下一段的 0.15，接缝约 0.60s——真人换气的量级。实测句内自然停顿
   * 本身是 0.32–0.35s，句间比句内明显长一截，听感才不会「连读」。
   */
  tailPadding?: number
}

/**
 * 从单声道 PCM 里找出有声区间。
 *
 * 全静音、或识别出的有声区间短到不合理（<0.1s）时退回整段不裁——
 * 宁可多一段静音，也不要把人声误判成静音整段吞掉。
 */
export function detectSilenceBounds(
  samples: Float32Array,
  sampleRate: number,
  options: SilenceBoundsOptions = {},
): AudioTrim {
  const threshold = options.threshold ?? 0.01
  const leadPadding = options.leadPadding ?? 0.15
  const tailPadding = options.tailPadding ?? 0.45
  // 无采样率就无法把下标换成秒，直接给空区间（播放侧不会应用）。
  if (sampleRate <= 0 || samples.length === 0) return { start: 0, end: 0 }
  const total = samples.length / sampleRate
  const fallback: AudioTrim = { start: 0, end: total }

  let first = -1
  for (let i = 0; i < samples.length; i += 1) {
    if (Math.abs(samples[i]) > threshold) { first = i; break }
  }
  let last = -1
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (Math.abs(samples[i]) > threshold) { last = i; break }
  }
  if (first < 0 || last < first) return fallback
  // 判据用「原始有声时长」而不是加过余量的长度：否则极短人声加上余量
  // 就会超过阈值，把本来该保护的片段也裁了。
  if ((last - first + 1) / sampleRate < 0.1) return fallback

  const start = Math.max(0, first / sampleRate - leadPadding)
  const end = Math.min(total, (last + 1) / sampleRate + tailPadding)
  return { start, end }
}

/** 复用一个解码上下文：每段都新建会触发浏览器的 AudioContext 数量告警。 */
let sharedContext: AudioContext | null = null

function getDecodeContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (sharedContext) return sharedContext
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext
  if (!Ctx) return null
  try {
    sharedContext = new Ctx()
  } catch {
    sharedContext = null
  }
  return sharedContext
}

/** 浏览器环境下把音频字节解码成单声道 PCM；不可用或失败返回 null。 */
export async function decodeMonoSamples(
  bytes: ArrayBuffer,
): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  const ctx = getDecodeContext()
  if (!ctx) return null
  try {
    const buffer: AudioBuffer = await ctx.decodeAudioData(bytes.slice(0))
    const channels = buffer.numberOfChannels
    if (channels <= 1) {
      return { samples: buffer.getChannelData(0), sampleRate: buffer.sampleRate }
    }
    // 多声道混成单声道：TTS 输出本就是 mono，这里只做兜底。
    const mixed = new Float32Array(buffer.length)
    for (let c = 0; c < channels; c += 1) {
      const data = buffer.getChannelData(c)
      for (let i = 0; i < data.length; i += 1) mixed[i] += data[i] / channels
    }
    return { samples: mixed, sampleRate: buffer.sampleRate }
  } catch {
    return null
  }
}
