'use client'

/**
 * 按消息 id 缓存的译文。
 *
 * 第一性原理：译文属于"这一条消息"，不属于"第 N 行"。用数组下标做键，
 * 消息列表一变（插入系统提示、流式占位落地）译文就会串到别的气泡上——
 * 学生看到的是"这句话的中文"，实际上是上一句的翻译。
 *
 * 三条行为约定，缺一条都会变成可观察的缺陷：
 *  - 按 id 缓存：同一条消息只翻译一次，重复点开不再请求；
 *  - 再点收起：缓存仍在，只是不展示（toggle），所以收起重开不重新请求；
 *  - 失败不写缓存并返回 false：把失败当成"翻译好了"会让气泡显示空译文，
 *    而重试本来可以成功。
 *
 * 所有"要不要发请求"的判断都读 ref 而不是 state：setState 的 updater 不是同步执行的，
 * 靠它里面的副作用决定流程等于让判断晚一拍——连点两次会发两次请求，也就扣两次费用。
 */
import { useCallback, useRef, useState } from 'react'

export interface UseTranslationOptions {
  /** 翻译接口；默认 POST /api/translate，做成参数是为了单测不依赖网络。 */
  request?: (text: string) => Promise<string>
}

export interface Translation {
  /** 取译文（有缓存直接返回，没有就请求）。 */
  translate: (text: string, id: string) => Promise<string | null>
  /** 显示/收起这条的译文。返回操作后是否正在展示。 */
  toggle: (text: string, id: string) => Promise<boolean>
  /** 当前展示中的译文，按消息 id。 */
  translations: Record<string, string>
  /** 正在翻译的消息 id。 */
  translatingId: string | null
  /** 这条当前是否在展示译文。 */
  isTranslated: (id: string) => boolean
  /** 删除这些 id 的缓存与可见态；在途请求晚到不得写回。 */
  forget: (ids: readonly string[]) => void
}

async function defaultRequest(text: string): Promise<string> {
  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok) throw new Error('translate failed: ' + res.status)
  const data = (await res.json()) as { translation?: string }
  if (typeof data.translation !== 'string') throw new Error('translate failed: empty body')
  return data.translation
}

export function useTranslation(options: UseTranslationOptions = {}): Translation {
  const requestRef = useRef(options.request ?? defaultRequest)
  requestRef.current = options.request ?? defaultRequest
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const [translatingId, setTranslatingId] = useState<string | null>(null)
  /** 已成功翻译过的文本（按 id）；收起不删，重开直接复用。 */
  const cacheRef = useRef<Map<string, string>>(new Map())
  /** 当前正在展示的 id 集合；与 state 同步维护，供同步判断。 */
  const visibleRef = useRef<Set<string>>(new Set())
  /** 已作废的 id：撤销后晚到的请求不得再写缓存或可见态。 */
  const invalidatedRef = useRef<Set<string>>(new Set())

  const translate = useCallback(async (text: string, id: string): Promise<string | null> => {
    const cached = cacheRef.current.get(id)
    if (cached !== undefined) return cached
    if (!text.trim()) return null
    // 新请求接管该 id：旧请求即使晚到也不会覆盖这次结果。
    invalidatedRef.current.delete(id)
    setTranslatingId(id)
    try {
      const translation = await requestRef.current(text)
      if (invalidatedRef.current.has(id)) return null
      cacheRef.current.set(id, translation)
      setTranslations((prev) => ({ ...prev, [id]: translation }))
      visibleRef.current.add(id)
      return translation
    } catch (err) {
      console.warn('[useTranslation] 翻译失败:', err)
      // 失败不进缓存：下次点击应当真的再请求一次。
      return null
    } finally {
      setTranslatingId((cur) => (cur === id ? null : cur))
    }
  }, [])

  const toggle = useCallback(async (text: string, id: string): Promise<boolean> => {
    // 已展示 → 收起：只改可见性，缓存保留。
    if (visibleRef.current.has(id)) {
      visibleRef.current.delete(id)
      setTranslations((prev) => {
        if (prev[id] === undefined) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      return false
    }
    const translation = await translate(text, id)
    return translation !== null
  }, [translate])

  const isTranslated = useCallback((id: string) => translations[id] !== undefined, [translations])

  const forget = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return
    for (const id of ids) {
      cacheRef.current.delete(id)
      visibleRef.current.delete(id)
      invalidatedRef.current.add(id)
    }
    setTranslations((prev) => {
      let changed = false
      const next = { ...prev }
      for (const id of ids) {
        if (next[id] !== undefined) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
    setTranslatingId((cur) => (cur !== null && ids.includes(cur) ? null : cur))
  }, [])

  return { translate, toggle, translations, translatingId, isTranslated, forget }
}
