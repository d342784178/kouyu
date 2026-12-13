/**
 * PreRoll：最近 N 毫秒 PCM 的定长环形缓冲。
 *
 * 第一性原理：ASR 断流重连时，用户已经说出口、但还没送达服务端的那一段音频
 * 必须能原样补发；这要求缓冲容量固定、尾部永远是最新的连续 PCM。
 * 若用数组 push 再裁切，长时间通话会不断分配/搬迁，最终表现为 GC 抖动；
 * 若容量不设上限，30 分钟通话能吃掉上百 MB。
 *
 * 容量在构造时固定，append 永不扩容；写入只覆盖最旧样本。
 */
export interface PreRoll {
  /** 当前缓冲中的有效音频时长（毫秒）。 */
  readonly sizeMs: number
  /** 追加一帧；帧长可以不是容量因数，跨帧边界由写指针处理。 */
  append(frame: Int16Array): void
  /** 取最近 ms 毫秒，按时间顺序返回新数组；不足时返回全部。 */
  tail(ms: number): Int16Array
  /** 清空内容但保留容量。 */
  clear(): void
}

export class PcmPreRoll implements PreRoll {
  readonly sampleRate: number
  readonly capacitySamples: number
  private readonly buf: Int16Array
  private writeIndex = 0
  private filled = 0

  constructor(sampleRate = 16000, capacityMs = 2000) {
    if (!(sampleRate > 0)) throw new Error('PcmPreRoll: sampleRate 必须为正数')
    if (!(capacityMs > 0)) throw new Error('PcmPreRoll: capacityMs 必须为正数')
    this.sampleRate = sampleRate
    this.capacitySamples = Math.max(1, Math.ceil((sampleRate * capacityMs) / 1000))
    this.buf = new Int16Array(this.capacitySamples)
  }

  get sizeMs(): number {
    return (this.filled / this.sampleRate) * 1000
  }

  append(frame: Int16Array): void {
    const n = frame.length
    if (n === 0) return
    // 单帧超过容量时只保留它最新的 capacity 个样本。
    const src = n > this.capacitySamples ? frame.subarray(n - this.capacitySamples) : frame
    const len = src.length
    const first = Math.min(len, this.capacitySamples - this.writeIndex)
    this.buf.set(src.subarray(0, first), this.writeIndex)
    if (first < len) {
      this.buf.set(src.subarray(first), 0)
    }
    this.writeIndex = (this.writeIndex + len) % this.capacitySamples
    this.filled = Math.min(this.capacitySamples, this.filled + len)
  }

  tail(ms: number): Int16Array {
    if (!(ms > 0) || this.filled === 0) return new Int16Array(0)
    const wanted = Math.min(
      this.capacitySamples,
      Math.max(0, Math.round((this.sampleRate * ms) / 1000)),
      this.filled,
    )
    if (wanted === 0) return new Int16Array(0)
    const out = new Int16Array(wanted)
    const start = (this.writeIndex - wanted + this.capacitySamples) % this.capacitySamples
    const first = Math.min(wanted, this.capacitySamples - start)
    out.set(this.buf.subarray(start, start + first), 0)
    if (first < wanted) out.set(this.buf.subarray(0, wanted - first), first)
    return out
  }

  clear(): void {
    this.writeIndex = 0
    this.filled = 0
  }
}
