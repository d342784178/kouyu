import { NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/topics/[id] 主题详情：场景列表 + 顺序（L2→L3）
 *
 * category 与 scenes[].difficulty 都是字典 key；展示文案由前端 useDict().t() 解析。
 * 不再返回拼好中文的 breadcrumb——面包屑是展示层结构，服务端把"已翻译文本"塞进
 * name 字段后前端无法区分它是 key 还是中文，迁移时只能整条链路一起改。
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const sql = neon(process.env.DATABASE_URL || '')
    const { id } = params
    const topicRows = await sql`SELECT * FROM topics WHERE id = ${id}`
    if (!topicRows.length) return NextResponse.json({ error: 'Topic not found', code: 'TOPIC_NOT_FOUND' }, { status: 404 })
    const t = topicRows[0]
    const scenes = await sql`SELECT id, name, description, difficulty, "order" FROM scenes WHERE topic_id = ${id} ORDER BY "order", name`
    const subCounts = await sql`SELECT s.id, count(ss.id)::int AS n FROM scenes s LEFT JOIN sub_scenes ss ON ss.scene_id = s.id WHERE s.topic_id = ${id} GROUP BY s.id`
    const countMap: Record<string, number> = {}
    subCounts.forEach((r: any) => { countMap[r.id] = r.n })
    return NextResponse.json({
      topic: { id: t.id, name: t.name, category: t.category, level: t.level, description: t.description },
      scenes: scenes.map((s: any) => ({ id: s.id, name: s.name, description: s.description, difficulty: s.difficulty, order: s.order, subSceneCount: countMap[s.id] || 0 })),
      nextSceneId: scenes[0]?.id || null,
    }, { status: 200, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[/api/topics/[id]] 错误:', error)
    return NextResponse.json({ error: 'Internal server error', code: 'TOPIC_LOAD_FAILED' }, { status: 500 })
  }
}
