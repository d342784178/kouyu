/**
 * Message catalog loader (server-only).
 *
 * English is the layout and fallback catalog. A locale may translate any subset:
 * missing files and missing keys fall back to English leaf-by-leaf. English base
 * files are therefore mandatory; every other locale is pure translation data.
 * Adding a locale requires one registry entry plus optional `messages/<code>.*`.
 */
import { createTranslator } from 'next-intl'
import { DEFAULT_LOCALE, type AppLocale } from './locales'
import { recordI18nMetric } from '@/lib/i18n/observability'

export type Messages = Record<string, unknown>

const FEATURE_GROUPS = ['learn', 'practice', 'runtime', 'replyIntent', 'catalog', 'open', 'auto', 'server', 'auth'] as const
/** Complete catalogs kept under their own namespace instead of merged leaf-by-leaf into the base tree. */
const DEDICATED_NAMESPACES: ReadonlySet<string> = new Set(['auto', 'practice', 'runtime', 'replyIntent'])
export type FeatureGroup = (typeof FEATURE_GROUPS)[number]

function isMessageTree(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Deep-merge a locale translation over English. Empty/missing leaves keep English. */
export function mergeMessageCatalog(base: unknown, override: unknown): unknown {
  if (!isMessageTree(base) || !isMessageTree(override)) {
    if (typeof override === 'string') return override.trim() ? override : base
    return override === undefined || override === null ? base : override
  }
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    merged[key] = key in merged ? mergeMessageCatalog(merged[key], value) : value
  }
  return merged
}

async function loadBase(locale: AppLocale): Promise<Messages> {
  try {
    return (await import(`../../messages/${locale}.json`)).default as Messages
  } catch (error) {
    if (locale === DEFAULT_LOCALE) throw error
    recordI18nMetric('message.bundle_fallback', { locale, reason: 'missing' })
    return {}
  }
}

async function loadGroup(locale: AppLocale, group: FeatureGroup): Promise<Messages | undefined> {
  // Filenames are kebab-case on disk; imported namespaces are camelCase.
  const file = group === 'replyIntent' ? 'reply-intent' : group
  try {
    return (await import(`../../messages/${locale}/${file}.json`)).default as Messages
  } catch (error) {
    if (locale === DEFAULT_LOCALE) throw error
    recordI18nMetric('message.group_fallback', { locale, group, reason: 'missing' })
    return undefined
  }
}

/**
 * Load one locale: English fallback for every base/feature leaf, overlaid with the
 * requested locale's complete or partial translations. Feature groups stay in
 * their own namespace; auto.json is mounted under `auto`.
 */
export async function loadMessages(locale: AppLocale): Promise<Messages> {
  const fallbackBase = await loadBase(DEFAULT_LOCALE)
  const base = locale === DEFAULT_LOCALE ? fallbackBase : mergeMessageCatalog(fallbackBase, await loadBase(locale)) as Messages
  const merged: Messages = { ...base }

  for (const group of FEATURE_GROUPS) {
    const fallback = await loadGroup(DEFAULT_LOCALE, group)
    const translated = locale === DEFAULT_LOCALE ? fallback : await loadGroup(locale, group)
    const catalog = translated ? mergeMessageCatalog(fallback ?? {}, translated) : fallback
    if (!catalog) continue
    if (DEDICATED_NAMESPACES.has(group)) {
      // These catalogs are consumed as one namespace through useTranslations(group)
      // or getServerT(locale, group). Nested message keys are required by next-intl.
      if (group in merged) throw new Error(`Message namespace collision for "${group}" in locale ${locale}`)
      merged[group] = catalog
      continue
    }
    for (const [key, value] of Object.entries(catalog as Messages)) {
      if (key in merged && JSON.stringify(merged[key]) !== JSON.stringify(value)) {
        throw new Error(`Message namespace collision for "${key}" in locale ${locale}`)
      }
      merged[key] = value
    }
  }
  return merged
}

/**
 * Server-side translator for a resolved support locale. Unlike request-scoped
 * `getTranslations`, this can render an explicit query/body locale chosen per API
 * call without depending on the incoming route cookie.
 */
export async function getServerT(locale: AppLocale, namespace?: string) {
  const messages = await loadMessages(locale)
  return createTranslator({ locale, messages: messages as never, namespace: namespace as never }) as (
    key: string,
    values?: Record<string, string | number>,
  ) => string
}
