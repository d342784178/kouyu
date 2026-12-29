import type { PronunciationAssessmentResult } from '@/types'

/**
 * 对话身份上下文（单句分析的第一性输入）。
 *
 * 第一性原理：判断一句话"该不该这么说、说清楚了没有、英语说得对不对"，
 * 只取决于五件事——说话人是谁、对方是谁、要达成什么交际目的、在什么场景里、
 * 对方听到这句之后是什么反应。这些与入口无关：子场景、自由练习、开放测试
 * 都必须用同一份结构表达，否则三条链路各自漏传一部分，判定口径随之漂移
 * （这正是改造前的实际状态）。
 */
export interface DialogueContext {
  /** 场景语境（场景名：场景描述），供模型理解场合 */
  sceneContext?: string
  /** 学习者本轮扮演的角色名（如"顾客"），不是 role_0 这种内部 id */
  userRole?: string
  /** AI 扮演的角色名（如"前台"） */
  aiRole?: string
  /** 本轮要达成的交际目的（中文） */
  dialogueGoal?: string
  /** 难度等级：决定"地道/得体"的期望线 */
  difficultyLevel?: string
}

/** 单句分析请求体：身份上下文 + 这一句 + 音频侧结果。 */
export interface AnalyzeUtterancePayload extends DialogueContext {
  userText: string
  /** 对方在这句之前说的最后一句（学习者要回应的内容） */
  aiMessage?: string
  /** 对方在这句之后的回应：判断"对方接没接住"的唯一证据 */
  aiResponse?: string
  conversationHistory?: { role: string; content: string }[]
  pronunciation?: PronunciationAssessmentResult
  pronunciationBasis?: 'self' | 'target'
  recordingUrl?: string
}

export interface HistoryWindowOptions {
  /** 最近保留多少条（默认 8） */
  recent?: number
  /** 额外保留开头多少条（默认 1） */
  keepLeading?: number
}

/**
 * 取对话历史窗口。
 *
 * 第一性原理：历史的作用是让模型知道"我是谁、刚才聊到哪"。
 * 身份通常在第一条 assistant 开场白里交代，而"刚才聊到哪"在末尾。
 * 所以截断必须两端都保留——旧实现只 slice(-4)，第 5 轮起开场白被切掉，
 * 模型再也看不到身份，判定退化成"像不像在聊天"。
 */
export function selectHistoryWindow<T extends { role: string }>(
  messages: T[],
  options: HistoryWindowOptions = {},
): T[] {
  const recent = Math.max(1, options.recent ?? 8)
  const keepLeading = Math.max(0, options.keepLeading ?? 1)
  if (messages.length <= recent + keepLeading) return [...messages]

  const leading = messages.slice(0, keepLeading)
  const tail = messages.slice(Math.max(keepLeading, messages.length - recent))
  return [...leading, ...tail]
}

/** 历史里的角色名：AI 一方用 aiRole，学习者一方用 userRole，缺失时退回中性称呼。 */
export function labelForRole(role: string, context: DialogueContext): string {
  // 只认 'assistant'：界面与 store 现在共用一套角色词汇，协议里的 'ai'
  // 在适配器组装请求体时就被转掉了（见 goalDialogueTransport），不会流到这里。
  // 保留第二套判断只会让"这条历史到底是哪种词汇"永远说不清。
  const isAssistant = role === 'assistant'
  if (isAssistant) return context.aiRole ? 'AI (' + context.aiRole + ')' : 'AI'
  return context.userRole ? 'Learner (' + context.userRole + ')' : 'Learner'
}

/**
 * 把历史格式化成提示词里的对话记录。
 * 带角色名而不是"用户/AI"两个干瘪标签：模型要判断"这句话是否符合我的身份"，
 * 就必须在历史里看见身份，而不是只在指令里被口头告知一次。
 */
export function formatDialogueForPrompt(
  history: { role: string; content: string }[],
  context: DialogueContext,
): string {
  return history
    .filter((m) => m.content && m.content.trim())
    .map((m) => labelForRole(m.role, context) + ': ' + m.content.trim())
    .join('\n')
}

export interface BuildPayloadInput {
  userText: string
  context: DialogueContext
  /**
   * 本轮之前的全部对话（不含本轮发言）。
   * 传全量而不是截好的窗口：窗口策略是这一层的唯一真源，调用方不该各自截断。
   */
  history: { role: string; content: string }[]
  /** 对方在这句之后的回应（若已可见） */
  aiResponse?: string
  /** 窗口参数，默认两端都保留 */
  window?: HistoryWindowOptions
}

function lastAssistant<T extends { role: string; content: string }>(list: T[]): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (m.role === 'assistant') return m
  }
  return undefined
}

/**
 * 组装单句分析请求体（已知本句之前的历史）。
 *
 * 这是"分析需要什么上下文"的唯一真源：任何入口要发起分析都必须经过这里，
 * 不允许各自拼 sceneContext / 各自截历史——那是改造前六个缺陷的共同成因。
 */
export function buildAnalyzePayload(input: BuildPayloadInput): AnalyzeUtterancePayload {
  const { userText, context, history, aiResponse, window } = input
  const windowed = selectHistoryWindow(history, window)
  return {
    userText,
    conversationHistory: windowed.map((m) => ({ role: m.role, content: m.content })),
    aiMessage: lastAssistant(history)?.content,
    aiResponse,
    sceneContext: context.sceneContext,
    userRole: context.userRole,
    aiRole: context.aiRole,
    dialogueGoal: context.dialogueGoal,
    difficultyLevel: context.difficultyLevel,
  }
}

export interface BuildPayloadForMessageInput {
  /** 当前完整会话（含被分析的那一句） */
  messages: { id: string; role: string; content: string }[]
  /** 要分析的那条用户消息 id */
  targetId: string
  context: DialogueContext
  window?: HistoryWindowOptions
}

/**
 * 按消息定位组装载荷：点击某一句时，上下文由"它之前的全部历史 + 它之后对方的第一句回应"构成。
 *
 * 第一性原理：点击触发分析的最大好处不是省 token，而是点击那一刻
 * 对方已经回应过了——"对方接没接住"只有在这时才是可观测的事实。
 * 采集时分析拿不到这个证据，只能靠猜。
 */
export function buildPayloadForMessage(
  input: BuildPayloadForMessageInput,
): AnalyzeUtterancePayload | null {
  const { messages, targetId, context, window } = input
  const index = messages.findIndex((m) => m.id === targetId)
  if (index < 0) return null
  const target = messages[index]
  const before = messages.slice(0, index)
  const after = messages.slice(index + 1)
  const reply = after.find((m) => m.role === 'assistant')
  return buildAnalyzePayload({
    userText: target.content,
    context,
    history: before,
    aiResponse: reply?.content,
    window,
  })
}

/** 难度对"地道/得体"的期望线，写进提示词，避免三档用同一把尺子。 */
export function difficultyRubric(level?: string): string {
  switch (level) {
    case 'easy':
      return '难度 easy：只要对方能听懂、意思传达清楚即可；语法小错不算问题，不要求语域得体。'
    case 'hard':
      return '难度 hard：要求语域得体（对上级/陌生人用委婉、礼貌的说法），用词要接近母语者的自然表达。'
    case 'medium':
    default:
      return '难度 medium：要求语法正确、表达自然；明显生硬的直译要指出。'
  }
}
