import { NextRequest, NextResponse } from 'next/server'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'
import { addBook, findWord, listBook } from '@/lib/vocab/server/repo'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { resolveDevice } from '@/lib/vocab/server/device'
import { normalizeKey } from '@/lib/vocab/tokenize'

export const dynamic = 'force-dynamic'

type Filter = 'all' | 'ielts'

/** 'recent'（最近 7 天）由客户端筛选：服务端不再实现，避免同一口径两份判断 */
function parseFilter(value: string | null): Filter {
  return value === 'ielts' ? 'ielts' : 'all'
}

/** 复习册列表 + 统计 */
export async function GET(request: NextRequest) {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')
  const url = new URL(request.url)
  const user = await getCurrentUser()

  try {
    const result = await listBook(user.id, {
      filter: parseFilter(url.searchParams.get('filter')),
      q: url.searchParams.get('q') ?? undefined,
      sceneId: url.searchParams.get('sceneId') ?? undefined,
      limit: Number(url.searchParams.get('limit') ?? 30) || 30,
      offset: Number(url.searchParams.get('offset') ?? 0) || 0,
    }, resolved.locale)

    const response = NextResponse.json({ data: result.items, stats: result.stats })
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('[vocab/book] 列表失败:', error)
    return NextResponse.json({ error: t('api.vocab.bookReadFailed'), code: 'BOOK_FAILED' }, { status: 500 })
  }
}

interface AddBody {
  sw?: string
  sceneId?: string
  sentence?: string
  locale?: unknown
}

/**
 * 加入复习册。
 *
 * 幂等：已在册返回 200 而不是报错——用户连点两次是常态，
 * 把「已经在了」当失败会让他以为没点上。
 */
export async function POST(request: Request) {
  const requestLocale = resolveRequestLocale(request as NextRequest)
  if (requestLocale.invalidExplicit !== undefined) return await invalidLocaleResponse(request as NextRequest, requestLocale)
  let locale = requestLocale.locale
  const user = await getCurrentUser()
  // 设备只记「在哪儿收藏的」，不参与归属判断
  const { deviceId: sourceDevice } = resolveDevice(request)

  let body: AddBody
  try {
    body = (await request.json()) as AddBody
  } catch {
    const t = await getServerT(locale, 'server')
    return NextResponse.json({ error: t('api.vocab.bookInvalidBody'), code: 'INVALID_BODY' }, { status: 400 })
  }

  const bodyResolved = resolveRequestLocale(request as NextRequest, body?.locale)
  if (bodyResolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as NextRequest, bodyResolved)
  locale = bodyResolved.locale
  const t = await getServerT(locale, 'server')
  const sw = normalizeKey((body.sw ?? '').trim())
  if (!sw) {
    return NextResponse.json({ error: t('api.vocab.swRequired'), code: 'INVALID_WORDS' }, { status: 400 })
  }

  try {
    const entry = await findWord(sw)
    if (!entry) {
      return NextResponse.json({ error: t('api.vocab.bookUnknownWord'), code: 'UNKNOWN_WORD' }, { status: 400 })
    }

    const outcome = await addBook(user.id, sw, {
      sceneId: body.sceneId?.trim() || undefined,
      sentence: body.sentence?.trim().slice(0, 500) || undefined,
      deviceId: sourceDevice,
    })

    return NextResponse.json(
      { data: { sw, created: outcome === 'created' } },
      { status: outcome === 'created' ? 201 : 200 }
    )
  } catch (error) {
    console.error('[vocab/book] 收藏失败:', error)
    return NextResponse.json({ error: t('api.vocab.bookSaveFailed'), code: 'BOOK_FAILED' }, { status: 500 })
  }
}
