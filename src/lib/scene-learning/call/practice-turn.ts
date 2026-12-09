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
 * 为什么发音与文本分析的时机不同：音频是瞬时资源（PCM 拿到就必须送去评估，
 * 过后没有），文本却可以在任何时候重算。但"任何时候"不等于"用户点了才算"——
 * 说完一句就该看到语法与语用判定，这是练习反馈的主体，不是可选附件。
 *
 * 真正的分层在这里：
 *  - 语法 / 语用 / 表达判定：随本轮 assistant 回应落地自动跑一次（对方接没接住
 *    只有这时才知道，而这句话的判定恰恰依赖它），一个回合只跑一次；
 *  - "更多地道的表达"（alternatives）：只在用户打开弹层时按需加载，它是一次
 *    独立的、更贵的生成，且属于"想多学一点"而非"必须知道"。
 */
import type { PronunciationAssessmentResult, UtteranceAnalysis } from '@/types'
import {
  analyzeUtterance,
  assessPronunciationFromAudio,
  type PronunciationAudioInput,
} from '../utterance-analysis-client'
import { newMessageId } from '@/lib/chat/message'
import { createConversationStore, type ConversationStore } from '../conversation/conversation-store'
import {
  buildAnalyzePayload,
  type AnalyzeUtterancePayload,
  type DialogueContext,
} from '../utterance-context'
import { attachPronunciation } from '../utterance-analysis'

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
  /**
   * 文本分析能力（语法 / 语用 / 表达）。默认走 /api/utterance-analysis。
   * 与本类解耦注入，单测可替换，页面不必知道请求形状。
   */
  analyze?: (payload: AnalyzeUtterancePayload) => Promise<UtteranceAnalysis | null>
  /**
   * 分析落地回调：适配器据此把结果推给上层。
   *
   * 为什么不复用 recordUser 的 settled：分析要等本轮 assistant 回应才成立，
   * 而 settled 只等发音评估。两者的完成时机相差整整一个 LLM 回合。
   */
  onAnalysis?: (message: PracticeMessage) => void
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
  private readonly analyze: NonNullable<PracticeTurnOptions['analyze']>
  private readonly onAnalysis?: (message: PracticeMessage) => void
  /**
   * 已排队的分析：messageId → promise。
   * 存在的意义是幂等——同一句被重复触发（assistant 重放、适配器重连、
   * 点击兜底）时复用同一次请求，不重复计费。
   */
  private readonly analyses = new Map<string, Promise<PracticeMessage | null>>()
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
    this.analyze = options.analyze ?? analyzeUtterance
    this.onAnalysis = options.onAnalysis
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

  /** store 里某条消息的最新快照；不存在时返回 undefined。 */
  private latest(id: string): PracticeMessage | undefined {
    return this.store.snapshot().messages.find((m) => m.id === id) as PracticeMessage | undefined
  }

  /** 对话身份上下文：报告与点击分析共用，不在别处另拼一份。 */
  getContext(): DialogueContext {
    return { ...this.context }
  }

  /**
   * 用户 final 落地：立即上屏并计一轮；发音评估异步发起，不阻塞调用方继续跑 LLM。
   * 调用方拿到 `settled` 后可在完成时推送一次评估结果事件。
   *
   * 这里只发起发音评估：音频必须在采集这一刻就送去评估（过后拿不到），
   * 文本分析则等本轮 assistant 回应落地后再跑（见 recordAssistant）——
   * 判断"对方接没接住"需要对方的回应，早一步就只能靠猜。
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
        // 回读 store 的最新快照：文本分析可能已经先一步写入了 utteranceAnalysis，
        // 用采集时的旧对象拼返回值会把它覆盖掉（上层 setMessages 是整条替换）。
        return this.latest(message.id) ?? { ...message, ...patch }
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

  /**
   * assistant 文本落地（LLM done 之后调用）。
   *
   * 同时触发"上一句用户发言"的文本分析：到这里对方已经回应过了，
   * 判语用与语义所需的全部事实才齐（谁对谁说、想办成什么、对方怎么接的）。
   */
  recordAssistant(text: string, audioUrl?: string): PracticeMessage {
    const message: PracticeMessage = {
      id: this.newId(),
      role: 'assistant',
      content: text,
      timestamp: this.now(),
      ...(audioUrl ? { audioUrl } : {}),
    }
    this.store.appendAssistant(message as never)
    this.analyzeLastUserTurn(message.content)
    return message
  }

  /**
   * 分析"最近一条还没有结论的用户发言"，并把本轮的 assistant 回应作为证据带上。
   *
   * 幂等：同一 messageId 只发一次请求（analyses 里缓存 promise）。
   * 失败静默：分析失败不能影响对话继续，下一次点击还会重试（不写空结论）。
   */
  private analyzeLastUserTurn(aiResponse: string): void {
    const messages = this.getMessages()
    let target: PracticeMessage | undefined
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.role !== 'user') continue
      // 已经分析过的跳过：一个回合只分析一次，重放的 assistant 不该再计费。
      if (m.utteranceAnalysis) return
      target = m
      break
    }
    if (!target) return
    void this.analyzeTurn(target.id, aiResponse)
  }

  /**
   * 对指定用户发言发起（或复用）一次文本分析。
   *
   * 供两条路径共用：本类内部在 assistant 落地时自动触发；页面在用户点击
   * 分析按钮时兜底重试（失败或历史消息）。两者走同一份载荷组装逻辑，
   * 不允许各拼一次上下文。
   */
  analyzeTurn(messageId: string, aiResponse?: string): Promise<PracticeMessage | null> {
    const existing = this.analyses.get(messageId)
    if (existing) return existing

    const messages = this.getMessages()
    const index = messages.findIndex((m) => m.id === messageId)
    if (index < 0) return Promise.resolve(null)
    const target = messages[index]
    if (target.role !== 'user') return Promise.resolve(null)
    // 已有真实结论就直接返回：evaluated === false 是"上次没算出来"，
    // 必须允许重试，否则这句永远停在"无结论"。
    if (target.utteranceAnalysis && target.utteranceAnalysis.evaluated !== false) {
      return Promise.resolve(target)
    }

    const before = messages.slice(0, index)
    const after = messages.slice(index + 1)
    const reply = aiResponse ?? after.find((m) => m.role === 'assistant')?.content

    const payload = buildAnalyzePayload({
      userText: target.content,
      context: this.getContext(),
      history: before,
      aiResponse: reply,
    })

    const task = this.analyze(payload)
      .then((analysis) => {
        // 没拿到结论就不写回：把"分析失败"缓存成 evaluated=false 会让
        // 点击路径以为已有结果而拒绝重试，而重试本来是可以成功的。
        if (!analysis) return null
        const merged = attachPronunciation(
          analysis,
          {
            pronunciationAssessment: target.pronunciationAssessment,
            recordingUrl: target.recordingUrl,
          },
          target.content,
        )
        this.store.patch(messageId, { utteranceAnalysis: merged } as never)
        const next = this.latest(messageId) ?? { ...target, utteranceAnalysis: merged }
        this.onAnalysis?.(next)
        return next
      })
      .catch((error) => {
        console.warn('[PracticeTurn] 单句分析失败，保留原话:', error)
        return null
      })
      .finally(() => {
        // 失败的也要放掉，否则这一句永远无法重试。
        this.analyses.delete(messageId)
      })

    this.analyses.set(messageId, task)
    this.pending.push(task)
    void task.then(() => {
      const i = this.pending.indexOf(task)
      if (i >= 0) this.pending.splice(i, 1)
    })
    return task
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
  // isAnalyzing 只表示"这句还在等发音评估"。文本分析晚于对方回应才启动，
  // 不并进这个标记：两者时机相差一个 LLM 回合，混用会让等待动画在
  // 分析回来之前先消失（或反过来一直转不停）。
  return {
    pronunciationAssessment,
    // 录音地址属于音频侧：必须在评估落地时就挂上，否则弹层里"听自己"没有音频。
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
