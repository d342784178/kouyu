/**
 * 语音播放队列。
 *
 * 第一性原理：句子逐个产生，但播放必须严格按序、不可重叠。把「入队 / 自动接续 /
 * 清空」封装为单一真源，与 speech-player 的「怎么播」正交：speech-player 负责播单个
 * URL，本模块负责调度多个 URL 的顺序。
 *
 * 纯逻辑 + 依赖注入（play/clearCurrent），无 DOM 直接依赖，便于独立单测。
 */

export interface QueuePlayerOptions {
  /** 播放一个 URL，播完调用 onDone；返回是否在播放。 */
  play: (url: string, onDone: () => void) => boolean
  /** 停止当前播放（清空队列时调用）。 */
  clearCurrent: () => void
  /**
   * 队列自然播完（待播为空且最后一段已结束）时调用一次。
   *
   * 与逐段回调的分工：逐段只知道「这一段完了」，说不出「整条消息播完了」。
   * 上层要维持「这条消息正在播」这一个状态跨越所有分段，就必须有这个整体终点。
   */
  onDrained?: () => void
}

export interface SpeechQueue {
  /** 追加一个待播 URL；队列空闲时立即播放。 */
  enqueue: (url: string) => void
  /** 清空队列并停止当前播放。 */
  clear: () => void
  /** 当前队列长度（不含正在播放的那条）。 */
  size: () => number
  /** 是否正在播放。 */
  isPlaying: () => boolean
}

export function createSpeechQueue(options: QueuePlayerOptions): SpeechQueue {
  const { play, clearCurrent, onDrained } = options
  let pending: string[] = []
  let playing = false
  /** 代数：clear 后旧 onDone 回调失效，防止竞态提前推进。 */
  let generation = 0

  const drain = (): void => {
    if (playing) return
    const next = pending.shift()
    if (!next) {
      // 待播为空且没有在播的那条：整条队列真正结束。
      onDrained?.()
      return
    }
    const gen = generation
    playing = true
    const started = play(next, () => {
      if (gen !== generation) return
      playing = false
      drain()
    })
    if (!started) {
      playing = false
      drain()
    }
  }

  return {
    enqueue: (url: string) => {
      if (!url) return
      pending.push(url)
      drain()
    },
    clear: () => {
      generation++
      pending = []
      playing = false
      clearCurrent()
    },
    size: () => pending.length,
    isPlaying: () => playing,
  }
}
