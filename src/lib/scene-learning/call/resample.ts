/**
 * 流式重采样：任意输入采样率 -> 16k，带抗混叠低通。
 *
 * 第一性原理：降采样不是"每 N 个点取一个"。按步长直接抽点会把
 * [fs/2, 输入带宽] 的能量无衰减地折叠进 0~8k 语音带；对于 48k 麦克风，
 * 10kHz 的空调噪声会变成 6kHz 的"嘶声"混进 ASR 特征。正确顺序只有两步：
 *
 *   1) 在输入采样率上做低通，把 7kHz 以上的能量先压掉；
 *   2) 再按有理比例做线性插值取点。
 *
 * 滤波器选 4 阶 Butterworth（两级 biquad，Q=0.5412 / 1.3066）而不是一阶 RC：
 * 一阶在 7k 截止、10k 处只有约 -3dB，折叠后仍然明显；4 阶在 10k 处约 -12.6dB，
 * 12k 处约 -18.7dB，且通带（<3k 语音主能量）平坦。代价只是每样本两次乘加。
 *
 * 为什么保留跨帧状态（biquad 的 z1/z2、上一输入样本、全局输出位置）：
 * 每帧独立滤波会在帧边界产生状态突变（咔哒声），每帧独立取整会在
 * 48k->16k 这种非整数倍比例上累积相位漂移。状态必须跟随流，而不是跟随帧。
 *
 * worklet 里有一份等价的 JS 实现（worklet 不能 import TS）；本文件是数学真源，
 * 由 resample.test.ts 对频谱折叠做验证，改公式时两处必须同步。
 */
import { TARGET_SAMPLE_RATE } from './pcm'

const CUTOFF_HZ = 7000
const Q_VALUES = [0.5411961, 1.306563] as const

/** RBJ 双二阶低通，Direct Form II Transposed。 */
export class BiquadLowPass {
  private readonly b0: number
  private readonly b1: number
  private readonly b2: number
  private readonly a1: number
  private readonly a2: number
  private z1 = 0
  private z2 = 0

  constructor(cutoffHz: number, sampleRate: number, q: number) {
    const w0 = (2 * Math.PI * cutoffHz) / sampleRate
    const cos = Math.cos(w0)
    const sin = Math.sin(w0)
    const alpha = sin / (2 * q)
    const a0 = 1 + alpha
    this.b0 = ((1 - cos) / 2) / a0
    this.b1 = (1 - cos) / a0
    this.b2 = ((1 - cos) / 2) / a0
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1
    this.z1 = this.b1 * x - this.a1 * y + this.z2
    this.z2 = this.b2 * x - this.a2 * y
    return y
  }
}

/**
 * 有状态流式重采样器。同一路音频必须始终使用同一个实例。
 */
export class StreamingResampler {
  readonly inputRate: number
  readonly outputRate: number
  private readonly step: number
  private readonly filters: BiquadLowPass[]
  /** 上一块最后一个输入样本（全局索引 consumed-1）。 */
  private prevSample = 0
  /** 当前块第一个样本的全局索引。 */
  private consumed = 0
  /** 下一个输出样本对应的全局输入位置（可为小数）。 */
  private nextPos = 0

  constructor(inputRate: number, outputRate: number = TARGET_SAMPLE_RATE) {
    if (!(inputRate > 0) || !(outputRate > 0)) {
      throw new Error('StreamingResampler: sampleRate 必须为正数')
    }
    this.inputRate = inputRate
    this.outputRate = outputRate
    this.step = inputRate / outputRate
    // 只有降采样才需要抗混叠；升采样不产生折叠，线性插值即可。
    if (inputRate > outputRate) {
      const cutoff = Math.min(CUTOFF_HZ, 0.45 * Math.min(inputRate, outputRate))
      this.filters = Q_VALUES.map((q) => new BiquadLowPass(cutoff, inputRate, q))
    } else {
      this.filters = []
    }
  }

  process(input: Float32Array): Float32Array {
    const n = input.length
    if (n === 0) return new Float32Array(0)

    if (this.inputRate === this.outputRate) {
      return input.slice()
    }

    let filtered: Float32Array
    if (this.filters.length === 0) {
      filtered = input
    } else {
      filtered = new Float32Array(n)
      const f0 = this.filters[0]
      const f1 = this.filters[1]
      for (let i = 0; i < n; i++) {
        filtered[i] = f1.process(f0.process(input[i]))
      }
    }

    const maxOut = Math.ceil((n + 2) / this.step) + 2
    const out = new Float32Array(maxOut)
    let count = 0

    // ext 的虚拟坐标：ext[0] 是上一块最后一个样本，ext[1..n] 是本块。
    // local = nextPos - (consumed - 1)，因此总是 >= 1。
    let local = this.nextPos - this.consumed + 1
    // local < n：i = floor(local) 最大为 n-1，b = ext[i+1] = filtered[i] 必存在。
    // 若写成 local + 1 <= n，会漏掉 (n-1, n) 区间的输出，跨块时该位置掉到
    // prevSample 之前，插值读到 filtered[-1] -> NaN。
    while (local < n && count < maxOut) {
      const i = Math.floor(local)
      const frac = local - i
      const a = i === 0 ? this.prevSample : filtered[i - 1]
      // ext[i + 1] 对应 filtered[i]（i + 1 >= 1），必存在。
      const b = filtered[i]
      out[count++] = a + (b - a) * frac
      local += this.step
    }

    this.nextPos = local + this.consumed - 1
    this.consumed += n
    this.prevSample = filtered[n - 1]
    return count === maxOut ? out : out.slice(0, count)
  }
}

/** 一次性重采样（测试/离线处理用；流式链路必须复用实例）。 */
export function resampleChunk(
  input: Float32Array,
  inputRate: number,
  outputRate: number = TARGET_SAMPLE_RATE,
): Float32Array {
  return new StreamingResampler(inputRate, outputRate).process(input)
}
