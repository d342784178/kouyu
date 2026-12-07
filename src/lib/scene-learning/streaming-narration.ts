/**
 * 流式语音朗读编排层。
 *
 * 第一性原理：把「LLM 文本流 → 句子 → TTS → 播放」这件事的依赖方向固定下来——
 * 能力层（切句 / 队列 / 缓存）都是纯的，本模块只负责按顺序编排它们。
 *
 * 关键设计：合成任务串行排队（synthChain），保证句子按到达顺序合成、按序入播放队列。
 * 因为句子本就顺序到达、每句合成完立即入队播放，所以三件事天然重叠：
 *   LLM 生成第 N+1 句 ‖ 合成第 N 句 ‖ 播放第 N-1 句
 * 这正是「LLM 流式→TTS 流式→播放流式」的收益来源，且无需乱序缓冲。
 *
 * 页面/来源无关：文本流由调用方 push，合成与播放通过依赖注入。
 */
import { createSentenceSegmenter, type SegmenterOptions } from './sentence-segmenter'
import { createSpeechQueue } from './speech-queue'

export interface NarrationOptions {
  /** 一句文本 → 可播放 URL；返回 null 表示合成失败（跳过该句）。 */
  synthesize: (sentence: string) => Promise<string | null>
  /** 播放一个 URL，播完调用 onDone；返回是否开始播放。 */
  play: (url: string, onDone: () => void) => boolean
  /** 中止当前播放。 */
  clear: () => void
  /** 打字机上屏：参数是累积全文。 */
  onText?: (fullText: string) => void
  /** 切句参数。 */
  segmenter?: SegmenterOptions
}

export interface Narration {
  /** 喂入一段 LLM 文本增量。 */
  push: (chunk: string) => void
  /** 流结束：flush 尾句并等所有句子合成入队完成。 */
  finish: () => Promise<void>
  /** 中止：后续句子不再合成/播放，清空队列。 */
  abort: () => void
  isAborted: () => boolean
}

export function createNarration(options: NarrationOptions): Narration {
  let fullText = ''
  let aborted = false
  let synthChain: Promise<void> = Promise.resolve()

  const queue = createSpeechQueue({
    play: (url, onDone) => options.play(url, onDone),
    clearCurrent: () => options.clear(),
  })

  const onSentence = (sentence: string): void => {
    if (aborted) return
    // 串行合成：每句按到达顺序排队，合成完立即入播放队列。
    synthChain = synthChain.then(async () => {
      if (aborted) return
      try {
        const url = await options.synthesize(sentence)
        if (aborted) return
        if (url) queue.enqueue(url)
      } catch (err) {
        console.warn('[narration] 句子合成失败，跳过:', sentence, err)
      }
    })
  }

  const segmenter = createSentenceSegmenter(onSentence, options.segmenter)

  return {
    push: (chunk: string) => {
      if (aborted || !chunk) return
      fullText += chunk
      options.onText?.(fullText)
      segmenter.push(chunk)
    },
    finish: async () => {
      segmenter.flush()
      await synthChain
    },
    abort: () => {
      aborted = true
      queue.clear()
    },
    isAborted: () => aborted,
  }
}
