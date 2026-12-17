import { NextRequest, NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'
import { parseCategoryFilter } from '@/lib/dictionary/filter'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/topics?category=&page=&pageSize= 主题列表（L2）
 *
 * category 传字典 key（travel/food/shop/service/transit/social），省略或 "all" 表示不过滤。
 * 过去用中文「全部」做哨兵；哨兵只属于 UI 的"未选择"状态，不该进接口语义。
 */
export async function GET(request: NextRequest) {
  try {
    const sql = neon(process.env.DATABASE_URL || '')
    const { searchParams } = new URL(request.url)
    const filter = parseCategoryFilter(searchParams.get('category'))
    if (!filter.ok) {
      return NextResponse.json(
        { error: '不支持的分类参数', code: 'INVALID_CATEGORY', details: { category: filter.category } },
        { status: 400 }
      )
    }
    const category = filter.category
    const hasCategory = category !== null
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '20', 10)))
    const offset = (page - 1) * pageSize

    // 用 tagged template 分支，避免动态 SQL 拼接
    const rows = hasCategory
      ? await sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id WHERE t.category = ${category} GROUP BY t.id ORDER BY t."order" LIMIT ${pageSize} OFFSET ${offset}`
      : await sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id GROUP BY t.id ORDER BY t.category, t."order" LIMIT ${pageSize} OFFSET ${offset}`
    const countRows = hasCategory
      ? await sql`SELECT count(*)::int AS n FROM topics WHERE category = ${category}`
      : await sql`SELECT count(*)::int AS n FROM topics`

    const data = rows.map((r: any) => ({
      id: r.id, name: r.name, category: r.category, level: r.level,
      coverImage: r.cover_image, order: r.order, sceneCount: r.scene_count,
    }))
    const totalCount = Number(countRows[0]?.n || 0)
    return NextResponse.json({ data, pagination: { page, pageSize, totalCount, hasMore: page * pageSize < totalCount } }, {
      status: 200, headers: { 'Cache-Control': 'no-store', 'Pragma': 'no-cache' },
    })
  } catch (error) {
    console.error('[/api/topics] 错误:', error)
    return NextResponse.json({ error: 'Internal server error', code: 'TOPICS_LOAD_FAILED' }, { status: 500 })
  }
}
