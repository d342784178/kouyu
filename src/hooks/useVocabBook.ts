'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { AddOutcome, VocabBookItem, VocabBookStats, LocalizedWordEntry } from '@/lib/vocab/types'
import { createGenerationGuard } from '@/lib/vocab/book-guard'
import { readAddOutcome } from '@/lib/vocab/add-outcome'
import { getClientLocale } from '@/lib/i18n/client-locale'
import { isUnauthorizedResponse, redirectToLogin } from '@/lib/auth/client-guard'

export interface BookMeta {
  sceneId?: string
  /** 场景展示名：收藏时一并记下，列表项才不会拿 id 冒充名字 */
  sceneName?: string
  sentence?: string
}

export interface VocabBook {
  /** 已收藏的 sw 集合（用于句子下划线 + 词卡按钮态） */
  keys: Set<string>
  items: VocabBookItem[]
  stats: VocabBookStats
  loading: boolean
  /**
   * 收藏一个词。返回三态而不是抛错：
   * created/existed 是成功，skipped 是「该词不在词库、什么都没写」（业务可解释，需提示），
   * 网络/服务端故障仍抛错，由调用方回滚。
   */
  add: (entry: LocalizedWordEntry, meta?: BookMeta) => Promise<AddOutcome>
  remove: (sw: string) => Promise<void>
  /** 只拉收藏键（几十字节）：句子下划线需要它，不需要整份列表 */
  ensureKeys: () => Promise<void>
  /** 拉全量列表 + 统计：仅复习册页进入时调用 */
  refresh: () => Promise<void>
}

const EMPTY_STATS: VocabBookStats = { total: 0, dueToday: 0, mastered: 0, scenes: 0 }

/** 单页上限（服务端也限制 100） */
const PAGE_SIZE = 100
/** 全量拉取的硬上限：个人复习册远小于此，超过就不再翻页，避免异常数据把浏览器拖死 */
const MAX_ITEMS = 1000

interface Options {
  /** 注入请求实现，单测用 */
  listRequest?: () => Promise<{ items: VocabBookItem[]; stats: VocabBookStats }>
  /** 只取键（不带 JOIN，用于句子下划线） */
  keysRequest?: () => Promise<string[]>
  addRequest?: (sw: string, meta?: BookMeta) => Promise<AddOutcome>
  removeRequest?: (sw: string) => Promise<void>
}

/**
 * 拉全量列表。
 *
 * 为什么要翻页而不是只取第一页：句子下划线需要「所有已收藏的词」。
 * 只取第一页时，第 101 个之后收藏的词在句子里没有下划线——
 * 用户点了收藏、下划线却没出现，会以为没存上。个人复习册量级是几百条，
 * 一次翻完是可接受的成本；超过 MAX_ITEMS 说明数据异常，宁可截断也不无限翻。
 */
async function defaultList(): Promise<{ items: VocabBookItem[]; stats: VocabBookStats }> {
  const all: VocabBookItem[] = []
  let stats: VocabBookStats = EMPTY_STATS
  for (let offset = 0; offset < MAX_ITEMS; offset += PAGE_SIZE) {
    const res = await fetch(`/api/vocab/book?limit=${PAGE_SIZE}&offset=${offset}&locale=${getClientLocale()}`, { cache: 'no-store' })
    // 未登录可浏览：复习册接口对游客返回 401，这里按空复习册处理，不打断浏览、也不强行跳登录
    if (isUnauthorizedResponse(res)) return { items: [], stats: EMPTY_STATS }
    if (!res.ok) throw new Error(`book list failed: ${res.status}`)
    const json = (await res.json()) as { data?: VocabBookItem[]; stats?: VocabBookStats }
    const page = json.data ?? []
    if (offset === 0) stats = json.stats ?? EMPTY_STATS
    all.push(...page)
    if (page.length < PAGE_SIZE) break
  }
  return { items: all, stats }
}

async function defaultKeys(): Promise<string[]> {
  const res = await fetch('/api/vocab/book/keys?locale=' + getClientLocale(), { cache: 'no-store' })
  // 同 list：游客没有个人复习册，返回空键集而不是报错/跳转
  if (isUnauthorizedResponse(res)) return []
  if (!res.ok) throw new Error(`book keys failed: ${res.status}`)
  const json = (await res.json()) as { data?: string[] }
  return json.data ?? []
}

async function defaultAdd(sw: string, meta?: BookMeta): Promise<AddOutcome> {
  const res = await fetch('/api/vocab/book', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sw, sceneId: meta?.sceneId, sentence: meta?.sentence, locale: getClientLocale() }),
  })
  // 收藏是用户主动动作：未登录/会话失效时带去登录页并保留当前路径
  if (isUnauthorizedResponse(res)) {
    redirectToLogin()
    throw new Error('book add unauthorized')
  }
  // 判失败只看响应体里的 code，不看状态码——判定规则与理由见 lib/vocab/add-outcome。
  let code: string | null = null
  try {
    const json = (await res.json()) as { code?: string }
    code = typeof json.code === 'string' ? json.code : null
  } catch {
    code = null
  }
  return readAddOutcome({ ok: res.ok, status: res.status, code })
}

async function defaultRemove(sw: string): Promise<void> {
  const res = await fetch(`/api/vocab/book/${encodeURIComponent(sw)}`, { method: 'DELETE' })
  if (isUnauthorizedResponse(res)) {
    redirectToLogin()
    throw new Error('book remove unauthorized')
  }
  if (!res.ok && res.status !== 404) throw new Error(`book remove failed: ${res.status}`)
}

/**
 * 复习册钩子（L1）。
 *
 * 乐观更新：收藏立刻把 key 放进 keys，句子下划线马上出现，失败再回滚。
 * 理由：收藏是低频写操作，等 300ms 才出现反馈会让人以为没点上而重复点击。
 *
 * 每 sw 代数校验（必须实现，不能省）：
 * 用户快速「收藏 → 取消」时，add 的响应可能晚于 remove 到达，把已删除的词
 * 重新写回 keys，句子下划线凭空复活——没有异常、没有日志，只有「这个功能有点怪」。
 * 所以每次写操作前先给该 sw 记一个代数，响应回来时若代数已变，结果直接丢弃。
 *
 * 注意：keys（收藏集合）、pending（在途）、gen（代数）是三件不同的事，
 * 不得用同一个 Set 表达。
 */
export function useVocabBook(options: Options = {}): VocabBook {
  const listRequest = options.listRequest ?? defaultList
  const keysRequest = options.keysRequest ?? defaultKeys
  const addRequest = options.addRequest ?? defaultAdd
  const removeRequest = options.removeRequest ?? defaultRemove

  const [keys, setKeys] = useState<Set<string>>(new Set())
  const [items, setItems] = useState<VocabBookItem[]>([])
  const [stats, setStats] = useState<VocabBookStats>(EMPTY_STATS)
  const [loading, setLoading] = useState(false)

  const guardRef = useRef(createGenerationGuard())
  // keys 是否已拉到过（空集也算拉到）
  const keysLoadedRef = useRef(false)
  // 列表的快照引用：remove 失败回滚时要把被删的条目原样放回去。
  // 读 items 这个 state 会拿到闭包里的旧值（remove 的依赖里没有 items），
  // 所以单独存一份 ref，与 items 同步更新。
  const itemsRef = useRef<VocabBookItem[]>([])

  /**
   * 只拉收藏键。
   *
   * 为什么把它与整份列表分开：句子下划线只需要「哪些词在册」，一条几十字节，
   * 而整份列表要翻 ⌈N/100⌉ 页。装配件挂在根布局上，两份一起拉等于让每个路由的
   * 每一次冷启动都付整份复习册的代价——而绝大多数会话根本没打开词卡。
   */
  const ensureKeys = useCallback(async () => {
    if (keysLoadedRef.current) return
    keysLoadedRef.current = true
    try {
      const keyList = await keysRequest()
      setKeys(new Set(keyList))
    } catch {
      // 键拉失败要允许下次再试：否则一次网络抖动会让下划线永久消失
      keysLoadedRef.current = false
    }
  }, [keysRequest])

  /**
   * 拉全量列表 + 统计。
   *
   * 只在进入复习册页时调用——「什么时候取数」属于装配策略，不该由 L1 的 mount
   * effect 替所有路由决定（那是把策略压进机制）。
   */
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      // 列表与键并发拉：两者是同一份真源的两个视图，串行只会让首屏慢一拍。
      const [result, keyList] = await Promise.all([listRequest(), keysRequest().catch(() => null)])
      itemsRef.current = result.items
      setItems(result.items)
      setStats(result.stats)
      // 键接口失败时退回列表推导：宁可少几个下划线，也不能让收藏集合变空
      setKeys(new Set(keyList ?? result.items.map((i) => i.sw)))
      keysLoadedRef.current = true
    } catch {
      // 列表失败不清空已有状态：清空会让「网络抖一下，复习册变空」，
      // 用户以为数据丢了。保留旧值，下一次 refresh 再补。
    } finally {
      setLoading(false)
    }
  }, [keysRequest, listRequest])

  const add = useCallback(
    async (entry: LocalizedWordEntry, meta: BookMeta = {}): Promise<AddOutcome> => {
      const sw = entry.id
      const guard = guardRef.current
      const g = guard.bump(sw)
      // 乐观更新：收藏立刻可见，失败再撤销。
      // 撤销动作写成闭包而不是两处顺序语句——skipped 与异常两条路径都要它，
      // 抄两遍必然漂移（一处忘记回滚 total，数字就永远偏高）。
      const rollback = () => {
        setKeys((prev) => {
          const next = new Set(prev)
          next.delete(sw)
          return next
        })
        setStats((prev) => ({ ...prev, total: Math.max(0, prev.total - 1) }))
        setItems((prev) => {
          const next = prev.filter((i) => i.sw !== sw)
          itemsRef.current = next
          return next
        })
      }
      setKeys((prev) => new Set(prev).add(sw))
      setStats((prev) => ({ ...prev, total: prev.total + 1 }))
      try {
        const outcome = await addRequest(sw, meta)
        if (!guard.isCurrent(sw, g)) return outcome
        // 业务可解释的「没收录」：服务端什么都没写，乐观更新必须撤销。
        // 静默回滚不行——用户点了收藏却什么都没发生，会以为是自己没点上。
        if (outcome === 'skipped') {
          rollback()
          return outcome
        }
        // 成功后再补一条列表项，让复习册页面不用重新拉一次
        setItems((prev) => {
          if (prev.some((i) => i.sw === sw)) return prev
          const next: VocabBookItem[] = [
            {
              sw,
              word: entry.word,
              phonetic: entry.phonetic,
              meaning: entry.meaning,
              isIelts: entry.isIelts,
              // id 与名字是两个字段，各存各的：
              // 拿 sceneId 当 sceneName 显示，用户会在复习册里看到「来自 daily_001」。
              sceneId: meta?.sceneId ?? null,
              sceneName: meta?.sceneName ?? null,
              sentence: meta?.sentence ?? null,
              createdAt: new Date().toISOString(),
            },
            ...prev,
          ]
          itemsRef.current = next
          return next
        })
        return outcome
      } catch (error) {
        if (guard.isCurrent(sw, g)) rollback()
        throw error
      }
    },
    [addRequest]
  )

  const remove = useCallback(
    async (sw: string) => {
      const guard = guardRef.current
      const g = guard.bump(sw)
      setKeys((prev) => {
        const next = new Set(prev)
        next.delete(sw)
        return next
      })
      setStats((prev) => ({ ...prev, total: Math.max(0, prev.total - 1) }))
      // 列表项同步移除：留着会让「列表里有、句子下划线没了」两个视图对不上
      const removedItems = itemsRef.current.filter((i) => i.sw === sw)
      setItems((prev) => {
        const next = prev.filter((i) => i.sw !== sw)
        itemsRef.current = next
        return next
      })
      try {
        await removeRequest(sw)
      } catch {
        if (guard.isCurrent(sw, g)) {
          setKeys((prev) => new Set(prev).add(sw))
          setStats((prev) => ({ ...prev, total: prev.total + 1 }))
          setItems((prev) => {
            const next = [...removedItems, ...prev]
            itemsRef.current = next
            return next
          })
        }
      }
    },
    [removeRequest]
  )

  return useMemo(
    () => ({ keys, items, stats, loading, add, remove, ensureKeys, refresh }),
    [keys, items, stats, loading, add, remove, ensureKeys, refresh]
  )
}
