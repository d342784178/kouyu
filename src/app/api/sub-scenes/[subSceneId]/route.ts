import { NextResponse } from 'next/server'
import { getSubSceneDetail } from '@/lib/db/sub-scene-detail'

// 禁用 Next.js 数据缓存
export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/sub-scenes/[subSceneId]
 * 获取子场景详情，包含 QA_Pairs 列表和位置信息（totalSubScenes / currentIndex）。
 * 取数与 `/learn`、`/train` 共用 L0 `getSubSceneDetail`（P-15）。
 */
export async function GET(
  _request: Request,
  { params }: { params: { subSceneId: string } }
) {
  const { subSceneId } = params

  try {
    const result = await getSubSceneDetail(subSceneId)
    if (!result.data) {
      const message = result.missing === 'SCENE_NOT_FOUND' ? 'Scene not found' : 'Sub-scene not found'
      return NextResponse.json({ error: message, code: result.missing }, { status: 404 })
    }
    return NextResponse.json(result.data, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
      },
    })
  } catch (error) {
    console.error(`[GET /api/sub-scenes/${subSceneId}] 获取子场景详情失败:`, error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
