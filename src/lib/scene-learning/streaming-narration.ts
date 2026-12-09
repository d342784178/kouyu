/**
 * 流式语音朗读编排层。
 *
 * 第一性原理：把「LLM 文本流 → 句子 → TTS → 播放」的依赖方向固定下来——
 * 能力层（切句 / 队列 / 缓存）都是纯的，本模块只负责按顺序编排它们。
 *
 * 为什么合成必须并发（而不是串行排队）：
 * 实测单句合成耗时与这句的播放时长是同一量级（短句 0.9–3.3s 合成 / 1.9s 播放，
 * 中句 1.1–3.7s / 2.7s，长句 2.0–7.7s / 5.4s）。串行合成时第 N 句只能在第 N-1 句
 * 合成完成之后才开始，于是留给「第 N-1 句播完」的余量只剩
 * (播放时长 − 合成耗时)；Azure 首包抖动一旦吃掉这点余量，就出现
 * 「第一句播完，第二句还没出来」的断流——这正是用户听到的现象。
 *
 * 并发之后所有句子在文本到达时同时开始合成，第 1 句开播时后面几句通常已就绪，
 * 断流被消除。但并发会带来乱序完成，而播放必须严格按句序，于是本模块用
 * reorder buffer 把两者解耦：
 *
 * （曾尝试把首句在逗号处再切一段以提前开口，实测无收益：合成耗时由连接握手
 * 决定，与字数基本无关，切了只是多一次请求并把语调切断。已移除。）
 *   合成：并发（上限 maxConcurrent）
 *   入队：按句号顺序，前一句没合成完，后一句即使好了也等着
 *
 * 页面/来源无关：文本流由调用方 push，合成与播放通过依赖注入。
 */
import { createSentenceSegmenter, type SegmenterOptions } from './sentence-segmenter'
import { createSpeechQueue } from './speech-queue'

/**
 * 默认并行合成上限。
 * 取 3 的理由：一次 AI 回复通常 1–3 句；再高只会让服务端连接池排队，
 * 反而把「第 1 句」挤到后面（首句延迟变差）。
 */
const DEFAULT_MAX_CONCURRENT = 3

export interface NarrationOptions {
  /**
   * 一句文本 → 可播放 URL；返回 null 表示合成失败（跳过该句）。
   *
   * seq 是这句话在本段回复中的序号（从 0 起，与播放顺序一致），必须传给合成方：
   * 合成是并发的（maxConcurrent=3），完成顺序 ≠ 句子顺序。
   * 任何「按完成顺序记录」的收集都会把第 2 句排到第 1 句前面。
   */
  synthesize: (sentence: string, seq: number) => Promise<string | null>
  /** 播放一个 URL，播完调用 onDone；返回是否开始播放。 */
  play: (url: string, onDone: () => void) => boolean
  /** 中止当前播放。 */
  clear: () => void
  /** 整段回复的句子全部播完时调用一次（用于把「正在播」状态收尾）。 */
  onDrained?: () => void
  /** 打字机上屏：参数是累积全文。 */
  onText?: (fullText: string) => void
  /** 切句参数。 */
  segmenter?: SegmenterOptions
  /** 并行合成上限；1 等价于旧的串行行为。 */
  maxConcurrent?: number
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
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
  let fullText = ''
  let aborted = false

  /** 句子序号：入队顺序的唯一真源。 */
  let seq = 0
  /** 下一个应当入队的序号。 */
  let nextToEnqueue = 0
  /** 已完成合成、等待按序入队的结果（null = 该句合成失败，入队时跳过）。 */
  const ready = new Map<number, string | null>()
  /** 等待合成的句子（保持到达顺序，先到先合成，保证首句最早开始）。 */
  const waiting: Array<{ id: number; sentence: string }> = []
  let inflight = 0
  let settledWaiter: (() => void) | null = null

  const queue = createSpeechQueue({
    play: (url, onDone) => options.play(url, onDone),
    clearCurrent: () => options.clear(),
    // 句子全播完＝这段回复的朗读结束，上层据此收起「正在播」状态。
    onDrained: () => options.onDrained?.(),
  })

  /** 按序把已就绪的句子送进播放队列；缺口处停下等前一句。 */
  const flushInOrder = (): void => {
    while (ready.has(nextToEnqueue)) {
      const url = ready.get(nextToEnqueue) ?? null
      ready.delete(nextToEnqueue)
      nextToEnqueue += 1
      if (url && !aborted) queue.enqueue(url)
    }
  }

  const checkSettled = (): void => {
    if (inflight === 0 && waiting.length === 0) {
      const waiter = settledWaiter
      settledWaiter = null
      waiter?.()
    }
  }

  const pump = (): void => {
    while (!aborted && inflight < maxConcurrent && waiting.length > 0) {
      const task = waiting.shift() as { id: number; sentence: string }
      inflight += 1
      // 延后到微任务再真正发起请求：push 之后同一同步块内 abort() 能拦住它。
      void Promise.resolve().then(async () => {
        let url: string | null = null
        if (!aborted) {
          try {
            url = await options.synthesize(task.sentence, task.id)
          } catch (err) {
            console.warn('[narration] 句子合成失败，跳过:', task.sentence, err)
            url = null
          }
        }
        if (!aborted) {
          ready.set(task.id, url)
          flushInOrder()
        }
        inflight -= 1
        pump()
        checkSettled()
      })
    }
  }

  const submit = (sentence: string): void => {
    if (aborted) return
    waiting.push({ id: seq, sentence })
    seq += 1
    pump()
  }

  const segmenter = createSentenceSegmenter(submit, options.segmenter)

  return {
    push: (chunk: string) => {
      if (aborted || !chunk) return
      fullText += chunk
      options.onText?.(fullText)
      segmenter.push(chunk)
    },
    finish: async () => {
      segmenter.flush()
      if (aborted) return
      if (inflight === 0 && waiting.length === 0) return
      await new Promise<void>((resolve) => { settledWaiter = resolve })
    },
    abort: () => {
      aborted = true
      waiting.length = 0
      ready.clear()
      queue.clear()
      // 释放 finish 的等待者：abort 后不该再有句子入队。
      checkSettled()
    },
    isAborted: () => aborted,
  }
}
