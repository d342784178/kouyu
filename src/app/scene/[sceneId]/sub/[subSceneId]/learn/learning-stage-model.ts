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

/** 页面消费的宽松结构：兼容旧数据与尚未迁移的 followUps。 */
export interface LearningQAPairInput {
  id: string
  dialogueMode: string
  triggerText: string
  triggerTextCn?: string | null
  audioUrl?: string | null
  order?: number | null
  followUps?: unknown
  vocabulary?: unknown
  alternatives?: unknown
}

export interface LearningReplyView {
  text: string
  textCn: string
  level?: LanguageLevel
  audioUrl?: string | null
}

export interface LearningCard {
  id: string
  mode: 'user_asks' | 'user_responds'
  roleLabel: string
  roleNote: string
  triggerText: string
  triggerTextCn: string
  triggerAudioUrl: string | null
  /** user_asks：对方可能这样答（最多 3 条），带原音频则播原音频。 */
  followUps: LearningReplyView[]
  /** user_asks：换一种说法；user_responds：你可以这样回（为空时回退旧 followUps）。 */
  alternatives: LearningReplyView[]
  vocabulary: VocabularyItem[]
  practice: {
    text: string
    textCn: string
    demoAudioUrl: string | null
  }
}

const LEVELS: LanguageLevel[] = ['basic', 'natural', 'polite']

export function isLanguageLevel(value: unknown): value is LanguageLevel {
  return typeof value === 'string' && (LEVELS as string[]).includes(value)
}

export function levelLabel(level: LanguageLevel | undefined): string {
  if (level === 'basic') return '基础'
  if (level === 'polite') return '得体'
  return '自然'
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

export function parseFollowUps(raw: unknown): LearningReplyView[] {
  if (!Array.isArray(raw)) return []
  const out: LearningReplyView[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row) continue
    const text = textOf(row.text)
    if (!text) continue
    out.push({
      text,
      textCn: textOf(row.text_cn ?? row.textCn),
      audioUrl: audioOf(row.audio_url ?? row.audioUrl),
    })
  }
  return out
}

export function parseAlternatives(raw: unknown): LearningReplyView[] {
  if (!Array.isArray(raw)) return []
  const out: LearningReplyView[] = []
  for (const item of raw) {
    const row = asRecord(item)
    if (!row) continue
    const text = textOf(row.text)
    if (!text || text === '') continue
    out.push({
      text,
      textCn: textOf(row.text_cn ?? row.textCn),
      level: isLanguageLevel(row.level) ? row.level : undefined,
      audioUrl: audioOf(row.audio_url ?? row.audioUrl),
    })
  }
  return out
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
  const followUps = parseFollowUps(qa.followUps).slice(0, 3)
  const typedAlternatives = parseAlternatives(qa.alternatives)
  const vocabulary = parseVocabulary(qa.vocabulary)

  const alternatives = mode === 'user_responds'
    ? (typedAlternatives.length > 0 ? typedAlternatives : followUps.map((item) => ({ ...item })))
    : typedAlternatives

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
        textCn: qa.triggerTextCn ?? '',
        demoAudioUrl: audioOf(qa.audioUrl),
      }
    : {
        text: alternatives[0]?.text ?? '',
        textCn: alternatives[0]?.textCn ?? '',
        demoAudioUrl: alternatives[0]?.audioUrl ?? null,
      }

  return {
    id: qa.id,
    mode,
    roleLabel: mode === 'user_asks' ? '这一句：你问' : '这一句：你答',
    roleNote: mode === 'user_asks' ? '先听，再跟读' : '先听懂对方，再回应',
    triggerText: qa.triggerText,
    triggerTextCn: qa.triggerTextCn ?? '',
    triggerAudioUrl: audioOf(qa.audioUrl),
    followUps,
    alternatives: alternatives.slice(0, 3),
    vocabulary,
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
  title: string
  subtitle: string
}

export function buildCompletionView(total: number): CompletionView {
  const count = Math.max(0, Math.floor(total))
  return {
    count,
    dots: Array.from({ length: count }, () => true),
    title: `${count} 句都学完了`,
    subtitle: '接下来用 3 道题巩固这些说法',
  }
}
