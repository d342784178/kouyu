import { NextRequest, NextResponse } from 'next/server'
import { getTopicsPage } from '@/lib/db/topics'
import { parseCategoryFilter } from '@/lib/dictionary/filter'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** 纯目录接口：短 CDN 缓存与 cachedCatalog 的 60s TTL 同口径 */
const CATALOG_HEADERS = {
  'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=30',
}

/**
 * GET /api/topics?category=&page=&pageSize= 主题列表（L2）
 *
 * category 传字典 key（travel/food/shop/service/transit/social），省略或 "all" 表示不过滤。
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const filter = parseCategoryFilter(searchParams.get('category'))
    if (!filter.ok) {
      return NextResponse.json(
        { error: '不支持的分类参数', code: 'INVALID_CATEGORY', details: { category: filter.category } },
        { status: 400 }
      )
    }
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '20', 10)))
    const result = await getTopicsPage(filter.category, page, pageSize)
    return NextResponse.json(result, { status: 200, headers: CATALOG_HEADERS })
  } catch (error) {
    console.error('[/api/topics] 错误:', error)
    return NextResponse.json({ error: 'Internal server error', code: 'TOPICS_LOAD_FAILED' }, { status: 500 })
  }
}
