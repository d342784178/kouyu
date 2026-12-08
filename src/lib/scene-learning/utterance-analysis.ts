import type { ExpressionAnalysis, UtteranceAnalysis, PronunciationAssessmentResult } from '@/types'
import { extractJsonObject, normalizeExpression } from './utterance'
import { difficultyRubric, formatDialogueForPrompt, selectHistoryWindow, type DialogueContext } from './utterance-context'

/**
 * 单句分析的提示词与结果归一化（服务端唯一真源）。
 *
 * 第一性原理：一次点评只回答三个互不替代的问题——
 *   1. 语用：这个身份、这层关系、这个场合，该不该这么说；
 *   2. 语法：这句话的英语写对了吗；
 *   3. 表达：母语者会怎么说。
 * 旧实现只答后两个，于是"对上级用祈使句"这种最典型的错误永远判不出来，
 * 反而因为句子语法没错而被标成"表达地道"。
 *
 * 归一化必须诚实：模型没给结论就标记 evaluated=false，
 * 绝不用 true 兜底——那会把"没分析出来"伪装成"全对"。
 */

export interface AnalysisPromptInput extends DialogueContext {
  userText: string
  aiMessage?: string
  aiResponse?: string
  conversationHistory?: { role: string; content: string }[]
}

export function buildAnalysisSystemPrompt(context: DialogueContext): string {
  return [
    '你是英语口语教练，正在点评学习者在一次角色扮演对话里说的这一句话。',
    '学习者扮演：' + (context.userRole || '（未指定）') + '；你（AI）扮演：' + (context.aiRole || '（未指定）') + '。',
    context.dialogueGoal ? '本次交际目的：' + context.dialogueGoal + '。' : '',
    context.sceneContext ? '场景：' + context.sceneContext + '。' : '',
    difficultyRubric(context.difficultyLevel),
    '',
    '请从三个层次分别判断，三层互不替代：',
    '1) 语用层 pragmatic：这句话放在这个身份、这层关系和这个场合里，该不该这么说。',
    '   - 对上级、陌生人、服务人员用祈使句/命令式/过于直接的说法 → appropriate=false；',
    '   - 身份错位（说了本该对方说的台词、越权替对方决定）→ appropriate=false；',
    '   - 场合不符（闲聊里用公文体、正式场合用俚语）→ appropriate=false；',
    '   - 语用层只看"该不该这么说"，语法对错交给第 2 层，不要混在一起。',
    '2) 语法层：correct 语法是否正确；issue 指出最关键的一处错误。',
    '3) 表达层：natural 表达是否地道；betterExpression 给出母语者真会说的完整句子。',
    '另外判断语义：pass 表示这句话是否推进了本次交际目的（答非所问、跑题、只回 yes/ok 而不推进 → false）。',
    '',
    '硬性要求：',
    '1) 只根据给出的身份、目的、历史与这一句判断，不虚构历史里没有的信息；',
    '2) 不要为了显得有产出而编造问题：这一层没问题就把对应字段写成空字符串，betterExpression 重复原句；',
    '3) 各层结论必须互相一致（pass=false 时 reason 要说明缺什么，hint 要说下一句该怎么补）；',
    '4) 只返回 JSON，不要任何其他内容。',
  ].filter(Boolean).join('\n')
}

export function buildAnalysisJsonShape(): string {
  return [
    '{',
    '  "pass": true/false,',
    '  "reason": "判断理由（中文，40字以内，要具体到这句话）",',
    '  "hint": "pass 为 false 时告诉学习者下一句该说什么（中文，50字以内）",',
    '  "pragmatic": {',
    '    "appropriate": true/false,',
    '    "issue": "语用问题（中文，40字以内；没问题填空字符串）",',
    '    "betterExpression": "更得体的英文完整句（原句已得体就重复原句）",',
    '    "explanation": "为什么这样说更合适（中文，40字以内）"',
    '  },',
    '  "expression": {',
    '    "correct": true/false,',
    '    "natural": true/false,',
    '    "issue": "语法或用词问题（中文，40字以内；没问题填空字符串）",',
    '    "betterExpression": "最推荐的一句更地道英文说法（原句已经很好就重复原句）",',
    '    "explanation": "为什么这么改（中文，40字以内）"',
    '  }',
    '}',
  ].join('\n')
}

export function buildAnalysisUserPrompt(input: AnalysisPromptInput): string {
  const history = selectHistoryWindow(input.conversationHistory ?? [], { recent: 8 })
  const historyText = formatDialogueForPrompt(history, input)
  return [
    input.aiMessage ? '对方在这句之前说：' + input.aiMessage : '',
    historyText ? '对话历史：\n' + historyText : '',
    '学习者这一句说：' + input.userText,
    input.aiResponse ? '对方听完这句之后的回应：' + input.aiResponse : '',
    input.aiResponse
      ? '（若对方没听懂、反问、或答非所问，说明这句没达成目的，pass 应为 false）'
      : '',
  ].filter(Boolean).join('\n\n')
}

export interface BuildAnalysisInput {
  userText: string
  /** LLM 原始返回文本 */
  raw: string
  pronunciation?: PronunciationAssessmentResult
  pronunciationBasis?: 'self' | 'target'
  recordingUrl?: string
  /** 可注入，便于单测 */
  newId?: () => string
}

interface ParsedAnalysis {
  pass?: boolean
  reason?: string
  hint?: string
  pragmatic?: unknown
  expression?: unknown
}

/** 语用层与表达层合并进同一个 ExpressionAnalysis：UI 一处渲染，三层并列展示。 */
function mergeExpression(parsed: ParsedAnalysis): ExpressionAnalysis {
  const expression = parsed.expression ? normalizeExpression(parsed.expression) : { alternatives: [] as [] }
  const pragmaticRaw = (parsed.pragmatic && typeof parsed.pragmatic === 'object'
    ? parsed.pragmatic
    : null) as Record<string, unknown> | null
  const pragmatic: Partial<ExpressionAnalysis> = pragmaticRaw
    ? {
        appropriate:
          typeof pragmaticRaw.appropriate === 'boolean' ? pragmaticRaw.appropriate : undefined,
        pragmaticIssue: pragmaticRaw.issue ? String(pragmaticRaw.issue) : undefined,
        pragmaticFix: pragmaticRaw.betterExpression ? String(pragmaticRaw.betterExpression) : undefined,
        pragmaticExplanation: pragmaticRaw.explanation ? String(pragmaticRaw.explanation) : undefined,
      }
    : {}
  // 替代表达（学习更多地道表达）不在这条链路生成：
  // 它只服务于弹层，单一真源是 /api/expression-alternatives。
  return { ...expression, ...pragmatic, alternatives: [] }
}

export function buildUtteranceAnalysis(input: BuildAnalysisInput): UtteranceAnalysis {
  const { userText, raw, pronunciation, pronunciationBasis, recordingUrl } = input
  const newId = input.newId ?? (() => 'utt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7))
  const parsed = extractJsonObject<ParsedAnalysis>(raw, 'pass')

  // 解析失败 = 没有结论。绝不能填 true 冒充"语法正确、表达地道"，
  // 也不能让 status 落成 'pass'——那是在给学生一个不存在的满分。
  if (!parsed) {
    return {
      id: newId(),
      userText,
      semanticPass: false,
      expression: { alternatives: [] },
      pronunciation,
      pronunciationBasis,
      recordingUrl,
      evaluated: false,
      status: 'unknown',
    }
  }

  const semanticPass = parsed.pass === true
  return {
    id: newId(),
    userText,
    semanticPass,
    reason: parsed.reason,
    hint: parsed.hint,
    expression: mergeExpression(parsed),
    pronunciation,
    pronunciationBasis,
    recordingUrl,
    evaluated: true,
    status: semanticPass ? 'pass' : 'warn',
  }
}

export interface PronunciationCarrier {
  pronunciationAssessment?: PronunciationAssessmentResult
  recordingUrl?: string
}

/**
 * 把发音评估挂到文本分析结果上。
 *
 * 第一性原理：发音与文本是两条独立链路，触发时机也不同——发音必须在采集那一刻
 * 就送去评估（音频是瞬时资源，过后拿不到），文本分析现在改成点击才跑。
 * 所以文本分析回来时必须主动把已存在的发音结果接上，否则点开弹层发音页永远是空的。
 * 反过来，文本分析失败也不能把发音一起丢掉：没结论的只有文本那一半。
 */
export function attachPronunciation(
  analysis: UtteranceAnalysis | null,
  carrier: PronunciationCarrier,
  userText: string,
  newId?: () => string,
): UtteranceAnalysis {
  if (!analysis) {
    return {
      id: newId ? newId() : 'utt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      userText,
      semanticPass: false,
      expression: { alternatives: [] },
      pronunciation: carrier.pronunciationAssessment,
      recordingUrl: carrier.recordingUrl,
      evaluated: false,
      status: 'unknown',
    }
  }
  return {
    ...analysis,
    pronunciation: analysis.pronunciation ?? carrier.pronunciationAssessment,
    recordingUrl: analysis.recordingUrl ?? carrier.recordingUrl,
  }
}

