/**
 * 逐句精学的纯数据层。
 *
 * 页面只关心「这一句怎么展示、跟读哪一句、什么时候算学完」，
 * 这些判断全部收在这里，组件与单测共用同一套口径。
 */

// 档位与词/替代表达的形状只有一份真源（qa_pairs 的 jsonb $type），
// 这里只做 type-only 引入：不把 drizzle 带进客户端包。
import type { LanguageLevel, VocabularyItem } from '@/lib/db/schema'

export type { LanguageLevel, VocabularyItem }

/**
 * 页面消费的宽松结构：兼容旧数据与尚未迁移的 followUps。
 * 展示文案一律由组件按当前 locale 渲染；本模型只消费中性数据字段（translation 等），
 * 不读取旧的中文专用字段，也不产出任何语言的展示字符串。
 */
export interface LearningQAPairInput {
  id: string
  dialogueMode: string
  triggerText: string
  /** 中性译文字段（zh 由 API overlay 下发；en 不下发）。 */
  triggerTranslation?: string | null
  audioUrl?: string | null
  order?: number | null
  followUps?: unknown
  vocabulary?: unknown
  alternatives?: unknown
}

export interface LearningReplyView {
  text: string
  /** 中性译文字段：en 界面不下发，此时为空串、不展示译文区。 */
  translation: string
  level?: LanguageLevel
  audioUrl?: string | null
}

/**
 * 卡片里每一个带音频的句子。
 *
 * 主句、对方说、对方可能这样答、换一种说法/我可以怎么答
 * 都各是一条 StudySentence，带自己的稳定 key、中文与示范音；
 * 谁能跟读由 isPracticeSentence(role) 决定，不靠界面位置推断。
 * key 只在「这一张问答对」内唯一，拼上卡片 id 作为跨卡片的键。
 */
export type StudySentenceRole = 'ask' | 'utterance' | 'reply' | 'alternative'

export interface StudySentence {
  key: string
  role: StudySentenceRole
  text: string
  /** 中性译文字段：en 或缺失时为空串，界面不渲染译文行。 */
  translation: string
  audioUrl: string | null
  level?: LanguageLevel
}

/** 句级 key 的唯一生成处：只由卡片 id、角色与可选序号组成，同卡唯一、跨卡不冲突。 */
export function studySentenceKey(cardId: string, role: StudySentenceRole, index?: number): string {
  return index === undefined ? `${cardId}:${role}` : `${cardId}:${role}:${index}`
}

/**
 * 跟读资格只取决于说话人：我方句（你问的 ask、你答的 alternative）可听可跟读，
 * 对方句（对方说的 utterance、对方可能这样答的 reply）只需听清，不提供跟读入口。
 */
export function isPracticeSentence(role: StudySentenceRole): boolean {
  return role === 'ask' || role === 'alternative'
}

export interface LearningCard {
  id: string
  mode: 'user_asks' | 'user_responds'
  triggerText: string
  /** 中性译文字段（en 为空串）。 */
  triggerTranslation: string
  triggerAudioUrl: string | null
  /** user_asks：对方可能这样答（最多 3 条），带原音频则播原音频。 */
  followUps: LearningReplyView[]
  /** user_asks：换一种说法；user_responds：你可以这样回（为空时回退旧 followUps）。 */
  alternatives: LearningReplyView[]
  vocabulary: VocabularyItem[]
  /** 这一屏所有带音频的句子，按展示顺序排列（含只听不跟读的对方句）。 */
  sentences: StudySentence[]
  /** 我方主目标句的稳定 key（将来保存结果时可用；页面暂不读）；没有可跟读句子时为空串。 */
  practiceKey: string
  /** 我方主目标句本身（兼容旧入口与测试保留；LearningStage 已改为读 `sentences`）。 */
  practice: {
    text: string
    /** 中性译文字段（en 为空串）。 */
    translation: string
    demoAudioUrl: string | null
  }
}

const LEVELS: LanguageLevel[] = ['basic', 'natural', 'polite']

export function isLanguageLevel(value: unknown): value is LanguageLevel {
  return typeof value === 'string' && (LEVELS as string[]).includes(value)
}

/** 档位文案 key（相对 `learn` namespace）；未知档位回退 natural。 */
export function levelLabelKey(level: LanguageLevel | undefined): string {
  if (level === 'basic' || level === 'polite' || level === 'natural') return `levels.${level}`
  return 'levels.natural'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function audioOf(value: unknown): string | null {
  const url = textOf(value)
  return url || null
}

function parseReplyEntries(raw: unknown, alternative: boolean): LearningReplyView[] {
  if (!Array.isArray(raw)) return []
  const out: LearningReplyView[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row) continue
    const text = textOf(row.text)
    if (!text) continue
    const view: LearningReplyView = {
      text,
      translation: textOf(row.translation),
      audioUrl: audioOf(row.audio_url ?? row.audioUrl),
    }
    if (alternative) {
      view.level = isLanguageLevel(row.level) ? row.level : undefined
    }
    out.push(view)
  }
  return out
}

export function parseFollowUps(raw: unknown): LearningReplyView[] {
  return parseReplyEntries(raw, false)
}

export function parseAlternatives(raw: unknown): LearningReplyView[] {
  return parseReplyEntries(raw, true)
}

export function parseVocabulary(raw: unknown): VocabularyItem[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: VocabularyItem[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row) continue
    const word = textOf(row.word)
    if (!word || seen.has(word)) continue
    seen.add(word)
    out.push({
      id: textOf(row.id) || `vocab_${out.length + 1}`,
      word,
      meaning: textOf(row.meaning),
      level: isLanguageLevel(row.level) ? row.level : 'natural',
    })
  }
  return out
}

function normalizedMode(mode: string): 'user_asks' | 'user_responds' {
  return mode === 'user_responds' ? 'user_responds' : 'user_asks'
}

export function buildLearningCard(qa: LearningQAPairInput): LearningCard {
  const mode = normalizedMode(qa.dialogueMode)
  const followUpEntries = parseReplyEntries(qa.followUps, false).slice(0, 3)
  const followUps: LearningReplyView[] = followUpEntries.map((view) => ({ ...view }))
  const typedAlternatives: LearningReplyView[] = parseReplyEntries(qa.alternatives, true)
    .slice(0, 3)
    .map((view) => ({ ...view }))
  const vocabulary = parseVocabulary(qa.vocabulary)

  const alternatives = mode === 'user_responds'
    ? (typedAlternatives.length > 0 ? typedAlternatives : followUps.map((item) => ({ ...item })))
    : typedAlternatives
  const alternativeViews = alternatives.slice(0, 3)
  const triggerTranslation = textOf(qa.triggerTranslation)

  /**
   * 跟读的主目标句与示范音。
   *
   * user_asks 跟读自己那句问话；user_responds 跟读第一条可回应句。
   * 示范音只认「这一句自己的录音」：trigger 有 audioUrl 就用它，
   * 回退到旧 followUps 时用该条自带音频；都没有就交给 TTS，不硬凑别人的录音。
   */
  const practice = mode === 'user_asks'
      ? {
        text: qa.triggerText,
        translation: triggerTranslation,
        demoAudioUrl: audioOf(qa.audioUrl),
      }
    : {
        text: alternativeViews[0]?.text ?? '',
        translation: alternativeViews[0]?.translation ?? '',
        demoAudioUrl: alternativeViews[0]?.audioUrl ?? null,
      }

  // 每一句都成为一条跟读目标：句子文本与音频各用各的，不共用主句录音。
  const sentences: StudySentence[] = []
  const triggerText = textOf(qa.triggerText)
  if (triggerText) {
    sentences.push({
      key: studySentenceKey(qa.id, mode === 'user_asks' ? 'ask' : 'utterance'),
      role: mode === 'user_asks' ? 'ask' : 'utterance',
      text: triggerText,
      translation: triggerTranslation,
      audioUrl: audioOf(qa.audioUrl),
    })
  }
  if (mode === 'user_asks') {
    followUpEntries.forEach((reply, i) => {
      sentences.push({
        key: studySentenceKey(qa.id, 'reply', i),
        role: 'reply',
        text: reply.text,
        translation: reply.translation,
        audioUrl: reply.audioUrl ?? null,
      })
    })
  }
  alternativeViews.forEach((reply, i) => {
    sentences.push({
      key: studySentenceKey(qa.id, 'alternative', i),
      role: 'alternative',
      text: reply.text,
      translation: reply.translation,
      audioUrl: reply.audioUrl ?? null,
      ...(reply.level ? { level: reply.level } : {}),
    })
  })

  const practiceKey = mode === 'user_asks'
    ? (triggerText ? studySentenceKey(qa.id, 'ask') : '')
    : (alternativeViews[0] ? studySentenceKey(qa.id, 'alternative', 0) : '')

  return {
    id: qa.id,
    mode,
    triggerText: qa.triggerText,
    triggerTranslation,
    triggerAudioUrl: audioOf(qa.audioUrl),
    followUps,
    alternatives: alternativeViews,
    vocabulary,
    sentences,
    practiceKey,
    practice,
  }
}

export function buildLearningCards(
  qaPairs: LearningQAPairInput[],
  failedQaIds: string[] = []
): LearningCard[] {
  const sorted = [...qaPairs].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const filtered = failedQaIds.length > 0
    ? sorted.filter((qa) => failedQaIds.includes(qa.id))
    : sorted
  return filtered.map(buildLearningCard)
}

/** 练习页词提示：从每句自带的 vocabulary 汇总，按 word 去重。 */
export function collectVocabularyHints(qaPairs: LearningQAPairInput[]): VocabularyItem[] {
  const seen = new Set<string>()
  const out: VocabularyItem[] = []
  for (const qa of qaPairs) {
    for (const item of parseVocabulary(qa.vocabulary)) {
      if (seen.has(item.word)) continue
      seen.add(item.word)
      out.push(item)
    }
  }
  return out
}

export function advanceSentence(index: number, total: number): { index: number; finished: boolean } {
  if (total <= 0) return { index: 0, finished: true }
  if (index >= total - 1) return { index: total - 1, finished: true }
  return { index: Math.max(0, index + 1), finished: false }
}

export interface CompletionView {
  count: number
  dots: boolean[]
  /** 相对 `learn` namespace 的文案 key 与 ICU 参数。 */
  titleKey: string
  subtitleKey: string
}

export function buildCompletionView(total: number): CompletionView {
  const count = Math.max(0, Math.floor(total))
  return {
    count,
    dots: Array.from({ length: count }, () => true),
    titleKey: 'stage.completion.title',
    subtitleKey: 'stage.completion.subtitle',
  }
}
