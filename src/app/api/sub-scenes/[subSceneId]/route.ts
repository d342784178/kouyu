import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { getSubSceneDetail } from '@/lib/db/sub-scene-detail'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

// 禁用 Next.js 数据缓存
export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/sub-scenes/[subSceneId]
 * 获取子场景详情，包含 QA_Pairs 列表和位置信息（totalSubScenes / currentIndex）。
 * 取数与 `/learn`、`/train` 共用 L0 `getSubSceneDetail`（P-15）。
 */
export const GET = withAuth<{ params: { subSceneId: string } }>(async (request, _user, { params }) => {
  const { subSceneId } = params
  const resolved = resolveRequestLocale(request as any)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as any, resolved)
  const locale = resolved.locale
  const t = await getServerT(locale, 'server')

  try {
    const result = await getSubSceneDetail(subSceneId, locale)
    if (!result.data) {
      const message = result.missing === 'SCENE_NOT_FOUND'
        ? t('api.scene.notFound')
        : t('api.scene.subSceneNotFound')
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
    return NextResponse.json({ error: t('api.common.internalError') }, { status: 500 })
  }
})
