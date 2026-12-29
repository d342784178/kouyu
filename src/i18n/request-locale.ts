import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { DEFAULT_LOCALE, isAppLocale, localeFromAcceptLanguage, type AppLocale } from './locales'
import { getServerT } from './messages'

export const LOCALE_COOKIE = 'NEXT_LOCALE'
export const LOCALE_HEADER = 'x-app-locale'

export interface RequestLocaleResult {
  locale: AppLocale
  /** Only query/path locales may enter a shared public cache key. */
  explicitPublic: boolean
  /** Present (including as an empty string) whenever the caller supplied an unsupported locale. */
  invalidExplicit?: string
}

/**
 * Resolve the support locale for an API request. Precedence:
 * explicit query/header -> cookie -> Accept-Language -> default.
 * Shared CDNs must only cache responses whose locale came from ?locale=.
 */
export function resolveRequestLocale(request: NextRequest, bodyLocale?: unknown): RequestLocaleResult {
  const query = request.nextUrl.searchParams.get('locale')
  if (query !== null) {
    return isAppLocale(query)
      ? { locale: query, explicitPublic: true }
      : { locale: DEFAULT_LOCALE, explicitPublic: false, invalidExplicit: query }
  }
  if (bodyLocale !== undefined) {
    return isAppLocale(bodyLocale)
      ? { locale: bodyLocale, explicitPublic: false }
      : { locale: DEFAULT_LOCALE, explicitPublic: false, invalidExplicit: String(bodyLocale) }
  }
  const header = request.headers.get(LOCALE_HEADER)
  if (header !== null) {
    return isAppLocale(header)
      ? { locale: header, explicitPublic: false }
      : { locale: DEFAULT_LOCALE, explicitPublic: false, invalidExplicit: header }
  }
  const cookie = request.cookies.get(LOCALE_COOKIE)?.value
  if (isAppLocale(cookie)) return { locale: cookie, explicitPublic: false }
  const accept = localeFromAcceptLanguage(request.headers.get('accept-language'))
  return { locale: accept ?? DEFAULT_LOCALE, explicitPublic: false }
}

/** Apply public only when the locale is part of the URL; otherwise keep it private. */
export function applyLocaleCacheHeaders(
  response: NextResponse,
  resolved: RequestLocaleResult,
  publicHeader: string,
): NextResponse {
  if (resolved.explicitPublic && resolved.invalidExplicit === undefined) {
    response.headers.set('Cache-Control', publicHeader)
  } else {
    response.headers.set('Cache-Control', 'private, no-store')
  }
  return response
}

export async function invalidLocaleResponse(request: NextRequest, resolved: RequestLocaleResult): Promise<NextResponse> {
  const invalid = resolved.invalidExplicit
  if (invalid === undefined) throw new Error('invalidLocaleResponse called without invalid locale')
  const t = await getServerT(resolved.locale, 'server')
  const label = invalid || t('api.emptyValue')
  const error = t('api.unsupportedLocale', { locale: label })
  const response = NextResponse.json({ code: 'UNSUPPORTED_LOCALE', error }, { status: 400 })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
