import { NextResponse } from 'next/server'
import { neon } from '@neondatabase/serverless'
import { getSubScenesBySceneId } from '@/lib/db/sub-scenes'
import { buildPracticeContent } from '@/lib/scene-learning/practice-content'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/scenes/[id]/practice-content
 *
 * 自主 AI 练习的配置由已有场景数据派生，不再让 LLM 现编一套再写回 scenes。
 * 派生规则本身在 lib/scene-learning/practice-content.ts（纯函数，有单测），
 * 路由只负责取数与拼响应——规则写在路由里既没法测，也会被下一个路由复制一份。
 */
export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const { id } = params

  try {
    const neonSql = neon(process.env.DATABASE_URL || '')
    const [sceneRows, subScenes, qaRows] = await Promise.all([
      neonSql`SELECT id, name, category, description, difficulty FROM scenes WHERE id = ${id}`,
      getSubScenesBySceneId(id),
      neonSql`
        SELECT q.dialogue_mode AS "dialogueMode", q.trigger_text AS "triggerText",
               q.trigger_speaker_role AS "triggerSpeakerRole"
        FROM qa_pairs q
        JOIN sub_scenes s ON s.id = q.sub_scene_id
        WHERE s.scene_id = ${id}
        ORDER BY s."order", q."order"
      `,
    ])

    if (!sceneRows || sceneRows.length === 0) {
      return NextResponse.json({ error: '场景不存在', code: 'SCENE_NOT_FOUND' }, { status: 404 })
    }
    if (subScenes.length === 0) {
      return NextResponse.json({ error: '场景暂无练习内容', code: 'NO_PRACTICE_CONTENT' }, { status: 404 })
    }

    const scene = sceneRows[0] as {
      id: string
      name: string
      category: string
      description: string
    }
    const testContent = buildPracticeContent(
      scene,
      subScenes.map((s) => ({ name: s.name, vocabulary: s.vocabulary })),
      qaRows as Array<{ dialogueMode: string; triggerText: string; triggerSpeakerRole: string }>
    )

    return NextResponse.json(
      {
        scene: { id: scene.id, name: scene.name, category: scene.category, description: scene.description },
        testContent,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error(`[GET /api/scenes/${id}/practice-content]`, error)
    return NextResponse.json(
      { error: '练习配置加载失败，请重试', code: 'PRACTICE_CONTENT_LOAD_FAILED' },
      { status: 503 }
    )
  }
}
