/**
 * 自适应 VAD：只回答"人现在是否在说"，只产出 start / level。
 *
 * D1-A 的硬约束：一句话何时结束由 ASR final 决定，本模块没有 end 事件，
 * 也不做任何静音计时。它存在的唯一目的是给编排层提供 barge-in 触发与 UI 电平。
 *
 * 三个判定机制（缺一不可）：
 *  1) 自适应底噪：静音期对 RMS 做时间常数 EMA，并钳制在 [minFloor, maxFloor]。
 *     固定阈值在空调/风扇环境下要么一直误触发，要么永远不触发。
 *  2) 双阈值迟滞：进入语音用 3.0x 底噪，维持语音只需 1.8x。单阈值会在阈值附近
 *     抖动，把一段连续语音拆成几十个 start；迟滞让"开始"难、"持续"易。
 *  3) 最小语音 120ms + hangover 400ms：前者过滤键盘/关门这类瞬态；后者保证
 *     一次说话内部的短停顿不会重新触发 start，从而不会重复打断 TTS。
 *
 * 计时只依赖帧自带的 tMs 与 pcm 长度，不读 Date.now()，因此单测可以直接构造帧。
 */
import type { AudioFrame, Unsub, Vad, VadDecision } from './ports'

export interface VadOptions {
  /** 进入语音阈值 = 底噪 * startRatio。 */
  startRatio?: number
  /** 维持语音阈值 = 底噪 * sustainRatio。 */
  sustainRatio?: number
  /** 连续有声多久才判 start。 */
  minSpeechMs?: number
  /** 语音内部允许的最长静音；超过后重新武装。 */
  hangoverMs?: number
  /** level 事件最小间隔。 */
  levelIntervalMs?: number
  /** 底噪 EMA 时间常数。 */
  noiseTauMs?: number
  /** 底噪下限：绝对安静时也要留一点余量，避免 0 阈值。 */
  minNoiseFloor?: number
  /** 底噪上限：防止持续大声环境把阈值抬到永远触发不了。 */
  maxNoiseFloor?: number
  /** 进入语音的绝对下限（与底噪倍数取 max）。 */
  absStartRms?: number
  /** 维持语音的绝对下限。 */
  absSustainRms?: number
  /** 初始底噪估计。 */
  initialNoiseFloor?: number
}

const DEFAULTS = {
  startRatio: 3.0,
  sustainRatio: 1.8,
  minSpeechMs: 120,
  hangoverMs: 400,
  levelIntervalMs: 50,
  noiseTauMs: 1500,
  minNoiseFloor: 0.002,
  maxNoiseFloor: 0.08,
  absStartRms: 0.01,
  absSustainRms: 0.006,
  initialNoiseFloor: 0.005,
} as const

export class AdaptiveVad implements Vad {
  private readonly opt: Required<VadOptions>
  private readonly listeners = new Set<(d: VadDecision) => void>()
  private noise = 0
  private lastTMs: number | null = null
  private lastLevelTMs = Number.NEGATIVE_INFINITY
  private candidateMs = 0
  private quietMs = 0
  private inSpeech = false

  constructor(options: VadOptions = {}) {
    this.opt = { ...DEFAULTS, ...options }
    this.noise = clamp(this.opt.initialNoiseFloor, this.opt.minNoiseFloor, this.opt.maxNoiseFloor)
  }

  /** 当前底噪估计，供调试与单测断言。 */
  get noiseFloor(): number {
    return this.noise
  }

  /** 当前是否处于一次已触发的语音段内。 */
  get active(): boolean {
    return this.inSpeech
  }

  push(f: AudioFrame): void {
    const dt = this.frameDurationMs(f)
    const rms = Number.isFinite(f.rms) ? Math.max(0, f.rms) : 0

    const startTh = Math.max(this.noise * this.opt.startRatio, this.opt.absStartRms)
    const sustainTh = Math.max(this.noise * this.opt.sustainRatio, this.opt.absSustainRms)

    if (!this.inSpeech) {
      if (rms >= startTh) {
        this.candidateMs += dt
      } else {
        // 瞬态后立刻回零，不做衰减：键盘声不该累积成"最小语音"。
        this.candidateMs = 0
      }

      if (this.candidateMs >= this.opt.minSpeechMs) {
        this.inSpeech = true
        this.quietMs = 0
        this.candidateMs = 0
        this.emit({ kind: 'start', rms, tMs: f.tMs })
      } else if (rms < startTh) {
        this.updateNoise(rms, dt)
      }
    } else {
      if (rms >= sustainTh) {
        this.quietMs = 0
      } else {
        this.quietMs += dt
        if (this.quietMs >= this.opt.hangoverMs) {
          // 重新武装：下一段语音会重新累计 120ms。
          this.inSpeech = false
          this.quietMs = 0
          this.candidateMs = 0
        }
      }
    }

    if (f.tMs - this.lastLevelTMs >= this.opt.levelIntervalMs) {
      this.lastLevelTMs = f.tMs
      this.emit({ kind: 'level', rms, tMs: f.tMs })
    }
  }

  reset(): void {
    this.noise = clamp(this.opt.initialNoiseFloor, this.opt.minNoiseFloor, this.opt.maxNoiseFloor)
    this.lastTMs = null
    this.lastLevelTMs = Number.NEGATIVE_INFINITY
    this.candidateMs = 0
    this.quietMs = 0
    this.inSpeech = false
  }

  onDecision(cb: (d: VadDecision) => void): Unsub {
    this.listeners.add(cb)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.listeners.delete(cb)
    }
  }

  private frameDurationMs(f: AudioFrame): number {
    // 帧的真实时长只由 pcm 长度决定。tMs 是帧首时间戳：相邻帧首之差等于
    // 上一帧时长，而不是当前帧时长；用它当 dt 会在变帧长时多算一帧，
    // 让 120ms 去抖提前触发。tMs 只作为空帧/异常帧的兜底。
    const fromPcm = f.pcm.length > 0 ? (f.pcm.length / 16000) * 1000 : 0
    const prevT = this.lastTMs
    this.lastTMs = f.tMs
    if (fromPcm > 0) return Math.min(fromPcm, 500)
    if (prevT !== null && f.tMs > prevT) return Math.min(f.tMs - prevT, 500)
    return 20
  }

  private updateNoise(rms: number, dt: number): void {
    const alpha = 1 - Math.exp(-dt / this.opt.noiseTauMs)
    this.noise = clamp(
      this.noise + (rms - this.noise) * alpha,
      this.opt.minNoiseFloor,
      this.opt.maxNoiseFloor,
    )
  }

  private emit(d: VadDecision): void {
    for (const cb of Array.from(this.listeners)) {
      try {
        cb(d)
      } catch {
        // 单个订阅者抛错不能中断其它订阅者，也不能中断采集。
      }
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** 工厂函数，便于编排层按端口类型注入。 */
export function createVad(options: VadOptions = {}): Vad {
  return new AdaptiveVad(options)
}
