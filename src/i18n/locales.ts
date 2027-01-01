/**
 * Supported learner-interface locales (L0, no React / Next imports).
 * Target language is always English; this registry only controls UI/support language.
 */
/**
 * Single source of truth for adding a learner-interface language.
 *
 * Adding a locale = append one config entry + provide its translations. Runtime
 * behaviour (routing, fallback, AI support language, UI labels, content overlays)
 * is derived from this registry. English is the canonical target-language UI and
 * the universal fallback for missing UI/content translations.
 */
export interface LocaleConfig {
  code: string
  bcp47: string
  /** Native, self-describing name shown in the language switcher. */
  label: string
  dir: 'ltr' | 'rtl'
  /** Human language name for AI instructions (written in English, like the prompt). */
  promptName: string
  /**
   * Whether learner-facing support text in this locale translates the English
   * target content. `false` only for the target-language (English) UI itself.
   */
  translatesTarget: boolean
}

export const LOCALES = [
  { code: 'zh', bcp47: 'zh-CN', label: '简体中文', dir: 'ltr', promptName: 'Simplified Chinese', translatesTarget: true },
  { code: 'ja', bcp47: 'ja-JP', label: '日本語', dir: 'ltr', promptName: 'Japanese', translatesTarget: true },
  { code: 'ko', bcp47: 'ko-KR', label: '한국어', dir: 'ltr', promptName: 'Korean', translatesTarget: true },
  { code: 'es', bcp47: 'es-ES', label: 'Español', dir: 'ltr', promptName: 'Spanish', translatesTarget: true },
  { code: 'fr', bcp47: 'fr-FR', label: 'Français', dir: 'ltr', promptName: 'French', translatesTarget: true },
  { code: 'de', bcp47: 'de-DE', label: 'Deutsch', dir: 'ltr', promptName: 'German', translatesTarget: true },
  { code: 'en', bcp47: 'en', label: 'English', dir: 'ltr', promptName: 'English', translatesTarget: false },
] as const satisfies readonly LocaleConfig[]

export type AppLocale = (typeof LOCALES)[number]['code']
export const SUPPORTED_LOCALES: readonly AppLocale[] = LOCALES.map((item) => item.code)
/** English is the universal fallback: it is also the canonical target language. */
export const DEFAULT_LOCALE: AppLocale = 'en'

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && SUPPORTED_LOCALES.includes(value as AppLocale)
}

export function getLocaleConfig(locale: AppLocale): LocaleConfig {
  return LOCALES.find((item) => item.code === locale) ?? LOCALES.find((item) => item.code === DEFAULT_LOCALE)!
}

/** Normalize a BCP-47 tag (e.g. en-US, zh-Hans) to a registered locale. */
export function matchSupportedLocale(tag: string | null | undefined): AppLocale | null {
  if (!tag) return null
  const normalized = tag.trim().replace(/_/g, '-').toLowerCase()
  if (!normalized) return null
  // Exact configured BCP-47 tag first, then the primary language subtag.
  const exact = LOCALES.find((item) => item.bcp47.toLowerCase() === normalized)
  if (exact) return exact.code
  const primary = normalized.split(/[-]/)[0]
  return isAppLocale(primary) ? primary : null
}

/** Whether learner-facing support text in this locale translates target content. */
export function translatesTarget(locale: AppLocale): boolean {
  return getLocaleConfig(locale).translatesTarget
}

/** Parse Accept-Language with q-values, wildcard and q=0 handling. */
export function localeFromAcceptLanguage(header: string | null | undefined): AppLocale | null {
  if (!header) return null
  const entries = header
    .split(',')
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().split(';')
      const qParam = params.find((p) => p.trim().startsWith('q='))
      const q = qParam ? Number(qParam.trim().slice(2)) : 1
      return { tag: rawTag.trim(), q: Number.isFinite(q) ? q : 0, index }
    })
    .filter((entry) => entry.tag && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)

  for (const entry of entries) {
    if (entry.tag === '*') continue
    const match = matchSupportedLocale(entry.tag)
    if (match) return match
  }
  return null
}
