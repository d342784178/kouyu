'use client'

import { useMemo, useRef, useState } from 'react'
import type { LocalizedWordEntry, WordLookup } from '@/lib/vocab/types'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { isUnauthorizedResponse, redirectToLogin, handleQuotaResponse } from '@/lib/auth/client-guard'
import { createLookupSession, type LookupSession } from '@/lib/vocab/lookup-session'

interface Options {
  /** 注入请求实现，单测用；不传走真实 /api/vocab/lookup */
  request?: (keys: string[]) => Promise<Record<string, LocalizedWordEntry | null>>
  /** 注入 AI 释义实现，单测用 */
  explainRequest?: (word: string, context?: string) => Promise<LocalizedWordEntry | null>
}

async function defaultRequest(keys: string[], locale = getClientLocale()): Promise<Record<string, LocalizedWordEntry | null>> {
  const res = await fetch(`/api/vocab/lookup?words=${encodeURIComponent(keys.join(','))}&locale=${locale}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`lookup failed: ${res.status}`)
  const json = (await res.json()) as { data?: Record<string, LocalizedWordEntry | null> }
  return json.data ?? {}
}

async function defaultExplain(word: string, context?: string, locale = getClientLocale()): Promise<LocalizedWordEntry | null> {
  // Also send locale in the query: the endpoint can only know body.locale after
  // parsing, while rate-limit and malformed-body errors happen before parsing.
  const res = await fetch(`/api/vocab/explain?locale=${encodeURIComponent(locale)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word, context, locale }),
  })
  // AI 释义需要登录（LLM 成本）：游客点击时显式带到登录页，不能让 401 在 lookup-session 里被静默吞掉
  if (isUnauthorizedResponse(res)) {
    redirectToLogin()
    throw new Error('explain unauthorized')
  }
  if (!res.ok) {
    if (await handleQuotaResponse(res)) throw new Error('explain failed: quota exceeded')
    throw new Error(`explain failed: ${res.status}`)
  }
  const json = (await res.json()) as { data?: LocalizedWordEntry }
  return json.data ?? null
}

/**
 * 词条查询钩子（L1）。
 *
 * 三条规矩，每条都对应一个已经踩过的坑：
 *
 * 1. 判断「要不要发请求」一律读 ref，不读 state。
 *    教训原文见 src/lib/chat/useTranslation.ts:16-18：setState 的 updater 不是同步执行的，
 *    靠它里面的副作用决定流程等于让判断晚一拍——连点两次会发两次请求，扣两次钱。
 *    这里对应的是「连点两个词各发一次整句预取」。
 *
 * 2. 缓存三分：命中（有值）/ 查过但没有（null，负缓存）/ 网络失败（failedKeys，不写缓存）。
 *    把后两者混成一种，会让一次网络抖动变成「这个词永久不在词库」。
 *
 * 3. 同一批 key 的在途请求必须合并。一句话里 18 个词，用户可能连点三个，
 *    三个 ensure 各自携带重叠的 key，不合并就是三倍请求。
 *
 * 4. 缓存、在途与失败集合都属于发起请求时的 locale（代次）。切换语言或
 *    清空后，旧请求晚到/失败/清理都不能影响新代，否则会把旧语言释义写进
 *    新语言缓存，或误删新请求的在途记录。机制在 lib/vocab/lookup-session.ts。
 */
export function useWordLookup(options: Options = {}): WordLookup {
  const request = options.request ?? ((keys: string[]) => defaultRequest(keys, getClientLocale()))
  const explainRequest = options.explainRequest ?? ((word: string, context?: string) => defaultExplain(word, context, getClientLocale()))

  // 版本号既是「重渲染的触发器」，也是消费方判断「缓存变了」的唯一信号。
  // 缓存本身住在 ref 里（读的时候不需要重渲染），但推导出来的视图需要。
  const [version, forceRender] = useState(0)
  // 注入实现可能随 props 更新；会话长期存在，但每次调用都读最新实现。
  const requestRef = useRef(request)
  const explainRequestRef = useRef(explainRequest)
  requestRef.current = request
  explainRequestRef.current = explainRequest
  const sessionRef = useRef<LookupSession | null>(null)
  if (sessionRef.current === null) {
    sessionRef.current = createLookupSession(getClientLocale(), {
      request: (keys) => requestRef.current(keys),
      explainRequest: (word, context) => explainRequestRef.current(word, context),
      notify: () => forceRender((n) => n + 1),
    })
  }
  const session = sessionRef.current
  // 在 render 期间换代，确保一帧都不会把旧语言的缓存展示给新语言。
  const renderLocale = getClientLocale()
  session.syncLocale(renderLocale)

  return useMemo(
    () => ({
      ensure: session.ensure,
      get: session.get,
      version,
      // loading 表示「有任何词在途」，用于整块骨架；单个词看 isPending
      loading: session.loading,
      isPending: session.isPending,
      failedKeys: session.failedKeys,
      retry: session.retry,
      explain: session.explain,
      clear: session.clear,
    }),
    [session, version, renderLocale]
  )
}
