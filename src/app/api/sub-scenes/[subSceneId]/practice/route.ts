import { withAuth } from '@/lib/auth/api-guard'
import { NextResponse } from 'next/server'
import { getSubScenePractice } from '@/lib/db/sub-scene-detail'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/sub-scenes/[subSceneId]/practice
 *
 * 取数与 `/train` 首屏共用 L0 `getSubScenePractice`：台词以 qa_pairs 为准
 * （join 取值覆盖 content 里的快照），失败返回 5xx 且不带 questions 字段，
 * 避免客户端把「查不到题」误判成「没有题」。
 */
export const GET = withAuth<{ params: { subSceneId: string } }>(async (request, _user, { params }) => {
  const { subSceneId } = params
  const resolved = resolveRequestLocale(request as any)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as any, resolved)
  const locale = resolved.locale
  const t = await getServerT(locale, 'server')

  try {
    const questions = await getSubScenePractice(subSceneId, locale)
    return NextResponse.json(
      { questions },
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
    console.error(`[GET /api/sub-scenes/${subSceneId}/practice]`, error)
    return NextResponse.json({ error: t('api.scene.loadPracticeFailed'), code: 'PRACTICE_LOAD_FAILED' }, { status: 503 })
  }
})
