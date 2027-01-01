/**
 * Canonical English default for pure practice helpers when no request/UI locale exists.
 * It reads the same canonical translation data that all other locales overlay, so a new
 * supported language never needs a new code fallback: callers on request paths pass the
 * catalog translator resolved from the locale registry.
 */
import enPractice from '../../../messages/en/practice.json'
import type { TextTranslator } from '@/i18n/translator'

function lookup(key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), enPractice)
}

export const translatePracticeEnglish: TextTranslator = (key, values) => {
  const raw = lookup(key)
  const template = typeof raw === 'string' ? raw : key
  if (!values) return template
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (all, name: string) => values[name] === undefined ? all : String(values[name]))
}

