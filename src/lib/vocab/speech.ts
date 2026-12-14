import { ensureSpeechUrl, playAudioUrl } from '@/lib/scene-learning/speech-player'
import { buildYoudaoAudioUrl, type Accent } from '@/lib/audioUrl'

/**
 * 单词发音的唯一链路（L0）。
 *
 * 单词/词组走有道词典 CDN：按词拼 URL 直接播现成音频——不经服务器 TTS 合成，
 * 也没有「失败再合成兜底」这回事（有道 500 时播放层显示 error，由用户重试）。
 * 有道只认词/词组（连字符、空格、撇号均可），整句带标点会返回 500，故例句仍走 TTS。
 * 拼链接的逻辑统一收口在 L0 lib/audioUrl.ts 的 buildYoudaoAudioUrl，这里只调用。
 *
 * owner 必须按「要播的这一条」区分，不能用固定值：同一个 owner 再点一次会被
 * speech-player 当成 toggle 暂停。列表里所有词共用一个 owner 的后果是
 * 「点第二个词，第一个还在响」或「点第二个词，它自己立刻停」。
 */
export type { Accent }

/**
 * 播放单词/词组发音；返回是否真的开始播放（同一 owner 再点一次是停止）。
 * onDone 在播放结束（含失败）时回调，供调用方复位高亮/转圈状态。
 */
export function playWord(
  word: string,
  accent: Accent,
  owner = 'vocab-card',
  onDone?: () => void,
): boolean {
  return playAudioUrl(buildYoudaoAudioUrl(word, accent), { owner, onDone })
}

/**
 * 播放整句（例句 / 收藏时的原句 / 句型模板）。
 * 有道 dictvoice 不接受整句（带标点返回 500），所以句子仍走服务器 TTS。
 */
export async function playSentence(
  sentence: string,
  owner = 'vocab-example',
  onDone?: () => void,
): Promise<boolean> {
  const url = await ensureSpeechUrl(sentence)
  if (!url) return false
  return playAudioUrl(url, { owner, onDone })
}
