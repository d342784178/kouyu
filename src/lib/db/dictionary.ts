import { and, asc, eq } from 'drizzle-orm'
import { db, isDynamicServerUsage } from './index'
import { contentLocalizations, dictionaries } from './schema'
import type { DictionaryEntry, DictionarySnapshot, DictionaryType } from '@/lib/dictionary/types'
import { groupEntries } from '@/lib/dictionary/snapshot'
import { overlayRejectionReason, recordOverlayRejections, type OverlayRejectionCounts, type OverlayRow } from './localizations'
import { DEFAULT_LOCALE, translatesTarget, type AppLocale } from '@/i18n/locales'
import { dictionaryEntityId } from '@/lib/i18n/content-hash'
import { localizeDictionary } from '@/lib/i18n/merge'

function fail(scope: string, error: unknown): never {
  if (!isDynamicServerUsage(error)) console.error('[' + scope + '] database access failed:', error)
  throw error instanceof Error ? error : new Error(scope + ' failed')
}

const DICTIONARY_TIMEOUT_MS = 4_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new Error(`[dictionary] prefetch timeout ${ms}ms`))
    }, ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); if (timedOut) console.error('[dictionary] underlying query failed after timeout:', error); reject(error) },
    )
  })
}

const CACHE_TTL_MS = 60_000
const cacheByLocale: Partial<Record<AppLocale, { at: number; entries: DictionaryEntry[] }>> = {}
const inflightByLocale: Partial<Record<AppLocale, Promise<DictionaryEntry[]>>> = {}

async function loadAllDictionaryEntries(locale: AppLocale): Promise<DictionaryEntry[]> {
  try {
    const [canonicalRows, overlayRows] = await withTimeout(Promise.all([
      db.select().from(dictionaries).orderBy(asc(dictionaries.type), asc(dictionaries.sortOrder), asc(dictionaries.key)),
      !translatesTarget(locale) ? Promise.resolve([]) : db.select().from(contentLocalizations).where(and(
        eq(contentLocalizations.entityType, 'dictionary'), eq(contentLocalizations.locale, locale), eq(contentLocalizations.status, 'published'),
      )),
    ]), DICTIONARY_TIMEOUT_MS)
    const overlays = new Map<string, OverlayRow>()
    if (translatesTarget(locale)) {
      const overlayById = new Map(overlayRows.map((row) => [row.entityId, row as OverlayRow]))
      const rejections: OverlayRejectionCounts = { missing: 0, hash_mismatch: 0, invalid_payload: 0, id_mismatch: 0 }
      for (const canonical of canonicalRows) {
        const id = dictionaryEntityId(canonical.type, canonical.key)
        const row = overlayById.get(id)
        const reason = overlayRejectionReason(row, 'dictionary', { type: canonical.type, key: canonical.key, label: canonical.label })
        if (reason === null) overlays.set(id, row!)
        else rejections[reason] += 1
      }
      recordOverlayRejections(locale, 'dictionary', rejections)
    }
    const entries = canonicalRows.map((row) => {
      const overlay = overlays.get(dictionaryEntityId(row.type, row.key))
      const merged = localizeDictionary({ type: row.type, key: row.key, label: row.label, sortOrder: row.sortOrder, extra: row.extra ?? {} }, locale, overlay?.payload)
      return { ...merged, type: merged.type as DictionaryType }
    })
    cacheByLocale[locale] = { at: Date.now(), entries }
    return entries
  } catch (error) {
    fail('listDictionaryEntries', error)
  }
}

export async function listDictionaryEntries(locale: AppLocale = DEFAULT_LOCALE): Promise<DictionaryEntry[]> {
  const cached = cacheByLocale[locale]
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.entries
  if (!inflightByLocale[locale]) {
    inflightByLocale[locale] = loadAllDictionaryEntries(locale).finally(() => { delete inflightByLocale[locale] })
  }
  return inflightByLocale[locale]!
}

export async function listDictionaryEntriesByType(type: DictionaryType, locale: AppLocale = DEFAULT_LOCALE): Promise<DictionaryEntry[]> {
  return (await listDictionaryEntries(locale)).filter((entry) => entry.type === type)
}

export async function getDictionarySnapshot(locale: AppLocale = DEFAULT_LOCALE): Promise<DictionarySnapshot> {
  return groupEntries(await listDictionaryEntries(locale))
}

const warnedMissing = new Set<string>()
function warnMissingDictionaryText(type: DictionaryType, key: string) {
  const id = type + ':' + key
  if (process.env.NODE_ENV === 'production' && warnedMissing.has(id)) return
  warnedMissing.add(id)
  console.warn('[dictionary] missing server text -> ' + id)
}

/** Resolve a localized label. Missing locale overlays fall back to canonical English, never Chinese. */
export async function resolveDictionaryText(type: DictionaryType, key: string | null | undefined, locale: AppLocale = DEFAULT_LOCALE): Promise<string | null> {
  if (!key) return null
  const entries = await listDictionaryEntries(locale)
  const hit = entries.find((entry) => entry.type === type && entry.key === key)
  if (!hit || !hit.label) { warnMissingDictionaryText(type, key); return null }
  return hit.label
}

export function clearDictionaryCache() {
  for (const key of Object.keys(cacheByLocale) as AppLocale[]) delete cacheByLocale[key]
  for (const key of Object.keys(inflightByLocale) as AppLocale[]) delete inflightByLocale[key]
}
