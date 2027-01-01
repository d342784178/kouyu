import { extractJsonObject } from '@/lib/scene-learning/utterance'
import { getLocaleConfig, translatesTarget, type AppLocale } from '@/i18n/locales'
import type { TextTranslator } from '@/i18n/translator'
import { translateReplyIntentEnglish } from '@/lib/i18n/default-reply-intent-translator'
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
/** Fixed strategy keys. Titles and hints are UI copy from `replyIntent.angles.*`. */
export const REPLY_ANGLE_KEYS: ReplyAngleKey[] = ['direct', 'confirm', 'expand', 'followup']

/**
 * Internal model instruction (not learner-facing copy). The model always sees one
 * stable English instruction frame; only the requested output language changes via
 * the locale registry's `promptName`. Target-language UI never asks for translations.
 */
export function buildReplyIntentSystemPrompt(context: DialogueContext, locale: AppLocale = 'en'): string {
  const config = getLocaleConfig(locale)
  const language = config.promptName
  const supportTranslation = translatesTarget(locale)
  const identity = context.userRole || context.aiRole
    ? `Learner role: ${context.userRole || 'unspecified'}. AI partner role: ${context.aiRole || 'unspecified'}. Match this relationship and register.`
    : 'Roles are unspecified: suggest generally appropriate everyday spoken English.'
  return [
    'You are the analysis module of an English speaking coach. A learner is reviewing the last reply from their AI role-play partner and deciding how to respond.',
    identity,
    context.sceneContext ? 'Scene: ' + context.sceneContext : '',
    context.dialogueGoal ? 'Communicative goal: ' + context.dialogueGoal : '',
    context.difficultyLevel === 'easy' ? 'The learner is at an easy level: use simple words and short sentences.' : context.difficultyLevel === 'hard' ? 'The learner is at a hard level: use natural, register-appropriate English.' : '',
    'Produce three layers:',
    supportTranslation
      ? `0) aiTranslation: a natural one-sentence translation of the partner's exact reply into ${language}. Do not explain, add brackets, or translate word for word.`
      : '0) aiTranslation: empty string. Do not translate English into English.',
    `1) summary: tag is a short intent label in ${language} (at most 10 characters; for example a question-type or request label); line explains in clear ${language} what the partner is waiting for and the implied meaning. Say what they are waiting for first, then the subtext, separated by a full stop. Keep it under 60 characters, without brackets, placeholders, or repeating the tag.`,
    `2) angles: choose 3 of direct / confirm / expand / followup. Each has 2-3 natural English replies the learner can say. Each example has text (English) and translation: a short explanatory note in ${language} about what the reply communicates in this situation, not a word-for-word gloss. Do not start it with "This sentence means".`,
    'Hard rules: angles must differ in communicative strategy, not just wording. Keep all facts from the reply and history. Do not invent details. Only English example text is the target practice sentence; all explanatory fields must be written in the requested feedback language. Return JSON only.',
  ].filter(Boolean).join('\n')
}

export function buildReplyIntentJsonShape(locale: AppLocale = 'en'): string {
  const language = getLocaleConfig(locale).promptName
  const note = translatesTarget(locale)
    ? `Every explanatory string (aiTranslation, summary.tag, summary.line, examples.translation) must be written in ${language}.`
    : `Every explanatory string must be written in clear learner-friendly ${language}; aiTranslation stays empty.`
  return [
    '{',
    '  "aiTranslation": "translation note for the exact AI reply, or empty for target-language UI",',
    `  "summary": { "tag": "short ${language} intent label", "line": "${language} explanation of what the partner wants and implies" },`,
    '  "angles": [',
    `    { "key": "direct", "examples": [{ "text": "English reply", "translation": "${language} note on what this reply communicates" }] },`,
    `    { "key": "confirm", "examples": [{ "text": "English reply", "translation": "${language} note" }] },`,
    `    { "key": "expand", "examples": [{ "text": "English reply", "translation": "${language} note" }] },`,
    `    { "key": "followup", "examples": [{ "text": "English reply", "translation": "${language} note" }] }`,
    '  ]',
    '}',
    'key must be one of direct / confirm / expand / followup. Return exactly 3 distinct angles with 2-3 English examples each. The four groups in the shape show available strategies; do not return all four.',
    note,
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
  const historyText = formatDialogueForPrompt(request.history, context)
  return [
    historyText ? 'Conversation history:\n' + historyText : '',
    'The AI partner just said: ' + request.aiText,
    'Analyze this reply and return the intent summary and 3 reply strategies in the JSON shape requested.',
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
export function parseReplyIntent(raw: string, t: TextTranslator = translateReplyIntentEnglish): RawReplyIntent | null {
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
    if (typeof key !== 'string' || !REPLY_ANGLE_KEYS.includes(key as ReplyAngleKey)) continue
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
      title: t(`angles.${angleKey}.title`),
      hint: t(`angles.${angleKey}.hint`),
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
