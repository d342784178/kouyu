'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ensureSpeechUrl,
  isPlayingOwner,
  playAudioUrl,
  prefetchSpeechUrl,
  prefetchSpeechUrlAsync,
  stopSpeech,
} from './speech-player'
import { createNarration, type Narration } from './streaming-narration'
import { createSpeechQueue } from './speech-queue'
import { warmUpSpeech, type SpeechProfile } from './tts-client'
import { assessPronunciationFromAudio, type PronunciationAudioInput } from './utterance-analysis-client'
import type { UtteranceAnalysis } from '@/types'

type PronunciationResult = Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'>

/**
 * 重听首段时，为拿到裁切参数最多等多久（毫秒）。
 *
 * 本地/边缘缓存命中通常在个位数毫秒；超过这个值说明要真下载，
 * 那就先出声——用户的耐心比那句尾静音值钱。
 */
const FIRST_SEGMENT_WAIT_MS = 250

/**
 * 语音练习能力层：自动朗读 + 发音评估。
 *
 * 自主练习与 AI 对话共用同一个 hook，行为完全一致；
 * AI 对话多出来的覆盖判定/证据核实属于编排层，不进这里。
 *
 * 朗读有两种形态，统一通过本 hook 管理，页面无需自己碰 Audio：
 *  - playUrl / speak：单条音频（服务端已生成 or 文本即时合成）
 *  - startStreaming：句子级流水线（切句→逐句合成→按序播放），供 LLM 流式回复用
 *
 * profile（音色+难度语速）由调用页面传入：难度是这次练习的属性，不是文本的属性，
 * 所以必须从页面一路传到合成请求与缓存键，不能各层各自默认。
 */
export function useVoicePractice(profile: SpeechProfile = {}) {
  const { voice, difficultyLevel } = profile
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const narrationRef = useRef<Narration | null>(null)
  /** 播放代际：用于作废「首段预取等待中」被新点击/停止顶替的那一轮。 */
  const playTokenRef = useRef(0)
  /**
   * 语音代际：stop() 之后所有晚到的合成结果都不再播放、不再写回。
   * 撤销时消息 id 已经不存在，但仍可能有 ensureSpeechUrl 在途；
   * 只靠 id 守卫无法阻止「合成完就开播」。
   */
  const speechEpochRef = useRef(0)

  /**
   * 挂载即预热服务端 TTS 连接池。
   *
   * 第一性原理：Azure 合成的耗时几乎全在握手（首包 1.3–7.7s，复用连接 0.27–0.47s）。
   * 页面刚打开、用户还没开口时是纯空档，用它把连接建好，
   * 第一条 AI 回复就能直接开口，而不是把握手算进首句延迟。
   */
  useEffect(() => {
    void warmUpSpeech(voice)
  }, [voice])

  /** 播放服务端已生成音频的 AI 回复。 */
  const playUrl = useCallback((audioUrl: string, id: string, rate = 1) => {
    playAudioUrl(audioUrl, { key: id, owner: id, rate, onStateChange: setPlayingId })
  }, [])

  /** 文本 → TTS 合成 → 自动播放（未预生成音频的链路用）。 */
  const speak = useCallback(async (text: string, id: string, rate = 1) => {
    const key = text.trim()
    if (!key) return
    const epoch = speechEpochRef.current
    setLoadingId(id)
    try {
      const url = await ensureSpeechUrl(key, { voice, difficultyLevel })
      if (!url) return
      if (epoch !== speechEpochRef.current) return
      playAudioUrl(url, { key: id, owner: id, rate, onStateChange: setPlayingId })
    } catch (err) {
      console.warn('[useVoicePractice] 朗读失败:', err)
    } finally {
      setLoadingId((cur) => (cur === id ? null : cur))
    }
  }, [voice, difficultyLevel])

  /**
   * 启动句子级流式朗读流水线。
   * @param onText 打字机回调，参数是累积全文
   * @returns Narration 控制器（push / finish / abort），交给 runStreamingNarration 驱动
   */
  const startStreaming = useCallback((
    onText: (fullText: string) => void,
    options: {
      /**
       * 本段回复的「分段录音清单」回调，参数是按播放顺序排列的 audioUrl 数组。
       *
       * 第一性原理：一条回复被切句后就是多段 mp3，这是它的客观形态。
       * 只在消息上留一个 audioUrl 等于丢掉其余段（点重听只能听到第一句）；
       * 而按需重新合成整段又是在重复支付已完成的合成。
       * 所以合成过一次就把这些地址按序交出来，由消息持有——
       * 播放时直接按顺序播现成录音，不再触发任何合成。
       */
      onSegments?: (urls: readonly string[]) => void
      /**
       * 这段朗读归属的消息 id。
       *
       * 流式朗读同样要能在界面上显示「这条在播」：否则朗读期间图标不亮，
       * 用户以为没播出来，再点一次又叠一层播放。不传时界面状态不生效。
       */
      owner?: string
    } = {},
  ): Narration => {
    const { onSegments, owner } = options
    const epoch = speechEpochRef.current
    narrationRef.current?.abort()
    // 播放 key 必须每次播放唯一：speech-player 对「同 key 且正在播」执行 toggle 暂停，
    // 一句重复台词（同一 URL）用 URL 当 key 会被当成暂停，第二遍就不出声。
    let playSeq = 0
    /**
     * 按句序落位的合成结果：下标就是句子序号。
     *
     * 不能用 push —— 合成是并发的（maxConcurrent=3），完成顺序 ≠ 句子顺序，
     * push 会把后合成完的句子排到前面，重听时语序整个乱掉。
     * 落位后过滤空洞，得到「按播放顺序」的清单。
     */
    const segments: Array<string | null> = []
    const narration = createNarration({
      synthesize: async (sentence, seq) => {
        const url = await ensureSpeechUrl(sentence, { voice, difficultyLevel })
        if (epoch !== speechEpochRef.current) return null
        if (url) {
          segments[seq] = url
          onSegments?.(segments.filter((s): s is string => typeof s === 'string'))
        }
        return url
      },
      play: (url, onDone) => {
        playSeq += 1
        return playAudioUrl(url, {
          key: (owner ?? 'stream') + ':' + playSeq,
          owner: owner ?? 'stream',
          onDone,
          onStateChange: setPlayingId,
        })
      },
      clear: () => { stopSpeech(); setPlayingId(null) },
      // 整段回复播完：把「正在播」收掉，图标才会回到 Play。
      onDrained: () => setPlayingId(null),
      onText,
    })
    narrationRef.current = narration
    return narration
  }, [voice, difficultyLevel])

  /**
   * 按序播放一条消息已经合成好的分段录音（重听）。
   *
   * 与 speak 的区别：speak 是按文本现合成，这里完全不碰合成——
   * 分段音频在生产时就已存在，重听只是把它们按原顺序再播一遍。
   * 这也是「一次合成、多次收听」的唯一正确形态。
   */
  const playSequence = useCallback((urls: readonly string[], id: string) => {
    const list = urls.filter(Boolean)
    // 同一条消息再点一次＝要它停下来。
    // 判据必须在这里问：下面为启动队列会先 stopSpeech()，
    // 等进到 playAudioUrl 时身份已被清掉，只能判成「重新播一遍」。
    if (isPlayingOwner(id)) {
      stopSpeech()
      setPlayingId(null)
      return
    }
    if (list.length === 0) return
    narrationRef.current?.abort()
    narrationRef.current = null
    stopSpeech()
    /**
     * 首段也预取一次，但最多等 FIRST_SEGMENT_WAIT_MS。
     *
     * 首段的尾静音（实测 ~0.78s）会原样变成第 1 段到第 2 段之间的空档，
     * 所以它必须和其它段一样拿到裁切参数。预取通常几毫秒就完成，等待几乎无感；
     * 慢网下到点就按原 URL 开播，不能让用户等下载。
     */
    const token = (playTokenRef.current += 1)
    void Promise.race([
      prefetchSpeechUrlAsync(list[0]).then(() => undefined),
      new Promise<void>((resolve) => { setTimeout(resolve, FIRST_SEGMENT_WAIT_MS) }),
    ]).then(() => {
      // 等待期间用户又点了一次（或又触发了一轮播放）：这一轮作废。
      if (token !== playTokenRef.current) return
      let index = 0
      const queue = createSpeechQueue({
        play: (url, onDone) => {
          index += 1
          return playAudioUrl(url, {
            // key 用「消息 id + 段序号」而不是 url：同一句话在一条回复里出现两次时
            // url 相同，会被 speech-player 当成对同一条的 toggle 而暂停掉第二段。
            key: id + ':' + index,
            // owner 恒为消息 id：多段各有各的 key，但整体只归属这一条消息，
            // 界面按它显示播放态，用户再点也是按它判暂停。
            owner: id,
            onDone,
            onStateChange: setPlayingId,
          })
        },
        clearCurrent: () => { stopSpeech(); setPlayingId(null) },
      })
      for (const url of list) queue.enqueue(url)
      // 其余段在首段播放的数秒里取好字节，轮到它们时就能同步开播。
      for (let i = 1; i < list.length; i += 1) prefetchSpeechUrl(list[i])
    })
  }, [])

  const stop = useCallback(() => {
    // 作废尚未开始的那一轮（首段预取还在等），否则它会在停止之后开播。
    playTokenRef.current += 1
    // 作废在途合成：晚到的 URL 不得再开播，loading 也不得残留。
    speechEpochRef.current += 1
    narrationRef.current?.abort()
    narrationRef.current = null
    stopSpeech()
    setPlayingId(null)
    setLoadingId(null)
  }, [])

  /** 发音评估：references 为空时用识别文本自对齐，有值时按跟读目标对齐。 */
  const assess = useCallback(async (
    input: PronunciationAudioInput & { references?: string[] }
  ): Promise<PronunciationResult | null> => {
    return assessPronunciationFromAudio(input)
  }, [])

  return { playUrl, speak, playSequence, startStreaming, stop, assess, playingId, loadingId }
}
