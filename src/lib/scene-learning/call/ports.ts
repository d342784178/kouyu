/**
 * 语音通话（全双工）端口契约 —— P0 冻结版。
 *
 * 这一层只有类型与最小运行时实现，不依赖 DOM、React、Azure SDK、fetch。
 * 依赖方向严格向下：编排层（CallSession）只依赖这些端口，适配器在 P4 各自实现。
 *
 * 三条贯穿全层的约定：
 *  1. 断句唯一权威是 `AsrEvent` 的 `final`。VAD 只提供 `start` / `level`，
 *     不产生、也不否决一句话的结束。
 *  2. 任何跨层异步回调都必须能被 `Unsub` 解绑；解绑后不得再回调。
 *  3. 同一段 PCM 只能进入一个 `asrGen`；`asrGen` 单调递增，旧代事件一律丢弃。
 */

/** 取消订阅。幂等；调用后对应回调不再触发。 */
export type Unsub = () => void

/**
 * 一帧定长麦克风 PCM。
 *
 * - `pcm`：单声道 16-bit 小端，长度固定为 FRAME_SAMPLES。
 * - `rms`：该帧的均方根电平，归一化到 [0, 1]，供 VAD 与 UI 共用，避免重复计算。
 * - `tMs`：帧首相对采集开始的毫秒偏移（单调时钟，不受系统时间调整影响）。
 */
export interface AudioFrame {
  pcm: Int16Array
  rms: number
  tMs: number
}

/**
 * 采集端口：麦克风生命周期、重采样到 16k、定长切帧、电平计算。
 *
 * 禁止：做 VAD 判定、断句、网络请求、识别状态管理。
 * `start()` 失败（权限拒绝/无设备）必须以 reject 表达；`stop()` 是幂等的。
 * `sampleRate` 是实际生效的采样率（浏览器可能忽略 16k 请求），在 `start()` 后读取才可靠。
 */
export interface AudioSource {
  start(): Promise<void>
  stop(): void
  dispose(): void
  onFrame(cb: (f: AudioFrame) => void): Unsub
  onError(cb: (e: Error) => void): Unsub
  readonly sampleRate: number
}

/**
 * VAD 判定。
 *
 * - `start`：判定为“人开始说话”，供 barge-in 与 UI 状态迁移使用。
 * - `level`：持续电平（含静音期），供自适应底噪与调试。
 *
 * `rms` / `tMs` 与触发它的 `AudioFrame` 同源，便于对齐。
 */
export type VadDecision = { kind: 'start' | 'level'; rms: number; tMs: number }

/**
 * 处理端口：语音活动判定。
 *
 * 禁止：断句、停止播放、调用 ASR。它只回答“现在有没有人在说”，
 * 一句话何时结束由 ASR final 决定（D1-A）。
 */
export interface Vad {
  push(f: AudioFrame): void
  reset(): void
  onDecision(cb: (d: VadDecision) => void): Unsub
}

/**
 * ASR 事件。
 *
 * - `partial` / `final`：`text` 必填；`utteranceId` 在同一句话内稳定，
 *   跨句变化；`final` 是这句话唯一的结束信号。
 * - `error`：`error` 必填；会话可能仍可继续（见 `AsrStatus`）。
 *
 * `asrGen` 标识产生该事件的会话代次。编排层必须丢弃与当前代次不符的事件。
 */
export interface AsrEvent {
  type: 'partial' | 'final' | 'error'
  text?: string
  asrGen: number
  utteranceId: string
  error?: Error
}

/**
 * ASR 会话状态。
 *
 * - `open`：已建立、可 push。
 * - `reconnecting`：断流重连中；此时帧应进 PreRoll，不应继续 push 给旧会话。
 * - `closed`：正常关闭。
 * - `failed`：不可恢复，需要上层降级或结束通话。
 */
export type AsrStatus = 'open' | 'reconnecting' | 'closed' | 'failed'

/**
 * 会话丢失的显式原因。
 *
 * 为什么需要独立事件而不是复用 `error`/`failed`：
 *  - `error` 是给用户看的（UI 会提示“识别不可用”），而会话丢失是**可静默自愈**的
 *    传输事实，不能把一次 404 直接升级成整通降级；
 *  - `failed` 是不可恢复终态，会累计失败次数直到降级，也不能表达“换个会话 id 就好”。
 *
 * 不变量：会话丢失后，上层必须以当前 PreRoll 作为 seedPcm 重开一次新会话，
 * 且同一段 PCM 不得同时进入新旧两代会话。
 */
export interface AsrSessionLost {
  /** 人类可读原因，仅用于遥测。 */
  reason: string
  /** 服务端返回的 HTTP 状态；本地网络错误时为 undefined。 */
  status?: number
}

/**
 * 传输端口：一次流式识别会话。
 *
 * `open({ seedPcm })` 把“开播前已说出的一小段音频”作为参数一次注入，
 * 而不是用“第一次 push”表达——避免同一段 PCM 被二次识别（v1 缺陷）。
 * `open()` 不接收任何静音超时参数：断句由服务端 ASR 负责（D1-A）。
 *
 * 禁止：采集、VAD、LLM、播放。
 * 实现必须在 `asrGen` 递增后丢弃旧连接上的迟到事件。
 */
export interface AsrSession {
  open(o: { language: string; seedPcm?: Int16Array }): Promise<void>
  push(pcm: Int16Array): void
  close(): Promise<void>
  onEvent(cb: (e: AsrEvent) => void): Unsub
  onStatus(cb: (s: AsrStatus) => void): Unsub
  /**
   * 会话已失效（服务端 404/410，或传输层判死）。
   *
   * 触发后实现必须自清理：不再 push、关闭 SSE、忽略旧代事件；
   * 恢复动作由编排层执行（用 PreRoll 重开），传输层不得擅自建第二条会话。
   */
  onSessionLost(cb: (info: AsrSessionLost) => void): Unsub
}

/** 音色配置。`rate` 为相对语速倍数，缺省由底座决定。 */
export interface TtsProfile {
  voice: string
  rate?: number
}

/** 一次朗读的结束原因：自然播完 / 被 abort / 失败。 */
export type TtsEndReason = 'ended' | 'aborted' | 'failed'

/**
 * 一次流式朗读句柄。
 *
 * - `push(delta)`：增量文本，可多次调用；实现负责分句与排队。
 * - `end()`：文本输入结束，已排队内容仍会播完。
 * - `abort()`：立即停止并丢弃未播内容，最终以 `onEnd('aborted')` 收口。
 * - `onStart`：首帧音频真正开始播放时触发，用于测首响延迟（D5-A 只观测）。
 * - `onEnd`：恰好触发一次；`failed` 时带 `err`。
 *
 * `abort()` 之后不得再触发 `onStart`；所有回调只触发一次。
 */
export interface TtsHandle {
  push(delta: string): void
  end(): void
  abort(): void
  onStart(cb: () => void): Unsub
  onEnd(cb: (r: TtsEndReason, err?: Error) => void): Unsub
}

/**
 * 传输端口：TTS 出口。
 *
 * 禁止：业务文本生成、轮次判定。
 * 实现必须避免“同 key toggle 暂停”语义泄漏到通话路径（见 speech-player 注意事项）。
 */
export interface TtsSink {
  open(p: TtsProfile): TtsHandle
}

/** LLM 回合的流式事件。`done` 的 `isEnd` 表示本轮是否应由业务结束通话。 */
export type TurnEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; isEnd: boolean }
  | { type: 'error'; error: Error }

/**
 * 传输端口：一次 LLM 回合。
 *
 * `run` 必须在 `signal` abort 后尽快停止产出并释放上游连接；
 * 不得吞掉 abort（否则客户端挂断后仍在计费，见 sse-server 缺陷）。
 *
 * 禁止：播放、TTS、ASR、状态机仲裁。
 */
export interface TurnRunner {
  run(
    input: {
      text: string
      history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    },
    signal: AbortSignal,
  ): AsyncIterable<TurnEvent>
}

/**
 * 时钟端口：把定时与“现在”从业务逻辑里抽出来，便于单测用假时钟推进竞态。
 * `setTimeout` 返回的 id 只保证可被 `clearTimeout` 接受，不假设具体类型。
 */
export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): number
  clearTimeout(id: number): void
}

/** 遥测端口：只上报，不参与决策；数据必须是可序列化的扁平标量。 */
export interface Telemetry {
  event(name: string, data?: Record<string, number | string | boolean>): void
}

/**
 * 生产用时钟。
 *
 * 浏览器与 Node 的 `setTimeout` 返回类型不同（number / Timeout），
 * 这里统一收敛为 number，运行时原样传回 `clearTimeout`。
 */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id) =>
    globalThis.clearTimeout(id as unknown as ReturnType<typeof globalThis.setTimeout>),
}
