import { afterEach, describe, expect, it, vi } from 'vitest'
import { recordI18nMetric, resetI18nMetrics, snapshotI18nMetrics } from '@/lib/i18n/observability'

afterEach(() => {
  vi.restoreAllMocks()
  resetI18nMetrics()
})

describe('i18n observability adapter', () => {
  it('aggregates low-cardinality counters and emits one structured warning per key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    recordI18nMetric('overlay.unusable', { locale: 'zh', entityType: 'vocabulary', reason: 'missing', count: 3 })
    recordI18nMetric('overlay.unusable', { locale: 'zh', entityType: 'vocabulary', reason: 'missing', count: 2 })
    recordI18nMetric('message.group_fallback', { locale: 'zh', group: 'practice', reason: 'missing' })

    expect(snapshotI18nMetrics()).toEqual({
      'overlay.unusable|zh|vocabulary|missing': 5,
      'message.group_fallback|zh|practice|missing': 1,
    })
    expect(warn).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(warn.mock.calls[0][0]).replace('[i18n-metric] ', ''))).toEqual({
      event: 'overlay.unusable', locale: 'zh', entityType: 'vocabulary', reason: 'missing', count: 3,
    })
  })
})
