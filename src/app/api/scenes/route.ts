import { NextRequest, NextResponse } from 'next/server'
import { getScenesPage } from '@/lib/db/scenes'
import { parseCategoryFilter } from '@/lib/dictionary/filter'
import { applyLocaleCacheHeaders, invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** 纯目录接口：短 CDN 缓存与 cachedCatalog 的 60s TTL 同口径，避免双真源漂移 */
const CATALOG_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=30',
}

export async function GET(request: NextRequest) {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')
  try {
    const { searchParams } = new URL(request.url)
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '10', 10)))
    const filter = parseCategoryFilter(searchParams.get('category'))
    if (!filter.ok) {
      return NextResponse.json(
        { error: t('api.scene.invalidCategory'), code: 'INVALID_CATEGORY', details: { category: filter.category } },
        { status: 400 }
      )
    }
    const search = searchParams.get('search')
    const result = await getScenesPage(resolved.locale, filter.category, search, page, pageSize)
    return applyLocaleCacheHeaders(NextResponse.json(result, { status: 200 }), resolved, CATALOG_HEADERS['Cache-Control'])
  } catch (error) {
    console.error('Error fetching scenes:', error)
    return NextResponse.json({ error: t('api.scene.loadListFailed'), code: 'SCENES_LOAD_FAILED' }, { status: 500 })
  }
}
