/**
 * Low-cardinality i18n health signals. This is deliberately a tiny process-local
 * adapter (no vendor dependency): structured JSON logs for collection plus
 * counters that tests/diagnostics can snapshot. Never pass words, sentences,
 * user ids or overlay payloads here — only enum-like labels and counts.
 */
export type I18nMetricEvent =
  | 'message.bundle_fallback'
  | 'message.group_fallback'
  | 'overlay.unusable'
  | 'vocab.explain.overlay_attempt'
  | 'vocab.explain.overlay_build'
  | 'vocab.explain.overlay_failed'

export interface I18nMetricFields {
  locale?: string
  group?: string
  entityType?: string
  reason?: 'missing' | 'hash_mismatch' | 'invalid_payload' | 'id_mismatch' | 'not_published' | 'canonical_fallback'
    | 'llm_error' | 'invalid_output' | 'save_failed' | 'save_skipped'
  count?: number
}

const counters = new Map<string, number>()
const warned = new Set<string>()

export function recordI18nMetric(event: I18nMetricEvent, fields: I18nMetricFields = {}): void {
  const key = `${event}|${fields.locale ?? '*'}|${fields.group ?? fields.entityType ?? '*'}|${fields.reason ?? '*'}`
  counters.set(key, (counters.get(key) ?? 0) + (fields.count ?? 1))
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[i18n-metric] ${JSON.stringify({ event, ...fields })}`)
}

/** Cumulative since process start; keys are bounded by registered locales/entities/reasons. */
export function snapshotI18nMetrics(): Record<string, number> {
  return Object.fromEntries(counters)
}

/** Test/diagnostic reset only; production code must not call this. */
export function resetI18nMetrics(): void {
  counters.clear()
  warned.clear()
}
