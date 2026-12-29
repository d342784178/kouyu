/**
 * Locale-aware vocabulary explanation orchestration (server helper).
 *
 * Invariants encoded here:
 * - English learners reuse the canonical English definition; they never get a
 *   generated runtime overlay in another language.
 * - A non-English learner reuses an existing entry only when a validated
 *   overlay actually supplied a support-language meaning. A canonical English
 *   definition shown as fallback is NOT a support-language meaning, so explain
 *   must generate a real overlay for it.
 * - When canonical English examples already exist, glosses are attached only
 *   to canonical examples whose English sentence matches. Array position from
 *   the model is never trusted as an id.
 */
import { getLocaleConfig, translatesTarget, type AppLocale, type LocaleConfig } from '@/i18n/locales'
import { feedbackLanguageInstruction } from '@/i18n/prompts'
import { getServerT } from '@/i18n/messages'
import { recordI18nMetric } from '@/lib/i18n/observability'
import type { LocalizedWordEntry, WordExample, WordExampleFrom } from '@/lib/vocab/types'

export interface CanonicalExample {
  /** Stable id stored in canonical `vocabulary.examples`. Empty when a legacy row lacks one. */
  id: string
  en: string
  from: WordExampleFrom
}

/** Where the localized view's displayed meaning came from. */
export type MeaningProvenance = 'overlay' | 'canonical_definition' | 'none'

/**
 * Internal lookup result for explain. Only the route/helper consumes provenance
 * and canonical example ids; public lookup responses keep their existing shape.
 */
export interface ExplainLookup {
  /** Localized view, same shape as findWord(key, locale). Null when canonical row is absent. */
  entry: LocalizedWordEntry | null
  meaningProvenance: MeaningProvenance
  /** Canonical English examples as stored (real ids), for prompt reference and overlay alignment. */
  canonicalExamples: CanonicalExample[]
}

export interface AiWordJson {
  word?: unknown
  phonetic?: unknown
  /** Preferred support-language sense list. */
  meaning?: unknown
  /** Legacy wire alias; accepted on read only, never requested in new prompts. */
  translation?: unknown
  definition?: unknown
  examples?: unknown
}

/**
 * Keep the model wire format locale-neutral: the field describes its role
 * (support-language meaning / example translation), not a particular language.
 * Old cached/model outputs using `translation` for the sense list remain readable.
 */
function generatedMeaning(parsed: AiWordJson | null, allowLegacyZh: boolean): string {
  return trimmedString(parsed?.meaning) || (allowLegacyZh ? trimmedString(parsed?.translation) : '')
}

/** Read the support-language gloss from the neutral field, with legacy `zh` read compatibility only. */
function generatedGloss(record: Record<string, unknown>, locale: string): string {
  if (typeof record.translation === 'string') return record.translation
  // Old prompts stored a Chinese gloss under `zh`. It is only Chinese support
  // text, never a language-neutral fallback for another learner locale.
  return locale === 'zh' && typeof record.zh === 'string' ? record.zh : ''
}

function exampleFrom(value: unknown): WordExampleFrom {
  return value === 'scene' || value === 'ai' || value === 'dict' ? value : 'dict'
}

/**
 * Read canonical examples from DB jsonb (array or JSON string). Entries with a
 * non-empty English sentence are kept. A legacy row without an id gets a
 * deterministic read-only id from its original array position; this same
 * projection feeds prompt display, overlay alignment and localized read views.
 * Synthetic ids are never written back to the canonical row.
 */
export function extractCanonicalExamples(value: unknown): CanonicalExample[] {
  let list: unknown = value
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  return list.flatMap((item, index): CanonicalExample[] => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    if (typeof rec.en !== 'string' || !rec.en) return []
    return [{
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id : `legacy_${index + 1}`,
      en: rec.en,
      from: exampleFrom(rec.from),
    }]
  })
}

/**
 * Normalize English example text for equality matching only. Differences in
 * surrounding whitespace, repeated whitespace, curly vs straight quotes and
 * letter case do not change which sentence a gloss belongs to. Wording or
 * punctuation changes still fail to match, so a mismatched gloss is dropped.
 */
export function normalizeExampleText(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export interface AlignedOverlayExample {
  /** Canonical example id, or a read-only legacy_N alias derived from the original array position for older rows without an id. */
  id: string
  translation: string
}

/**
 * Align generated support-language glosses to canonical examples.
 *
 * The model's order, count and own `id` field are ignored. A gloss is emitted
 * only when the generated example's English text normalizes to the same text
 * as a canonical example; the overlay entry then uses the canonical row's id.
 * Unmatched canonical examples get no overlay translation.
 */
export function alignExampleTranslations(
  canonicalExamples: readonly CanonicalExample[],
  generatedExamples: unknown,
  locale: AppLocale | string,
): AlignedOverlayExample[] {
  const candidates = Array.isArray(generatedExamples) ? generatedExamples : []
  const translationByEnglish = new Map<string, string>()
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    if (typeof rec.en !== 'string') continue
    const key = normalizeExampleText(rec.en)
    const translation = generatedGloss(rec, locale).trim()
    if (!key || !translation || translationByEnglish.has(key)) continue
    translationByEnglish.set(key, translation)
  }

  const aligned: AlignedOverlayExample[] = []
  const seenIds = new Set<string>()
  for (const canonical of canonicalExamples) {
    const id = canonical.id.trim()
    if (!id || !canonical.en || seenIds.has(id)) continue
    const translation = translationByEnglish.get(normalizeExampleText(canonical.en))
    if (!translation) continue
    seenIds.add(id)
    // Keep the exact canonical id string: it is the key the overlay lookup reads.
    aligned.push({ id: canonical.id, translation })
  }
  return aligned
}

/**
 * Canonical examples in stored order with only aligned support translations.
 * Used for the explain response so it mirrors what a later lookup can show.
 */
export function localizedExamplesWithTranslations(
  canonicalExamples: readonly CanonicalExample[],
  aligned: readonly AlignedOverlayExample[],
): WordExample[] {
  const byId = new Map(aligned.map((example) => [example.id, example.translation]))
  return canonicalExamples.map((example) => ({
    en: example.en,
    translation: example.id.trim() ? (byId.get(example.id) ?? '') : '',
    from: example.from,
  }))
}

export type ExplainErrorMessageKind =
  | 'rate_limited'
  | 'invalid_body'
  | 'invalid_words'
  | 'generation_failed'
  | 'service_unavailable'

const EXPLAIN_ERROR_KEYS: Record<ExplainErrorMessageKind, string> = {
  rate_limited: 'api.vocab.explain.rateLimited',
  invalid_body: 'api.vocab.explain.invalidBody',
  invalid_words: 'api.vocab.explain.invalidWords',
  generation_failed: 'api.vocab.explain.generationFailed',
  service_unavailable: 'api.vocab.explain.serviceUnavailable',
}

/** Error copy follows the server catalog for the caller-facing locale; codes/statuses stay with the route. */
export async function explainErrorMessage(kind: ExplainErrorMessageKind, locale: AppLocale): Promise<string> {
  const t = await getServerT(locale, 'server')
  return t(EXPLAIN_ERROR_KEYS[kind])
}

export function parseAiJson(text: string): AiWordJson | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as AiWordJson
      : null
  } catch {
    return null
  }
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function supportLanguage(locale: AppLocale, registryEntry?: LocaleConfig): string {
  return (registryEntry ?? getLocaleConfig(locale)).promptName
}

export interface ExplainPromptMessage {
  role: 'system' | 'user'
  content: string
}

export function buildFreshWordPrompt(input: {
  word: string
  context?: string
  locale: AppLocale
  /** Test seam for a registry entry not in the compile-time zh/en union. */
  localeConfig?: LocaleConfig
}): ExplainPromptMessage[] {
  const language = supportLanguage(input.locale, input.localeConfig)
  const translates = input.localeConfig?.translatesTarget ?? translatesTarget(input.locale)
  const glossClause = translates
    ? `examples (1-2 items, each an object with en and translation: its ${language} gloss)`
    : 'examples (1-2 items, each an object with en and translation: an empty string, because the target language is already the explanation language)'
  const prompt = input.context
    ? `Word: ${input.word}\nSentence where it appears: ${input.context}`
    : `Word: ${input.word}`
  return [
    {
      role: 'system',
      content: [
        'You are an English learner dictionary editor. The learner is studying English; the word and examples are English, while support explanations are in ' + language + '. Output JSON only.',
        feedbackLanguageInstruction(input.locale, input.localeConfig),
        `Fields: word (headword), phonetic (IPA without slashes), meaning (concise learner-friendly sense list in ${language}; separate senses with \\n and start each with a part of speech), definition (one plain English definition), ${glossClause}.`,
        'Choose senses that fit the given sentence when present, and include the word\'s other common senses.',
        'Never translate, simplify or rewrite the English target word, its IPA, the English definition or the English example sentences.',
      ].join(''),
    },
    { role: 'user', content: prompt },
  ]
}

/**
 * Prompt for adding a support-language explanation to an EXISTING canonical
 * entry. Grounding the model in the stored definition/examples is what makes
 * the generated gloss semantically belong to that canonical row. If the model
 * still disobeys, alignment in alignExampleTranslations drops unprovable pairs.
 */
export function buildCanonicalSupportPrompt(input: {
  word: string
  context?: string
  locale: AppLocale
  canonicalDefinition: string
  canonicalExamples: readonly CanonicalExample[]
  localeConfig?: LocaleConfig
}): ExplainPromptMessage[] {
  const language = supportLanguage(input.locale, input.localeConfig)
  const translates = input.localeConfig?.translatesTarget ?? translatesTarget(input.locale)
  const glossClause = translates
    ? `and translation: its ${language} gloss`
    : 'and translation: an empty string because the target language is already the explanation language'
  const lines: string[] = [`Word: ${input.word}`]
  if (input.context) lines.push(`Sentence where it appears: ${input.context}`)
  lines.push(`Canonical English definition: ${input.canonicalDefinition}`)
  if (input.canonicalExamples.length > 0) {
    lines.push('Canonical examples (copy id and en exactly; return exactly one item for each, in this order):')
    for (const example of input.canonicalExamples) {
      lines.push(`- id: ${example.id}\n  en: ${example.en}`)
    }
  } else {
    lines.push('Canonical examples: none. Return "examples": [] and do not invent examples.')
  }
  return [
    {
      role: 'system',
      content: [
        'You are an English learner dictionary editor. The learner is studying English; the word and examples are English, while support explanations are in ' + language + '. Output JSON only.',
        feedbackLanguageInstruction(input.locale, input.localeConfig),
        'A canonical English entry already exists. Write ONLY the ' + language + ' support explanation for that existing entry. Explain the senses present in the canonical English definition; do not invent new senses, examples or facts.',
        `Fields: meaning (concise learner-friendly sense list in ${language} for the canonical definition; separate senses with \\n and start each with a part of speech), examples (one item per canonical example listed by the user; each item has the canonical id, the exact English sentence copied verbatim into en, ${glossClause}).`,
        'Never change, drop, add, reorder or rewrite canonical examples or the canonical English word, definition and IPA. Return only JSON.',
      ].join(''),
    },
    { role: 'user', content: lines.join('\n') },
  ]
}

export interface ExplainDeps {
  lookup(key: string, locale: AppLocale): Promise<ExplainLookup>
  callLLM(messages: ExplainPromptMessage[], temperature: number, maxTokens: number): Promise<{ content: string }>
  /** False means the guarded write skipped (for example, a manual overlay owns the row). */
  save(entry: LocalizedWordEntry, locale: AppLocale): Promise<boolean | void>
  logError?(message: string, error: unknown): void
}

export interface ExplainInput {
  word: string
  key: string
  context?: string
  locale: AppLocale
  /** Test seam for a registry entry not in the compile-time zh/en union. */
  localeConfig?: LocaleConfig
}

export type ExplainBodyResult =
  | { data: LocalizedWordEntry }
  | { error: string; code: 'EXPLAIN_FAILED' }

export interface ExplainResult {
  status: number
  body: ExplainBodyResult
}

function ok(data: LocalizedWordEntry): ExplainResult {
  return { status: 200, body: { data } }
}

async function failure(status: 500 | 502, kind: 'generation_failed' | 'service_unavailable', locale: AppLocale): Promise<ExplainResult> {
  return { status, body: { error: await explainErrorMessage(kind, locale), code: 'EXPLAIN_FAILED' } }
}

function freshExamples(parsed: AiWordJson, locale: string, translates: boolean): WordExample[] {
  const raw = Array.isArray(parsed.examples) ? parsed.examples : []
  return raw.flatMap((item): WordExample[] => {
    if (!item || typeof item !== 'object') return []
    const rec = item as Record<string, unknown>
    if (typeof rec.en !== 'string' || !rec.en) return []
    return [{
      en: rec.en,
      translation: translates ? generatedGloss(rec, locale) : '',
      from: 'ai',
    }]
  }).slice(0, 2)
}

/**
 * Build the route's decision engine around injected IO. The returned function
 * always resolves to an HTTP-shaped result; unexpected dependency failures
 * (lookup/LLM) become the localized 500, malformed generated content the 502.
 */
export function createVocabExplainer(deps: ExplainDeps): (input: ExplainInput) => Promise<ExplainResult> {
  type PersistOutcome = 'persisted' | 'skipped' | 'failed'
  async function persist(entry: LocalizedWordEntry, locale: AppLocale): Promise<PersistOutcome> {
    try {
      // Must be awaited before responding: a response would freeze this request.
      const written = await deps.save(entry, locale)
      return written === false ? 'skipped' : 'persisted'
    } catch (error) {
      deps.logError?.('[vocab/explain] 回写失败:', error)
      return 'failed'
    }
  }

  async function generateFresh(input: ExplainInput, context: string, translates: boolean): Promise<ExplainResult> {
    const localeCode = input.localeConfig?.code ?? input.locale
    const messages = buildFreshWordPrompt({ word: input.word, context, locale: input.locale, localeConfig: input.localeConfig })
    const result = await deps.callLLM(messages, 0.3, 700)
    const parsed = parseAiJson(result.content)
    const meaning = generatedMeaning(parsed, localeCode === 'zh')
    const definition = trimmedString(parsed?.definition)
    if (!parsed || !meaning || !definition) {
      return await failure(502, 'generation_failed', input.locale)
    }

    const entry: LocalizedWordEntry = {
      id: input.key,
      word: trimmedString(parsed.word) || input.word,
      type: input.word.includes(' ') ? 'phrase' : 'word',
      phonetic: trimmedString(parsed.phonetic) || null,
      phoneticUs: null,
      // Target-language support explains in English (definition); translating support locales store the generated meaning.
      meaning: translates ? meaning : definition,
      definition,
      examples: freshExamples(parsed, localeCode, translates),
      frequency: 0,
      bnc: 0,
      tags: [],
      isIelts: false,
      collins: null,
      oxford: false,
      exchange: null,
      source: 'ai',
    }
    await persist(entry, input.locale)
    return ok(entry)
  }

  async function generateSupportForExisting(
    input: ExplainInput,
    context: string,
    existing: LocalizedWordEntry,
    lookup: ExplainLookup,
    translates: boolean,
  ): Promise<ExplainResult> {
    const localeCode = input.localeConfig?.code ?? input.locale
    const metrics = { locale: input.locale, entityType: 'vocabulary', reason: 'canonical_fallback', count: 1 } as const
    recordI18nMetric('vocab.explain.overlay_attempt', metrics)
    const canonicalDefinition = trimmedString(existing.definition)
    const messages = buildCanonicalSupportPrompt({
      word: input.word,
      context,
      locale: input.locale,
      canonicalDefinition,
      canonicalExamples: lookup.canonicalExamples,
      localeConfig: input.localeConfig,
    })
    let result: { content: string }
    try {
      result = await deps.callLLM(messages, 0.3, 700)
    } catch (error) {
      recordI18nMetric('vocab.explain.overlay_failed', { ...metrics, reason: 'llm_error' })
      throw error
    }
    const parsed = parseAiJson(result.content)
    const meaning = generatedMeaning(parsed, localeCode === 'zh')
    if (!parsed || !meaning) {
      recordI18nMetric('vocab.explain.overlay_failed', { ...metrics, reason: 'invalid_output' })
      return await failure(502, 'generation_failed', input.locale)
    }

    const aligned = alignExampleTranslations(lookup.canonicalExamples, parsed.examples, localeCode)
    // Canonical English fields, ids, flags and source stay exactly as stored.
    // Only the support meaning and provably matched example glosses are new.
    const entry: LocalizedWordEntry = {
      ...existing,
      meaning,
      examples: localizedExamplesWithTranslations(lookup.canonicalExamples, aligned),
    }
    const outcome = await persist(entry, input.locale)
    if (outcome === 'persisted') {
      recordI18nMetric('vocab.explain.overlay_build', metrics)
    } else {
      recordI18nMetric('vocab.explain.overlay_failed', { ...metrics, reason: outcome === 'failed' ? 'save_failed' : 'save_skipped' })
    }
    return ok(entry)
  }

  return async (input) => {
    const context = (input.context ?? '').slice(0, 300)
    const translates = input.localeConfig?.translatesTarget ?? translatesTarget(input.locale)
    try {
      const lookup = await deps.lookup(input.key, input.locale)
      const existing = lookup.entry

      // Target-language support already has the canonical explanation. Reuse it and never write an overlay.
      if (existing && !translates && trimmedString(existing.definition)) {
        return ok({
          ...existing,
          meaning: existing.definition,
          examples: existing.examples.map((example) => ({ ...example, translation: '' })),
        })
      }

      // Translating support locales: only a validated overlay counts as an existing
      // support-language meaning. entry.meaning alone may merely be the English fallback.
      if (existing && translates && lookup.meaningProvenance === 'overlay') {
        return ok(existing)
      }

      // Existing canonical row whose displayed meaning is only the English fallback:
      // generate a genuine support-language overlay grounded in that canonical row.
      if (
        existing
        && translates
        && lookup.meaningProvenance === 'canonical_definition'
        && trimmedString(existing.definition)
      ) {
        return await generateSupportForExisting(input, context, existing, lookup, translates)
      }

      return await generateFresh(input, context, translates)
    } catch (error) {
      deps.logError?.('[vocab/explain] 释义失败:', error)
      return await failure(500, 'service_unavailable', input.locale)
    }
  }
}
