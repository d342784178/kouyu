/**
 * 两个对话协议到「一轮结论」的适配器。
 *
 * 第一性原理：两条链路真正不同的只有两件事——请求体字段名、done 事件的字段名。
 * 其余（读流、驱动朗读、打字机、分段音频）完全相同。把这些差异留在一个文件里，
 * 页面就只剩"什么时候发、拿到之后按业务怎么用"，而不会各自 fork 一份读取逻辑。
 *
 * 边界：这里不做任何业务判定。isEnd 是否等价于"轮次到顶"、evaluation 是否算分，
 * 都属于 L4 编排；适配器只做字段搬运，保证"协议说什么就传什么"。
 */
import type { DialogueRubricItem } from '@/types'
import type { EvaluationResult } from '@/lib/scene-learning/evaluation'
import { normalizeGoalDone, type CoverageTerminalReason } from './flow/goal-turn-data'
import type { TurnResult } from './types'
import { getClientLocale } from '@/lib/i18n/client-locale'

/** open-test 继续对话协议。 */
export interface OpenTestContinueBody {
  locale?: string
  sceneId: string
  testId: string
  conversation: Array<{ role: 'user' | 'assistant'; content: string }>
  round: number
  maxRounds: number
  scene?: string
  aiRole?: string
  userRole?: string
  dialogueGoal?: string
  difficultyLevel?: string
}

/** open-test done 事件载荷。 */
export interface OpenTestDone {
  message: string
  isEnd: boolean
  /** 服务端自报的完成标记，与 isEnd 不是同一个语义，不能合并。 */
  isComplete?: boolean
  round?: number
}

/**
 * 目标驱动多回合对话协议（/api/sub-scenes/[id]/ai-dialogue）。
 *
 * 注意这里的 role 是 'ai' | 'user'：这是**线上协议词汇**，由服务端
 * /api/sub-scenes/[id]/ai-dialogue 解析（它按 role === 'ai' 判断谁说的一句）。
 * 它不是界面消息模型——界面统一用 UiMessage.role = 'assistant' | 'user'。
 * 两者只有一个转换点，就是 goalDialogueTransport 组装请求体这一行；
 * 改协议要同时改服务端判定，属于另一件事，所以这里保留原样并显式标注。
 */
export interface GoalDialogueBody {
  locale?: string
  userMessage: string
  conversationHistory: Array<{ role: 'ai' | 'user'; text: string }>
  sceneGoal: string
  rubric: DialogueRubricItem[]
  coveredQaIds: string[]
  turnCount: number
  maxTurns: number
}

/** 目标驱动 done 事件载荷。 */
export interface GoalDialogueDone {
  aiMessage: string
  isComplete: boolean
  coveredQaIds: string[]
  newCoverage?: Array<{ qaId: string; evidence: string; turn: number }>
  /** 新服务端没有下一目标时明确给 null；旧服务端可能缺省。 */
  nextFocus?: { id: string; hint: string } | null
  evaluation?: EvaluationResult
  goalAchieved?: boolean
  exhausted?: boolean
  finishReason?: CoverageTerminalReason
}

/**
 * 一个协议适配器：发请求 + 解释 done。
 *
 * request 接收 AbortSignal 而不是自己持有 controller：中止的生命周期在 Hook 手里，
 * 适配器只负责把信号传给 fetch，这样"谁负责中止"只有一个答案。
 */
export interface TurnTransport<TDone> {
  request: (signal: AbortSignal) => Promise<Response>
  parseDone: (data: TDone) => TurnResult
}

export interface OpenTestTransportOptions {
  locale?: string
  sceneId: string
  testId: string
  conversation: Array<{ role: 'user' | 'assistant'; content: string }>
  round: number
  maxRounds: number
  scene?: string
  aiRole?: string
  userRole?: string
  dialogueGoal?: string
  difficultyLevel?: string
}

/** 自主练习 / 开放测试：POST /api/open-test/continue。 */
export function openTestTransport(options: OpenTestTransportOptions): TurnTransport<OpenTestDone> {
  const body: OpenTestContinueBody = {
    sceneId: options.sceneId,
    testId: options.testId,
    conversation: options.conversation,
    round: options.round,
    maxRounds: options.maxRounds,
    scene: options.scene,
    aiRole: options.aiRole,
    userRole: options.userRole,
    dialogueGoal: options.dialogueGoal,
    difficultyLevel: options.difficultyLevel,
    locale: getClientLocale(options.locale),
  }
  return {
    request: (signal) =>
      fetch('/api/open-test/continue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      }),
    parseDone: (data) => ({
      text: data.message,
      // isEnd 是协议层"这一轮结束"，不是页面轮次；原样搬运。
      complete: data.isEnd === true,
      serverComplete: data.isComplete === true,
    }),
  }
}

export interface GoalDialogueTransportOptions {
  locale?: string
  subSceneId: string
  userMessage: string
  /**
   * 会话历史。role 用界面词汇 'assistant' | 'user'，与 UiMessage 一致——
   * 调用方（AIDialogueStage）手里就是 UiMessage，不该为了发一次请求
   * 再写一遍角色翻译。协议要的 'ai' 在下面的请求体组装处一次转换完成。
   */
  history: Array<{ role: 'assistant' | 'user'; text: string }>
  sceneGoal: string
  rubric: DialogueRubricItem[]
  coveredQaIds: string[]
  turnCount: number
  maxTurns: number
}

/** AI 对话（学习页第 3 阶段）：POST /api/sub-scenes/[subSceneId]/ai-dialogue。 */
export function goalDialogueTransport(
  options: GoalDialogueTransportOptions,
): TurnTransport<GoalDialogueDone> {
  const body: GoalDialogueBody = {
    locale: getClientLocale(options.locale),
    userMessage: options.userMessage,
    // 浅拷贝：调用方后续还会往历史里追加打字机占位消息，直接引用会被改写。
    // 角色词汇的唯一转换点：界面 'assistant' → 协议 'ai'。
    // 放在这里而不是调用方，是因为"协议要什么"是适配器自己的知识。
    conversationHistory: options.history.map((m) => ({
      role: m.role === 'assistant' ? ('ai' as const) : ('user' as const),
      text: m.text,
    })),
    sceneGoal: options.sceneGoal,
    rubric: options.rubric,
    coveredQaIds: options.coveredQaIds,
    turnCount: options.turnCount,
    maxTurns: options.maxTurns,
  }
  return {
    request: (signal) =>
      fetch('/api/sub-scenes/' + encodeURIComponent(options.subSceneId) + '/ai-dialogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      }),
    parseDone: (data) => {
      // 旧 done 缺新字段仍合法；归一化只在 isComplete===true 时给终结原因，
      // nextFocus 的 null / 缺失 / 畸形原样表达为「没有下一目标」，不猜旧值。
      const normalized = normalizeGoalDone(data)
      return {
        text: normalized.text,
        complete: normalized.complete,
        coverage: [...normalized.coveredQaIds],
        ...(normalized.nextFocus !== undefined ? { nextFocus: normalized.nextFocus } : {}),
        ...(normalized.finishReason !== undefined ? { finishReason: normalized.finishReason } : {}),
        ...(normalized.evaluation !== undefined ? { evaluation: normalized.evaluation } : {}),
      }
    },
  }
}
