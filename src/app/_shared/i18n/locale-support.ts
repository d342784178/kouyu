/**
 * UI locale resolution derived exclusively from the locale registry.
 *
 * The target language is always English; the registry decides the support
 * language's BCP-47 tag, writing direction, and whether learner-facing support
 * text translates the target content. No locale code is hard-coded here, so a
 * new language only needs a registry entry plus its message catalogs.
 *
 * Functions take an optional `registry` so tests can exercise a pseudo locale
 * by injecting config without mutating the global `LOCALES` export.
 */
import { DEFAULT_LOCALE, LOCALES, type LocaleConfig } from '@/i18n/locales'

export type LocaleRegistry = readonly LocaleConfig[]

/** Resolve a route/BCP-47 string to its registry config, falling back to the canonical locale. */
export function resolveLocaleConfig(locale: string | null | undefined, registry: LocaleRegistry = LOCALES): LocaleConfig {
  const normalized = (locale ?? '').trim().replace(/_/g, '-').toLowerCase()
  const canonical = registry.find((item) => item.code === DEFAULT_LOCALE) ?? registry[0]
  if (!normalized) return canonical
  const exact = registry.find(
    (item) => item.code.toLowerCase() === normalized || item.bcp47.toLowerCase() === normalized,
  )
  if (exact) return exact
  const primary = normalized.split('-')[0]
  return (
    registry.find(
      (item) => item.code.toLowerCase() === primary || item.bcp47.toLowerCase().split('-')[0] === primary,
    ) ?? canonical
  )
}

/** `<html lang dir>` attributes for the active locale. */
export function htmlAttrsForLocale(locale: string, registry: LocaleRegistry = LOCALES): { lang: string; dir: LocaleConfig['dir'] } {
  const config = resolveLocaleConfig(locale, registry)
  return { lang: config.bcp47, dir: config.dir }
}

/**
 * Whether a support/content overlay may be shown to the learner.
 * English (the target-language UI) never renders support translations; other
 * locales do whenever an actual overlay exists.
 */
export function showSupportOverlay(
  locale: string,
  overlay: string | null | undefined,
  registry: LocaleRegistry = LOCALES,
): boolean {
  return resolveLocaleConfig(locale, registry).translatesTarget && Boolean(overlay && overlay.trim())
}

/** The overlay text to pass to a child component, or `undefined` when it must stay hidden. */
export function visibleSupportOverlay(
  locale: string,
  overlay: string | null | undefined,
  registry: LocaleRegistry = LOCALES,
): string | undefined {
  return showSupportOverlay(locale, overlay, registry) ? overlay ?? undefined : undefined
}

/** Format a date in the active locale's BCP-47 tag. */
export function formatLocaleDate(
  locale: string,
  date: Date,
  options: Intl.DateTimeFormatOptions,
  registry: LocaleRegistry = LOCALES,
): string {
  return new Intl.DateTimeFormat(resolveLocaleConfig(locale, registry).bcp47, options).format(date)
}

/** Format a timestamp in the active locale's BCP-47 tag. */
export function formatLocaleTime(
  locale: string,
  timestamp: number,
  options: Intl.DateTimeFormatOptions,
  registry: LocaleRegistry = LOCALES,
): string {
  return new Date(timestamp).toLocaleTimeString(resolveLocaleConfig(locale, registry).bcp47, options)
}

/** hreflang alternates for every registered locale. */
export function alternateLocaleLinks(registry: LocaleRegistry = LOCALES): Record<string, string> {
  return Object.fromEntries(registry.map((item) => [item.code, `/${item.code}`]))
}
