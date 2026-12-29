/** Canonical English fallback for hook feedback when no provider exists (tests/SSR). */
import enRuntime from '../../../messages/en/runtime.json'
import type { TextTranslator } from '@/i18n/translator'

export const translateRuntimeEnglish: TextTranslator = (key, values) => {
  const raw = key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    enRuntime,
  )
  const template = typeof raw === 'string' ? raw : key
  if (!values) return template
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (all, name: string) => values[name] === undefined ? all : String(values[name]))
}
