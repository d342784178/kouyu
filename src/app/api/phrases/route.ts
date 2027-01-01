import { NextRequest, NextResponse } from 'next/server'
import { getPhrases } from '@/lib/db/phrases'
import { applyLocaleCacheHeaders, invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: NextRequest) {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  try {
    const data = await getPhrases(resolved.locale)
    return applyLocaleCacheHeaders(NextResponse.json(data, { status: 200 }), resolved, 'public, max-age=0, s-maxage=60, stale-while-revalidate=30')
  } catch (error) {
    console.error('Error fetching phrases:', error)
    const t = await getServerT(resolved.locale, 'server')
    return NextResponse.json({ error: t('api.phrase.loadFailed'), code: 'PHRASES_LOAD_FAILED' }, { status: 500 })
  }
}
