/**
 * 浏览器采集实现：麦克风 -> AudioWorklet（降采样/切帧/电平）-> AudioFrame。
 *
 * 第一性原理：采集层只负责把"设备上的连续波形"变成"16k、定长、带时间戳的帧"，
 * 它不理解语音、不理解断句、不发网络请求。所有下游（VAD/ASR/PreRoll）都消费
 * 同一种 AudioFrame，因此帧边界与时间戳必须在这里一次做对。
 *
 * 两个关键取舍：
 *  1) 降采样放在 AudioWorklet，不放在主线程。ScriptProcessor 已在规范里废弃，
 *     且跑在主线程会被 React 渲染/长任务阻塞，表现为周期性丢帧、ASR 断续。
 *  2) worklet 里必须自己降采样，不能只依赖 AudioContext({sampleRate:16000})。
 *     浏览器可以静默忽略该参数（Safari/Firefox 常见），此时 ctx.sampleRate 仍是
 *     44.1k/48k；若直接按 16k 解释输入，音高和时长都会错。实际采样率始终以
 *     ctx.sampleRate 为准，并如实通过 sampleRate 暴露。
 *
 * 设备变化（拔耳机/切换默认麦克风）时：先拆图，再用新设备重建，然后发 onError。
 * 发错不是"失败了"，而是告诉上层"采集链路已经换了一条"，让依赖旧流的 ASR/编排
 * 有机会重建；采集本身已经尽力自愈。
 */
import type { AudioFrame, AudioSource, Unsub } from './ports'
import { TARGET_SAMPLE_RATE } from './pcm'

const DEFAULT_WORKLET_URL = '/worklets/pcm-worklet.js'
const PROCESSOR_NAME = 'pcm-capture'
const RESUME_TIMEOUT_MS = 300

export interface WebAudioSourceOptions {
  /** worklet 模块地址，默认 /worklets/pcm-worklet.js。 */
  workletUrl?: string
  /** 输出帧长，默认 1024（64ms）。必须与 worklet 一致。 */
  frameSamples?: number
}

interface WorkletFrameMessage {
  pcm: ArrayBuffer
  rms: number
  level?: number
  tMs: number
}

export class WebAudioSource implements AudioSource {
  private readonly workletUrl: string
  private readonly frameSamples: number
  private readonly frameListeners = new Set<(f: AudioFrame) => void>()
  private readonly errorListeners = new Set<(e: Error) => void>()

  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private sourceNode: MediaStreamAudioSourceNode | null = null
  private workletNode: AudioWorkletNode | null = null
  private muteNode: GainNode | null = null

  private running = false
  private disposed = false
  private reconnecting = false
  private starting: Promise<void> | null = null
  private startToken = 0
  private actualSampleRate = 0
  private deviceListenerAttached = false

  constructor(options: WebAudioSourceOptions = {}) {
    this.workletUrl = options.workletUrl ?? DEFAULT_WORKLET_URL
    this.frameSamples = options.frameSamples ?? 1024
  }

  get sampleRate(): number {
    return this.actualSampleRate
  }

  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('AudioSource 已 dispose，不能重新 start'))
    }
    if (this.running) return Promise.resolve()
    if (this.starting) return this.starting
    this.starting = this.build().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  stop(): void {
    // 使任何在途 start 失效：等它走到下一个检查点会发现 token 不匹配并自行清理。
    this.startToken++
    this.running = false
    this.teardown()
  }

  dispose(): void {
    this.disposed = true
    this.stop()
    this.detachDeviceListener()
    this.frameListeners.clear()
    this.errorListeners.clear()
  }

  onFrame(cb: (f: AudioFrame) => void): Unsub {
    this.frameListeners.add(cb)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.frameListeners.delete(cb)
    }
  }

  onError(cb: (e: Error) => void): Unsub {
    this.errorListeners.add(cb)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.errorListeners.delete(cb)
    }
  }

  private async build(): Promise<void> {
    const token = ++this.startToken
    const media = globalThis.navigator?.mediaDevices
    if (!media?.getUserMedia) {
      throw new Error('当前环境不支持 getUserMedia')
    }

    const stream = await media.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
    if (token !== this.startToken || this.disposed) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }

    const Ctor = getAudioContextCtor()
    let ctx: AudioContext
    try {
      ctx = new Ctor({ sampleRate: TARGET_SAMPLE_RATE })
    } catch {
      // 不支持 sampleRate 选项的实现会抛；退回默认率，后续由 worklet 降采样。
      ctx = new Ctor()
    }

    try {
      if (!ctx.audioWorklet) {
        throw new Error('当前浏览器不支持 AudioWorklet')
      }
      await ctx.audioWorklet.addModule(this.workletUrl)
      if (token !== this.startToken || this.disposed) {
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close().catch(() => {})
        return
      }

      // Safari/iOS：在用户手势外创建的 ctx 可能是 suspended，worklet 不会出帧。
      if (ctx.state === 'suspended') {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS)),
        ])
      }
      if (token !== this.startToken || this.disposed) {
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close().catch(() => {})
        return
      }

      const sourceNode = ctx.createMediaStreamSource(stream)
      const workletNode = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: {
          targetSampleRate: TARGET_SAMPLE_RATE,
          frameSamples: this.frameSamples,
        },
      })
      // 输出静音：worklet 的职责是旁路取数，不应把麦克风回放到扬声器。
      const muteNode = ctx.createGain()
      muteNode.gain.value = 0
      sourceNode.connect(workletNode)
      workletNode.connect(muteNode)
      muteNode.connect(ctx.destination)

      workletNode.port.onmessage = (event: MessageEvent<WorkletFrameMessage>) => {
        this.handleWorkletFrame(event.data)
      }
      workletNode.onprocessorerror = () => {
        this.emitError(new Error('PCM worklet 处理器异常'))
      }

      this.ctx = ctx
      this.stream = stream
      this.sourceNode = sourceNode
      this.workletNode = workletNode
      this.muteNode = muteNode
      this.actualSampleRate = ctx.sampleRate
      this.running = true

      for (const track of stream.getAudioTracks()) {
        track.onended = () => this.handleDeviceChange()
      }
      this.attachDeviceListener()
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop())
      void ctx.close().catch(() => {})
      throw toError(err)
    }
  }

  private handleWorkletFrame(data: WorkletFrameMessage | undefined): void {
    if (!this.running || this.disposed || !data?.pcm) return
    const pcm = new Int16Array(data.pcm)
    const frame: AudioFrame = {
      pcm,
      rms: Number.isFinite(data.rms) ? data.rms : 0,
      tMs: Number.isFinite(data.tMs) ? data.tMs : 0,
    }
    for (const cb of Array.from(this.frameListeners)) {
      try {
        cb(frame)
      } catch (err) {
        this.emitError(toError(err))
      }
    }
  }

  private handleDeviceChange = (): void => {
    if (this.disposed || this.reconnecting || !this.running) return
    this.reconnecting = true
    void this.reconnect()
  }

  private async reconnect(): Promise<void> {
    // 拆掉旧图并让在途 start 失效，再按当前默认设备重建。
    this.startToken++
    this.running = false
    this.teardown()
    try {
      await this.start()
      this.emitError(new Error('audio-device-changed'))
    } catch (err) {
      this.emitError(toError(err))
    } finally {
      this.reconnecting = false
    }
  }

  private teardown(): void {
    const node = this.workletNode
    if (node) {
      try {
        node.port.onmessage = null
        node.onprocessorerror = null
      } catch {
        // 已释放
      }
      try { node.disconnect() } catch { /* 已断开 */ }
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect() } catch { /* 已断开 */ }
    }
    if (this.muteNode) {
      try { this.muteNode.disconnect() } catch { /* 已断开 */ }
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null
        try { track.stop() } catch { /* 已停止 */ }
      }
    }
    const ctx = this.ctx
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {})
    }

    this.workletNode = null
    this.sourceNode = null
    this.muteNode = null
    this.stream = null
    this.ctx = null
    this.actualSampleRate = 0
  }

  private attachDeviceListener(): void {
    const media = globalThis.navigator?.mediaDevices
    if (!media?.addEventListener || this.deviceListenerAttached) return
    media.addEventListener('devicechange', this.handleDeviceChange)
    this.deviceListenerAttached = true
  }

  private detachDeviceListener(): void {
    const media = globalThis.navigator?.mediaDevices
    if (media?.removeEventListener && this.deviceListenerAttached) {
      media.removeEventListener('devicechange', this.handleDeviceChange)
    }
    this.deviceListenerAttached = false
  }

  private emitError(err: Error): void {
    for (const cb of Array.from(this.errorListeners)) {
      try {
        cb(err)
      } catch {
        // 订阅者异常不能反过来打断采集。
      }
    }
  }
}

function getAudioContextCtor(): typeof AudioContext {
  const g = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext
  }
  const Ctor = g.AudioContext ?? g.webkitAudioContext
  if (!Ctor) throw new Error('当前环境不支持 AudioContext')
  return Ctor
}

function toError(err: unknown): Error {
  if (err instanceof Error) return err
  return new Error(typeof err === 'string' ? err : '音频采集失败')
}
