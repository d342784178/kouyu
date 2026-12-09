/**
 * 语音播放能力层（单一真源）。
 *
 * 第一性原理："把一段音频播出来"只取决于音频 URL/文本与播放速率，
 * 与哪个练习页面、哪条链路无关。所以合成 URL 缓存、全局互斥、播放状态
 * 必须放在模块作用域，而不是组件 state——放 state 里每换一个页面就要重写
 * 一份 playAudio，且切页后缓存丢失、同一句重新合成。
 *
 * 两个练习（自主练习 / AI 对话）都通过本模块播放 AI 回复：
 * - 服务端已生成音频的链路传 audioUrl（playAudioUrl）
 * - 未预生成的链路传 text（ensureSpeechUrl → playAudioUrl）
 * 播放互斥在这里统一处理，替代各页面各写一份 audioElement + playingMessageId。
 *
 * 排队不在这里：多句按序播放是 createNarration 的职责（队列唯一真源），
 * 本模块只做单条播放 + 缓存 + 互斥。
 */
import { generateSpeech, speechProfileKey, type SpeechProfile } from './tts-client'

/** text+voice → audioUrl。模块级缓存：同一句话只合成一次。 */
const urlCache = new Map<string, string>()

/** 当前正在播放的音频实例、其逻辑 key，以及它归属的界面实体（消息 id）。 */
let activeAudio: HTMLAudioElement | null = null
let activeKey: string | null = null
let activeOwner: string | null = null

/**
 * 缓存键 = 声音属性（音色+难度，决定音频内容）+ 文本。
 * 难度不进键的话，切难度会命中旧语速的音频。
 */
function cacheKey(text: string, profile: SpeechProfile): string {
  return speechProfileKey(profile) + '\u0000' + text.trim()
}

/** 取缓存的 URL（不触发合成）。 */
export function getCachedSpeechUrl(text: string, profile: SpeechProfile = {}): string | null {
  return urlCache.get(cacheKey(text, profile)) ?? null
}

/** 确保文本对应的 audioUrl 存在：命中缓存直接返回，否则请求 TTS API。 */
export async function ensureSpeechUrl(
  text: string,
  profile: SpeechProfile = {},
): Promise<string | null> {
  const key = text.trim()
  if (!key) return null
  const ck = cacheKey(key, profile)
  const hit = urlCache.get(ck)
  if (hit) return hit
  const url = await generateSpeech(key, profile)
  if (!url) return null
  urlCache.set(ck, url)
  return url
}

/** 内部原语：只停当前音频，不碰队列（避免队列 clearCurrent 递归）。 */
function stopCurrentAudio(): void {
  if (activeAudio) {
    try { activeAudio.pause() } catch { /* 已释放 */ }
    activeAudio = null
  }
  activeKey = null
  activeOwner = null
}

/** 公开停止 API：停当前音频。多句队列的清空由 createNarration.abort 负责。 */
export function stopSpeech(): void {
  stopCurrentAudio()
}

/**
 * 当前是否正在播放某个归属（消息 id）。
 *
 * toggle 必须能在「启动新一轮播放之前」问出来：重听一条消息是先建队列再播，
 * 若等到 playAudioUrl 内部才判，队列的 stopSpeech() 早已把身份清掉，
 * 第二次点击就变成了「从头再播一遍」而不是「停下来」。
 */
export function isPlayingOwner(owner: string): boolean {
  return activeOwner === owner && activeAudio !== null && !activeAudio.paused
}

export interface PlayAudioOptions {
  /** 播放实例身份：同一 key 再次播放视为 toggle 暂停。 */
  key?: string
  /**
   * 界面归属身份：这条音频属于哪条消息 / 哪个条目。
   *
   * 与 key 分开是必须的：一条消息被切成多段 mp3 时，每段都需要独立的 key
   * 才能各播各的（同 key 会被当成 toggle），但它们整体只归属同一条消息。
   * 用 key 当 UI 身份，多段播放期间界面就永远对不上——这正是「点了没反应」的由来。
   * 不传时退回 key，单段播放的两者本就相同。
   */
  owner?: string
  rate?: number
  /**
   * 播放状态变化回调。
   *
   * 参数是「正在播的界面实体」而不是 key：调用方要的是「哪条消息在播」。
   * 分段切换（第 1 段结束、第 2 段开始）不算状态变化，不重复回调。
   */
  onStateChange?: (playingOwner: string | null) => void
  /** 播放结束（含失败）回调，供播放队列推进下一句。 */
  onDone?: () => void
}

/**
 * 播放一个 audioUrl，自动暂停上一段。
 *
 * 返回 true=开始播放，false=同一归属被 toggle 暂停或播放失败。
 *
 * toggle 判据用 owner 而不是 key：一条消息的多段音频各有各的 key，
 * 但「这条消息正在播」是一个整体事实——用户再点一次该按钮是要它停下来，
 * 而不是把整条从头再播一遍。
 */
export function playAudioUrl(url: string, options: PlayAudioOptions = {}): boolean {
  if (typeof Audio === 'undefined' || !url) return false
  const { key = url, owner = key, rate = 1, onStateChange, onDone } = options
  if (activeOwner === owner && activeAudio && !activeAudio.paused) {
    stopCurrentAudio()
    onStateChange?.(null)
    return false
  }
  const previousOwner = activeOwner
  stopCurrentAudio()
  const audio = new Audio(url)
  audio.playbackRate = rate
  activeAudio = audio
  activeKey = key
  activeOwner = owner
  if (previousOwner !== owner) onStateChange?.(owner)
  /**
   * 单段收尾。
   *
   * 这里同步回调 null 也不会让界面在段间闪「未播放」：onDone 会当场把下一段
   * 送进同一个播放槽，两次 setState 落在同一个任务里，React 18 会合并成一次渲染，
   * 最终态仍是「这条在播」。
   */
  const settle = (): void => {
    if (activeAudio === audio) { activeAudio = null; activeKey = null; activeOwner = null }
    onStateChange?.(null)
    onDone?.()
  }
  audio.onended = settle
  audio.onerror = settle
  audio.play().catch(settle)
  return true
}

/** 仅供测试：清空缓存与播放状态。 */
export function resetSpeechPlayerForTest(): void {
  stopSpeech()
  urlCache.clear()
}
