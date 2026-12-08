/**
 * 上行发送节奏策略：纯函数，无定时器、无网络、无音频。
 *
 * 为什么必须分情况：请求数 = 录音时长 ÷ 发送间隔，而不同音频的时效性差了一个数量级。
 *  - 有语音：延迟主要来自 ASR 自己出 interim 的节奏，不是上传。实测同一段 10s 长句，
 *    800ms 分片与 400ms 分片的 interim 条数（20 vs 24）和首个 interim 时刻（1.5s vs 2.1s）
 *    没有可辨差异，请求数却差一倍。所以语音段取 800ms——再快只是在喂服务端冗余。
 *  - 刚说完、等端点：这一段不能压。它直接进端点检测器，压着不发就是把断句往后推。
 *    取 300ms 的依据不是测量值，而是"分片间隔不应大于端点阈值的 60%"这个下界：
 *    再大就可能出现"静音已经够判停、但字节还压在本地"的情况。
 *  - 开头还没开口 / 一句说完之后的空档：这段静音只有"占位时长"的意义，没有信息量。
 *    攒到 3000ms 发一次完全等价——检测器收到的静音时长一样，区别只是分几次给。
 *
 * 实测汇总（16k 单声道）：改前一帧一请求 703/min；250ms 固定 469/min；
 * 400/300/1200 约 100~156/min；800/300/3000 约 49~118/min。
 */

/** 有语音时的发送间隔（毫秒）。 */
export const SPEECH_FLUSH_MS = 800
/** 说完话后的静音：这段直接决定断句延迟，不能压。 */
export const ENDPOINT_FLUSH_MS = 300
/** 没在等断句的静音（开头空档、句间长停顿）：攒批发。 */
export const IDLE_FLUSH_MS = 3000
/** 攒批上限：兜住 VAD 判错或回调异常导致 pending 无限增长。跟着 IDLE 走。 */
export const MAX_BATCH_MS = 3000

/**
 * 判定"这一帧有语音"的 RMS 阈值（已归一化到 [-1,1]）。
 * 只用来选发送节奏，不参与任何音频处理——判错了最多多花几个请求或少攒一会儿，
 * 不会影响识别结果。0.006 大致是安静房间底噪之上、轻声说话之下。
 */
export const SPEECH_RMS = 0.006

/** 一帧的 RMS 是否达到语音阈值。纯函数，阈值只在这里出现一次。 */
export function frameHasSpeech(rms: number): boolean {
  return rms > SPEECH_RMS
}

export interface FlushPolicyInput {
  /** 距上次发送已经攒下的音频毫秒数（由 pendingBytes / bytesPerMs 得到）。 */
  pendingMs: number
  /** 这批待发音频里是否出现过语音帧（逐帧 RMS 判定后累计）。 */
  pendingHasSpeech: boolean
  /** 本句是否已经听到过语音；final 到达即复位。 */
  heardSpeech: boolean
  /**
   * 本批音频是「这一句的开口」——语音从无到有的第一帧。
   *
   * 为什么它必须立刻发，而不是等攒够 SPEECH_FLUSH_MS：
   * 用户看到的第一条字幕由「服务端第一次出 interim」决定，而 interim 只有在
   * 音频到达后才可能产生。把开口那 800ms 压在本地，等于凭空把首字延迟加长 800ms，
   * 换不来任何请求节省（这一批迟早要发）——纯亏。
   * 稳态语音段仍按 SPEECH_FLUSH_MS 走，所以请求数不因此上升。
   */
  speechStart?: boolean
}

export interface FlushDecision {
  /** 是否应当立刻发送（攒批上限已到）。 */
  sendNow: boolean
  /** 距下一次发送检查的毫秒数；0 表示下一轮事件循环立刻发。 */
  nextDelayMs: number
}

/**
 * 给定当前攒批状态，返回"现在发不发 / 下次等多久"。
 * 逻辑与原 streaming-asr.ts 的 nextFlushDelay 逐行等价：
 *  - 超过攒批上限 → 立刻发；
 *  - 有语音 → 按语音节奏；
 *  - 没语音 → 按"是否在等断句"选端点节奏或空档节奏；
 *  - 任何情况下都不返回负数（已超时即 0）。
 */
export function decideFlush(input: FlushPolicyInput): FlushDecision {
  const { pendingMs, pendingHasSpeech, heardSpeech, speechStart = false } = input
  if (pendingMs >= MAX_BATCH_MS) return { sendNow: true, nextDelayMs: 0 }
  // 开口第一帧：先送出去，让服务端尽早开始出 interim（首字延迟的主导项）。
  if (speechStart) return { sendNow: true, nextDelayMs: 0 }
  if (pendingHasSpeech) {
    return { sendNow: false, nextDelayMs: Math.max(0, SPEECH_FLUSH_MS - pendingMs) }
  }
  const limit = heardSpeech ? ENDPOINT_FLUSH_MS : IDLE_FLUSH_MS
  return { sendNow: false, nextDelayMs: Math.max(0, limit - pendingMs) }
}
