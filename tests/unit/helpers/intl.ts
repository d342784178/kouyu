import { createElement, type ReactNode } from 'react'
import { NextIntlClientProvider } from 'next-intl'
import zh from '../../../messages/zh.json'
import zhAuto from '../../../messages/zh/auto.json'
import zhLearn from '../../../messages/zh/learn.json'

/**
 * Render a client component against the real Simplified Chinese catalog.
 * Production gets the same `auto` namespace from the locale layout; unit tests
 * that render isolated components only need the provider boundary.
 */
export function zhMessages(): Record<string, unknown> {
  return { ...(zh as Record<string, unknown>), ...(zhLearn as Record<string, unknown>), auto: zhAuto }
}

export function withZhCatalog(node: ReactNode) {
  return createElement(
    NextIntlClientProvider,
    { locale: 'zh', messages: zhMessages(), timeZone: 'Asia/Shanghai' },
    node,
  )
}
