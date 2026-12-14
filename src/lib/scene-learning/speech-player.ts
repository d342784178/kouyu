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
import {
  prefetchAudioBytes,
  getPrefetchedAudio,
  clearAudioBytesCache,
} from './audio-bytes'

/** text+voice → audioUrl。模块级缓存：同一句话只合成一次。 */
const urlCache = new Map<string, string>()

/** 当前正在播放的音频实例、其逻辑 key，以及它归属的界面实体（消息 id）。 */
let activeAudio: HTMLAudioElement | null = null
let activeKey: string | null = null
let activeOwner: string | null = null

/**
 * 播放阶段。
 *
 * 第一性原理：「正在加载」与「正在出声」是两种不同的界面事实，合成或下载
 * 都可能持续数秒（实测首包 1.3–7.7s）。只告诉界面「谁在播」，加载期间按钮
 * 就只能两种状态二选一——要么假装在播（用户以为坏了），要么假装没点（用户会重复点）。
 * 所以阶段必须由播放层发布，而不是各页面自己猜。
 */
export type AudioPhase = 'loading' | 'playing'

/** 播放层对外的只读快照（useSyncExternalStore 用，引用稳定）。 */
export interface PlaybackSnapshot {
  /** 播放实例身份：同一 key 再次点击 = 停止。 */
  key: string
  /** 界面归属身份：一条消息可能由多段音频组成，整体共用一个 owner。 */
  owner: string
  phase: AudioPhase
  /** 真正承载播放的元素；进度类 UI 直接挂在它身上，不必再走 store 重渲染。 */
  element: HTMLAudioElement
}

let playbackSnapshot: PlaybackSnapshot | null = null
const playbackListeners = new Set<() => void>()

function publishPlayback(next: PlaybackSnapshot | null): void {
  if (next === playbackSnapshot) return
  playbackSnapshot = next
  playbackListeners.forEach((listener) => listener())
}

/** 订阅播放层状态。全局唯一：任何页面开始播放，所有订阅者都会收到。 */
export function subscribePlayback(listener: () => void): () => void {
  playbackListeners.add(listener)
  return () => { playbackListeners.delete(listener) }
}

/** 当前播放快照；没有任何音频在加载/播放时为 null。 */
export function getPlaybackSnapshot(): PlaybackSnapshot | null {
  return playbackSnapshot
}

/** 设置当前音频是否循环（页面的「循环播放」开关用）。 */
export function setPlaybackLoop(loop: boolean): void {
  if (activeAudio) activeAudio.loop = loop
}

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
  /**
   * 合成完成即预取字节。
   *
   * 这是本模块唯一发起预取的地方：调用方拿到 URL 就去建队列，真正等到播放
   * 可能已是数秒后（实测 3.4–10.4s）。此时把字节取成 blob，播放那一刻就能
   * 同步拿到本地地址，句间接缝不再固定夹一次网络往返。
   *
   * 刻意不 await：预取的收益在于「不等」，await 只会把合成的解析推迟成下载的解析。
   * 失败静默——播放侧未命中会退回原 URL，行为与改动前一致。
   */
  void prefetchAudioBytes(url, { isActive: isActiveBlob })
  return url
}

/**
 * 预取一段「已经存在」的音频 URL。
 *
 * 与 ensureSpeechUrl 内的预取共用同一份缓存：同一 URL 谁先到都只下载一次。
 *
 * 调用场景是播放队列（服务端预生成音频的链路）：第一段立即要播，不预取；
 * 第 2..n 段在第一段播放的数秒里把字节取好，轮到它们时就能同步开播。
 */
export function prefetchSpeechUrl(url: string): void {
  if (!url) return
  void prefetchAudioBytes(url, { isActive: isActiveBlob })
}

/**
 * 同上，但可 await——供「首段也要裁静音」的播放队列在开播前做有上限的等待。
 * 失败/未就绪返回 null，调用方按原 URL 播放。
 */
export function prefetchSpeechUrlAsync(url: string): Promise<string | null> {
  if (!url) return Promise.resolve(null)
  return prefetchAudioBytes(url, { isActive: isActiveBlob })
}

/** 该 blob URL 是否正被当前音频使用：预取淘汰时不能 revoke 它。 */
function isActiveBlob(blobUrl: string): boolean {
  return activeAudio?.src === blobUrl
}

/** 内部原语：只停当前音频，不碰队列（避免队列 clearCurrent 递归）。 */
function stopCurrentAudio(): void {
  if (activeAudio) {
    try { activeAudio.pause() } catch { /* 已释放 */ }
    activeAudio = null
  }
  activeKey = null
  activeOwner = null
  publishPlayback(null)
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
  /**
   * 播放失败回调（网络 / 解码 / 格式不支持 / 被浏览器拦截）。
   *
   * 与 onDone 分开：onDone 表达「这一段结束了」，队列据此推进；
   * 失败还要让界面显示可重试的错误态，两者不能混成一个回调。
   */
  onError?: (reason: string) => void
  /** 循环播放。 */
  loop?: boolean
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
  const { key = url, owner = key, rate = 1, onStateChange, onDone, onError, loop = false } = options
  if (activeOwner === owner && activeAudio && !activeAudio.paused) {
    stopCurrentAudio()
    onStateChange?.(null)
    return false
  }
  const previousOwner = activeOwner
  stopCurrentAudio()
  /**
   * 预取命中就用本地 blob，否则退回原 URL。
   *
   * 只在「已就绪」这一步做选择，绝不在这里发起预取：new Audio(url) 自己会
   * 发 GET，再补一次 fetch 就是同一份字节下载两遍。预取只属于合成完成那一刻。
   */
  const prefetched = getPrefetchedAudio(url)
  const src = prefetched?.url ?? url
  const audio = new Audio(src)
  audio.playbackRate = rate
  audio.loop = loop
  activeAudio = audio
  activeKey = key
  activeOwner = owner
  publishPlayback({ key, owner, phase: 'loading', element: audio })
  /**
   * 「开始出声」与「开始加载」是两件事：new Audio() 到真正解码出声之间有
   * 网络与解码延迟。只有 playing 事件能证明声音真的出来了，界面据此把
   * 加载动画换成播放动画。单测里的 MockAudio 没有 addEventListener，需守卫。
   */
  if (typeof audio.addEventListener === 'function') {
    audio.addEventListener('playing', () => {
      if (activeAudio !== audio) return
      publishPlayback({ key, owner, phase: 'playing', element: audio })
    })
  }
  if (previousOwner !== owner) onStateChange?.(owner)
  /**
   * 单段收尾。
   *
   * 这里同步回调 null 也不会让界面在段间闪「未播放」：onDone 会当场把下一段
   * 送进同一个播放槽，两次 setState 落在同一个任务里，React 18 会合并成一次渲染，
   * 最终态仍是「这条在播」。
   */
  let settled = false
  const settle = (reason?: string): void => {
    if (settled) return
    settled = true
    const own = activeAudio === audio
    if (own) {
      activeAudio = null
      activeKey = null
      activeOwner = null
      publishPlayback(null)
    }
    // 被别的音频顶掉时（activeAudio 已换人），这次 settle 只是上一段退场的噪音，
    // 不能再去清别人的高亮，否则界面会「新的一段刚开始就被判为停止」。
    if (own) onStateChange?.(null)
    /**
     * 失败原因要分得清：code 4（MEDIA_ERR_SRC_NOT_SUPPORTED）是资源本身不可用，
     * code 2 是网络；两者对用户是不同的话（前者重试没用，后者值得重试）。
     */
    if (reason) onError?.(reason)
    onDone?.()
  }
  audio.onended = () => settle()
  audio.onerror = () => {
    const code = audio.error?.code
    settle(code === 4 ? 'unsupported' : code === 2 ? 'network' : 'unknown')
  }
  /**
   * 裁掉 TTS 自带的首尾静音。
   *
   * 只对预取过的 TTS 音频生效（trim 来自 PCM 能量检测）。录音回放走原 URL，
   * 没有 trim，行为完全不变。
   */
  const trim = prefetched?.trim
  if (trim && trim.end > trim.start) {
    audio.addEventListener('loadedmetadata', () => {
      if (audio.currentTime < trim.start) {
        try { audio.currentTime = trim.start } catch { /* 未可定位 */ }
      }
    })
    /**
     * 尾静音用 rAF 收，而不是 timeupdate。
     *
     * timeupdate 只有 ~250ms 粒度，剩 0.2s 静音等于没裁；rAF 是逐帧，
     * 误差降到一帧（~16ms）。没有 rAF 的环境（node 单测）退回 timeupdate。
     */
    const stopAtTrimEnd = (): void => {
      if (audio.currentTime >= trim.end) {
        audio.pause()
        settle()
        return
      }
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(stopAtTrimEnd)
    }
    audio.addEventListener('playing', () => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(stopAtTrimEnd)
    })
    // timeupdate 是兜底：后台标签页会被浏览器节流 rAF，但音频照播，
    // 这时靠 ~250ms 粒度的 timeupdate 收尾，误差虽大也好过不裁。
    audio.addEventListener('timeupdate', () => {
      if (audio.currentTime >= trim.end) {
        audio.pause()
        settle()
      }
    })
  }
  audio.play().catch(() => {
    // 被主动 pause 时 play() 也会 reject（AbortError），那不是失败。
    if (activeAudio === audio) settle('blocked')
  })
  return true
}

/** 仅供测试：清空缓存与播放状态。 */
export function resetSpeechPlayerForTest(): void {
  stopSpeech()
  urlCache.clear()
  clearAudioBytesCache()
}
