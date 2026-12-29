import { and, eq, inArray } from 'drizzle-orm'
import { db } from './index'
import { contentLocalizations } from './schema'
import { translatesTarget, type AppLocale } from '@/i18n/locales'
import { computeContentSourceHash, type ContentEntityType } from '@/lib/i18n/content-hash'
import { isOverlayIdAlignmentFailure, validateOverlayPayload } from '@/lib/i18n/overlay-contracts'
import { recordI18nMetric } from '@/lib/i18n/observability'

export interface OverlayRow {
  entityType: string
  entityId: string
  locale: string
  payload: Record<string, any>
  status: string
  sourceHash: string | null
  hashVersion: string
  source: string
}

export type OverlayRejectionReason = 'missing' | 'hash_mismatch' | 'invalid_payload' | 'id_mismatch'
export type OverlayRejectionCounts = Record<OverlayRejectionReason, number>

/**
 * One classification shared by every overlay consumer. Hash proves the canonical
 * source is unchanged; render validation proves the supplied payload is usable.
 * Returns null when the row can be merged, otherwise the low-cardinality reason.
 */
export function overlayRejectionReason(
  overlay: OverlayRow | undefined | null,
  entityType: ContentEntityType,
  canonical: Record<string, any>,
): OverlayRejectionReason | null {
  if (!overlay) return 'missing'
  if (overlay.status !== 'published' || overlay.hashVersion !== 'v1' || !overlay.sourceHash
    || overlay.sourceHash !== computeContentSourceHash(entityType, canonical, 'v1')) return 'hash_mismatch'
  // Legacy published rows may be partial, so render mode validates supplied
  // fields/IDs and merge falls back per field for legitimate omissions.
  const verdict = validateOverlayPayload(entityType, canonical, overlay.payload, { mode: 'render' })
  if (verdict.ok) return null
  return isOverlayIdAlignmentFailure(verdict.issues) ? 'id_mismatch' : 'invalid_payload'
}

export function isUsableOverlay(
  overlay: OverlayRow | undefined | null,
  entityType: ContentEntityType,
  canonical: Record<string, any>,
): overlay is OverlayRow {
  return overlayRejectionReason(overlay, entityType, canonical) === null
}

/** Emit only bounded counts/enums; never entity IDs, payloads or text. */
export function recordOverlayRejections(locale: AppLocale, entityType: ContentEntityType, counts: OverlayRejectionCounts): void {
  for (const reason of ['missing', 'hash_mismatch', 'id_mismatch', 'invalid_payload'] as const) {
    if (counts[reason] > 0) recordI18nMetric('overlay.unusable', { locale, entityType, reason, count: counts[reason] })
  }
}

/**
 * Load published overlays for a locale and keep only rows whose source_hash matches
 * the current canonical content. English never reads overlays.
 */
export async function loadUsableOverlays(
  entityType: ContentEntityType,
  ids: string[],
  locale: AppLocale,
  canonicalById: Map<string, Record<string, any>>,
): Promise<Map<string, Record<string, any>>> {
  const result = new Map<string, Record<string, any>>()
  if (!translatesTarget(locale) || ids.length === 0) return result
  const rows = await db
    .select({
      entityType: contentLocalizations.entityType,
      entityId: contentLocalizations.entityId,
      locale: contentLocalizations.locale,
      payload: contentLocalizations.payload,
      status: contentLocalizations.status,
      sourceHash: contentLocalizations.sourceHash,
      hashVersion: contentLocalizations.hashVersion,
      source: contentLocalizations.source,
    })
    .from(contentLocalizations)
    .where(and(eq(contentLocalizations.entityType, entityType), eq(contentLocalizations.locale, locale), eq(contentLocalizations.status, 'published'), inArray(contentLocalizations.entityId, ids)))
  const byId = new Map(rows.map((row) => [row.entityId, row]))
  const rejections: OverlayRejectionCounts = { missing: 0, hash_mismatch: 0, invalid_payload: 0, id_mismatch: 0 }
  for (const id of new Set(ids)) {
    const row = byId.get(id)
    const canonical = canonicalById.get(id)
    if (!row) {
      rejections.missing += 1
      continue
    }
    if (!canonical) continue
    const overlay = row as OverlayRow
    const reason = overlayRejectionReason(overlay, entityType, canonical)
    if (reason === null) result.set(id, overlay.payload)
    else rejections[reason] += 1
  }
  // Counts only: no entity ids or content leave this boundary.
  recordOverlayRejections(locale, entityType, rejections)
  return result
}
