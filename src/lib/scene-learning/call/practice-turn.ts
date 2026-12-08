/**
 * PracticeTurn —— 语音通话的业务回合层（P4）。
 *
 * 第一性原理：一轮对话的业务语义只有四件事——用户说了什么（final 已落定）、
 * 这句的发音评估、assistant 生成了什么、报告要怎么汇总。
 * 这些与「音频走哪条链路」无关：半双工页面和全双工通话必须共用同一份实现，
 * 否则两条路径的轮次计数、评估口径、报告字段会各写一套并逐渐漂移。
 *
 * 本类是纯类：不 import React、不 setState、不碰 DOM / AudioContext。
 * 所有异步能力（分析、评估、时间、id）都可注入，便于单测与复用。
 *
 * D4-A 口径：
 *  - 用户 final 即计一轮（+`rounds`），不等 assistant 回复；
 *  - assistant 记「已生成文本」，不要求已播完；
 *  - 结束 = 轮次达到上限 或 服务端 done.isEnd。
 *
 * 为什么这里不做文本分析：音频是瞬时资源（PCM 拿到就必须送去评估，过后没有），
 * 而文本分析永远可以后补。把它放在采集时刻意味着每说一句都自动扣一次模型费用，
 * 而且那一刻对方还没回应——"对方接没接住"这个最关键的证据根本不存在。
 * 文本分析因此改为点击触发，由页面按消息组装上下文（见 utterance-context）。
 */
import type { PronunciationAssessmentResult, UtteranceAnalysis } from '@/types'
import {
  assessPronunciationFromAudio,
  type PronunciationAudioInput,
} from '../utterance-analysis-client'
import { newMessageId } from '@/lib/chat/message'
import { createConversationStore, type ConversationStore } from '../conversation/conversation-store'
import type { DialogueContext } from '../utterance-context'

/** 与 open-test 的 Message 结构兼容，但不反向依赖页面组件。 */
export interface PracticeMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  audioUrl?: string
  pronunciationAssessment?: PronunciationAssessmentResult
  /** 本轮录音地址（评估落地时挂上；点击分析据此展示"听自己"）。 */
  recordingUrl?: string
  utteranceAnalysis?: UtteranceAnalysis
  isAnalyzing?: boolean
}

export interface PracticeUserInput {
  text: string
  /** 本轮用户音频（16-bit 单声道 PCM）。为空表示打字输入，跳过发音评估。 */
  pcm?: Int16Array
  /** 已封装好的音频；与 pcm 二选一，优先使用。 */
  audioBlob?: Blob
  sampleRate?: number
  playableUrl?: string
}

export interface RecordedUser {
  message: PracticeMessage
  /** 发音评估落地后 resolve（不会 reject）；不阻塞调用方继续跑 LLM。 */
  settled: Promise<PracticeMessage>
}

export type PracticeEndReason = 'rounds' | 'server'

export interface PracticeTurnEntry {
  round: number
  userMessageId: string
  userText: string
  assistantMessageId?: string
  assistantText?: string
  utteranceAnalysis?: UtteranceAnalysis
  pronunciation?: PronunciationAssessmentResult
  recordingUrl?: string
}

export interface PracticeTurnReport {
  rounds: number
  maxRounds: number
  endedBy: PracticeEndReason | 'hangup'
  messages: PracticeMessage[]
  turns: PracticeTurnEntry[]
}

export const DEFAULT_MAX_ROUNDS = 7

export interface PracticeTurnOptions {
  maxRounds?: number
  /**
   * 对话身份上下文（角色、目的、难度、场景）。
   * 通话层自己不做文本分析，但报告与后续点击分析需要它——由适配器透传，
   * 与文字练习共用同一份结构，避免两条路径各拼一次。
   */
  context?: DialogueContext
  /** 场景上下文（context.sceneContext 的兼容入口，优先取 context）。 */
  sceneContext?: string
  /** 开场白等已存在的 assistant 消息，会先进入历史（仅在没有 store 时生效）。 */
  initialMessages?: PracticeMessage[]
  /**
   * 会话唯一真源。给了就以它为准：轮次、历史、消息都读写这里，
   * 文字练习与语音通话因此共享同一份上下文（无缝切换的前提）。
   */
  store?: ConversationStore
  assess?: (
    input: PronunciationAudioInput,
  ) => Promise<Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'> | null>
  now?: () => number
  newId?: () => string
}

type PronunciationPart = Pick<
  UtteranceAnalysis,
  'pronunciation' | 'pronunciationBasis' | 'recordingUrl'
> | null

export class PracticeTurn {
  readonly maxRounds: number
  private readonly context: DialogueContext
  private readonly assess: NonNullable<PracticeTurnOptions['assess']>
  private readonly now: () => number
  private readonly newId: () => string

  private readonly store: ConversationStore
  private serverEnded = false
  /** 正在进行的分析 promise，挂断时用于汇总（不阻塞主流程）。 */
  private readonly pending: Promise<unknown>[] = []

  constructor(options: PracticeTurnOptions = {}) {
    // maxRounds 只有唯一真源：传了 store 就以 store 为准，不保留第二份配置。
    // 否则「闸门用 options.maxRounds、写入用 store.maxRounds」会在两者不等时
    // 出现「闸门放行但写入抛错」的静默丢句。
    this.maxRounds = options.store?.snapshot().maxRounds ?? options.maxRounds ?? DEFAULT_MAX_ROUNDS
    this.context = {
      ...options.context,
      sceneContext: options.context?.sceneContext ?? options.sceneContext,
    }
    this.assess = options.assess ?? assessPronunciationFromAudio
    this.now = options.now ?? (() => Date.now())
    this.newId = options.newId ?? newMessageId
    // 没传 store 时自建一份（兼容老调用方），语义与传入 store 完全一致。
    this.store = options.store ?? createConversationStore({
      messages: (options.initialMessages ?? []) as never,
      maxRounds: this.maxRounds,
    })
  }

  getRound(): number {
    return this.store.snapshot().round
  }

  getMessages(): PracticeMessage[] {
    return this.store.snapshot().messages.map((m) => cloneMessage(m as PracticeMessage))
  }

  /** 送入 TurnRunner 的历史（不含 system，assistant 只记已生成文本）。 */
  getHistory(): Array<{ role: 'user' | 'assistant'; content: string }> {
    return this.store.historyForLLM()
  }

  isEnded(): boolean {
    return this.store.snapshot().round >= this.maxRounds || this.serverEnded
  }

  /** 结束原因；未结束返回 null（轮次与服务端同时成立时以服务端为准，便于诊断）。 */
  getEndReason(): PracticeEndReason | null {
    if (this.serverEnded) return 'server'
    if (this.store.snapshot().round >= this.maxRounds) return 'rounds'
    return null
  }

  markServerEnd(isEnd = true): void {
    if (isEnd) this.serverEnded = true
  }

  /** 对话身份上下文：报告与点击分析共用，不在别处另拼一份。 */
  getContext(): DialogueContext {
    return { ...this.context }
  }

  /**
   * 用户 final 落地：立即上屏并计一轮；发音评估异步发起，不阻塞调用方继续跑 LLM。
   * 调用方拿到 `settled` 后可在完成时推送一次评估结果事件。
   *
   * 这里不发文本分析请求：那一刻对方还没回应，判断"接没接住"缺证据；
   * 而分析可以随时后补，音频不能。两条链路的时机差异决定了它们必须分开。
   */
  recordUser(input: PracticeUserInput): RecordedUser {
    const text = input.text.trim()
    if (!text) throw new Error('PracticeTurn.recordUser: text 不能为空')

    // 硬不变量：轮次上限一旦成立，任何入口都不得再收录发言。
    // 这是 P1-1 的最终防线——适配器 / CallSession 的闸门若被绕过，
    // 这里也必须拒绝，否则报告会出现 7/7 却多出第 8 条 user 消息。
    if (this.isEnded()) {
      throw new RangeError('PracticeTurn.recordUser: 已达到轮次上限，拒绝收录新发言')
    }

    const message: PracticeMessage = {
      id: this.newId(),
      role: 'user',
      content: text,
      timestamp: this.now(),
      isAnalyzing: true,
    }
    // 先落 store（唯一真源）：页面与通话层读到的都是这一条，不存在第二份副本。
    // 计轮由 store.appendUser 内部完成（round ≡ 用户发言条数，D4-A），这里不再自增。
    this.store.appendUser(message as never)

    const audio = input.audioBlob ?? (input.pcm && input.pcm.length > 0 ? pcmToBlob(input.pcm) : null)
    const pronunciationPromise: Promise<PronunciationPart> = audio
      ? this.assess({
          pcmBlob: audio,
          transcript: text,
          playableUrl: input.playableUrl,
          sampleRate: input.sampleRate,
        })
      : Promise.resolve(null)

    const settled = pronunciationPromise
      .then((pronunciation) => {
        const patch = buildAssessmentPatch(message, pronunciation)
        this.store.patch(message.id, patch as never)
        return { ...message, ...patch }
      })
      .catch((error) => {
        console.warn('[PracticeTurn] 发音评估失败，保留原话:', error)
        this.store.patch(message.id, { isAnalyzing: false })
        return { ...message, isAnalyzing: false }
      })

    this.pending.push(settled)
    void settled.then(() => {
      const index = this.pending.indexOf(settled)
      if (index >= 0) this.pending.splice(index, 1)
    })

    return { message, settled }
  }

  /** assistant 文本落地（LLM done 之后调用）。 */
  recordAssistant(text: string, audioUrl?: string): PracticeMessage {
    const message: PracticeMessage = {
      id: this.newId(),
      role: 'assistant',
      content: text,
      timestamp: this.now(),
      ...(audioUrl ? { audioUrl } : {}),
    }
    this.store.appendAssistant(message as never)
    return message
  }

  /** 报告素材：轮次、结束原因、逐轮用户/助手文本与评估结果。 */
  buildReport(endedBy?: PracticeTurnReport['endedBy']): PracticeTurnReport {
    const messages = this.getMessages()
    return {
      rounds: this.getRound(),
      maxRounds: this.maxRounds,
      endedBy: endedBy ?? this.getEndReason() ?? 'hangup',
      messages,
      turns: buildTurns(messages),
    }
  }
}

function buildAssessmentPatch(
  message: PracticeMessage,
  pronunciation: PronunciationPart,
): Partial<PracticeMessage> {
  const pronunciationAssessment =
    pronunciation?.pronunciation ?? message.pronunciationAssessment
  return {
    pronunciationAssessment,
    // 录音地址属于音频侧，与分析无关：文字分析改为点击触发后，
    // 它必须在评估落地时就挂上，否则弹层里"听自己"永远没有音频。
    recordingUrl: pronunciation?.recordingUrl ?? message.recordingUrl,
    isAnalyzing: false,
  }
}

function buildTurns(messages: PracticeMessage[]): PracticeTurnEntry[] {
  const turns: PracticeTurnEntry[] = []
  let current: PracticeTurnEntry | null = null

  for (const message of messages) {
    if (message.role === 'user') {
      current = {
        round: turns.length + 1,
        userMessageId: message.id,
        userText: message.content,
        utteranceAnalysis: message.utteranceAnalysis,
        pronunciation: message.pronunciationAssessment,
        // 录音挂在消息上而不是分析对象上：点击分析后才有 analysis，
        // 报告却必须始终能拿到"这一轮说了什么"的音频。
        recordingUrl: message.recordingUrl ?? message.utteranceAnalysis?.recordingUrl,
      }
      turns.push(current)
      continue
    }
    // assistant：只挂到最近一个还没有 assistant 文本的轮次；开场白不占轮次。
    if (current && !current.assistantText) {
      current.assistantMessageId = message.id
      current.assistantText = message.content
    }
  }
  return turns
}

function pcmToBlob(pcm: Int16Array): Blob {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength).slice()
  return new Blob([bytes], { type: 'application/octet-stream' })
}

function cloneMessage(message: PracticeMessage): PracticeMessage {
  // 分析对象是可变嵌套结构：报告与 store 不能共享引用，否则报告生成期间的
  // patch 会静默改写已发出的报告快照。
  return {
    ...message,
    ...(message.utteranceAnalysis ? { utteranceAnalysis: { ...message.utteranceAnalysis } } : {}),
    ...(message.pronunciationAssessment
      ? { pronunciationAssessment: { ...message.pronunciationAssessment } }
      : {}),
  }
}
