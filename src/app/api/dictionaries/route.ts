import { NextRequest, NextResponse } from 'next/server'
import { listDictionaryEntries, listDictionaryEntriesByType } from '@/lib/db/dictionary'
import { isDictionaryType } from '@/lib/dictionary/types'
import { applyLocaleCacheHeaders, invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

/**
 * GET /api/dictionaries?type=scene-category
 *
 * 回应形状严格等于 ApiResponse：成功只有 data，失败只有 error + code（docs/03-api）。
 * 不做 { data, grouped }：分组是客户端一行 reduce 的事，接口多一个形状就多一套消费约束。
 *
 * ?type 省略时返回全部条目；给了就必须是白名单里的类型，否则 400——
 * 静默返回空数组会让前端把"拼错了参数"当成"字典是空的"。
 */
export async function GET(request: NextRequest) {
  const type = request.nextUrl.searchParams.get('type')
  /** 告警条「重试」显式带 fresh=1：绕开 CDN 旧条目，真实回源校验字典是否恢复 */
  const fresh = request.nextUrl.searchParams.get('fresh') === '1'
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')

  if (type !== null && !isDictionaryType(type)) {
    return NextResponse.json(
      { error: t('api.dictionary.invalidType'), code: 'INVALID_DICTIONARY_TYPE', details: { type } },
      { status: 400 }
    )
  }

  try {
    const data = type ? await listDictionaryEntriesByType(type, resolved.locale) : await listDictionaryEntries(resolved.locale)
    const response = NextResponse.json({ data }, { status: 200 })
    if (fresh) response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    else applyLocaleCacheHeaders(response, resolved, 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400')
    return response
  } catch (error) {
    console.error('[GET /api/dictionaries]', error)
    return NextResponse.json(
      { error: t('api.dictionary.loadFailed'), code: 'DICTIONARY_LOAD_FAILED' },
      { status: 500 }
    )
  }
}
