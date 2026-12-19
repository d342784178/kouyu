import type { QAPair, DialogueRubricItem } from '@/types'
import type { QAPairResult, QAPairResultStatus } from './outcome'

/**
 * 目标驱动对话引擎（纯函数）
 *
 * 第一性原理：真实交际是围绕"要办成的事"自由展开的多轮协商。
 * 教学大纲里的 QA_Pair 只是"必须覆盖的功能点清单"（量规），
 * 不是"逐句背诵的脚本"。学生可以用任意顺序、任意措辞覆盖它们。
 *
 * 话语归属的核心信号是 dialogueMode（数据里与 triggerSpeakerRole 严格对应，
 * 但 learnRequirement 有 22 处标注矛盾，故以 mode 为准）：
 * - user_responds：对方先说 triggerText，学生回应 alternatives（换一种说法的完整句；
 *   旧数据为空时回退 followUps）；followUps 在新数据里是对方听到回答后的反应
 * - user_asks：学生先说 triggerText，对方回应 followUps（如"What do you recommend?"→服务员推荐）
 */

/** 对话默认最大轮次：覆盖度足够又不过度冗长 */
export const DEFAULT_MAX_TURNS = 12

// 避免顶层 import 循环：这里局部使用 DialogueMode 的字面量联合
type DialogueMode = 'user_responds' | 'user_asks'

/**
 * 生成学生视角的交际目标。
 * usageNote 是教学注释，视角不保证一致：以"用户/顾客/你需"等开头或含主动行为词才算学生视角；
 * 以"服务员/店员/馆员"等开头的是对方视角，此时用学生该说的话兜底。
 */
function toLearnerGoal(usageNote: string, expectedCn?: string, triggerCn?: string): string {
  const staffLead = /^(服务员|店员|工作人员|馆员|服务人员|收银员|店家|商家|银行|前台)/.test(usageNote)
  const learnerMark = /用户|学习者|顾客|你需|你需要|请你|应明确|需清晰|需根据|主动询问|提问|表达|说明|提出|询问|回应对方/.test(usageNote)
  if (usageNote && learnerMark && !staffLead) return usageNote
  return expectedCn || triggerCn || '完成这一交际环节'
}

/** 把 QA_Pair 列表降级为评分量规 */
export function buildRubric(qaPairs: QAPair[]): DialogueRubricItem[] {
  return qaPairs.map((qa) => {
    const mode: DialogueMode = (qa.dialogueMode as DialogueMode) || 'user_responds'
    const userAsks = mode === 'user_asks'
    const followUpDefs = Array.isArray(qa.followUps)
      ? (qa.followUps as { text?: string; text_cn?: string }[])
      : []
    const followUpTexts = followUpDefs.map((f) => f.text).filter((t): t is string => !!t)
    const followUpCn = followUpDefs.map((f) => f.text_cn).filter((t): t is string => !!t)
    const alternativeDefs = Array.isArray(qa.alternatives)
      ? (qa.alternatives as { text?: string; text_cn?: string }[])
      : []
    const alternativeTexts = alternativeDefs.map((a) => a.text).filter((t): t is string => !!t)
    const alternativeCn = alternativeDefs.map((a) => a.text_cn).filter((t): t is string => !!t)
    const triggerText = qa.triggerText || ''
    const triggerCn = qa.triggerTextCn || ''

    // 学生该说的话：user_asks→triggerText（学生主动）；user_responds→alternatives（旧数据回退 followUps）
    const expectedExpressions = userAsks
      ? (triggerText ? [triggerText] : followUpTexts)
      : (alternativeTexts.length ? alternativeTexts : followUpTexts)
    // AI 先说的触发语：仅 user_responds 有；user_asks 是学生先开口，AI 用引导语开场
    const aiPrompt = userAsks ? undefined : (triggerText || undefined)
    // 对方的下一句（AI 接下来说的话）：
    // - user_asks：followUps 本就是对方的回答，新旧数据都可直接作为 AI 回应参考；
    // - user_responds：只有新数据（alternatives 非空）里 followUps 才是对方听到回答后的反应；
    //   旧数据 followUps 存的是学习者应答，不能反过来当成 AI 的下一句。
    const aiResponseHints = userAsks
      ? (followUpTexts.length ? followUpTexts : undefined)
      : (alternativeTexts.length && followUpTexts.length ? followUpTexts : undefined)
    // 学生视角目标：用学生该说的话对应的中文兜底
    const expectedCn = userAsks ? triggerCn : (alternativeCn[0] || followUpCn[0])
    const goal = toLearnerGoal(qa.usageNote || '', expectedCn, triggerCn)

    return {
      id: qa.id,
      goal,
      scenarioHint: qa.scenarioHintCn || qa.scenarioHint || undefined,
      dialogueMode: mode,
      aiPrompt,
      expectedExpressions,
      // 兼容旧字段名：语义同 expectedExpressions（学生台词）
      referenceExpressions: expectedExpressions,
      aiResponseHints,
    }
  })
}

/** 判断目标是否达成：所有量规点都被覆盖 */
export function isGoalAchieved(coveredQaIds: string[], rubric: DialogueRubricItem[]): boolean {
  if (rubric.length === 0) return true
  const covered = new Set(coveredQaIds)
  return rubric.every((item) => covered.has(item.id))
}

/** 找出下一个建议聚焦的量规点（第一个未覆盖的） */
export function nextUncovered(
  coveredQaIds: string[],
  rubric: DialogueRubricItem[]
): DialogueRubricItem | undefined {
  const covered = new Set(coveredQaIds)
  return rubric.find((item) => !covered.has(item.id))
}

/** 归一化：小写、统一撇号、去标点、压缩空白，用于"证据是否真的出自原话"的子串核对 */
export function normalizeEvidenceText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 纯应答/寒暄词：不含任何可覆盖功能点的信息 */
const ACK_WORDS = new Set([
  'ok','okay','k','yes','yeah','yep','no','nope','sure','alright','right','fine','great','good','nice','cool','perfect',
  'thanks','thank','you','very','much','got','it','i','see','sound','sounds','that','of','course','problem','welcome',
  'bye','goodbye','awesome','wonderful','excellent','indeed','exactly','true','correct','absolutely','definitely',
])

/**
 * 是否只是应答/确认，没有任何新的交际信息。
 * 第一性原理：覆盖必须是"说出了功能点所需的信息"，而不是"回应了一声"。
 */
export function isPureAcknowledgement(text: string): boolean {
  const norm = normalizeEvidenceText(text)
  if (!norm) return true
  const words = norm.split(' ')
  if (words.length > 4) return false
  return words.every((w) => ACK_WORDS.has(w))
}

/**
 * 核对覆盖证据：必须是从学习者本轮原话里能原样找到的连续片段。
 * 找不到 = 模型在编证据 → 该功能点不算覆盖。返回原样证据或 null。
 */
export function verifyCoverageEvidence(userMessage: string, evidence: unknown): string | null {
  const raw = typeof evidence === 'string' ? evidence.trim() : ''
  if (!raw) return null
  const normUser = normalizeEvidenceText(userMessage)
  const normEv = normalizeEvidenceText(raw)
  if (normEv.length < 3) return null
  return normUser.includes(normEv) ? raw : null
}

export interface CoverageEvidence {
  qaId: string
  /** 学习者原话中被核实过的连续片段 */
  evidence: string
  /** 第几轮（从 1 起） */
  turn: number
}

/**
 * 接受本轮覆盖申报：只收"合法 id + 非应答句 + 证据可核实"的项。
 * 这是覆盖判定的唯一入口，模型的任何申报都要过这道门。
 */
export function acceptCoverage(params: {
  existingIds: Iterable<string>
  candidates: unknown
  userMessage: string
  validIds: Set<string>
  turn: number
}): { added: CoverageEvidence[]; rejected: number; allCoveredIds: string[] } {
  const existing = new Set(params.existingIds)
  const added: CoverageEvidence[] = []
  let rejected = 0
  const ackOnly = isPureAcknowledgement(params.userMessage)
  const list = Array.isArray(params.candidates) ? params.candidates : []
  for (const raw of list) {
    const isObj = !!raw && typeof raw === 'object'
    const qaId = typeof raw === 'string' ? raw : isObj ? (raw as { qaId?: unknown }).qaId : undefined
    const evidence = isObj ? (raw as { evidence?: unknown }).evidence : undefined
    if (typeof qaId !== 'string' || !params.validIds.has(qaId) || existing.has(qaId)) { rejected++; continue }
    if (ackOnly) { rejected++; continue }
    const verified = verifyCoverageEvidence(params.userMessage, evidence)
    if (!verified) { rejected++; continue }
    existing.add(qaId)
    added.push({ qaId, evidence: verified, turn: params.turn })
  }
  return { added, rejected, allCoveredIds: Array.from(existing) }
}

/** 是否因为轮次用尽而结束 */
export function isTurnsExhausted(turnCount: number, maxTurns: number): boolean {
  return turnCount >= maxTurns
}

/**
 * 覆盖记录 → 学习结果状态。
 * coveredOnce：一次命中的功能点（fluent）
 * coveredAfterHint：经提示后命中的功能点（prompted）
 * 其余量规点视为 failed。
 */
export function coverageToResults(
  rubric: DialogueRubricItem[],
  coveredOnce: Set<string>,
  coveredAfterHint: Set<string>
): QAPairResult[] {
  return rubric.map((item) => {
    let status: QAPairResultStatus = 'failed'
    if (coveredOnce.has(item.id)) status = 'fluent'
    else if (coveredAfterHint.has(item.id)) status = 'prompted'
    return { qaId: item.id, status }
  })
}
