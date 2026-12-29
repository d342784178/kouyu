import type { TextTranslator } from '@/i18n/translator'
import enPractice from '../../messages/en/practice.json'
import zhPractice from '../../messages/zh/practice.json'
import enRuntime from '../../messages/en/runtime.json'
import zhRuntime from '../../messages/zh/runtime.json'
import enReplyIntent from '../../messages/en/reply-intent.json'
import zhReplyIntent from '../../messages/zh/reply-intent.json'

/** Test-only strict catalog lookup; mimics the merged next-intl catalogs without a provider. */
export function catalogTranslator(tree: unknown): TextTranslator {
  return (key, values) => {
    const record = tree && typeof tree === 'object' ? tree as Record<string, unknown> : {}
    const raw = typeof record[key] === 'string' ? record[key] : key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree)
    const template = typeof raw === 'string' ? raw : key
    if (!values) return template
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (all, name: string) => values[name] === undefined ? all : String(values[name]))
  }
}

export const practiceT = { en: catalogTranslator(enPractice), zh: catalogTranslator(zhPractice) }
export const runtimeT = { en: catalogTranslator(enRuntime), zh: catalogTranslator(zhRuntime) }
export const replyIntentT = { en: catalogTranslator(enReplyIntent), zh: catalogTranslator(zhReplyIntent) }
