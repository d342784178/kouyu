import { NextRequest, NextResponse } from 'next/server'
import { listBookKeys } from '@/lib/vocab/server/repo'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'

export const dynamic = 'force-dynamic'

/**
 * 复习册里全部词的归一化键。
 *
 * 为什么单独开一个接口而不是复用列表接口：句子下划线需要「所有已收藏的词」，
 * 列表接口是分页的，拿第一页当全集会让第二页之后收藏的词在句子里没有下划线——
 * 用户点了收藏、下划线却没出现，会以为没存上。这里只返回键，不带 JOIN，
 * 一次几十字节一条，几百条也只有几十 KB。
 */
export async function GET(request: Request) {
  const resolved = resolveRequestLocale(request as NextRequest)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request as NextRequest, resolved)
  const t = await getServerT(resolved.locale, 'server')
  const user = await getCurrentUser()
  try {
    const keys = await listBookKeys(user.id)
    return NextResponse.json({ data: keys })
  } catch (error) {
    console.error('[vocab/book/keys] 读取失败:', error)
    return NextResponse.json({ error: t('api.vocab.bookKeysFailed'), code: 'BOOK_KEYS_FAILED' }, { status: 500 })
  }
}
