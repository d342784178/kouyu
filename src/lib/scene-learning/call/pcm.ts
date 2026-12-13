/**
 * 采集层 PCM 常量与电平计算（纯函数，无 DOM）。
 *
 * 为什么单独一层：worklet、AudioSource、VAD、PreRoll、测试都必须用同一组
 * 帧长/采样率/电平口径，任何一处复制常量都会在环形缓冲或 VAD 计时上产生
 * 半帧级偏移，而这类偏移只会在跨帧边界才暴露，极难排查。
 */

/** 输出帧长：16k 下 1024 样本 = 64ms。 */
export const FRAME_SAMPLES = 1024

/** 采集统一目标采样率。实际采样率以 AudioContext.sampleRate 为准。 */
export const TARGET_SAMPLE_RATE = 16000

/** 一帧对应的毫秒数（按目标采样率）。 */
export const FRAME_MS = (FRAME_SAMPLES / TARGET_SAMPLE_RATE) * 1000

/** Int16 PCM 的均方根，归一化到 [0, 1]。 */
export function rmsOfInt16(pcm: Int16Array): number {
  if (pcm.length === 0) return 0
  let sum = 0
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i] / 32768
    sum += v * v
  }
  return Math.sqrt(sum / pcm.length)
}

/**
 * RMS -> UI 电平（0-100）。
 *
 * 与现有 useSpeechRecognition 的 audioLevel 完全同口径：round(rms * 100)。
 * 不做 dB 映射，因为页面已有的音量条就是按线性 RMS 调的宽度，
 * 换成 dB 会让同一句话在新旧链路上的观感不一致。
 */
export function levelFromRms(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0
  return Math.min(100, Math.round(rms * 100))
}
