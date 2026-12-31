/**
 * Pure canonical + overlay merge functions (L0). English is always the fallback;
 * Chinese is never used as a fallback for another locale. Missing fields keep
 * canonical English values so the UI can show a readable, honest fallback.
 */
import { translatesTarget, type AppLocale } from '@/i18n/locales'

type Dict = Record<string, any>
const pickOverlay = (locale: AppLocale, overlay: Dict | undefined, key: string): any =>
  !translatesTarget(locale) ? undefined : overlay?.[key]
const textOr = (value: any, fallback: any) => (typeof value === 'string' && value.trim() ? value : fallback)
/**
 * Support translation: published overlay first, canonical English otherwise.
 * English UI omits support translations entirely (it already shows the target text).
 */
export const supportTranslation = (locale: AppLocale, value: any, fallback: any): string | undefined =>
  translatesTarget(locale) ? textOr(value, fallback) : undefined

export function localizeTopic<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return { ...row, name: textOr(pickOverlay(locale, overlay, 'name'), row.name), description: textOr(pickOverlay(locale, overlay, 'description'), row.description) }
}
export function localizeScene<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return {
    ...row,
    name: textOr(pickOverlay(locale, overlay, 'name'), row.name),
    description: textOr(pickOverlay(locale, overlay, 'description'), row.description),
    tags: Array.isArray(pickOverlay(locale, overlay, 'tags')) ? overlay!.tags : row.tags,
  }
}
export function localizeSubScene<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return { ...row, name: textOr(pickOverlay(locale, overlay, 'name'), row.name), description: textOr(pickOverlay(locale, overlay, 'description'), row.description) }
}
export function localizeQaPair<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  const byId = (items: any) => new Map((Array.isArray(items) ? items : []).map((x: any) => [x.id, x]))
  const followUps = byId(overlay?.followUps)
  const alternatives = byId(overlay?.alternatives)
  const vocabulary = byId(overlay?.vocabulary)
  return {
    ...row,
    triggerTranslation: supportTranslation(locale, overlay?.triggerTranslation, row.triggerText),
    scenarioHint: textOr(pickOverlay(locale, overlay, 'scenarioHint'), row.scenarioHint),
    usageNote: textOr(pickOverlay(locale, overlay, 'usageNote'), row.usageNote),
    learningGoalText: textOr(pickOverlay(locale, overlay, 'learningGoal'), row.learningGoal),
    followUps: (row.followUps ?? []).map((x: any) => ({ ...x, translation: supportTranslation(locale, followUps.get(x.id)?.translation, x.text) })),
    alternatives: (row.alternatives ?? []).map((x: any) => ({ ...x, translation: supportTranslation(locale, alternatives.get(x.id)?.translation, x.text) })),
    vocabulary: (row.vocabulary ?? []).map((x: any) => ({ ...x, meaning: textOr(pickOverlay(locale, overlay, 'vocabulary') && vocabulary.get(x.id)?.meaning, x.meaning) })),
  }
}
export function localizePracticeContent<T extends Dict>(content: T, locale: AppLocale, overlay?: Dict): T {
  const options = new Map((Array.isArray(overlay?.intentOptions) ? overlay!.intentOptions : []).map((x: any) => [x.id, x]))
  const merged: Dict = {
    ...content,
    situation: textOr(pickOverlay(locale, overlay, 'situation'), content.situation),
    intent: textOr(pickOverlay(locale, overlay, 'intent'), content.intent),
    hint: textOr(pickOverlay(locale, overlay, 'hint'), content.hint),
    explanation: textOr(pickOverlay(locale, overlay, 'explanation'), content.explanation),
  }
  if (Array.isArray(content.intentOptions)) {
    merged.intentOptions = content.intentOptions.map((o: any) => ({ ...o, text: textOr(!translatesTarget(locale) ? undefined : options.get(o.id)?.text, o.text), intentCn: undefined }))
  }
  return merged as T
}
export function localizePhrase<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return {
    ...row,
    translation: supportTranslation(locale, overlay?.translation, row.english),
    pronunciationTips: textOr(pickOverlay(locale, overlay, 'pronunciationTips'), row.pronunciationTips),
  }
}
export function localizePhraseExample<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return {
    ...row,
    translation: supportTranslation(locale, overlay?.translation, row.english),
    title: textOr(pickOverlay(locale, overlay, 'title'), row.title),
    desc: textOr(pickOverlay(locale, overlay, 'desc'), row.desc),
    usage: textOr(pickOverlay(locale, overlay, 'usage'), row.usage),
  }
}
export function localizeVocabulary<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  const byId = new Map((Array.isArray(overlay?.examples) ? overlay!.examples : []).map((x: any) => [x.id, x]))
  return {
    ...row,
    meaning: textOr(pickOverlay(locale, overlay, 'meaning'), row.definition),
    examples: (row.examples ?? []).map((x: any) => ({ ...x, translation: supportTranslation(locale, byId.get(x.id)?.translation, x.en), zh: undefined })),
  }
}
export function localizeDictionary<T extends Dict>(row: T, locale: AppLocale, overlay?: Dict): T {
  return { ...row, label: textOr(pickOverlay(locale, overlay, 'label'), row.label) }
}
