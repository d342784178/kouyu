import { DEFAULT_LOCALE, isAppLocale, matchSupportedLocale, type AppLocale } from '@/i18n/locales'

/**
 * Support locale for browser-originated AI requests (L0).
 *
 * The [locale] layout writes the active locale to <html lang>. Client fetches send
 * that value explicitly so a shared cache or a stale cookie can never decide which
 * language an answer is generated in. Components that already know their locale
 * should pass it explicitly instead of relying on the DOM.
 */
export function getClientLocale(explicit?: unknown): AppLocale {
  if (isAppLocale(explicit)) return explicit
  if (typeof document !== 'undefined') {
    const fromDocument = matchSupportedLocale(document.documentElement.lang)
    if (fromDocument) return fromDocument
  }
  return DEFAULT_LOCALE
}
