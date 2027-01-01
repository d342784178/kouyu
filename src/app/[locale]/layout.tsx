import type { Metadata, Viewport } from 'next'
import { notFound } from 'next/navigation'
import { NextIntlClientProvider, hasLocale } from 'next-intl'
import { getTranslations, setRequestLocale } from 'next-intl/server'
import '../../styles/globals.css'
import AppShell from '../_shared/shell/AppShell'
import { alternateLocaleLinks, htmlAttrsForLocale } from '../_shared/i18n/locale-support'
import { VConsoleInit } from '@/components/VConsoleInit'
import GlobalAudioController from '../_shared/audio/GlobalAudioController'
import VocabHost from '../_shared/vocab/VocabHost'
import DictionaryProvider from '../_shared/dict/DictionaryProvider'
import { getDictionarySnapshot } from '@/lib/db/dictionary'
import { isDynamicServerUsage } from '@/lib/db'
import { staticFallbackSnapshot } from '@/lib/dictionary/snapshot'
import { routing } from '@/i18n/routing'
import type { AppLocale } from '@/i18n/locales'
import { loadMessages } from '@/i18n/messages'

export async function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  const locale = hasLocale(routing.locales, params.locale) ? params.locale : routing.defaultLocale
  const t = await getTranslations({ locale, namespace: 'meta' })
  return {
    title: t('title'),
    description: t('description'),
    alternates: { languages: alternateLocaleLinks() },
  }
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#FAF8F5',
}

async function loadDictionary(locale: AppLocale): Promise<{ snapshot: Awaited<ReturnType<typeof getDictionarySnapshot>>; error: string | null }> {
  try {
    return { snapshot: await getDictionarySnapshot(locale), error: null }
  } catch (error) {
    if (!isDynamicServerUsage(error)) {
      console.error('[layout] dictionary prefetch failed, using static fallback:', error)
    }
    return { snapshot: staticFallbackSnapshot(locale), error: 'DICTIONARY_LOAD_FAILED' }
  }
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: { locale: string }
}) {
  if (!hasLocale(routing.locales, params.locale)) notFound()
  const locale = params.locale as AppLocale
  setRequestLocale(locale)
  const [dict, messages] = await Promise.all([loadDictionary(locale), loadMessages(locale)])
  const { lang: htmlLang, dir: htmlDir } = htmlAttrsForLocale(locale)
  return (
    <html lang={htmlLang} dir={htmlDir}>
      <body className="bg-canvas text-body">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <VConsoleInit />
          <GlobalAudioController />
          <DictionaryProvider key={locale} initialSnapshot={dict.snapshot} initialError={dict.error}>
            <VocabHost>
              <AppShell>{children}</AppShell>
            </VocabHost>
          </DictionaryProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
