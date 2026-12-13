import { ensureSpeechUrl, playAudioUrl } from '@/lib/scene-learning/speech-player'

/**
 * 单词发音的唯一链路（L0）。
 *
 * 为什么单独抽出来而不是各页面自己调 ensureSpeechUrl + playAudioUrl：
 * 词卡、复习册列表、以后的翻卡页都要发同一个音。三处各写一遍，
 * 迟早在「用哪个音色」「缓存键带不带 voice」上分叉，表现是同一个词
 * 在词卡里是英音、在列表里是美音——用户只会觉得「有时候点出来不对」。
 *
 * SpeechProfile 里没有 accent 字段，它只认 voice。所以英/美的差异必须
 * 落成两个不同的 voice，否则两个按钮点下去是同一个声音。
 * voice 参与缓存键，同一句英音美音各合成一次，互不覆盖。
 */
export const ACCENT_VOICE: Record<'uk' | 'us', string> = {
  uk: 'en-GB-SoniaNeural',
  us: 'en-US-AriaNeural',
}

export type Accent = 'uk' | 'us'

/** 播放单词发音；返回是否真的开始播放（合成失败时 false，调用方不必处理） */
export async function playWord(word: string, accent: Accent, owner = 'vocab-card'): Promise<boolean> {
  const url = await ensureSpeechUrl(word, { voice: ACCENT_VOICE[accent] })
  if (!url) return false
  return playAudioUrl(url, { owner })
}

/** 播放整句（例句 / 收藏时的原句） */
export async function playSentence(sentence: string, owner = 'vocab-example'): Promise<boolean> {
  const url = await ensureSpeechUrl(sentence)
  if (!url) return false
  return playAudioUrl(url, { owner })
}
