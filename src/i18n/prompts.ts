import { getLocaleConfig, translatesTarget, type AppLocale, type LocaleConfig } from './locales'

export function feedbackLanguageName(locale: AppLocale): string {
  return getLocaleConfig(locale).promptName
}

/**
 * The only runtime instruction for learner-facing explanation language.
 * Target English sentences/examples and JSON keys must never be translated.
 */
export function feedbackLanguageInstruction(locale: AppLocale, registryEntry?: LocaleConfig): string {
  // Optional injected config lets registry regression tests exercise a synthetic third locale.
  const config = registryEntry ?? getLocaleConfig(locale)
  const language = config.promptName
  const base = `Learner support language: ${language}. Write all learner-facing explanations, hints, feedback and translations in ${language}. Keep English target sentences, target phrases, accepted responses, English examples and JSON keys unchanged.`
  if (!config.translatesTarget) {
    return `Learner support language: ${language}. Write all learner-facing explanations, hints and feedback in clear, learner-friendly ${language}. Do NOT generate ${language} translations of ${language} target sentences or examples. Keep all English target sentences, target phrases, accepted responses, English examples and JSON keys unchanged.`
  }
  return base
}

/** True when interface/support language already is the target language (no translation overlay needed). */
export function usesTargetLanguageAsSupport(locale: AppLocale): boolean {
  return !translatesTarget(locale)
}
