/**
 * 练习题的 LLM 判定（CONTROLLED_OUTPUT / FREE_OUTPUT 共用）
 *
 * 边界（设计文档 4.10）：程序只判非语义项（LISTENING 的选项索引、提示级别、重试计数、完成率门槛），
 * 语义判定全部交给这里。**不做字符串比对**——"two nights / a couple of nights" 都是对的，
 * 口语的多样性是表达的多样性，不是信息的多样性。
 *
 * 输入契约：{purpose, requiredSlots, slotTruth, acceptedResponses, userAnswer}
 * 输出契约：{completed, missingSlots, reasoning}
 *
 * 输出只判「任务是否完成」；表达质量走 normalizeEvaluationResult 的 expression 维度，
 * 不影响 completed——反馈永远存在，分数只描述表现。
 */
import type { LLMMessage } from '@/lib/llm'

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
  /** 判定理由（给学习者看，必须说明「为什么」） */
  reasoning: string
  /** 是否真的拿到了判定结论；false 时不能当成「答错」 */
  evaluated: boolean
}

const SYSTEM = [
  '你是英语口语练习的判定器。你的任务只有一个：判断学习者的回答是否完成了指定的交际任务。',
  '',
  '判定规则（按顺序执行，不要跳步）：',
  '1. 先看 purpose，明确这一题要学习者传达什么信息。',
  '2. 再逐个检查 requiredSlots：每个槽位要的信息，学习者的回答里是否传达了。',
  '   - 判定的是**信息**，不是措辞。"two nights"、"a couple of nights"、"两晚" 都是同一个信息。',
  '   - 语法错误、口音、用词不地道，**不影响**槽位是否传达；这些属于表达质量，由另一个维度评价。',
  '   - slotTruth 是场景真值，只用来理解语境，**不是**要求学习者逐字复述的值。',
  '3. 所有必须槽位都传达到 → completed = true；缺任何一个 → completed = false，并列出缺失的槽位名。',
  '4. reasoning 用中文写一到两句：先说你判定的依据，再说下一步可以怎么改（如果没完成）。',
  '',
  '绝对不要做的事：',
  '- 不要因为回答简短就判错（"Chen." 在问姓名的场合是完整的回答）。',
  '- 不要因为回答冗长就判对（信息缺了就是缺了）。',
  '- 不要输出 JSON 以外的任何文字。',
].join('\n')

export function buildJudgeMessages(input: JudgeInput): LLMMessage[] {
  const payload = {
    purpose: input.purpose,
    requiredSlots: input.requiredSlots,
    slotTruth: input.slotTruth,
    acceptedResponses: input.acceptedResponses,
    userAnswer: input.userAnswer,
    speakerText: input.speakerText ?? '',
  }
  return [
    { role: 'system', content: SYSTEM },
    {
      role: 'user',
      content:
        '判定这一题：\n' +
        JSON.stringify(payload, null, 2) +
        '\n\n只输出：{"completed": true|false, "missingSlots": ["槽位名"], "reasoning": "中文理由"}',
    },
  ]
}

/** 从模型输出里取出 JSON；模型偶尔会包一层代码块或加一句前言 */
export function parseJudgeOutput(text: string): JudgeOutput {
  const fallback: JudgeOutput = { completed: false, missingSlots: [], reasoning: '', evaluated: false }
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
  return {
    completed: o.completed,
    missingSlots: Array.isArray(o.missingSlots) ? o.missingSlots.map(String) : [],
    reasoning: typeof o.reasoning === 'string' ? o.reasoning.trim() : '',
    evaluated: true,
  }
}
