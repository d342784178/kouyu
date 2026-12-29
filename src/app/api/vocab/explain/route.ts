import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { findWordForExplain, saveAiWord } from '@/lib/vocab/server/repo'
import { createVocabExplainer, explainErrorMessage } from '@/lib/vocab/server/explain'
import { resolveDevice } from '@/lib/vocab/server/device'
import { getCurrentUser } from '@/lib/vocab/server/identity'
import { normalizeKey } from '@/lib/vocab/tokenize'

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
  locale?: string
}

const explain = createVocabExplainer({
  lookup: findWordForExplain,
  callLLM: (messages, temperature, maxTokens) =>
    callLLMForScene('question-evaluation', messages, temperature, maxTokens),
  save: saveAiWord,
  logError: (message, error) => console.error(message, error),
})

/**
 * 词库未收录时的 AI 现场释义（降级路径）。
 *
 * 回写必须在响应返回前 await 完成：响应一发出，这个函数就被冻结了，
 * 之后发起的异步回写会静默丢失——看起来「写了」，下次再查还是没有。
 */
export async function POST(request: NextRequest) {
  const user = await getCurrentUser()
  const resolved = resolveRequestLocale(request)
  if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
  let locale = resolved.locale
  // 仍然签发设备 cookie：它现在是「来源设备」的归因来源，不再参与鉴权
  const { setCookie } = resolveDevice(request)

  /** 所有响应出口统一走这里：设备 cookie 只在首次访问时签发，漏签会让归因永久缺失 */
  const respond = (body: unknown, status = 200) => {
    const response = NextResponse.json(body, { status })
    if (setCookie) response.headers.append('Set-Cookie', setCookie)
    return response
  }

  if (rateLimited(user.id)) {
    return respond({ error: await explainErrorMessage('rate_limited', locale), code: 'RATE_LIMITED' }, 429)
  }

  let body: ExplainBody | null
  try {
    const parsed: unknown = await request.json()
    body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as ExplainBody : null
  } catch {
    return respond({ error: await explainErrorMessage('invalid_body', locale), code: 'INVALID_BODY' }, 400)
  }

  // Body locale is only known after parsing; from here on every error uses the final locale.
  const bodyResolved = resolveRequestLocale(request, body?.locale)
  if (bodyResolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, bodyResolved)
  locale = bodyResolved.locale

  const word = (typeof body?.word === 'string' ? body.word : '').trim()
  const key = normalizeKey(word)
  if (!word || !key) {
    return respond({ error: await explainErrorMessage('invalid_words', locale), code: 'INVALID_WORDS' }, 400)
  }

  const context = typeof body?.context === 'string' ? body.context.slice(0, 300) : ''
  const result = await explain({ word, key, context, locale })
  return respond(result.body, result.status)
}
