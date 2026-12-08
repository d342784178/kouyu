/**
 * TtsSink 适配器（P4）：增量文本 → 句子 → 合成 → 队列 → 播放。
 *
 * 第一性原理：TTS 链路只有三个不稳定输入——文本到达节奏、合成耗时、播放时长。
 * 三者必须解耦：文本按句切分后串行合成（保证顺序），合成完立即入播放队列
 * （播放队列是唯一调度真源）。本文件不做业务判断、不改服务端协议。
 *
 * 与 createNarration 的关系：复用它的「串行合成链」思想，但首句需要在
 * 逗号/顿号处提前截断（D5-A 体验优化），而 createNarration 的切句器由内部
 * 持有、无法注入外部边界。因此这里直接组合 `speech-queue`（队列唯一真源）
 * + `speech-player`（单条播放/互斥/合成缓存）+ `tts-client`（底层合成请求），
 * 不复制队列逻辑。
 */
import { ensureSpeechUrl, playAudioUrl, stopSpeech } from '../../speech-player'
import { createSpeechQueue } from '../../speech-queue'
import { takeSentences } from '../../sentence-segmenter'
import type { DifficultyLevel } from '@/lib/conversation/difficulty-classifier'
import type { TtsEndReason, TtsHandle, TtsProfile, TtsSink, Unsub } from '../ports'

/** 首句提前截断的字数上限（D5-A）。 */
export const FIRST_SENTENCE_MAX_CHARS = 12

/** 允许首句提前断开的标点：逗号、顿号、分号。句号类本来就是句末。 */
const CLAUSE_BREAKS = new Set(['，', ',', '、', '；', ';'])

/**
 * 首句在「第一个逗号/顿号」处截断，并保证截断结果不超过 maxChars 字。
 * 找不到逗号且整句超长时按 maxChars 硬切（优先在空格处退让，避免切碎英文单词）。
 * 整句本来就够短则返回 null（无需截断）。
 */
export function splitFirstClause(
  text: string,
  maxChars = FIRST_SENTENCE_MAX_CHARS,
): { head: string; rest: string } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const chars = Array.from(trimmed)
  if (chars.length <= maxChars) return null

  const limit = Math.min(maxChars, chars.length)
  for (let i = 0; i < limit; i++) {
    if (CLAUSE_BREAKS.has(chars[i])) {
      if (i === 0 || i >= chars.length - 1) break
      return { head: chars.slice(0, i + 1).join(''), rest: chars.slice(i + 1).join('') }
    }
  }

  // 没有可用的逗号：硬切，但英文尽量退到最近的空格，避免半个单词。
  let cut = maxChars
  const space = chars.slice(0, maxChars).lastIndexOf(' ')
  if (space > Math.floor(maxChars / 2)) cut = space
  return { head: chars.slice(0, cut).join('').trim(), rest: chars.slice(cut).join('').trim() }
}

export interface TtsSinkDeps {
  synthesize(
    text: string,
    profile: TtsProfile,
    difficultyLevel?: DifficultyLevel,
  ): Promise<string | null>
  play(url: string, onDone: () => void, key: string, rate: number): boolean
  /** 立即停止当前音频（不清队列；队列由本适配器的 queue.clear 负责）。 */
  clear(): void
}

export const defaultTtsSinkDeps: TtsSinkDeps = {
  synthesize: (text, profile, difficultyLevel) =>
    ensureSpeechUrl(text, {
      voice: profile.voice,
      ...(difficultyLevel ? { difficultyLevel } : {}),
    }),
  play: (url, onDone, key, rate) => playAudioUrl(url, { key, rate, onDone }),
  clear: () => stopSpeech(),
}

export interface SpeechTtsSinkOptions {
  difficultyLevel?: DifficultyLevel
  deps?: Partial<TtsSinkDeps>
}

export class SpeechTtsSink implements TtsSink {
  private readonly difficultyLevel: DifficultyLevel | undefined
  private readonly deps: TtsSinkDeps
  private seq = 0

  constructor(options: SpeechTtsSinkOptions = {}) {
    this.difficultyLevel = options.difficultyLevel
    this.deps = { ...defaultTtsSinkDeps, ...options.deps }
  }

  open(profile: TtsProfile): TtsHandle {
    this.seq += 1
    return new SpeechTtsHandle('tts-' + this.seq, profile, this.difficultyLevel, this.deps)
  }
}

class SpeechTtsHandle implements TtsHandle {
  private readonly id: string
  private readonly profile: TtsProfile
  private readonly difficultyLevel: DifficultyLevel | undefined
  private readonly deps: TtsSinkDeps
  private readonly queue: ReturnType<typeof createSpeechQueue>

  private buffer = ''
  private firstEmitted = false
  private inputClosed = false
  private aborted = false
  private settled = false

  private synthChain: Promise<void> = Promise.resolve()
  /** 已进入合成链、尚未落队列的句子数。 */
  private synthesizing = 0
  /** 已入队、尚未播放完成的句子数。 */
  private outstanding = 0
  private playSeq = 0
  private started = false

  private readonly startListeners = new Set<() => void>()
  private readonly endListeners = new Set<(r: TtsEndReason, err?: Error) => void>()

  constructor(
    id: string,
    profile: TtsProfile,
    difficultyLevel: DifficultyLevel | undefined,
    deps: TtsSinkDeps,
  ) {
    this.id = id
    this.profile = profile
    this.difficultyLevel = difficultyLevel
    this.deps = deps
    this.queue = createSpeechQueue({
      play: (url, onDone) => this.playUnit(url, onDone),
      clearCurrent: () => this.deps.clear(),
    })
  }

  push(delta: string): void {
    if (this.settled || this.aborted || this.inputClosed || !delta) return
    this.buffer += delta
    this.collect()
  }

  end(): void {
    if (this.settled || this.aborted || this.inputClosed) return
    this.inputClosed = true
    const tail = this.buffer.trim()
    this.buffer = ''
    if (tail) {
      if (!this.firstEmitted) {
        const split = splitFirstClause(tail)
        if (split) {
          this.emitUnit(split.head)
          if (split.rest) this.emitUnit(split.rest)
        } else {
          this.emitUnit(tail)
        }
        this.firstEmitted = true
      } else {
        this.emitUnit(tail)
      }
    }
    this.maybeFinish()
  }

  abort(): void {
    if (this.settled) return
    this.aborted = true
    this.buffer = ''
    // 队列唯一真源负责「清空未开播 + 停当前播放」；不能只停当前那条。
    this.queue.clear()
    this.settle('aborted')
  }

  onStart(cb: () => void): Unsub {
    this.startListeners.add(cb)
    return onceUnsub(this.startListeners, cb)
  }

  onEnd(cb: (r: TtsEndReason, err?: Error) => void): Unsub {
    this.endListeners.add(cb)
    return onceUnsub(this.endListeners, cb)
  }

  // ───────────────────────── 切句 ─────────────────────────

  private collect(): void {
    for (;;) {
      const { sentences, rest } = takeSentences(this.buffer)
      this.buffer = rest
      if (sentences.length === 0) return

      if (!this.firstEmitted) {
        const first = sentences.shift() as string
        const split = splitFirstClause(first)
        if (split) {
          this.emitUnit(split.head)
          this.firstEmitted = true
          // 剩余句子接在被截断的尾巴之后，再统一回缓冲继续切。
          this.buffer = split.rest + (sentences.length ? sentences.join(' ') : '') + this.buffer
          continue
        }
        this.emitUnit(first)
        this.firstEmitted = true
      }

      for (const sentence of sentences) this.emitUnit(sentence)
    }
  }

  private emitUnit(text: string): void {
    const trimmed = text.trim()
    if (!trimmed || this.aborted || this.settled) return

    this.synthesizing += 1
    this.synthChain = this.synthChain.then(async () => {
      try {
        if (this.aborted || this.settled) return
        const url = await this.deps.synthesize(trimmed, this.profile, this.difficultyLevel)
        if (this.aborted || this.settled) return
        if (!url) {
          this.fail(new Error('TTS 合成失败：' + trimmed.slice(0, 24)))
          return
        }
        this.outstanding += 1
        this.queue.enqueue(url)
      } catch (error) {
        this.fail(toError(error, 'TTS 合成异常'))
      } finally {
        this.synthesizing -= 1
        this.maybeFinish()
      }
    })
  }

  // ───────────────────────── 播放 ─────────────────────────

  private playUnit(url: string, onDone: () => void): boolean {
    if (this.aborted || this.settled) return false
    this.playSeq += 1
    // key 必须唯一：speech-player 对「同 key 且正在播」执行 toggle 暂停，
    // 重复台词（同一 URL）若不换 key 会被当成暂停而不是第二次播放。
    const key = this.id + '-p' + this.playSeq
    const started = this.deps.play(url, () => {
      this.outstanding = Math.max(0, this.outstanding - 1)
      onDone()
      this.maybeFinish()
    }, key, this.profile.rate ?? 1)

    if (!started) {
      this.fail(new Error('TTS 播放启动失败'))
      return false
    }
    if (!this.started) {
      this.started = true
      for (const cb of Array.from(this.startListeners)) {
        try { cb() } catch { /* 订阅者异常不影响播放 */ }
      }
    }
    return true
  }

  private maybeFinish(): void {
    if (this.settled || this.aborted || !this.inputClosed) return
    if (this.synthesizing > 0 || this.outstanding > 0) return
    if (this.queue.isPlaying() || this.queue.size() > 0) return
    this.settle('ended')
  }

  private fail(error: Error): void {
    if (this.settled || this.aborted) return
    // 合成/播放异常：停止后续内容，按 failed 收口。
    this.queue.clear()
    this.settle('failed', error)
  }

  private settle(reason: TtsEndReason, err?: Error): void {
    if (this.settled) return
    this.settled = true
    for (const cb of Array.from(this.endListeners)) {
      try { cb(reason, err) } catch { /* 订阅者异常不影响收口 */ }
    }
    this.startListeners.clear()
    this.endListeners.clear()
  }
}

function onceUnsub<T>(set: Set<T>, cb: T): Unsub {
  let active = true
  return () => {
    if (!active) return
    active = false
    set.delete(cb)
  }
}

function toError(value: unknown, fallback: string): Error {
  return value instanceof Error ? value : new Error(typeof value === 'string' ? value : fallback)
}
