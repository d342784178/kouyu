/**
 * PCM 采集 worklet：Float32 输入 -> 16k 单声道 Int16 定长帧。
 *
 * 为什么不用 ScriptProcessor：它运行在主线程，任何一次 React 渲染或长任务都会
 * 让回调迟到，帧与帧之间出现空洞；音频线程里做不到"准时"，下游 VAD/ASR 的
 * 时间假设就全部失效。AudioWorklet 的 process() 在音频线程按 128 样本节拍调用。
 *
 * 为什么必须在这里降采样：AudioContext({sampleRate:16000}) 只是"请求"，
 * 浏览器可以静默忽略。实际输入率以全局 sampleRate 为准；对 44.1k/48k 输入，
 * 先做 4 阶 Butterworth 低通（截止 7k）再线性插值抽到 16k。直接抽点会把
 * 8k 以上能量折叠进语音带（例如 10k 噪声变成 6k 嘶声）。
 *
 * 本文件不能 import TypeScript；降采样数学与 src/lib/scene-learning/call/resample.ts
 * 等价，改动时两处必须同步，resample.test.ts 是那份数学的验收。
 */

const TARGET_SAMPLE_RATE = 16000
const FRAME_SAMPLES = 1024
const CUTOFF_HZ = 7000
const Q_VALUES = [0.5411961, 1.306563]

class BiquadLowPass {
  constructor(cutoffHz, inputRate, q) {
    const w0 = (2 * Math.PI * cutoffHz) / inputRate
    const cos = Math.cos(w0)
    const sin = Math.sin(w0)
    const alpha = sin / (2 * q)
    const a0 = 1 + alpha
    this.b0 = (1 - cos) / 2 / a0
    this.b1 = (1 - cos) / a0
    this.b2 = (1 - cos) / 2 / a0
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
    this.z1 = 0
    this.z2 = 0
  }

  process(x) {
    const y = this.b0 * x + this.z1
    this.z1 = this.b1 * x - this.a1 * y + this.z2
    this.z2 = this.b2 * x - this.a2 * y
    return y
  }
}

class Downsampler {
  constructor(inputRate, outputRate) {
    this.inputRate = inputRate
    this.outputRate = outputRate
    this.step = inputRate / outputRate
    this.prevSample = 0
    this.consumed = 0
    this.nextPos = 0
    if (inputRate > outputRate) {
      const cutoff = Math.min(CUTOFF_HZ, 0.45 * Math.min(inputRate, outputRate))
      this.filters = Q_VALUES.map((q) => new BiquadLowPass(cutoff, inputRate, q))
    } else {
      this.filters = []
    }
  }

  process(input) {
    const n = input.length
    if (n === 0) return new Float32Array(0)
    if (this.inputRate === this.outputRate) return input.slice()

    let filtered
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
    let local = this.nextPos - this.consumed + 1
    while (local < n && count < maxOut) {
      const i = Math.floor(local)
      const frac = local - i
      const a = i === 0 ? this.prevSample : filtered[i - 1]
      const b = filtered[i]
      out[count++] = a + (b - a) * frac
      local += this.step
    }
    this.nextPos = local + this.consumed - 1
    this.consumed += n
    this.prevSample = filtered[n - 1]
    return count === out.length ? out : out.subarray(0, count)
  }
}

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const opts = (options && options.processorOptions) || {}
    this.targetRate = opts.targetSampleRate || TARGET_SAMPLE_RATE
    this.frameSamples = opts.frameSamples || FRAME_SAMPLES
    this.resampler = new Downsampler(sampleRate, this.targetRate)
    this.capacity = this.frameSamples * 8
    this.pending = new Float32Array(this.capacity)
    this.pendingLen = 0
    this.frames = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel && channel.length > 0) {
      this.append(this.resampler.process(channel))
    }
    return true
  }

  append(samples) {
    if (samples.length === 0) return
    const needed = this.pendingLen + samples.length
    if (needed > this.pending.length) {
      let cap = this.pending.length
      while (cap < needed) cap *= 2
      const grown = new Float32Array(cap)
      grown.set(this.pending.subarray(0, this.pendingLen))
      this.pending = grown
    }
    this.pending.set(samples, this.pendingLen)
    this.pendingLen = needed
    while (this.pendingLen >= this.frameSamples) {
      this.emitFrame()
    }
  }

  emitFrame() {
    const out = new Int16Array(this.frameSamples)
    let sum = 0
    for (let i = 0; i < this.frameSamples; i++) {
      const v = this.pending[i]
      const s = Math.max(-32768, Math.min(32767, Math.round(v * 32768)))
      out[i] = s
      const n = s / 32768
      sum += n * n
    }
    const rms = Math.sqrt(sum / this.frameSamples)
    const tMs = (this.frames * this.frameSamples * 1000) / this.targetRate
    this.frames++
    this.port.postMessage(
      { pcm: out.buffer, rms, level: Math.min(100, Math.round(rms * 100)), tMs },
      [out.buffer],
    )
    this.pending.copyWithin(0, this.frameSamples, this.pendingLen)
    this.pendingLen -= this.frameSamples
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor)
