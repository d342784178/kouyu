import { NextRequest, NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** GET /api/topics?category=&page=&pageSize= 主题列表（L2） */
export async function GET(request: NextRequest) {
  try {
    const sql = neon(process.env.DATABASE_URL || '')
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '20', 10)))
    const offset = (page - 1) * pageSize

    const where = category && category !== '全部' ? sql.query.bind(null) : null
    // 用 tagged template 分支，避免动态 SQL 拼接
    const rows = category && category !== '全部'
      ? await sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id WHERE t.category = ${category} GROUP BY t.id ORDER BY t."order" LIMIT ${pageSize} OFFSET ${offset}`
      : await sql`SELECT t.*, count(s.id)::int AS scene_count FROM topics t LEFT JOIN scenes s ON s.topic_id = t.id GROUP BY t.id ORDER BY t.category, t."order" LIMIT ${pageSize} OFFSET ${offset}`
    const countRows = category && category !== '全部'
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
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}