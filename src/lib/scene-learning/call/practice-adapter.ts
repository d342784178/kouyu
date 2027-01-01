/**
 * PracticeCallAdapter —— 场景层（P4）：把通话编排接到一次具体练习上。
 *
 * 第一性原理：页面不该知道 ASR/TTS/LLM 的端口，也不该自己拼状态机。
 * 本适配器只做「组合 + 翻译」：把注入的音频/识别/朗读/回合依赖装成
 * CallSession，把 CallSession 的仲裁事件翻译成页面可合并的消息事件。
 *
 * 边界：不碰页面 state、不 import React；事件里带 messages/pcm，由页面决定怎么渲染。
 * 也不做 any 决策——状态机、epoch、asrGen 全部在 CallSession 内。
 */
'use client'

import {
  CallSession,
  type CallEvent,
  type CallPreRoll,
  type CallState,
  type ErrorScope,
} from './call-session'
import { TransportAsrSession } from './adapters/asr-session'
import { SpeechTtsSink } from './adapters/tts-sink'
import { HttpTurnRunner } from './adapters/turn-runner'
import { WebAudioSource } from './audio-source'
import { createVad } from './vad'
import { PcmPreRoll } from './pre-roll'
import { playAudioUrl } from '../speech-player'
import {
  systemClock,
  type AsrSession,
  type AudioSource,
  type Clock,
  type Telemetry,
  type TtsSink,
  type TurnRunner,
  type Unsub,
  type Vad,
} from './ports'
import {
  PracticeTurn,
  type PracticeMessage,
  type PracticeTurnReport,
} from './practice-turn'
import type { DifficultyLevel } from '@/lib/conversation/difficulty-classifier'
import type { ConversationStore } from '../conversation/conversation-store'
import { TARGET_SPEECH } from '@/i18n/target-speech'

export type PracticeCallEvent =
  | { type: 'state'; state: CallState; reason: string }
  | { type: 'partial'; text: string }
  | { type: 'user'; text: string; pcm: Int16Array; message: PracticeMessage }
  | { type: 'assistant-delta'; text: string }
  | { type: 'assistant'; text: string; message: PracticeMessage }
  /**
   * 某条用户消息已更新（发音评估落地 / 文本分析落地）。
   * 两条链路时机不同但语义相同：都是"这一条的最新完整版本"。
   */
  | { type: 'assessment'; message: PracticeMessage }
  | { type: 'opening'; message: PracticeMessage }
  | { type: 'barge-in' }
  | { type: 'limit'; reason: 'rounds' | 'server'; round: number; maxRounds: number }
  | { type: 'error'; error: Error; scope: ErrorScope }
  | { type: 'ended'; reason: string; report: PracticeTurnReport }

export interface PracticeCallDeps {
  audioSource?: AudioSource
  vad?: Vad
  preRoll?: CallPreRoll
  asr?: AsrSession
  tts?: TtsSink
  turn?: TurnRunner
  clock?: Clock
  telemetry?: Telemetry
}

export interface PracticeCallStartOptions {
  voice: string
  difficulty: DifficultyLevel
  /** 用户所选角色（role_0 / role_1），用于拼继续对话请求。 */
  role: string
  language?: string
  /** 页面 initiate 已生成的开场白文本。 */
  openingText?: string
  /** 页面 initiate 已生成的 mp3；有则直接播放，不重复请求 TTS。 */
  openingAudioUrl?: string
  sceneId?: string
  scene?: string
  aiRole?: string
  userRole?: string
  dialogueGoal?: string
  testId?: string
  sceneContext?: string
  maxRounds?: number
  /**
   * 会话唯一真源。传入后通话直接继承文字练习的历史与轮次，
   * 开场白是否重播也改由「store 里是否已有 assistant 消息」判定。
   */
  conversation?: ConversationStore
  onEvent?: (event: PracticeCallEvent) => void
}

const DEFAULT_MAX_ROUNDS = 7
const DEFAULT_LANGUAGE = TARGET_SPEECH.language

const noopTelemetry: Telemetry = { event: () => {} }

export class PracticeCallAdapter {
  private readonly deps: PracticeCallDeps
  private readonly listeners = new Set<(event: PracticeCallEvent) => void>()

  private session: CallSession | null = null
  private practice: PracticeTurn | null = null
  /**
   * 采集端口引用：采样率是「音频流真正开始后」才成立的事实（ports.ts 契约：
   * sampleRate 在 start() 之后读取才可靠），因此这里只持引用，在用到时读实时值。
   * 早期版本在构造阶段读一次快照，拿到的还是初始值 0；0 传给 Azure
   * getWaveFormatPCM 会让 SDK 内部无界扩张，直接耗尽进程堆。
   */
  private audioSource: AudioSource | null = null
  private startOptions: PracticeCallStartOptions | null = null
  private unsubSession: Unsub | null = null
  private endedEmitted = false
  /** 已向上层发出 limit：等当前 AI 回复播完后收束通话。 */
  private limitEmitted = false

  constructor(deps: PracticeCallDeps = {}) {
    this.deps = deps
  }

  onEvent(cb: (event: PracticeCallEvent) => void): Unsub {
    this.listeners.add(cb)
    let active = true
    return () => {
      if (!active) return
      active = false
      this.listeners.delete(cb)
    }
  }

  getState(): CallState {
    return this.session?.getState() ?? 'idle'
  }

  async start(options: PracticeCallStartOptions): Promise<void> {
    if (this.session) return
    this.startOptions = options
    this.endedEmitted = false
    this.limitEmitted = false
    if (options.onEvent) this.onEvent(options.onEvent)

    this.practice = new PracticeTurn({
      maxRounds: options.maxRounds ?? DEFAULT_MAX_ROUNDS,
      // 身份上下文必须从这里下传：通话链路自己不做文本分析，
      // 但挂断后页面要按同一份身份补分析（否则通话里说的话按"无角色"点评）。
      context: {
        sceneContext: options.sceneContext,
        userRole: options.userRole,
        aiRole: options.aiRole,
        dialogueGoal: options.dialogueGoal,
        difficultyLevel: options.difficulty,
      },
      store: options.conversation,
      // 分析在 assistant 落地时自动跑（PracticeTurn 内部触发），结果经同一条
      // assessment 事件回到页面：调用方只订阅一种"这句已更新"，不必分辨
      // 这次更新来自发音还是文本。
      onAnalysis: (message) => this.emit({ type: 'assessment', message }),
    })

    const practice = this.practice
    const turn = this.deps.turn ?? new HttpTurnRunner({
      request: () => ({
        sceneId: options.sceneId,
        testId: options.testId,
        scene: options.scene,
        aiRole: options.aiRole,
        userRole: options.userRole,
        dialogueGoal: options.dialogueGoal,
        difficultyLevel: options.difficulty,
        maxRounds: practice.maxRounds,
        // 服务端 round 语义：用户 final 已计入的轮次（D4-A）。
        // 接 store 后依然成立：recordUser 先 incrementRound，再启动回合。
        round: () => practice.getRound(),
      }),
      onDone: (isEnd) => {
        if (isEnd) practice.markServerEnd()
      },
    })
    const tts = this.deps.tts ?? new SpeechTtsSink({ difficultyLevel: options.difficulty })
    const asr = this.deps.asr ?? new TransportAsrSession({
      language: options.language ?? languageFromVoice(options.voice),
    })
    const vad = this.deps.vad ?? createVad()
    const preRoll = this.deps.preRoll ?? new PcmPreRoll(16000, 1500)
    const audioSource = this.deps.audioSource ?? new WebAudioSource()
    this.audioSource = audioSource
    const clock = this.deps.clock ?? systemClock
    const telemetry = this.deps.telemetry ?? noopTelemetry

    const session = new CallSession({
      asr,
      tts,
      turn,
      vad,
      preRoll,
      clock,
      telemetry,
      audioSource,
      language: options.language ?? languageFromVoice(options.voice),
      voice: options.voice,
      // 轮次闭环的上游闸门：PracticeTurn 一旦判定结束，CallSession 直接拒绝
      // 新 final（不 emit user / 不启动 turn），用户发言数不会超过 maxRounds。
      canStartTurn: () => !practice.isEnded(),
      // 历史以 PracticeTurn（即 ConversationStore）为唯一真源，每回合实时读取。
      // 不用 initialHistory 快照：暂停期间切回打字产生的轮次只进 store，
      // 快照会漏掉它们，resume 后首个回合就引用不全前文（E2E 4.6）。
      historyProvider: () => practice.getHistory(),
    })
    this.session = session
    this.unsubSession = session.onEvent((event) => this.handleSessionEvent(event))

    await session.start()

    if (options.openingText) {
      // 开场白只在「本次会话还没有 assistant 消息」时播：
      //  - 首次进入：store 里只有页面 initiate 生成的那一条，仍要播一次；
      //  - 从文字练习切进来 / 二次进入：store 已有 assistant 消息，不能重播，
      //    否则会出现开场白重复字幕 + 重复音频（E2E 4.1/4.2）。
      const alreadyOpened = practice
        .getMessages()
        .some((m) => m.role === 'assistant' && m.content.trim().length > 0)
      if (!alreadyOpened) {
        // D4-A：开场白也是「已生成的 assistant 文本」，进入报告素材。
        const message = practice.recordAssistant(options.openingText, options.openingAudioUrl)
        this.emit({ type: 'opening', message })
        // 已有 mp3 时直接播，不重复走 TTS；没有就交给页面展示文本（不擅自合成）。
        if (options.openingAudioUrl) {
          playAudioUrl(options.openingAudioUrl, { key: 'opening-' + message.id, rate: 1 })
        }
      }
    }
  }

  async hangup(reason = 'user-hangup'): Promise<void> {
    if (!this.session) return
    await this.session.stop(reason)
  }

  /**
   * 切回打字：释放麦克风与 ASR，但保留会话（可 resume）。
   * 与 hangup 的区别只在「会话是否还活着」，调用方按 UX 选择。
   */
  async suspend(reason = 'user-suspend'): Promise<void> {
    if (!this.session) return
    await this.session.suspend(reason)
  }

  /** 从打字切回语音：重开采集与识别，历史与轮次原样保留。 */
  async resume(): Promise<void> {
    if (!this.session) return
    await this.session.resume()
  }

  private handleSessionEvent(event: CallEvent): void {
    const practice = this.practice
    if (!practice) return

    switch (event.type) {
      case 'state': {
        this.emit({ type: 'state', state: event.state, reason: event.reason })
        // 轮次闭环：limit 已发出后，等到「当前 AI 回复播完」回到 listening 再收束，
        // 不在 speaking 中途切断最后一轮。stop() 会收敛到 ended 并回传报告。
        if (event.state === 'listening' && this.limitEmitted && !this.endedEmitted) {
          void this.hangup('round-limit')
        }
        return
      }

      case 'partial':
        this.emit({ type: 'partial', text: event.text })
        return

      case 'user': {
        // 防御性双保险：CallSession.canStartTurn 已拒绝超限 final；
        // 这里再挡一次，确保事件被重放/外部注入时也不会污染报告。
        if (practice.isEnded()) return
        // 先 recordUser，再由 CallSession 内部启动 TurnRunner（同一次 final 的
        // 事件同步顺序保证：user 事件先于 startTurn 发出）。
        // 写入侧硬约束（store 超限）以异常表达拒收；CallSession.emit 会吞掉
        // 订阅者异常，这里必须显式转成 error 事件，否则用户发言会被静默丢弃。
        let recorded: ReturnType<PracticeTurn['recordUser']>
        try {
          recorded = practice.recordUser({
            text: event.text,
            pcm: event.pcm,
            sampleRate: this.resolveSampleRate(),
          })
        } catch (error) {
          this.emit({ type: 'error', error: error instanceof Error ? error : new Error(String(error)), scope: 'asr' })
          return
        }
        this.emit({ type: 'user', text: event.text, pcm: event.pcm, message: recorded.message })
        void recorded.settled.then((message) => {
          this.emit({ type: 'assessment', message })
        })
        return
      }

      case 'assistant-delta':
        this.emit({ type: 'assistant-delta', text: event.text })
        return

      case 'assistant': {
        const message = practice.recordAssistant(event.text)
        this.emit({ type: 'assistant', text: event.text, message })
        const reason = practice.getEndReason()
        if (reason) {
          this.limitEmitted = true
          this.emit({
            type: 'limit',
            reason,
            round: practice.getRound(),
            maxRounds: practice.maxRounds,
          })
          // 极少数路径（TTS 已先结束 / 回合无音频）在 assistant 时已回到 listening，
          // 此时立即收束，避免停在 listening 等待用户再说话。
          if (this.session?.getState() === 'listening' && !this.endedEmitted) {
            void this.hangup('round-limit')
          }
        }
        return
      }

      case 'barge-in':
        this.emit({ type: 'barge-in' })
        return

      case 'error':
        this.emit({ type: 'error', error: event.error, scope: event.scope })
        return

      case 'ended': {
        if (this.endedEmitted) return
        this.endedEmitted = true
        this.emit({
          type: 'ended',
          reason: event.reason,
          report: practice.buildReport(),
        })
        this.unsubSession?.()
        this.unsubSession = null
        return
      }

      default:
        return
    }
  }

  /**
   * 发音评估采样率：读采集端口的实时值，而不是构造期快照。
   *
   * 采样率在 AudioContext 真正建立后才有意义（浏览器可能忽略 16k 请求，
   * 实际是 44.1k/48k）。读不到（未 start / 已 stop / 端口未实现）时退回 16000，
   * 绝不能把 0 传下去——0 会让 Azure getWaveFormatPCM 内部无界扩张，撑爆进程堆。
   */
  private resolveSampleRate(): number {
    const rate = this.audioSource?.sampleRate
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 16000
  }

  private emit(event: PracticeCallEvent): void {
    for (const cb of Array.from(this.listeners)) {
      try { cb(event) } catch { /* 订阅者异常不影响通话 */ }
    }
  }
}

/** voice → BCP-47 语言标签，例如 en-US-AriaNeural → en-US。 */
export function languageFromVoice(voice: string): string {
  const match = /^([a-z]{2,3}-[A-Z]{2})/.exec(voice)
  return match ? match[1] : DEFAULT_LANGUAGE
}

/** 便捷工厂：页面只需要 `const call = createPracticeCall()`。 */
export function createPracticeCall(deps: PracticeCallDeps = {}): PracticeCallAdapter {
  return new PracticeCallAdapter(deps)
}
