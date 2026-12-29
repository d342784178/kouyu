'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { emptySnapshot, groupEntries } from '@/lib/dictionary/snapshot'
import { translate } from '@/lib/dictionary/translate'
import type {
  DictionaryEntry,
  DictionaryLang,
  DictionarySnapshot,
  DictionaryStatus,
  DictionaryType,
  DictionaryValue,
} from '@/lib/dictionary/types'

export type { DictionaryValue }

/**
 * 字典状态与取数（L1）。
 *
 * 首屏数据由 layout 在服务端预取后经 initial 传入：客户端不再"先渲染 key 再变中文"，
 * 也不需要在 hydration 后补一次请求。钩子的 fetch 只用于失败重试。
 *
 * 为什么 status 三态而不是布尔 loading：失败必须能被界面区分出来（ARCH-019）。
 * 把失败当成"加载中"会让横幅永远转圈，当成"就绪"会让页面显示一堆英文 key。
 */
export function useDictionary(initial: { snapshot: DictionarySnapshot; error: string | null }): DictionaryValue {
  const locale = useLocale()
  const serverT = useTranslations('server')
  const [snapshot, setSnapshot] = useState<DictionarySnapshot>(initial.snapshot ?? emptySnapshot())
  const [status, setStatus] = useState<DictionaryStatus>(initial.error ? 'error' : 'ready')
  const [error, setError] = useState<string | null>(initial.error)
  /** 并发重试的守卫：连点两次不该发两条请求，也不该让先到的响应覆盖后到的 */
  const inFlight = useRef(false)

  const retry = useCallback(() => {
    if (inFlight.current) return
    inFlight.current = true
    setStatus('loading')
    setError(null)
    void (async () => {
      try {
        // fresh=1 让路由返回 no-store，绕开 CDN 的 s-maxage=300 / SWR 旧条目
        const res = await fetch(`/api/dictionaries?fresh=1&locale=${encodeURIComponent(locale)}`, { cache: 'no-store' })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.code || ('HTTP ' + res.status))
        }
        const body = (await res.json()) as { data: DictionaryEntry[] }
        setSnapshot(groupEntries(body.data ?? []))
        setStatus('ready')
      } catch (e) {
        const message = e instanceof Error ? e.message : serverT('api.unknownError')
        console.error('[useDictionary] 字典加载失败:', message)
        setError(message)
        setStatus('error')
      } finally {
        inFlight.current = false
      }
    })()
  }, [locale, serverT])

  const t = useCallback(
    (type: DictionaryType, key: string) => translate(snapshot, type, key, locale as DictionaryLang),
    [snapshot, locale]
  )

  return useMemo(
    () => ({ status, error, snapshot, t, retry }),
    [status, error, snapshot, t, retry]
  )
}
