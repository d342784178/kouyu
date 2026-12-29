import { NextRequest, NextResponse } from 'next/server'
import { getTopicData } from '@/lib/db/topics'
import { applyLocaleCacheHeaders, invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/topics/[id] 主题详情：场景列表 + 顺序（L2→L3）
 *
 * 与 `app/topic/[topicId]/page.tsx` 共用 L0 `getTopicData`（同一份 SQL 与缓存口径，P-15）。
 * category 与 scenes[].difficulty 都是字典 key；展示文案由前端 useDict().t() 解析。
 */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')
  try {
    const data = await getTopicData(resolved.locale, params.id)
    if (!data) return NextResponse.json({ error: t('api.topic.notFound'), code: 'TOPIC_NOT_FOUND' }, { status: 404 })
    return applyLocaleCacheHeaders(NextResponse.json(data, { status: 200 }), resolved, 'public, s-maxage=60, stale-while-revalidate=30')
  } catch (error) {
    console.error('[/api/topics/[id]] 错误:', error)
    return NextResponse.json({ error: t('api.common.internalError'), code: 'TOPIC_LOAD_FAILED' }, { status: 500 })
  }
}
