import { NextResponse } from 'next/server'
import { getSceneBasicInfo } from '@/lib/db/scenes'
import {
  getSubScenesBySceneId,
  getPracticeProgressBySceneId,
  getLanguageResourceCountsBySceneId,
} from '@/lib/db/sub-scenes'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

// 禁用 Next.js 数据缓存
export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/scenes/[id]/sub-scenes
 * 获取指定场景下的所有子场景列表，同时返回场景基本信息
 */
export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const { id } = params
  const resolved = resolveRequestLocale(request as any)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as any, resolved)
  const locale = resolved.locale
  const t = await getServerT(locale, 'server')

  try {
    // 进度按用户隔离：不传 userId 就是把所有访客的作答合并成一份进度
    const user = await getCurrentUser()

    // 并行获取场景信息和子场景列表
    const [scene, subScenes, progressRows, resourceRows] = await Promise.all([
      getSceneBasicInfo(id, locale),
      getSubScenesBySceneId(id, locale),
      getPracticeProgressBySceneId(id, user.id),
      getLanguageResourceCountsBySceneId(id),
    ])

    // 场景不存在时返回 404
    if (!scene) {
      return NextResponse.json({ error: t('api.scene.notFound') }, { status: 404 })
    }

    const progressMap = new Map(progressRows.map((p) => [p.subSceneId, p]))
    const resourceMap = new Map(resourceRows.map((r) => [r.subSceneId, r]))
    const withProgress = subScenes.map((s) => ({
      ...s,
      vocabularyCount: resourceMap.get(s.id)?.vocabularyCount ?? 0,
      alternativeCount: resourceMap.get(s.id)?.alternativeCount ?? 0,
      practice: progressMap.has(s.id)
        ? {
            total: progressMap.get(s.id)!.total,
            attempted: progressMap.get(s.id)!.attempted,
            passed: progressMap.get(s.id)!.passed,
          }
        : null,
    }))

    return NextResponse.json(
      { scene, subScenes: withProgress },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      }
    )
  } catch (error) {
    console.error(`[GET /api/scenes/${id}/sub-scenes]`, error)
    return NextResponse.json({ error: t('api.scene.loadSubScenesFailed'), code: 'SUB_SCENES_LOAD_FAILED' }, { status: 503 })
  }
}
