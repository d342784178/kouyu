'use client'

import { useTranslations } from 'next-intl'

/**
 * Hook for the generated UI-copy namespace (`messages/<locale>/auto.json`).
 *
 * Most interface copy was originally written inline in client components. The automatic extraction
 * gives each distinct Chinese template a stable key (`a_<hash>`) and keeps it in the `auto`
 * namespace, so these components can react to the active locale without changing the original
 * copy. Hand-authored feature namespaces (`home`, `profile`, `learn`, …) remain the preferred
 * place for copy that is edited by hand or belongs to a product flow.
 *
 * Template values are passed positionally and become ICU arguments `{v0}`, `{v1}`, …
 */
export function useAutoT(): (key: string, ...values: unknown[]) => string {
  const t = useTranslations('auto')
  return (key, ...values) => {
    const vars: Record<string, string | number> = {}
    values.forEach((value, index) => {
      vars[`v${index}`] = typeof value === 'number' ? value : String(value ?? '')
    })
    return t(key as never, vars as never) as string
  }
}
