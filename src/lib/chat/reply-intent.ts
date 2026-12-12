import { extractJsonObject } from '@/lib/scene-learning/utterance'
import {
  formatDialogueForPrompt,
  selectHistoryWindow,
  type DialogueContext,
} from '@/lib/scene-learning/utterance-context'

/**
 * AI 回复的意图分析（💡）：数据契约 + 提示词 + 请求组装，L0 唯一真源。
 *
 * 第一性原理：翻译回答"对方说了什么"，本功能回答"对方想要什么、我怎么接"。
 * 一次分析产出两层——意图摘要（1 秒读懂他在等什么）与多角度回复建议。
 * 角度必须是**策略差异**而非措辞差异：同一句给三个同义改写，等于没给选择。
 *
 * 服务端 route 直接 import 这里的 prompt 与解析（utterance-analysis 同模式）；
 * 页面不得自己截历史、自己拼上下文——窗口策略的唯一真源在 buildReplyIntentRequest。
 */

export type ReplyAngleKey = 'direct' | 'confirm' | 'expand' | 'followup'

/**
 * 一句建议：英文原句 + 它的中文意思。
 *
 * 译文必须与句子同源产出（同一次 LLM 调用），不能事后调 /api/translate：
 * 这些英文是模型刚刚生成的，除了它自己没人知道这句想表达什么；
 * 事后翻译既多一次往返、又多一套缓存，还会在「策略意图」与「字面意思」之间错位。
 */
export interface ReplyExample {
  /** 可直接说出口的英文 */
  text: string
  /** 这句英文的中文意思；模型漏给时为空串（句子仍保留，理由见 parseReplyIntent） */
  translation: string
}

export interface ReplyAngle {
  key: ReplyAngleKey
  /** 中文策略名（来自 ANGLE_LABEL，模型不产） */
  title: string
  /** 中文一句话：这策略干什么、何时用 */
  hint: string
  /** 2–3 句可直接说出口的英文，每句带中文意思 */
  examples: ReplyExample[]
}

export interface ReplyIntentSummary {
  /** 句型/意图类型标签，如「是非问句」「要信息」 */
  tag: string
  /** 他在等什么 + 潜台词（≤60 中文字） */
  line: string
}

export interface ReplyIntent {
  /** 消息 id（客户端回填，模型不产出） */
  id: string
  /**
   * 被分析的那句 AI 回复原文（客户端回填，模型不产出）。
   *
   * 与 aiTranslation 配对出现：译文是对**这段文字**的翻译，两者分开取用就会出现
   * 「原句是 A、译文在说 B」。面板要把原句摆出来，用户才能核对译文准不准。
   */
  sourceText: string
  /**
   * 被分析的那句 AI 回复的中文翻译；模型漏给时为空串（面板不渲染这一块）。
   *
   * 与 summary 并列而非嵌进 summary：它描述的是**原句本身**，
   * summary 是对原句的解读（他在等什么）。混在一起后，将来做
   * 「原句 / 解读」分别折叠时就得从一句话里再拆开。
   */
  aiTranslation: string
  summary: ReplyIntentSummary
  angles: ReplyAngle[]
}

/** 模型产出的原始形状：没有 id 与原文，两者都由客户端 store 从请求体回填。 */
export type RawReplyIntent = Omit<ReplyIntent, 'id' | 'sourceText'>

/** 请求体：历史已在 L0 截好（调用方传全量会话，窗口在组装时统一施加）。 */
export interface ReplyIntentRequest {
  aiText: string
  history: { role: string; content: string }[]
  sceneContext?: string
  userRole?: string
  aiRole?: string
  dialogueGoal?: string
  difficultyLevel?: string
}

/**
 * 四个固定角度：标题与副标只从这里来，模型只产 key 与例句。
 * 这样"策略叫什么、干什么用"不会被模型的措辞带跑，两页展示也永远一致。
 */
export const ANGLE_LABEL: Record<ReplyAngleKey, { title: string; hint: string }> = {
  direct: { title: '直接回答', hint: '正面给出对方要的信息，最快解开这个问题' },
  confirm: { title: '确认澄清', hint: '先复述确认对方要什么再答，指令含糊或没听清时用' },
  expand: { title: '补充展开', hint: '在答案上多给一点，让对方有话可接' },
  followup: { title: '反问推进', hint: '答完反抛一个问题，把对话继续推下去' },
}

const ANGLE_KEYS = Object.keys(ANGLE_LABEL) as ReplyAngleKey[]

export function buildReplyIntentSystemPrompt(context: DialogueContext): string {
  // 缺身份时不硬编角色，退回通用口语口径——expression-alternatives/route.ts:45-47 同款兜底。
  const identity =
    context.userRole || context.aiRole
      ? '学习者扮演：' + (context.userRole || '（未指定）') + '；AI 搭档扮演：' + (context.aiRole || '（未指定）') + '。'
      : '未指定双方身份：按通用日常口语的语域给建议。'
  return [
    '你是英语口语教练的分析模块：学习者正在回看角色扮演对话里 AI 搭档刚说的一条回复，要决定自己怎么接。',
    identity,
    context.sceneContext ? '场景：' + context.sceneContext + '。' : '',
    context.dialogueGoal ? '本次交际目的：' + context.dialogueGoal + '。' : '',
    context.difficultyLevel === 'easy'
      ? '学习者水平 easy：建议用简单词和短句，不出现生僻习语。'
      : context.difficultyLevel === 'hard'
        ? '学习者水平 hard：建议要语域得体、接近母语者的自然表达。'
        : '',
    '',
    '请产出三层：',
    '0) aiTranslation：把「AI 刚才说」那一句原句译成自然中文（一句话，不要逐词直译，',
    '   不要加解释或括号补充）。',
    '1) summary 意图摘要：',
    '   tag 是这条回复的句型/意图标签（中文，10 字以内，如「是非问句」「要信息」）；',
    '   line 用两段话说清：先说他在等什么，再一句话点破潜台词，中间用句号隔开',
    '   （中文，60 字以内）。直接写内容，不要输出任何方括号、占位符或标签，不要重复 tag。',
    '2) angles 回复建议：从 direct / confirm / expand / followup 四个角度里选 3 个，',
    '   每组 2-3 句学习者能直接说出口的英文，每句都配一句它的中文意思（translation）。',
    '   translation 说这句英文在实际语境里表达什么，不是逐词直译；不要写成「这句话的意思是…」。',
    '硬要求：',
    '- 四个角度是策略差异不是措辞差异：三组若是同一句话的同义改写即为失败。',
    '- 英文句必须保留这条回复与历史里出现的事实（名字、日期、房型、航班号等），绝不编造。',
    '- 建议要符合上面的身份关系与语域，不得越过（对上级/服务人员不用命令式）。',
    '- 只返回 JSON，不要任何其他文字。',
  ].filter(Boolean).join('\n')
}

export function buildReplyIntentJsonShape(): string {
  return [
    '{',
    '  "aiTranslation": "AI 刚才那句原句的中文意思（中文，一句话）",',
    '  "summary": {',
    '    "tag": "句型/意图标签（中文，10字以内）",',
    '    "line": "他在等什么 + 潜台词（中文，60字以内）"',
    '  },',
    '  "angles": [',
    '    { "key": "direct", "examples": [{ "text": "英文句1", "translation": "它的中文意思" }] },',
    '    { "key": "confirm", "examples": [{ "text": "英文句1", "translation": "它的中文意思" }] },',
    '    { "key": "expand", "examples": [{ "text": "英文句1", "translation": "它的中文意思" }] },',
    '    { "key": "followup", "examples": [{ "text": "英文句1", "translation": "它的中文意思" }] }',
    '  ]',
    '}',
    'key 只能是 direct / confirm / expand / followup，从中选 3 个；每组 examples 给 2-3 句英文。',
    // 示例必须给满四组：只列三组时模型倾向照抄示例，followup（反问推进）
    // 因此长期不会被选中，四个角度的多样性打折——这是 prompt 质量问题，不是错误。
    '示例里四组都写了，是为了让你看到四组都可以用；实际只需返回其中 3 组。',
  ].join('\n')
}

export function buildReplyIntentUserPrompt(request: ReplyIntentRequest): string {
  const context: DialogueContext = {
    sceneContext: request.sceneContext,
    userRole: request.userRole,
    aiRole: request.aiRole,
    dialogueGoal: request.dialogueGoal,
    difficultyLevel: request.difficultyLevel,
  }
  // 历史已在 buildReplyIntentRequest 截好并带角色名，这里只负责排版，不再截。
  const historyText = formatDialogueForPrompt(request.history, context)
  return [
    historyText ? '对话历史：\n' + historyText : '',
    'AI 刚才说：' + request.aiText,
    '针对这条回复，按 JSON 结构返回意图摘要与 3 组回复建议。',
  ].filter(Boolean).join('\n\n')
}

interface ParsedAngle {
  key?: unknown
  examples?: unknown
}

/** 模型可能把一句写成字符串（旧形状）或 { text, translation }（新形状），两种都收。 */
function parseExample(item: unknown): ReplyExample | null {
  if (typeof item === 'string') {
    const text = item.trim()
    // 纯字符串没有译文：句子仍然可用（能复制、能朗读、能发送），
    // 只是少一行中文——比整组丢掉好。
    return text ? { text, translation: '' } : null
  }
  if (!item || typeof item !== 'object') return null
  const { text, translation } = item as { text?: unknown; translation?: unknown }
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed) return null
  return {
    text: trimmed,
    translation: typeof translation === 'string' ? translation.trim().slice(0, 120) : '',
  }
}

/**
 * 解析模型返回。失败一律返回 null（服务端转 502）：
 * 解析不出结构时绝不能兜底造一个空摘要——那会把"没分析出来"伪装成"他什么都没等"。
 */
export function parseReplyIntent(raw: string): RawReplyIntent | null {
  const parsed = extractJsonObject<{ aiTranslation?: unknown; summary?: unknown; angles?: unknown }>(
    raw,
    'summary',
  )
  if (!parsed) return null

  // 原句译文缺失不算失败：摘要与建议本身仍然完整，缺一块中文不该让整次分析作废
  // （与 summary 缺失不同——那是核心结论没了）。
  const aiTranslation =
    typeof parsed.aiTranslation === 'string' ? parsed.aiTranslation.trim().slice(0, 300) : ''

  const summaryRaw = parsed.summary
  if (!summaryRaw || typeof summaryRaw !== 'object') return null
  const { tag, line } = summaryRaw as { tag?: unknown; line?: unknown }
  if (typeof tag !== 'string' || typeof line !== 'string') return null
  // 长度上限是止损线，不是排版偏好：prompt 里写的是「10 字以内 / 60 字以内」，
  // 模型越界时摘要卡会被撑成多行（面板是 leading-relaxed 段落），把「一句话说清」
  // 变成一小段。闸门对「空」很严、对「超长」零防护是不对称的，这里补上。
  const trimmedTag = tag.trim().slice(0, 40)
  const trimmedLine = line.trim().slice(0, 200)
  if (!trimmedTag || !trimmedLine) return null
  if (!Array.isArray(parsed.angles)) return null

  const angles: ReplyAngle[] = []
  const seen = new Set<ReplyAngleKey>()
  for (const item of parsed.angles) {
    if (!item || typeof item !== 'object') continue
    const { key, examples } = item as ParsedAngle
    if (typeof key !== 'string' || !ANGLE_KEYS.includes(key as ReplyAngleKey)) continue
    if (!Array.isArray(examples)) continue
    const parsedExamples = examples
      .map(parseExample)
      .filter((s): s is ReplyExample => s !== null)
      .slice(0, 3)
    if (parsedExamples.length === 0) continue
    const angleKey = key as ReplyAngleKey
    if (seen.has(angleKey)) continue
    seen.add(angleKey)
    angles.push({
      key: angleKey,
      title: ANGLE_LABEL[angleKey].title,
      hint: ANGLE_LABEL[angleKey].hint,
      examples: parsedExamples,
    })
  }

  // 角度少于 2 视为失败：只给一组建议等于没给选择，宁可让用户重试（评审 Q2 认可严格闸门）。
  if (angles.length < 2) return null
  return { aiTranslation, summary: { tag: trimmedTag, line: trimmedLine }, angles }
}

/**
 * 组装请求体（请求组装唯一真源）。
 *
 * 页面只传"完整会话 + 目标 id + 身份上下文"，窗口与角色名格式都收敛在这里：
 * 各自截历史会让两页给模型看到的上下文悄悄漂移，而窗口两端保留（开场白带身份）
 * 是 utterance-context.ts:45-52 已经付过学费的教训。
 */
export function buildReplyIntentRequest(input: {
  /** 当前完整会话（含被分析的那条 AI 回复） */
  messages: { id: string; role: string; content: string }[]
  /** 被分析的 AI 回复 id */
  targetId: string
  context: DialogueContext
}): ReplyIntentRequest | null {
  const index = input.messages.findIndex((m) => m.id === input.targetId)
  if (index < 0) return null
  const target = input.messages[index]
  if (target.role !== 'assistant') return null
  if (!target.content.trim()) return null

  // 只取目标之前的历史：意图由"他说这句话时掌握了什么"决定，目标自己作为 aiText 单独传。
  const before = input.messages.slice(0, index)
  const history = selectHistoryWindow(before)
  return {
    aiText: target.content,
    history: history.map((m) => ({ role: m.role, content: m.content })),
    sceneContext: input.context.sceneContext,
    userRole: input.context.userRole,
    aiRole: input.context.aiRole,
    dialogueGoal: input.context.dialogueGoal,
    difficultyLevel: input.context.difficultyLevel,
  }
}
