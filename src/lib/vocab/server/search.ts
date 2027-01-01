/**
 * Pure search helpers for the personal vocabulary book.
 *
 * Search runs in JS over the learner's own rows so it can cover the canonical
 * English columns AND the validated current-locale overlay in one pass. The
 * helper is locale-agnostic: callers pass both views already localized.
 */

/** `scenes.tags` may be a jsonb array, a JSON string (raw SQL / legacy), or absent. */
export function parseTagList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((tag): tag is string => typeof tag === 'string')
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : []
    } catch {
      return []
    }
  }
  return []
}

export interface BookSearchFields {
  /** Canonical English vocabulary fields (raw DB row). */
  word?: unknown
  canonicalDefinition?: unknown
  /** Canonical English scene fields (raw DB row, never overlay). */
  canonicalSceneName?: unknown
  canonicalSceneDescription?: unknown
  canonicalSceneTags?: unknown
  /** Current-locale vocabulary meaning (overlay if usable, otherwise canonical fallback). */
  localizedMeaning?: unknown
  /** Current-locale scene view. */
  localizedSceneName?: unknown
  localizedSceneDescription?: unknown
  localizedSceneTags?: unknown
}

function textParts(...parts: unknown[]): string[] {
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0)
}

/**
 * Build the lowercase haystack for one book row.
 *
 * Canonical and localized columns are both included, so a learner in any
 * translating support locale can find a word/scene by either its English
 * identity or its overlay. For target-language support the localized view
 * equals canonical, so duplicates are harmless.
 */
export function buildBookSearchHaystack(fields: BookSearchFields): string {
  return textParts(
    fields.word,
    fields.canonicalDefinition,
    fields.canonicalSceneName,
    fields.canonicalSceneDescription,
    ...parseTagList(fields.canonicalSceneTags),
    fields.localizedMeaning,
    fields.localizedSceneName,
    fields.localizedSceneDescription,
    ...parseTagList(fields.localizedSceneTags),
  )
    .join(' ')
    .toLowerCase()
}
