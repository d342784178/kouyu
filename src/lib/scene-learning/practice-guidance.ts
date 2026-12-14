/**
 * 练习题的「学习者可读信息」：槽位中文名、合法候选、判定理由清洗。
 *
 * 第一性原理：判断题的内部契约（slot 名、slotTruth、requiredSlots）是给判定器
 * 看的，不是给学习者看的。把 `seat_type` / `number` 直接画到屏幕上，学习者
 * 既不知道它指什么，也学不到表达——这属于「实现细节泄漏」，不是文案瑕疵。
 *
 * 放在 L0 而不是页面里：三个题型与完成页都要用同一套词表，页面各写一份必然
 * 漂移。纯函数，无副作用，可直接单测。
 */

/** 题库当前使用的槽位名 → 学习者语言。未收录的槽位退回原名，但不丢信息。 */
export const SLOT_LABEL: Record<string, string> = {
  name: '预订姓名',
  number: '用餐人数',
  people: '用餐人数',
  party_size: '用餐人数',
  seat_type: '座位偏好',
  seat: '座位偏好',
  time: '到店时间',
  date: '日期',
  dish: '菜品',
  drink: '饮品',
  phone: '联系电话',
  purpose: '用餐目的',
  allergy: '忌口',
  note: '备注',
}

export function slotLabel(slot: string): string {
  return SLOT_LABEL[slot] ?? slot
}

function norm(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * 只保留「与角色事实一致」的候选词。
 *
 * 句型填空的候选词本意是脚手架，不是陷阱。此前 Q2 的服务员只问「靠窗还是
 * 里面」，候选里却有 booth；Q3 角色是两个人，候选里却有 four——学习者选了
 * App 自己给的词，造出语法正确的句子，再被判「信息不符」。这是把出题失误
 * 转嫁成学习者的错误。
 *
 * 规则：有真值且能在候选中找到匹配项时，只给匹配项；找不到匹配项时保留全部
 * （宁可多给，也不要凭空隐藏题库内容）。
 */
export function legalCandidates(slot: string, candidates: string[], truth: Record<string, string>): string[] {
  const expected = truth[slot]
  if (!expected) return candidates
  const target = norm(expected)
  const matched = candidates.filter((c) => {
    const cand = norm(c)
    return cand === target || target.includes(cand) || cand.includes(target)
  })
  return matched.length > 0 ? matched : candidates
}

export interface RoleFact {
  slot: string
  label: string
  value: string
}

/** 角色卡：这道题里「我是谁、我有什么信息」。不是必答清单，是情境事实。 */
export function roleFacts(requiredSlots: string[], truth: Record<string, string>): RoleFact[] {
  return requiredSlots
    .filter((slot) => (truth[slot] ?? '').trim().length > 0)
    .map((slot) => ({ slot, label: slotLabel(slot), value: truth[slot].trim() }))
}

/**
 * 判定理由里不应出现的实现词。只替换确定无歧义的标识符，不改写语义。
 * 例：模型写「与 slotTruth 中的信息一致」→「与场景信息一致」。
 */
export function humanizeJudgeText(text: string): string {
  if (!text) return ''
  return text
    .replace(/\s*slotTruth\s*中的信息/gi, '场景信息')
    .replace(/slotTruth/gi, '场景信息')
    .replace(/requiredSlots/gi, '必答信息')
    .replace(/missingSlots/gi, '缺失信息')
    .replace(/槽位/g, '信息')
}
