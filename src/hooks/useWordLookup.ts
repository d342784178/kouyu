'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { LookupTarget, WordEntry, WordLookup } from '@/lib/vocab/types'

/** 缓存上限：一句话十几个词、一次会话几十句，500 足够，超了淘汰最久未用的 */
const MAX_CACHE = 500

interface Options {
  /** 注入请求实现，单测用；不传走真实 /api/vocab/lookup */
  request?: (keys: string[]) => Promise<Record<string, WordEntry | null>>
  /** 注入 AI 释义实现，单测用 */
  explainRequest?: (word: string, context?: string) => Promise<WordEntry | null>
}

async function defaultRequest(keys: string[]): Promise<Record<string, WordEntry | null>> {
  const res = await fetch(`/api/vocab/lookup?words=${encodeURIComponent(keys.join(','))}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`lookup failed: ${res.status}`)
  const json = (await res.json()) as { data?: Record<string, WordEntry | null> }
  return json.data ?? {}
}

async function defaultExplain(word: string, context?: string): Promise<WordEntry | null> {
  const res = await fetch('/api/vocab/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word, context }),
  })
  if (!res.ok) throw new Error(`explain failed: ${res.status}`)
  const json = (await res.json()) as { data?: WordEntry }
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
 */
export function useWordLookup(options: Options = {}): WordLookup {
  const request = options.request ?? defaultRequest
  const explainRequest = options.explainRequest ?? defaultExplain

  const cacheRef = useRef<Map<string, WordEntry | null>>(new Map())
  const lruRef = useRef<string[]>([])
  const inflightRef = useRef<Map<string, Promise<void>>>(new Map())
  const failedRef = useRef<Set<string>>(new Set())
  const pendingRef = useRef<Set<string>>(new Set())

  // 版本号既是「重渲染的触发器」，也是消费方判断「缓存变了」的唯一信号。
  // 缓存本身住在 ref 里（读的时候不需要重渲染），但推导出来的视图需要。
  const [version, forceRender] = useState(0)
  const rerender = useCallback(() => forceRender((n) => n + 1), [])

  const touch = useCallback((key: string) => {
    const lru = lruRef.current
    const idx = lru.indexOf(key)
    if (idx >= 0) lru.splice(idx, 1)
    lru.push(key)
    while (lru.length > MAX_CACHE) {
      const evicted = lru.shift()
      if (evicted) cacheRef.current.delete(evicted)
    }
  }, [])

  const fetchKeys = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) return
      const promise = (async () => {
        for (const key of keys) pendingRef.current.add(key)
        rerender()
        try {
          const data = await request(keys)
          for (const key of keys) {
            const entry = data[key] ?? null
            cacheRef.current.set(key, entry)
            failedRef.current.delete(key)
            touch(key)
          }
        } catch {
          // 网络失败不写缓存：写了就等于把「暂时查不到」永久记成「不在词库」
          for (const key of keys) failedRef.current.add(key)
        } finally {
          for (const key of keys) {
            pendingRef.current.delete(key)
            inflightRef.current.delete(key)
          }
          rerender()
        }
      })()
      for (const key of keys) inflightRef.current.set(key, promise)
      await promise
    },
    [request, rerender, touch]
  )

  const ensure = useCallback(
    async (targets: LookupTarget[]) => {
      // 只挑「既不在缓存、也没在途、也不是已知失败」的 key
      const missing: string[] = []
      const seen = new Set<string>()
      for (const target of targets) {
        const chain = [target.key, ...(target.fallbackKeys ?? [])]
        for (const key of chain) {
          if (!key || seen.has(key)) continue
          seen.add(key)
          if (cacheRef.current.has(key)) continue
          if (inflightRef.current.has(key)) continue
          if (failedRef.current.has(key)) continue
          missing.push(key)
        }
      }
      if (missing.length === 0) return
      // 分片：一次最多 40 个 key（与 API 上限一致），整句预取通常一片就够
      for (let i = 0; i < missing.length; i += 40) {
        await fetchKeys(missing.slice(i, i + 40))
      }
    },
    [fetchKeys]
  )

  const get = useCallback((key: string): WordEntry | null | undefined => {
    return cacheRef.current.get(key)
  }, [])

  const isPending = useCallback((key: string) => pendingRef.current.has(key), [])

  const retry = useCallback(
    async (key: string) => {
      failedRef.current.delete(key)
      await fetchKeys([key])
    },
    [fetchKeys]
  )

  const explain = useCallback(
    async (word: string, context?: string) => {
      try {
        const entry = await explainRequest(word, context)
        if (entry) {
          cacheRef.current.set(entry.id, entry)
          failedRef.current.delete(entry.id)
          touch(entry.id)
          rerender()
        }
        return entry
      } catch {
        return null
      }
    },
    [explainRequest, rerender, touch]
  )

  const clear = useCallback(() => {
    cacheRef.current.clear()
    lruRef.current = []
    inflightRef.current.clear()
    failedRef.current.clear()
    pendingRef.current.clear()
    rerender()
  }, [rerender])

  return useMemo(
    () => ({
      ensure,
      get,
      version,
      // loading 表示「有任何词在途」，用于整块骨架；单个词看 isPending
      loading: pendingRef.current.size > 0,
      isPending,
      failedKeys: failedRef.current,
      retry,
      explain,
      clear,
    }),
    [ensure, get, version, isPending, retry, explain, clear]
  )
}
