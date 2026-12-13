import { NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { findWord, saveAiWord } from '@/lib/vocab/server/repo'
import { resolveDevice } from '@/lib/vocab/server/device'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { normalizeKey } from '@/lib/vocab/tokenize'
import type { WordEntry } from '@/lib/vocab/types'

export const dynamic = 'force-dynamic'

/** 单设备每分钟的解释次数上限 */
const RATE_LIMIT = 20
const WINDOW_MS = 60_000
/**
 * 计数表容量上限。
 *
 * 为什么必须封顶：键是设备 id，而设备 id 由服务端按请求签发——不主动清理，
 * 这张表会随访问设备数单调增长，进程活多久就长多久（模块级缓存的已知代价）。
 * 一期单实例可用；多实例部署时每个实例各算各的，需要换共享存储。
 */
const MAX_ENTRIES = 5000
const hits = new Map<string, { count: number; resetAt: number }>()

function prune(now: number) {
  if (hits.size <= MAX_ENTRIES) return
  // 先清过期的，再按插入序丢最早的：Map 保留插入顺序，够用且不用引入 LRU
  for (const [key, value] of hits) {
    if (value.resetAt <= now) hits.delete(key)
  }
  while (hits.size > MAX_ENTRIES) {
    const oldest = hits.keys().next().value
    if (oldest === undefined) break
    hits.delete(oldest)
  }
}

function rateLimited(deviceId: string): boolean {
  const now = Date.now()
  const cur = hits.get(deviceId)
  if (!cur || cur.resetAt <= now) {
    prune(now)
    hits.set(deviceId, { count: 1, resetAt: now + WINDOW_MS })
    return false
  }
  cur.count += 1
  return cur.count > RATE_LIMIT
}

interface ExplainBody {
  word?: string
  context?: string
}

interface AiWordJson {
  word?: string
  phonetic?: string
  translation?: string
  definition?: string
  examples?: { en?: string; zh?: string }[]
}

function parseAiJson(text: string): AiWordJson | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1)) as AiWordJson
  } catch {
    return null
  }
}

/**
 * 词库未收录时的 AI 现场释义（降级路径）。
 *
 * 回写必须在响应返回前 await 完成：响应一发出，这个函数就被冻结了，
 * 之后发起的异步回写会静默丢失——看起来「写了」，下次再查还是没有。
 */
export async function POST(request: Request) {
  const user = await getCurrentUser()
  // 仍然签发设备 cookie：它现在是「来源设备」的归因来源，不再参与鉴权
  const { setCookie } = resolveDevice(request)

  /** 所有响应出口统一走这里：设备 cookie 只在首次访问时签发，漏签会让归因永久缺失 */
  const respond = (body: unknown, status = 200) => {
    const response = NextResponse.json(body, { status })
    if (setCookie) response.headers.append('Set-Cookie', setCookie)
    return response
  }

  if (rateLimited(user.id)) {
    return respond({ error: '请求过于频繁', code: 'RATE_LIMITED' }, 429)
  }

  let body: ExplainBody
  try {
    body = (await request.json()) as ExplainBody
  } catch {
    return respond({ error: 'body is not json', code: 'INVALID_BODY' }, 400)
  }

  const word = (body.word ?? '').trim()
  const key = normalizeKey(word)
  if (!word || !key) {
    return respond({ error: 'word is required', code: 'INVALID_WORDS' }, 400)
  }

  try {
    // 先看库：可能别的设备刚刚触发过同一个词的 AI 释义
    const existing = await findWord(key)
    if (existing) {
      return respond({ data: existing })
    }

    const context = (body.context ?? '').slice(0, 300)
    const prompt = context
      ? `单词：${word}\n它出现的句子：${context}`
      : `单词：${word}`

    const result = await callLLMForScene(
      'question-evaluation',
      [
        {
          role: 'system',
          content: [
            '你是英语词典编辑。为用户给的英文单词输出 JSON，不要输出任何其它文字。',
            '字段：word（原形）、phonetic（IPA，不带斜杠）、translation（中文释义，多个义项用 \\n 分隔，每项以词性缩写开头，如 "n. 保留"）、definition（简明英文释义，一句话）、examples（1-2 条，每条含 en 与 zh）。',
            '释义要贴合它在给定句子里的用法，但不要只写这一个义项。',
          ].join(''),
        },
        { role: 'user', content: prompt },
      ],
      0.3,
      700
    )

    const parsed = parseAiJson(result.content)
    if (!parsed || (!parsed.translation && !parsed.definition)) {
      return respond({ error: '释义生成失败', code: 'EXPLAIN_FAILED' }, 502)
    }

    const entry: WordEntry = {
      id: key,
      word: (parsed.word || word).trim(),
      type: word.includes(' ') ? 'phrase' : 'word',
      phonetic: parsed.phonetic?.trim() || null,
      phoneticUs: null,
      translation: parsed.translation?.trim() || null,
      definition: parsed.definition?.trim() || null,
      examples: (parsed.examples ?? [])
        .filter((e) => typeof e?.en === 'string' && e.en)
        .slice(0, 2)
        .map((e) => ({ en: e.en as string, zh: e.zh ?? '', from: 'ai' as const })),
      frequency: 0,
      bnc: 0,
      tags: [],
      isIelts: false,
      collins: null,
      oxford: false,
      exchange: null,
      source: 'ai',
    }

    try {
      await saveAiWord(entry)
    } catch (error) {
      // 回写失败不影响本次响应：用户已经拿到了释义，写库只是让下次更快
      console.error('[vocab/explain] 回写失败:', error)
    }

    return respond({ data: entry })
  } catch (error) {
    console.error('[vocab/explain] 释义失败:', error)
    return respond({ error: '释义服务不可用', code: 'EXPLAIN_FAILED' }, 500)
  }
}
