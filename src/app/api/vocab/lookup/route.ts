import { NextResponse } from 'next/server'
import { findWords } from '@/lib/vocab/server/repo'
import type { WordEntry } from '@/lib/vocab/types'

export const dynamic = 'force-dynamic'

/** 单次请求的词数上限：一句话 12–18 词，40 足够覆盖整句预取，再多就是批量刷库 */
const MAX_WORDS = 40
const KEY_RE = /^[a-z0-9]{1,40}$/

/**
 * 批量查词。
 *
 * 为什么是批量而不是一词一请求：一句话 12–18 个词，逐个查会产生十几条往返，
 * 点第一个词时后面的还没到，用户会看到「有的词能点、有的点了转圈」。
 * 预取整句只需要一次请求。
 *
 * 返回体里不存在的词显式给 null：调用方据此区分「查过但没有」（负缓存）
 * 与「还没查」（undefined），这两种状态在词卡上是两个完全不同的界面。
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const raw = url.searchParams.get('words') ?? ''
  const keys = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => KEY_RE.test(s))
    .slice(0, MAX_WORDS)

  if (keys.length === 0) {
    return NextResponse.json({ error: 'words is required', code: 'INVALID_WORDS' }, { status: 400 })
  }

  try {
    const found = await findWords(keys)
    const data: Record<string, WordEntry | null> = {}
    for (const key of keys) data[key] = found.get(key) ?? null
    return NextResponse.json({ data })
  } catch (error) {
    console.error('[vocab/lookup] 查询失败:', error)
    return NextResponse.json({ error: '查询失败', code: 'LOOKUP_FAILED' }, { status: 500 })
  }
}
