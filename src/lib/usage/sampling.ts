/**
 * 语音采样率边界（L0 纯函数，0012 从 speech/recognize 抽出复用）。
 *
 * 三个入口（query 的 rate、formData 的 sampleRate、SDK 构造与音频秒数计算）
 * 必须是同一套规则：Number('abc') === NaN，而 Math.min/max 会把 NaN 原样透传，
 * 最终 getWaveFormatPCM(NaN, 16, 1) 抛错、音频秒数也会变成 NaN。
 */
export function clampSampleRate(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) ? Math.max(8000, Math.min(48000, n)) : 16000
}
