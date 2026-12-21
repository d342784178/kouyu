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

/**
 * 题库当前使用的槽位名 → 学习者语言。
 *
 * 未收录时 `slotLabel` 会退回原名——**那只允许用在内部逻辑里**。任何画到屏幕上
 * 的位置都必须走 `slotLabelForLearner` / `scaffoldSlotLabel` / `knownSlotLabels`，
 * 它们不会把标识符交出去。
 */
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
  // 以下来自题库实测的高频槽位（place 19 次、count 9 次、direction 6 次…）。
  // 词表要覆盖真实词汇，否则学习者看到的是「第 1 个空」而不是「地点」——
  // 安全但没有区分度。新增槽位时按实测频次补，不要凭想象列。
  count: '数量',
  place: '地点',
  location: '位置',
  destination: '目的地',
  city: '城市',
  final_city: '最终城市',
  transfer_city: '中转城市',
  stopover_city: '经停城市',
  direction: '方向',
  position: '位置',
  seating_preference: '座位偏好',
  seat_number: '座位号',
  ingredient: '食材',
  main: '主菜',
  side: '配菜',
  first_course: '头盘',
  second_course: '主菜',
  dish_attribute: '菜品特点',
  spice_level: '辣度',
  document: '证件',
  flight_number: '航班号',
  speed: '速度',
  transport: '交通方式',
  service: '服务项目',
  fee: '费用',
  duration: '时长',
  payment_method: '支付方式',
  reference_object: '参照物',
  confirmation_phrase: '确认用语',
  question_type: '问题类型',
  focus: '重点',
  '状态表达': '状态',
  '请求方式': '请求方式',
}

/**
 * 同一个槽位名在不同语境里含义不同：`side` 既是「配菜」也是「哪一侧」。
 * 词表只按 key 查，必然把 transit 题里的 \`side = on the right\` 画成「配菜 on the right」——
 * 学习者读到的是错的语义，比不显示更糟。
 *
 * 所以对这类多义词再做一次「按真值判语境」的覆盖：命中规则就用语境义，
 * 否则回落到词表。新增多义槽位时补一条规则，而不是把词表改成猜。
 */
const CONTEXTUAL_LABEL: Record<string, { test: RegExp; label: string }[]> = {
  side: [{ test: /^(on\s+|at\s+)?(the\s+)?(left|right|corner|north|south|east|west)\b/i, label: '哪一侧' }],
  position: [{ test: /^(on\s+|at\s+)?(the\s+)?(left|right|corner)\b/i, label: '哪一侧' }],
}

function contextualLabel(slot: string, value?: string): string | null {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return null
  const rules = CONTEXTUAL_LABEL[slot]
  if (!rules) return null
  for (const rule of rules) if (rule.test.test(trimmed)) return rule.label
  return null
}

export function slotLabel(slot: string): string {
  return SLOT_LABEL[slot] ?? slot
}

/**
 * 槽位是否有学习者能懂的名字。
 *
 * 题库的 requiredSlots 由生成模型自由命名，实测 37 种（place / landmark /
 * cashQuery / dish_attribute / seating_preference……），词表不可能穷举。
 * 没有中文名时**必须**由调用方退化成「不显示名字」，而不是把原名画到屏幕上——
 * `你要说清楚 seating_preference sit` 对学习者是纯粹的噪声，他既不知道
 * 这个词什么意思，也不是要学它。
 */
export function hasSlotLabel(slot: string): boolean {
  return slot in SLOT_LABEL
}

/**
 * 给学习者看的槽位名：有中文名用中文名，没有则退回一句中性的占位。
 *
 * 直接返回原名（`dish_attribute` / `seating_preference`）是泄漏实现细节；
 * 返回空串会让「还没说到」后面挂一个空胶囊。所以退成「这一项」——
 * 学习者读到的是「还没说到 这一项」，能懂且不误导。
 */
export function slotLabelForLearner(slot: string, value?: string): string {
  const contextual = contextualLabel(slot, value)
  if (contextual) return contextual
  return hasSlotLabel(slot) ? slotLabel(slot) : '这一项'
}

/**
 * 句型支架里某个空的名字：词表认识就给中文名，不认识就按位置说「第 N 个空」。
 *
 * 支架题的槽位名同样由生成模型自由命名（实测 `count` / `first_course` /
 * `reference_object`），浏览器实测确认过它会以「count · 还没选」的形式画到
 * 屏幕上。支架的空位在模板里已经用虚线「待填」标出来了，学习者需要的只是
 * 「现在选的是哪一个空」——按位置命名既准确又不泄漏标识符。
 */
export function scaffoldSlotLabel(slot: string, index: number, value?: string): string {
  const contextual = contextualLabel(slot, value)
  if (contextual) return contextual
  return hasSlotLabel(slot) ? slotLabel(slot) : `第 ${index + 1} 个空`
}

/**
 * 一组槽位里学习者看得懂的名字。未收录的直接丢弃，而不是退回原名。
 *
 * 结果页用它给同题型的题目加区分度（「用餐人数」「座位偏好」）。但题库的
 * 槽位名有 35 种且持续增长，词表追不上——实测结果页曾显示「句型练习 · count」
 * 「自由表达 · seating_preference / position」。宁可少一个区分标签，也不能
 * 把内部标识符给学习者看。
 */
export function knownSlotLabels(slots: string[], truth?: Record<string, string>): string[] {
  return slots.filter(hasSlotLabel).map((slot) => contextualLabel(slot, truth?.[slot]) ?? slotLabel(slot))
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
  /** 学习者能懂的名字；词表未收录时为 null，调用方应只显示 value */
  label: string | null
  value: string
}

/** 角色卡：这道题里「我是谁、我有什么信息」。不是必答清单，是情境事实。 */
export function roleFacts(requiredSlots: string[], truth: Record<string, string>): RoleFact[] {
  return requiredSlots
    .filter((slot) => (truth[slot] ?? '').trim().length > 0)
    .map((slot) => ({
      slot,
      label: hasSlotLabel(slot) ? (contextualLabel(slot, truth[slot]) ?? slotLabel(slot)) : null,
      value: truth[slot].trim(),
    }))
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
