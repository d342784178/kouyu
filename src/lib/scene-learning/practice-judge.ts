/**
 * 练习题的 LLM 判定（CONTROLLED_OUTPUT / FREE_OUTPUT 共用）
 *
 * 边界（设计文档 4.10）：程序只判非语义项（LISTENING 的选项索引、提示级别、重试计数、完成率门槛），
 * 语义判定全部交给这里。**不做字符串比对**——"two nights / a couple of nights" 都是对的，
 * 口语的多样性是表达的多样性，不是信息的多样性。
 *
 * 输入契约：{purpose, requiredSlots, slotTruth, acceptedResponses, userAnswer}
 * 输出契约：{completed, missingSlots, evidence}
 *   —— 注意这里**没有** reasoning。理由由本模块用 evidence 机械拼装（见 composeReasoning）。
 *
 * 输出只判「任务是否完成」；表达质量走 normalizeEvaluationResult 的 expression 维度，
 * 不影响 completed——反馈永远存在，分数只描述表现。
 *
 * 为什么理由不交给模型写：
 *   原先 prompt 要求模型「先说你判定的依据，再说下一步可以怎么改」，实测反复编造不存在的词
 *   （学习者说 "Can we sit near the window?"，理由写成「使用了 near 而不是 ready」；
 *   换一次又写成「使用了 near 而不是 window」，而 window 学习者明明说了）。
 *   根因不是模型不听话，是**这个判定器根本没有写建议所需的信息**：它只看到槽位与真值，
 *   看不到发音、流利度、语调，却要给出「怎么改」。要写就只能虚构一个对比项。
 *   所以让模型只产出可机械验证的东西（槽位对应的原话子串），措辞交给代码。
 */
import type { LLMMessage } from '@/lib/llm'
import { SLOT_KEY } from '@/lib/scene-learning/practice-guidance'
import type { TextTranslator } from '@/i18n/translator'
import { translatePracticeEnglish } from '@/lib/i18n/default-practice-translator'

export interface JudgeInput {
  /** 这一题的交际意图（中文），判定的锚点 */
  purpose: string
  /** 必须传达的信息槽位 */
  requiredSlots: string[]
  /** 场景真值，作为上下文而不是标准答案 */
  slotTruth: Record<string, string>
  /** 正例 few-shot，不是穷举答案表 */
  acceptedResponses: string[]
  /** 学习者原话（语音识别结果） */
  userAnswer: string
  /** 对方说的话，判定语义是否接得上 */
  speakerText?: string
}

export interface JudgeOutput {
  /** 任务是否完成（信息是否传达到位） */
  completed: boolean
  /** 缺失的槽位名 */
  missingSlots: string[]
  /** 已传达的槽位 → 学习者原话里的证据（须为逐字子串） */
  evidence: Record<string, string>
  /** 是否真的拿到了判定结论；false 时不能当成「答错」 */
  evaluated: boolean
}

const SYSTEM = [
  '你是英语口语练习的判定器。你的任务只有一个：判断学习者的回答是否完成了指定的交际任务。',
  '',
  '判定规则（按顺序执行，不要跳步）：',
  '1. 先看 purpose，明确这一题要学习者传达什么信息。',
  '   speakerText 是对方的台词，只为说明这一轮谁先开口；为空表示这道题是学习者先开口（正常情况），不要理解成「对方没说话」。',
  '2. 再逐个检查 requiredSlots：每个槽位要的信息，学习者的回答里是否传达了。',
  '   - 判定的是**信息**，不是措辞。"two nights"、"a couple of nights"、"两晚" 都是同一个信息。',
  '   - 语法错误、口音、用词不地道，**不影响**槽位是否传达；这些属于表达质量，由另一个维度评价。',
  '   - slotTruth 是场景真值，只用来理解语境，**不是**要求学习者逐字复述的值。',
  '3. 再判断这句话是否真的完成了 purpose 要求的交际动作（询问 / 告知 / 请求 / 确认 / 回应）。',
  '   - 要能独立成立：学习者得说出一句在真实对话里站得住的话，不能只丢一个关键词。',
  '   - 只答一个名词、数字、地点、时间，或只把题面里的事实抄一个词（如 "London." / "CA839" / "two"），不算完成动作。',
  '   - 简短但本身构成完整回应时可以算：问姓名答 "Chen." 是完整回答，问偏好答 "Window, please." 也是回应。判据是它能否被听者直接接住，不是字数。',
  '4. completed = 动作完成 且 所有必须槽位都传达到；动作没完成或缺任何一个槽位 → completed = false。',
  '5. 对每个**已传达**的槽位，给出 evidence：从 userAnswer 里原样截取的那一段（必须是逐字子串）。',
  '   对每个**未传达**的槽位，把它列进 missingSlots。',
  '',
  '不要写自由文本理由。',
  '  这个判定器只负责「信息有没有传到」，不负责评价表达好不好、也不负责教怎么改口。',
  '  评价与建议由另一个维度基于完整上下文生成。你在这里写的任何自由文本都会被丢弃，',
  '  而为了凑出「为什么」的措辞，你只能去对比一个并不存在的标准答案——那会编造出',
  '  学习者没说过、题面也没有的词（实测出现过「使用了 near 而不是 ready」这种假话）。',
  '  所以：只输出槽位与证据，不输出理由。',
  '',
  '绝对不要做的事：',
  '- 不要只因为回答简短就判错，也不要只因为回答冗长就判对：判据是动作是否完成、信息是否齐全。',
  '- 不要在 evidence 里改写、翻译或补全学习者的原话。',
  '- 不要输出 JSON 以外的任何文字。',
].join('\n')

export function buildJudgeMessages(input: JudgeInput): LLMMessage[] {
  // speakerText 只在「对方先开口」时存在；用空串占位会让模型读到「对方说了空话」。
  // 没有就不发这个字段，语义上等于「这一轮没有对方台词」。
  const payload: Record<string, unknown> = {
    purpose: input.purpose,
    requiredSlots: input.requiredSlots,
    slotTruth: input.slotTruth,
    acceptedResponses: input.acceptedResponses,
    userAnswer: input.userAnswer,
  }
  if (input.speakerText && input.speakerText.trim()) payload.speakerText = input.speakerText
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content:
        '判定这一题：\n' +
        JSON.stringify(payload, null, 2) +
        '\n\n只输出：{"completed": true|false, "missingSlots": ["槽位名"], "evidence": {"槽位名": "从 userAnswer 原样截取的一段"}}',
    },
  ]
}

/** 从模型输出里取出 JSON；模型偶尔会包一层代码块或加一句前言 */
export function parseJudgeOutput(text: string): JudgeOutput {
  const fallback: JudgeOutput = { completed: false, missingSlots: [], evidence: {}, evaluated: false }
  if (!text) return fallback
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '')
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) return fallback
  let obj: unknown
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return fallback
  }
  const o = (obj && typeof obj === 'object' ? obj : {}) as Record<string, unknown>
  if (typeof o.completed !== 'boolean') return fallback
  const evidence: Record<string, string> = {}
  if (o.evidence && typeof o.evidence === 'object' && !Array.isArray(o.evidence)) {
    for (const [slot, quote] of Object.entries(o.evidence as Record<string, unknown>)) {
      if (typeof quote === 'string' && quote.trim()) evidence[slot] = quote.trim()
    }
  }
  return {
    completed: o.completed,
    missingSlots: Array.isArray(o.missingSlots) ? o.missingSlots.map(String) : [],
    evidence,
    evaluated: true,
  }
}

// ---------------------------------------------------------------- 理由拼装
//
// 判定理由给学习者看，所以它必须只说得出证据的话。
// 模型侧只产出 evidence（学习者原话的逐字子串），措辞由这里拼——这样理由里的每一个
// 英文片段都必然是学习者自己说过的，结构上不可能编造出「near 而不是 ready」这类假对比。
//
// 证据仍要做一次校验：模型偶尔会把 evidence 写成「改写后的版本」而不是原话。
// 不是子串的证据一律丢弃，宁可少一句引用，也不把模型的转述当成学习者的话展示。

/** 归一化：大小写、连续空白、弯引号。只用于比对，不改变展示内容。 */
function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim()
}

/** 证据是否为学习者原话的逐字子串 */
export function isVerbatimEvidence(quote: string, userAnswer: string): boolean {
  const q = normalizeForMatch(quote)
  if (!q) return false
  return normalizeForMatch(userAnswer).includes(q)
}

export interface ComposeReasoningInput {
  completed: boolean
  requiredSlots: string[]
  missingSlots: string[]
  evidence: Record<string, string>
  userAnswer: string
}

function learnerLabel(slot: string, t: TextTranslator): string | null {
  const key = SLOT_KEY[slot]
  return key ? t(`slots.${key}`) : null
}

/** Describe what is missing using only catalog labels; unknown internal names only count. */
function describeMissing(slots: string[], t: TextTranslator): string {
  const separator = t('listSeparator')
  const labels: string[] = []
  let unknown = 0
  for (const slot of slots) {
    const label = learnerLabel(slot, t)
    if (label) labels.push(label)
    else unknown += 1
  }
  if (!labels.length) return t(unknown === 1 ? 'judge.missingOne' : 'judge.missingOther', { count: unknown || 1 })
  const knownText = labels.join(separator)
  if (!unknown) return knownText
  return knownText + t(unknown === 1 ? 'judge.moreUnknownOne' : 'judge.moreUnknownOther', { count: unknown, separator })
}

/**
 * Compose learner-facing reasoning from verified slots and quotes only.
 * The caller injects the practice catalog translator; no language pair is hard-coded here.
 */
export function composeReasoning(input: ComposeReasoningInput, t: TextTranslator = translatePracticeEnglish): string {
  const { completed, requiredSlots, missingSlots, evidence, userAnswer } = input
  const verifiedSlots = requiredSlots.filter((slot) => {
    const quote = evidence[slot]
    return Boolean(quote) && isVerbatimEvidence(quote, userAnswer)
  })

  if (completed) return t('judge.completed')

  const missingList = missingSlots.length ? missingSlots : requiredSlots
  const missingText = describeMissing(missingList, t)
  const conveyed = verifiedSlots.map((slot) => learnerLabel(slot, t)).filter((x): x is string => Boolean(x))
  return conveyed.length
    ? t('judge.conveyedAndMissing', { conveyed: conveyed.join(t('listSeparator')), missing: missingText })
    : t('judge.missingThenRetry', { missing: missingText })
}
