import { NextRequest, NextResponse } from 'next/server'
import { getPhraseDetail } from '@/lib/db/phrases'
import { applyLocaleCacheHeaders, invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')
  try {
    const phrase = await getPhraseDetail(params.id, resolved.locale)
    if (!phrase) return NextResponse.json({ error: t('api.phrase.notFound'), code: 'PHRASE_NOT_FOUND' }, { status: 404 })
    return applyLocaleCacheHeaders(NextResponse.json(phrase, { status: 200 }), resolved, 'public, max-age=0, s-maxage=60, stale-while-revalidate=30')
  } catch (error) {
    console.error('Error fetching phrase:', error)
    return NextResponse.json({ error: t('api.phrase.detailLoadFailed'), code: 'PHRASE_LOAD_FAILED' }, { status: 500 })
  }
}
