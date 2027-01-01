import { NextRequest, NextResponse } from 'next/server'
import { removeBook } from '@/lib/vocab/server/repo'
import { withAuth } from '@/lib/auth/api-guard'
import { normalizeKey } from '@/lib/vocab/tokenize'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'

/** 移出复习册。不在册返回 404——调用方据此区分「删掉了」与「本来就没有」 */
export const DELETE = withAuth<{ params: { sw: string } }>(async (request: NextRequest, user, { params }) => {
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  const t = await getServerT(resolved.locale, 'server')
  const sw = normalizeKey(params.sw ?? '')
  if (!sw) {
    return NextResponse.json({ error: t('api.vocab.swRequired'), code: 'INVALID_WORDS' }, { status: 400 })
  }

  try {
    const removed = await removeBook(user.id, sw)
    if (!removed) {
      return NextResponse.json({ error: t('api.vocab.bookNotInBook'), code: 'NOT_IN_BOOK' }, { status: 404 })
    }
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    console.error('[vocab/book] 移出失败:', error)
    return NextResponse.json({ error: t('api.vocab.bookRemoveFailed'), code: 'BOOK_FAILED' }, { status: 500 })
  }
})
