import type { ExpressionAnalysis, BetterExpression } from '@/types'

export type PronunciationBasis = 'self' | 'target'

/** 归一化文本用于比对：小写、去标点、合并空白 */
export function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:'"()\[\]{}\-—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 词级重合率（0-1），用于判断用户是否基本照读了目标句 */
export function wordOverlapRatio(a: string, b: string): number {
  const aw = normalizeForCompare(a).split(' ').filter(Boolean)
  const bw = normalizeForCompare(b).split(' ').filter(Boolean)
  if (aw.length === 0 || bw.length === 0) return 0
  const setB = new Set(bw)
  const matched = aw.filter((w) => setB.has(w)).length
  return matched / Math.max(aw.length, bw.length)
}

/**
 * 选择发音评估的对齐基准。
 * 第一性原理：自由回答没有标准答案，只能拿用户自己识别出的文本做自对齐；
 * 当用户表达与某个目标句高度重合（>= threshold）时视为跟读，用目标句对齐。
 */
export function pickPronunciationReference(
  userText: string,
  references: string[],
  threshold = 0.8
): { text: string; basis: PronunciationBasis } {
  let bestText = userText
  let bestRatio = 0
  for (const ref of references) {
    if (!ref) continue
    const ratio = wordOverlapRatio(userText, ref)
    if (ratio > bestRatio) {
      bestRatio = ratio
      bestText = ref
    }
  }
  return bestRatio >= threshold
    ? { text: bestText, basis: 'target' }
    : { text: userText, basis: 'self' }
}

/**
 * 归一化表达分析。
 *
 * 第一性原理：没有判定就是没有判定。旧实现接受 fallbackPass，在字段缺失时
 * 按"这一轮是否通过"反推语法正确/表达地道——那等于用一个维度覆盖另一个维度，
 * 学生看到的是凭空生成的"语法正确"标签。缺失一律留空，由 UI 决定不渲染。
 */
export function normalizeExpressionAnalysis(
  raw: ExpressionAnalysis | undefined
): ExpressionAnalysis {
  if (!raw) {
    return { alternatives: [] }
  }
  return {
    correct: typeof raw.correct === 'boolean' ? raw.correct : undefined,
    natural: typeof raw.natural === 'boolean' ? raw.natural : undefined,
    issue: raw.issue,
    betterExpression: raw.betterExpression,
    explanation: raw.explanation,
    evidence: raw.evidence,
    appropriate: typeof raw.appropriate === 'boolean' ? raw.appropriate : undefined,
    pragmaticIssue: raw.pragmaticIssue,
    pragmaticFix: raw.pragmaticFix,
    pragmaticExplanation: raw.pragmaticExplanation,
    alternatives: Array.isArray(raw.alternatives) ? raw.alternatives : [],
  }
}

/**
 * 把 LLM 返回的任意结构安全归一化为 ExpressionAnalysis。
 * 单一真源：ai-dialogue 与自由练习分析 API 共用，避免两处规则漂移。
 */
export function normalizeExpression(raw: unknown): ExpressionAnalysis {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const alternatives: BetterExpression[] = Array.isArray(obj.alternatives)
    ? (obj.alternatives as unknown[])
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          expression: String(a.expression ?? ''),
          scenario: String(a.scenario ?? ''),
        }))
        .filter((a) => a.expression.length > 0)
        .slice(0, 4)
    : []

  return {
    correct: typeof obj.correct === 'boolean' ? obj.correct : undefined,
    natural: typeof obj.natural === 'boolean' ? obj.natural : undefined,
    issue: obj.issue ? String(obj.issue) : undefined,
    betterExpression: obj.betterExpression ? String(obj.betterExpression) : undefined,
    explanation: obj.explanation ? String(obj.explanation) : undefined,
    evidence: obj.evidence ? String(obj.evidence) : undefined,
    alternatives,
  }
}

/** 极短音频（<10KB）降级：不做发音评估 */
export const MIN_PCM_BYTES_FOR_ASSESSMENT = 10 * 1024

/**
 * 从 LLM 返回文本中提取目标 JSON 对象。
 * 推理模型常在 JSON 前后附带思考文字或多个对象，贪婪正则 /\{[\s\S]*\}/ 会误匹配。
 * 用括号配平（跳过字符串内的括号）逐个候选解析，返回第一个含指定键的对象。
 */
export function extractJsonObject<T = Record<string, unknown>>(
  text: string,
  requiredKey = 'pass'
): T | null {
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '{') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < text.length; i++) {
      const ch = text[i]
      if (inString) {
        if (escaped) { escaped = false; continue }
        if (ch === '\\') { escaped = true; continue }
        if (ch === '"') inString = false
        continue
      }
      if (ch === '"') { inString = true; continue }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          try {
            const obj = JSON.parse(text.slice(start, i + 1))
            if (obj && typeof obj === 'object' && requiredKey in obj) return obj as T
          } catch { /* 非目标片段，继续找下一个候选 */ }
          break
        }
      }
    }
  }
  return null
}
