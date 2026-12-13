/**
 * 统一评估契约（单一真值来源）
 *
 * 第一性原理：口语评估无论发生在"练习题""跟读"还是"AI 对话"阶段，
 * 本质上都是在回答同一个问题——"学习者这句话达到交际目的了吗、表达得好吗"。
 * 既然是同一个问题，就应该只有一个答案结构、一个归一化规则。
 *
 * 旧实现三套 API 各自定义返回格式，甚至出现"词匹配 0.6 就报发音正确"的
 * 虚假反馈。本模块定义唯一契约 + 唯一归一化函数，所有评估入口共用。
 */

export interface EvaluationDimensions {
  /** 语义（是否达到交际目的）0-100 */
  meaning: number
  /** 表达（语法与地道度）0-100 */
  expression: number
  /** 发音 0-100，无音频时缺省 */
  pronunciation?: number
}

/** 语法/地道度的显式判定（未评估时全部缺省，UI 不得据此展示红绿标签） */
export interface EvaluationDetail {
  /** 语义层判断理由（为什么算/不算达成交际目的），与语法问题分开存放 */
  reason?: string
  grammarCorrect?: boolean
  natural?: boolean
  explanation?: string
}

/** 统一的评估结果——所有评估 API 的唯一返回契约 */
export interface EvaluationResult {
  /**
   * 是否真的拿到了评估结论。
   * 空响应 / JSON 解析失败时为 false：此时 passed 没有意义，
   * UI 必须显示"未生成分析"，而不是把缺省分数当成"评估为差"。
   */
  evaluated: boolean
  passed: boolean
  score: number
  dimensions: EvaluationDimensions
  feedback: {
    issue?: string
    betterExpression?: string
    alternatives?: { expression: string; scenario: string }[]
  }
  detail: EvaluationDetail
  evidence: {
    source: 'llm' | 'speech' | 'hybrid'
    raw?: string
  }
}

/** 归一化选项 */
export interface NormalizeEvaluationOptions {
  source?: 'llm' | 'speech' | 'hybrid'
  /** LLM 解析失败时的兜底通过值 */
  fallbackPass?: boolean
  /** 兜底理由 */
  fallbackIssue?: string
  /** 保留原始文本用于溯源 */
  raw?: string
  /** 调用方已知本次没有拿到评估结论时显式传入 false，避免把空结构当成"评估为差" */
  evaluated?: boolean
}

const clamp = (n: unknown, fb = 0): number => {
  const v = typeof n === 'number' ? n : Number(n)
  return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : fb
}

/**
 * 把任意评估来源的返回结构归一化为 EvaluationResult。
 * 三种来源的结构差异在入口处一次性抹平，下游只认识统一契约。
 * - LLM 对话结构：{ pass, reason, expression: { correct, natural, ... } }
 * - 简洁判定结构：{ isCorrect, feedback }
 * - 维度结构：{ passed, dimensions: { meaning, expression, pronunciation } }
 */
export function normalizeEvaluationResult(
  raw: unknown,
  opts: NormalizeEvaluationOptions = {}
): EvaluationResult {
  const source = opts.source ?? 'llm'
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  // 是否真的拿到了评估结论：空响应/解析失败时，不能伪装成"评估为差"
  const hasJudgement =
    obj.pass !== undefined ||
    obj.isCorrect !== undefined ||
    obj.passed !== undefined ||
    (obj.expression !== undefined && typeof obj.expression === 'object' && obj.expression !== null) ||
    (obj.dimensions !== undefined && typeof obj.dimensions === 'object' && obj.dimensions !== null)
  const evaluated = opts.evaluated ?? hasJudgement

  if (!evaluated) {
    return {
      evaluated: false,
      passed: false,
      score: 0,
      dimensions: { meaning: 0, expression: 0 },
      feedback: {},
      detail: {},
      evidence: { source, raw: opts.raw },
    }
  }

  // 通过值：兼容 pass / isCorrect / passed 三种字段名
  const passedRaw = obj.pass ?? obj.isCorrect ?? obj.passed ?? opts.fallbackPass ?? false
  const passed = Boolean(passedRaw)

  // 维度：优先显式 dimensions，其次从表达分析推导，最后按通过值兜底
  const dimsRaw = (obj.dimensions && typeof obj.dimensions === 'object'
    ? obj.dimensions
    : {}) as Record<string, unknown>
  const exprRaw = (obj.expression && typeof obj.expression === 'object'
    ? obj.expression
    : {}) as Record<string, unknown>

  const hasExplicitDims = Object.keys(dimsRaw).length > 0
  const meaning = hasExplicitDims
    ? clamp(dimsRaw.meaning, passed ? 100 : 0)
    : passed ? 95 : 30
  const expression = hasExplicitDims
    ? clamp(dimsRaw.expression, passed ? 90 : 40)
    : exprRaw.natural !== undefined || exprRaw.correct !== undefined
      ? clamp((Boolean(exprRaw.correct) ? 60 : 30) + (Boolean(exprRaw.natural) ? 40 : 0))
      : passed ? 90 : 40
  const pronunciation = hasExplicitDims && dimsRaw.pronunciation !== undefined
    ? clamp(dimsRaw.pronunciation)
    : obj.pronunciationScore !== undefined
      ? clamp(obj.pronunciationScore)
      : undefined

  const dimensions: EvaluationDimensions = { meaning, expression }
  if (pronunciation !== undefined) dimensions.pronunciation = pronunciation

  // 综合分：有发音则三维等权，否则语义与表达等权
  const score = pronunciation !== undefined
    ? clamp((meaning + expression + pronunciation) / 3)
    : clamp((meaning + expression) / 2)

  // 反馈：issue / betterExpression / alternatives 三种来源合并
  // issue 只取"问题"语义的字段；obj.reason 是语义通过与否的理由，混用会让"问题"栏出现表扬句
  const issue = firstString(obj.issue, exprRaw.issue, obj.feedback, opts.fallbackIssue)
  const betterExpression = firstString(obj.betterExpression, exprRaw.betterExpression)
  const alternatives = extractAlternatives(exprRaw.alternatives ?? obj.alternatives)

  // 显式判定：只有 LLM 真的给了布尔值才保留，缺失一律 undefined（UI 不展示红绿标签）
  const detail: EvaluationDetail = {
    reason: firstString(obj.reason),
    grammarCorrect: typeof exprRaw.correct === 'boolean' ? exprRaw.correct : undefined,
    natural: typeof exprRaw.natural === 'boolean' ? exprRaw.natural : undefined,
    explanation: firstString(exprRaw.explanation, obj.explanation),
  }

  return {
    evaluated: true,
    passed,
    score,
    dimensions,
    feedback: { issue, betterExpression, alternatives },
    detail,
    evidence: { source, raw: opts.raw },
  }
}

function firstString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}

function extractAlternatives(raw: unknown): { expression: string; scenario: string }[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({ expression: String(a.expression ?? ''), scenario: String(a.scenario ?? '') }))
    .filter((a) => a.expression.length > 0)
    .slice(0, 4)
}

/**
 * 从 LLM 返回文本提取 JSON 并归一化。
 * 括号配平由 utterance.ts 的 extractJsonObject 提供，避免贪婪正则误匹配。
 */
export function evaluationFromLLMText(
  text: string,
  extractor: (t: string) => Record<string, unknown> | null,
  opts: Omit<NormalizeEvaluationOptions, 'source' | 'raw'> = {}
): EvaluationResult {
  const parsed = extractor(text)
  return normalizeEvaluationResult(parsed, { ...opts, source: 'llm', raw: text })
}
