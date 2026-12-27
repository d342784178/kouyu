/**
 * 对话能力层的统一消息模型。
 *
 * 第一性原理：同一件事曾有两种写法——`ConversationMessage`（自主练习 store）
 * 与 open-test 的 `Message`。它们的差异全在字段命名（content vs text），语义完全相同。
 * AI 对话页那套 role='ai' 的 ChatMessage 已经并入本模型（用 tone 表达提示与目标），
 * 不再是第三种写法。
 *
 * 字段不一致的代价不是"多写几行映射"，而是每个组件都要自己猜一份：气泡读 content、
 * 动作条读 text、译文按数组下标索引……于是同一屏里出现"有文字没译文""重听只播第一句"
 * 这类看起来随机的缺陷。所以这里只定义一份 UiMessage，并且只允许这里做映射。
 *
 * 边界：本文件不 import 任何 src/app/** 下的文件。两条来源链路的结构以镜像接口表达，
 * 由单测锁定字段对齐——能力层反向依赖页面会让分层失效（页面一改，能力层跟着编不过）。
 */
import type {
  DialogueRubricItem,
  PronunciationAssessmentResult,
  UtteranceAnalysis,
} from '@/types'
import type { EvaluationResult } from '@/lib/scene-learning/evaluation'
import type { CoverageTerminalReason } from './flow/goal-turn-data'
import type { ConversationMessage } from '@/lib/scene-learning/conversation/conversation-store'

/** 重听按钮的三态：loading 是「正在现合成」（还没有声音），playing 是「正在播」。 */
export type ReplayState = 'idle' | 'loading' | 'playing'

/** 气泡语气：hint=系统提示，goal=目标提示，默认是正常对话。 */
export type MessageTone = 'default' | 'hint' | 'goal'

/**
 * 消息动作的四值态。
 *
 * 由上层（useMessageActions / 页面）算好再传给语义组件：L2 只负责画，
 * 不判断"有没有结论、是不是失败"——否则两页各算一份，按钮状态会漂移。
 */
export type AnalysisState = 'idle' | 'requesting' | 'ready' | 'failed'

/**
 * 界面层的唯一消息模型。
 *
 * 只保留"渲染一条消息"真正需要的字段：文本、音频、录音、分析、分析中状态。
 * 不含轮次、覆盖判定等业务量——那些属于 L4 编排，塞进来会让能力层开始理解业务。
 */
export interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  tone?: MessageTone
  /** 单段现成音频（开场白由 initiate 接口直接给出）。 */
  audioUrl?: string
  /**
   * 流式朗读切句后的分段音频，按播放顺序。
   *
   * 一条回复被切句后天然是多段 mp3；只留单段会让重听只剩第一句，
   * 而按需重新合成又是在重复支付已完成的合成。
   */
  audioUrls?: string[]
  /** 这一轮的录音地址（用户语音消息）；与"有没有分析"无关，点击分析之前就该能听自己。 */
  recordingUrl?: string
  /** 发音评估（仅用户语音消息有）；与文本分析是两条独立链路。 */
  pronunciationAssessment?: PronunciationAssessmentResult
  /** 单句即时分析（语用 / 语法 / 表达 + 发音）。 */
  utteranceAnalysis?: UtteranceAnalysis
  /** 分析请求在途：按钮要能表达"正在算"，否则连点会重复计费。 */
  isAnalyzing?: boolean
  /** 已排队：对方回应落地后自动触发分析（此时还没有结论）。 */
  pendingAnalysis?: boolean
  /**
   * 这条回复还在流式输出中。
   *
   * 为什么必须由消息自己携带，而不是让组件用 `text.trim() === ''` 推断：
   * 首字到达前是空，首字到达后不再空，但两段都属于"还在说"。
   * 旧实现用空字符串推断，于是第一个 delta 一到"正在输入"就消失，
   * 同一句回复在上屏过程中半程没有生成指示（E2E 抓到的正是半句话）。
   */
  streaming?: boolean
  /** 创建时间；报告与稳定排序用，缺失表示不关心。 */
  timestamp?: number
}

/**
 * open-test 页面消息的结构镜像（源：src/app/scene-test/components/open-test/types.ts）。
 * 之所以镜像而不是 import：能力层不能反向依赖页面。
 */
export interface OpenTestMessage {
  id: string
  role: 'assistant' | 'user'
  content: string
  audioUrl?: string
  audioUrls?: string[]
  recordingUrl?: string
  pronunciationAssessment?: PronunciationAssessmentResult
  utteranceAnalysis?: UtteranceAnalysis
  isAnalyzing?: boolean
  timestamp?: number
}

/** 一轮流式对话的结论。只搬运协议字段，业务判定留给编排层。 */
export interface TurnResult {
  /** 这一轮 AI 回复全文（打字机上屏的定稿）。 */
  text: string
  /** 对话是否结束：由协议字段直译，不再叠加页面自己的轮次判断。 */
  complete: boolean
  /** 服务端自报的完成标记（仅 open-test 协议有，与 isEnd 语义不同）。 */
  serverComplete?: boolean
  /** 已覆盖的功能点 id（仅目标驱动协议有）。 */
  coverage?: string[]
  /** 下一轮建议聚焦的功能点（仅目标驱动协议有）。 */
  nextFocus?: { id: string; hint: string } | null
  /** 目标驱动协议：仅 isComplete===true 时有值（achieved 优先于 exhausted）。 */
  finishReason?: CoverageTerminalReason
  /** 本轮统一评估结果；是否据此判分由编排层决定。 */
  evaluation?: EvaluationResult
}

/** 两个入口共用的字段映射：它们结构已对齐，语义完全一致。 */
function fromContentMessage(message: ConversationMessage | OpenTestMessage): UiMessage {
  return {
    id: message.id,
    role: message.role,
    text: message.content,
    audioUrl: message.audioUrl,
    audioUrls: message.audioUrls,
    recordingUrl: message.recordingUrl,
    pronunciationAssessment: message.pronunciationAssessment,
    utteranceAnalysis: message.utteranceAnalysis,
    isAnalyzing: message.isAnalyzing,
    timestamp: message.timestamp,
  }
}

/**
 * 统一入口：把任意一条既有消息转成 UiMessage。
 *
 * 保留两个重载（而不是两个不同名字）是为了让调用方看到"多个来源、一份语义"；
 * 实现共用，因为字段差异已经被镜像接口吸收。
 *
 * 为什么没有第三个重载了：AI 对话页（AIDialogueStage）改造后自己就生产 UiMessage，
 * role 用 'assistant'、提示用 tone 表达，那条 role='ai' 的 ChatStageMessage
 * 从此没有任何真实调用方。留着一支只为测试通过的分支，等于给「第二套命名」
 * 续命：任何人以后按它写代码，就又回到了两种角色词汇并存的状态。
 */
export function toUiMessage(message: ConversationMessage): UiMessage
export function toUiMessage(message: OpenTestMessage): UiMessage
export function toUiMessage(
  message: ConversationMessage | OpenTestMessage,
): UiMessage {
  return fromContentMessage(message)
}

/** 批量映射：列表渲染处只调一次，避免每处 map 各写一遍字段。 */
export function toUiMessages(
  messages: readonly (ConversationMessage | OpenTestMessage)[],
): UiMessage[] {
  return messages.map((message) => toUiMessage(message))
}

/** 目标驱动协议的量规项：只做类型再导出，避免调用方去 @/types 里另找一份。 */
export type RubricItem = DialogueRubricItem
