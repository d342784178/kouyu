import { describe, expect, it } from 'vitest'
import {
  alignExampleTranslations,
  buildCanonicalSupportPrompt,
  buildFreshWordPrompt,
  localizedExamplesWithTranslations,
  type CanonicalExample,
} from '@/lib/vocab/server/explain'
import type { AppLocale, LocaleConfig } from '@/i18n/locales'

const arabic: LocaleConfig = {
  code: 'ar', bcp47: 'ar-SA', label: 'العربية', dir: 'rtl', promptName: 'Arabic', translatesTarget: true,
}
const canonical: CanonicalExample[] = [
  { id: 'ex_1', en: 'I commute by train.', from: 'dict' },
  { id: 'ex_2', en: 'She commutes by bus.', from: 'ai' },
]

function systemOf(messages: { role: string; content: string }[]): string {
  return messages.find((message) => message.role === 'system')?.content ?? ''
}

describe('vocabulary AI wire schema is locale-neutral', () => {
  it.each(['zh', 'en'] as const)('never asks %s callers for a zh-specific field', (locale) => {
    const fresh = systemOf(buildFreshWordPrompt({ word: 'commute', locale }))
    const support = systemOf(buildCanonicalSupportPrompt({
      word: 'commute', locale, canonicalDefinition: 'travel to work', canonicalExamples: canonical,
    }))
    for (const prompt of [fresh, support]) {
      expect(prompt).toMatch(/meaning \(concise learner-friendly sense list/)
      expect(prompt).toMatch(/translation:/)
      expect(prompt).not.toMatch(/\bzh\b/i)
    }
    expect(support).toContain(locale === 'zh' ? 'translation: its Simplified Chinese gloss' : 'translation: an empty string')
  })

  it('a synthetic third language prompt is driven only by its registry entry (prompt generation only)', () => {
    const fresh = buildFreshWordPrompt({ word: 'commute', locale: 'en', localeConfig: arabic })
    const support = buildCanonicalSupportPrompt({
      word: 'commute', locale: 'en', localeConfig: arabic, canonicalDefinition: 'travel to work', canonicalExamples: canonical,
    })
    for (const prompt of [fresh, support]) {
      const system = systemOf(prompt)
      expect(system).toContain('support explanations are in Arabic')
      expect(system).toContain('Learner support language: Arabic')
      expect(system).not.toMatch(/\bzh\b/i)
    }
    expect(systemOf(fresh)).toContain('meaning (concise learner-friendly sense list in Arabic')
    expect(systemOf(fresh)).toContain('translation: its Arabic gloss')
    expect(systemOf(support)).toContain('translation: its Arabic gloss')
  })
})

describe('example gloss compatibility adapter', () => {
  it('accepts the neutral translation field from a new model response', () => {
    expect(alignExampleTranslations(canonical, [
      { en: 'She commutes by bus.', translation: '她乘公交通勤。' },
    ], 'zh')).toEqual([{ id: 'ex_2', translation: '她乘公交通勤。' }])
  })

  it('still reads legacy zh-only responses without advertising the legacy key to the model', () => {
    expect(alignExampleTranslations(canonical, [
      { en: 'I commute by train.', zh: '我乘火车通勤。' },
    ], 'zh')).toEqual([{ id: 'ex_1', translation: '我乘火车通勤。' }])
  })

  it('prefers the neutral field when both keys are present and returns localized examples under neutral names', () => {
    const aligned = alignExampleTranslations(canonical, [
      { en: 'I commute by train.', translation: '新字段', zh: '旧字段' },
    ], 'zh')
    expect(aligned).toEqual([{ id: 'ex_1', translation: '新字段' }])
    expect(localizedExamplesWithTranslations(canonical, aligned)).toEqual([
      { en: 'I commute by train.', translation: '新字段', from: 'dict' },
      { en: 'She commutes by bus.', translation: '', from: 'ai' },
    ])
  })

  it('refuses the legacy zh-only example field for every non-zh locale, including a synthetic RTL language', () => {
    for (const locale of ['en', 'ar' as AppLocale]) {
      expect(alignExampleTranslations(canonical, [
        { en: 'I commute by train.', zh: '我乘火车通勤。' },
      ], locale)).toEqual([])
    }
    expect(alignExampleTranslations(canonical, [
      { en: 'I commute by train.', translation: 'أتنقل بالقطار.' },
    ], 'ar' as AppLocale)).toEqual([{ id: 'ex_1', translation: 'أتنقل بالقطار.' }])
  })
})
