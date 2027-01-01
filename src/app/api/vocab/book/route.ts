import { NextResponse } from 'next/server'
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
export async function GET(request: Request) {
  const url = new URL(request.url)
  const user = await getCurrentUser()

  try {
    const result = await listBook(user.id, {
      filter: parseFilter(url.searchParams.get('filter')),
      q: url.searchParams.get('q') ?? undefined,
      sceneId: url.searchParams.get('sceneId') ?? undefined,
      limit: Number(url.searchParams.get('limit') ?? 30) || 30,
      offset: Number(url.searchParams.get('offset') ?? 0) || 0,
    })

    return NextResponse.json({ data: result.items, stats: result.stats })
  } catch (error) {
    console.error('[vocab/book] 列表失败:', error)
    return NextResponse.json({ error: '读取复习册失败', code: 'BOOK_FAILED' }, { status: 500 })
  }
}

interface AddBody {
  sw?: string
  sceneId?: string
  sentence?: string
}

/**
 * 加入复习册。
 *
 * 幂等：已在册返回 200 而不是报错——用户连点两次是常态，
 * 把「已经在了」当失败会让他以为没点上。
 */
export async function POST(request: Request) {
  const user = await getCurrentUser()
  // 设备只记「在哪儿收藏的」，不参与归属判断
  const { deviceId: sourceDevice } = resolveDevice(request)

  let body: AddBody
  try {
    body = (await request.json()) as AddBody
  } catch {
    return NextResponse.json({ error: 'body is not json', code: 'INVALID_BODY' }, { status: 400 })
  }

  const sw = normalizeKey((body.sw ?? '').trim())
  if (!sw) {
    return NextResponse.json({ error: 'sw is required', code: 'INVALID_WORDS' }, { status: 400 })
  }

  try {
    const entry = await findWord(sw)
    if (!entry) {
      return NextResponse.json({ error: '词库中没有这个词', code: 'UNKNOWN_WORD' }, { status: 400 })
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
    return NextResponse.json({ error: '加入复习册失败', code: 'BOOK_FAILED' }, { status: 500 })
  }
}
