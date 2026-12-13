import { NextResponse } from 'next/server'
import { removeBook } from '@/lib/vocab/server/repo'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { normalizeKey } from '@/lib/vocab/tokenize'

export const dynamic = 'force-dynamic'

/** 移出复习册。不在册返回 404——调用方据此区分「删掉了」与「本来就没有」 */
export async function DELETE(_request: Request, { params }: { params: { sw: string } }) {
  const user = await getCurrentUser()
  const sw = normalizeKey(params.sw ?? '')
  if (!sw) {
    return NextResponse.json({ error: 'sw is required', code: 'INVALID_WORDS' }, { status: 400 })
  }

  try {
    const removed = await removeBook(user.id, sw)
    if (!removed) {
      return NextResponse.json({ error: '不在复习册中', code: 'NOT_IN_BOOK' }, { status: 404 })
    }
    return new NextResponse(null, { status: 204 })
  } catch (error) {
    console.error('[vocab/book] 移出失败:', error)
    return NextResponse.json({ error: '移出复习册失败', code: 'BOOK_FAILED' }, { status: 500 })
  }
}
