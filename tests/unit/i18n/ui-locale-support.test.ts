import { describe, expect, it } from 'vitest'
import { LOCALES, type LocaleConfig } from '@/i18n/locales'
import { mergeMessageCatalog } from '@/i18n/messages'
import {
  alternateLocaleLinks,
  formatLocaleDate,
  formatLocaleTime,
  htmlAttrsForLocale,
  resolveLocaleConfig,
  showSupportOverlay,
  visibleSupportOverlay,
  type LocaleRegistry,
} from '@/app/_shared/i18n/locale-support'
import {
  createPracticeCopy,
  type PracticeTranslator,
} from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/practice-i18n'
import enAuto from '../../../messages/en/auto.json'
import zhAuto from '../../../messages/zh/auto.json'
import enLearn from '../../../messages/en/learn.json'
import zhLearn from '../../../messages/zh/learn.json'
import enPractice from '../../../messages/en/practice.json'
import zhPractice from '../../../messages/zh/practice.json'

/** A pseudo third language injected only through config + translation data. */
const PSEUDO_LOCALE: LocaleConfig = {
  code: 'ar',
  bcp47: 'ar-SA',
  label: 'العربية',
  dir: 'rtl',
  promptName: 'Arabic',
  translatesTarget: true,
}
const REGISTRY: LocaleRegistry = [...LOCALES, PSEUDO_LOCALE]

function translatorFrom(catalog: Record<string, unknown>): PracticeTranslator {
  return (key, values) => {
    const raw = key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown> | undefined)?.[part], catalog)
    if (typeof raw !== 'string') throw new Error(`Missing message key: ${key}`)
    return values ? raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : raw
  }
}

function leafPaths(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leafPaths(child, prefix ? `${prefix}.${key}` : key),
  )
}

function icuVariables(value: string): string[] {
  return [...new Set([...value.matchAll(/\{([A-Za-z0-9_]+)(?:,|\})/g)].map((m) => m[1]))].sort()
}

describe('UI locale semantics come from the registry', () => {
  it('derives html lang/dir and hreflang alternates from config, including RTL', () => {
    expect(htmlAttrsForLocale('zh', REGISTRY)).toEqual({ lang: 'zh-CN', dir: 'ltr' })
    expect(htmlAttrsForLocale('en', REGISTRY)).toEqual({ lang: 'en', dir: 'ltr' })
    expect(htmlAttrsForLocale('ar', REGISTRY)).toEqual({ lang: 'ar-SA', dir: 'rtl' })
    expect(htmlAttrsForLocale('ar-SA', REGISTRY)).toEqual({ lang: 'ar-SA', dir: 'rtl' })
    expect(resolveLocaleConfig('ar_SA', REGISTRY).code).toBe('ar')
    expect(alternateLocaleLinks(REGISTRY)).toEqual({ zh: '/zh', ja: '/ja', ko: '/ko', es: '/es', fr: '/fr', de: '/de', en: '/en', ar: '/ar' })
    expect(alternateLocaleLinks()).toEqual(Object.fromEntries(LOCALES.map((c) => [c.code, `/${c.code}`])))
  })

  it('formats date and time with the configured BCP-47 tag', () => {
    const date = new Date('2026-12-29T12:34:00Z')
    const options: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', weekday: 'long' }
    expect(formatLocaleDate('zh', date, options, REGISTRY)).toBe(new Intl.DateTimeFormat('zh-CN', options).format(date))
    expect(formatLocaleDate('ar', date, options, REGISTRY)).toBe(new Intl.DateTimeFormat('ar-SA', options).format(date))
    expect(formatLocaleDate('ar', date, options, REGISTRY)).not.toBe(formatLocaleDate('en', date, options, REGISTRY))
    const timeOptions: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
    expect(formatLocaleTime('ar', date.getTime(), timeOptions, REGISTRY)).toBe(
      date.toLocaleTimeString('ar-SA', timeOptions),
    )
  })

  it('hides localized support overlays for the target-language UI and shows them for other locales', () => {
    const overlay = '已经本地化的支持文本'
    expect(showSupportOverlay('en', overlay, REGISTRY)).toBe(false)
    expect(visibleSupportOverlay('en', overlay, REGISTRY)).toBeUndefined()
    expect(showSupportOverlay('zh', overlay, REGISTRY)).toBe(true)
    expect(visibleSupportOverlay('zh', overlay, REGISTRY)).toBe(overlay)
    expect(visibleSupportOverlay('ar', 'ترجمة', REGISTRY)).toBe('ترجمة')
    for (const locale of ['zh', 'ar', 'en']) {
      expect(visibleSupportOverlay(locale, '', REGISTRY)).toBeUndefined()
      expect(visibleSupportOverlay(locale, '   ', REGISTRY)).toBeUndefined()
      expect(visibleSupportOverlay(locale, null, REGISTRY)).toBeUndefined()
      expect(visibleSupportOverlay(locale, undefined, REGISTRY)).toBeUndefined()
    }
  })

  it('uses English as the universal fallback for missing translation leaves', () => {
    const merged = mergeMessageCatalog(enPractice, {
      slots: { name: 'الاسم' },
      judge: { cleanScenarioDetails: 'تفاصيل الموقف' },
    }) as typeof enPractice
    expect(merged.slots.name).toBe('الاسم')
    expect(merged.slots.partySize).toBe(enPractice.slots.partySize)
    expect(merged.judge.cleanScenarioDetails).toBe('تفاصيل الموقف')
    expect(merged.judge.cleanRequired).toBe(enPractice.judge.cleanRequired)
  })
})

describe('practice copy is driven by the translator, not by locale branches', () => {
  const enCopy = createPracticeCopy(translatorFrom(enPractice))
  const zhCopy = createPracticeCopy(translatorFrom(zhPractice))

  it('labels slots in English UI from practice.slots (target-language content is not hidden)', () => {
    expect(enCopy.slotLabelForLearner('seat_type')).toBe('Seat preference')
    expect(enCopy.knownSlotLabels(['seat_type', 'seat_number'])).toEqual(['Seat preference', 'Seat number'])
    expect(enCopy.scaffoldSlotLabel('unlisted_slot', 0)).toBe('Blank 1')
    expect(enCopy.slotLabelForLearner('side', 'on the right')).toBe('Which side')
    expect(enCopy.humanizeJudgeText('与 slotTruth 中的信息一致，检查 requiredSlots / missingSlots / 槽位')).toBe(
      '与 the scenario details一致，检查 required details / missing details / detail',
    )
    expect(enCopy.humanizeJudgeText('Say the whole sentence.')).toBe('Say the whole sentence.')
    expect(enCopy.slotLabelForLearner('seat_type')).not.toMatch(/[\u3400-\u9fff]/)
  })

  it('renders the same slot semantics in Chinese from the Chinese catalog', () => {
    expect(zhCopy.slotLabelForLearner('seat_type')).toBe('座位偏好')
    expect(zhCopy.slotLabelForLearner('side', 'on the right')).toBe('哪一侧')
    expect(zhCopy.scaffoldSlotLabel('unlisted_slot', 0)).toBe('第 1 个空')
    expect(zhCopy.humanizeJudgeText('与 slotTruth 中的信息一致')).toBe('与 场景信息一致')
  })

  it('drives a pseudo third locale purely from translation data, with English fallback', () => {
    const pseudo = mergeMessageCatalog(enPractice, {
      slots: {
        name: 'الاسم',
        seatPreference: 'تفضيل المقعد',
        whichSide: 'أي جانب',
        blankN: 'فراغ {index}',
      },
      judge: {
        cleanScenarioDetails: 'تفاصيل الموقف',
        cleanRequired: 'التفاصيل المطلوبة',
        cleanMissing: 'التفاصيل الناقصة',
        cleanDetail: 'تفصيل',
      },
    }) as typeof enPractice
    const copy = createPracticeCopy(translatorFrom(pseudo))
    expect(copy.slotLabelForLearner('name')).toBe('الاسم')
    expect(copy.slotLabelForLearner('seat_type')).toBe('تفضيل المقعد')
    expect(copy.slotLabelForLearner('party_size')).toBe(enPractice.slots.partySize)
    expect(copy.slotLabelForLearner('side', 'on the right')).toBe('أي جانب')
    expect(copy.slotLabelForLearner('side', 'fries')).toBe(enPractice.slots.sideDish)
    expect(copy.scaffoldSlotLabel('unlisted_slot', 0)).toBe('فراغ 1')
    expect(copy.knownSlotLabels(['seat_type', 'unlisted_slot'])).toEqual(['تفضيل المقعد'])
    expect(copy.humanizeJudgeText('与 slotTruth 中的信息一致；requiredSlots / missingSlots / 槽位')).toBe(
      '与 تفاصيل الموقف一致；التفاصيل المطلوبة / التفاصيل الناقصة / تفصيل',
    )
    expect(copy.humanizeJudgeText('A normal sentence.')).toBe('A normal sentence.')
  })
})

describe('UI catalogs stay in sync for any added locale', () => {
  it.each([
    ['auto', enAuto, zhAuto],
    ['learn', enLearn, zhLearn],
    ['practice', enPractice, zhPractice],
  ] as const)('%s: en and zh have identical keys and matching ICU placeholders', (_name, en, zh) => {
    const enKeys = leafPaths(en).sort()
    const zhKeys = leafPaths(zh).sort()
    expect(zhKeys).toEqual(enKeys)
    for (const key of enKeys) {
      const enValue = key.split('.').reduce<any>((acc, part) => acc?.[part], en)
      const zhValue = key.split('.').reduce<any>((acc, part) => acc?.[part], zh)
      if (typeof enValue === 'string' && typeof zhValue === 'string') {
        expect(icuVariables(zhValue)).toEqual(icuVariables(enValue))
      }
    }
  })

  it('covers every slot identifier used by the practice question bank', () => {
    const slots = Object.keys(enPractice.slots)
    const copy = createPracticeCopy(translatorFrom(enPractice))
    for (const slot of ['seat_type', 'party_size', 'position', 'side', 'final_city', '状态表达', '请求方式']) {
      expect(slots.length).toBeGreaterThan(0)
      expect(copy.slotLabelForLearner(slot)).toBeTruthy()
    }
  })
})
