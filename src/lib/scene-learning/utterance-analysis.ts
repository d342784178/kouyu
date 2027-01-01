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
    '请从三个层次分别判断，三层各说各的：',
    '1) 语用层 pragmatic：这句话在这个身份、关系和场合里是否得体——该不该这么说。',
    '   得体的判断交给你：结合双方身份、亲疏关系、场合正式程度和对方刚才的反应来定。',
    '   不得体就把问题写进 issue，并把同一句改说得体的英文完整句放进 betterExpression；',
    '   得体就 appropriate=true、issue 空、betterExpression 重复原句。',
    '2) 语法层：correct 表示英语写得对不对（时态、冠词、介词、主谓一致、词性、句子结构）。',
    '   语法成立就 correct=true、issue 留空。',
    '3) 表达层：natural 表示母语者会不会这样说；更好就把整句给出来。',
    '   判负时用 evidence 指出句中的那个词或短语（原样摘录），指不出位置就不必判负。',
    '另外判断语义：pass 表示这句话是否推进了本次交际目的（答非所问、跑题、只回 yes/ok 而不推进 → false）。',
    '没问题的地方如实写没问题，只返回 JSON。',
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
    '    "betterExpression": "把同一句话改说得体之后的英文完整句（原句已得体就重复原句）",',
    '    "explanation": "为什么这样说更合适（中文，40字以内）"',
    '  },',
    '  "expression": {',
    '    "correct": true/false,',
    '    "natural": true/false,',
    '    "evidence": "有问题的那个词或短语，原样摘自这句话；没有问题时填空字符串",',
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

/**
 * 语言形式的问题必须能指到这句话里的具体位置。
 *
 * 第一性原理：语法/措辞判断的是"这些词这样排对不对"，所以它一定有一个
 * 出现在句子里的落点；而"时机不对""答非所问"的判断落点在对话里，不在句子里。
 * 模型经常把后者写进语法层，界面就会出现"语法有误 + 时机不对"这种自相矛盾。
 * 靠提示词自觉不可靠，让判定可校验：指不到句中片段，就不许下这种结论。
 */
function isVerifiableAgainstSentence(evidence: string | undefined, userText: string): boolean {
  if (!evidence) return false
  const probe = evidence.trim().toLowerCase()
  if (probe.length === 0) return false
  if (!userText.toLowerCase().includes(probe)) return false
  // 把整句抄回来不算"指到位置"：那只是复述，仍然没有告诉我们哪个词有问题。
  const sentence = userText.trim().toLowerCase()
  if (probe === sentence) return false
  if (probe.length > sentence.length * 0.8) return false
  return true
}

/** 两句英文是否在"同一句改写"的意义上等价（忽略大小写、标点与空白）。 */
function sameSentence(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
  return norm(a) === norm(b)
}

/** 语用层与表达层合并进同一个 ExpressionAnalysis：UI 一处渲染，三层并列展示。 */
function mergeExpression(parsed: ParsedAnalysis, userText: string): ExpressionAnalysis {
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
  // 两层不许说同一件事：若语法层的"更好的说法"与语用层给的完全是同一句，
  // 说明它其实在复述语用建议（"Give me" 太直接），而不是发现了语言形式问题。
  // 这种重复会让界面出现"语法有误"却给不出语法错误的自相矛盾，直接降级为无结论。
  const duplicatedPragmatic = sameSentence(expression.betterExpression, pragmatic.pragmaticFix)
  // 负向判定必须有据：指不到句中片段，就退回"没有结论"，而不是给一个错误标签。
  const verifiable = isVerifiableAgainstSentence(expression.evidence, userText) && !duplicatedPragmatic
  const guarded: ExpressionAnalysis = verifiable
    ? expression
    : {
        ...expression,
        correct: expression.correct === true ? true : undefined,
        natural: expression.natural === true ? true : undefined,
        issue: undefined,
        betterExpression: undefined,
        explanation: undefined,
      }
  // 语用是否得体完全由模型判断：这里只做字段对齐，不替它改结论。
  // 曾经用代码兜底判"裸祈使句一律不得体"，那是把一个人的语感写死进代码——
  // 同伴之间、熟人之间的祈使句本来就是正常口语，规则一硬就会误判。
  //
  // 唯一要收拾的是模型自相矛盾的自述：appropriate=true 却同时给出"更得体的说法"
  // 和"语用问题"，弹层就会一边说符合场合、一边推一句改法，学生不知道要不要改。
  // 这是把同一份结论内部对齐，不是覆盖它的判断。
  const pragmaticConsistent: Partial<ExpressionAnalysis> =
    pragmatic.appropriate === true
      ? { ...pragmatic, pragmaticIssue: undefined, pragmaticFix: undefined, pragmaticExplanation: undefined }
      : pragmatic
  // 替代表达（学习更多地道表达）不在这条链路生成：
  // 它只服务于弹层，单一真源是 /api/expression-alternatives。
  return { ...guarded, ...pragmaticConsistent, alternatives: [] }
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
  const expression = mergeExpression(parsed, userText)
  // status 是三层结论的汇总，不是只看语义的开关。
  // 只按 semanticPass 定 status，会出现"气泡打 ✓、点开说身份或场合不合适"的矛盾：
  // 学生收到的是一句"没问题"的确认，那条待改的建议就白给了。
  const hasLanguageIssue =
    expression.appropriate === false ||
    expression.correct === false ||
    expression.natural === false ||
    Boolean(expression.issue) ||
    Boolean(expression.pragmaticIssue)
  return {
    id: newId(),
    userText,
    semanticPass,
    reason: parsed.reason,
    hint: parsed.hint,
    expression,
    pronunciation,
    pronunciationBasis,
    recordingUrl,
    evaluated: true,
    status: semanticPass && !hasLanguageIssue ? 'pass' : 'warn',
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

