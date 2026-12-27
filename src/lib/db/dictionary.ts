/**
 * 字典数据访问（L0 数据层）。
 *
 * 三条约定，与 src/lib/db/sub-scenes.ts 一致：
 * 1. **读失败一律上抛**，不返回空表。空表只能表示"库里真没有"，否则字典加载失败
 *    会被页面翻译成"这个分类没文案"，而接口返回 200，无法归因。
 * 2. 查询走 src/lib/db，不在路由里裸写 neon()——SQL 只应有一处。
 * 3. 全表只有几十行、几乎不变，做一次 60 秒的进程内缓存：layout 每次 SSR 都要它，
 *    不缓存等于每个请求多一次 DB 往返。缓存只缓存成功结果，失败下次重试；
 *    并发请求共享同一个在途 Promise（inflight 去重），?type= 也复用全量缓存，
 *    避免缓存失效瞬间的并发请求把 DB 打穿，也避免 byType 绕过缓存。
 */
import { asc } from 'drizzle-orm'
import { db, isDynamicServerUsage } from './index'
import { dictionaries } from './schema'
import type { DictionaryEntry, DictionarySnapshot, DictionaryType } from '@/lib/dictionary/types'
import { groupEntries } from '@/lib/dictionary/snapshot'

/** 统一上抛点：保留原始错误栈，同时补上"哪个查询失败了"；构建期动态 bailout 不算故障（P-18） */
function fail(scope: string, error: unknown): never {
  if (!isDynamicServerUsage(error)) console.error('[' + scope + '] 数据库访问失败:', error)
  throw error instanceof Error ? error : new Error(scope + ' 失败')
}

/** 查询超时上界（L0）：Neon 冷连接实测可到 2–3s，4000ms 既留足冷启动余量又封堵悬挂 */
const DICTIONARY_TIMEOUT_MS = 4_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new Error(`[dictionary] 预取超时 ${ms}ms`))
    }, ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => {
        clearTimeout(timer)
        // drizzle/neon-http 的查询不支持逐请求 signal：超时不能取消底层 fetch，
        // 至少把随后浮现的真实错误记下来，避免只看到「超时」而丢归因（P-18）。
        if (timedOut) console.error('[dictionary] 超时后底层查询返回错误:', error)
        reject(error)
      }
    )
  })
}

const CACHE_TTL_MS = 60_000

let cache: { at: number; entries: DictionaryEntry[] } | null = null
/** 在途全量查询：并发调用共享，结束时清空（成功失败都清，失败下次重试） */
let inflight: Promise<DictionaryEntry[]> | null = null

function toEntry(row: {
  type: string
  key: string
  zh: string
  en: string | null
  sortOrder: number
  extra: Record<string, unknown>
}): DictionaryEntry {
  return {
    type: row.type as DictionaryType,
    key: row.key,
    zh: row.zh,
    en: row.en,
    sortOrder: row.sortOrder,
    extra: row.extra ?? {},
  }
}

async function loadAllDictionaryEntries(): Promise<DictionaryEntry[]> {
  try {
    const rows = await withTimeout(
      db
        .select({
          type: dictionaries.type,
          key: dictionaries.key,
          zh: dictionaries.zh,
          en: dictionaries.en,
          sortOrder: dictionaries.sortOrder,
          extra: dictionaries.extra,
        })
        .from(dictionaries)
        .orderBy(asc(dictionaries.type), asc(dictionaries.sortOrder), asc(dictionaries.key)),
      DICTIONARY_TIMEOUT_MS
    )
    const entries = rows.map(toEntry)
    cache = { at: Date.now(), entries }
    return entries
  } catch (error) {
    fail('listDictionaryEntries', error)
  }
}

/** 全量字典（按 type、sort_order、key 排序）。失败抛出；60s 缓存 + 在途请求去重。 */
export async function listDictionaryEntries(): Promise<DictionaryEntry[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.entries
  if (!inflight) {
    inflight = loadAllDictionaryEntries().finally(() => {
      inflight = null
    })
  }
  return inflight
}

/** 单一类型字典（?type= 场景）。复用全量缓存，不再单独查库；非法 type 由调用方（路由）先行校验。 */
export async function listDictionaryEntriesByType(type: DictionaryType): Promise<DictionaryEntry[]> {
  const entries = await listDictionaryEntries()
  return entries.filter((e) => e.type === type)
}

/** layout 预取用的快照。失败抛出，由 layout 决定如何降级（见 DictionaryProvider 的 error 分支） */
export async function getDictionarySnapshot(): Promise<DictionarySnapshot> {
  return groupEntries(await listDictionaryEntries())
}

/** 已告警的字典项：生产环境每个 key 只报一次，避免刷屏；开发环境每次都报 */
const warnedMissing = new Set<string>()

function warnMissingDictionaryText(type: DictionaryType, key: string) {
  const id = type + ':' + key
  if (process.env.NODE_ENV !== 'production') {
    console.warn('[dictionary] 服务端解析缺失，回退为 null -> ' + id)
    return
  }
  if (warnedMissing.has(id)) return
  warnedMissing.add(id)
  console.warn('[dictionary] 服务端解析缺失，回退为 null -> ' + id)
}

/** 服务端解析单条文案（API 需要给非前端消费者一个可读名，例如 LLM 提示词里的场景分类） */
export async function resolveDictionaryText(
  type: DictionaryType,
  key: string | null | undefined,
  lang: 'zh' | 'en' = 'zh'
): Promise<string | null> {
  if (!key) return null
  const entries = await listDictionaryEntries()
  const hit = entries.find((e) => e.type === type && e.key === key)
  if (!hit) {
    warnMissingDictionaryText(type, key)
    return null
  }
  const preferred = lang === 'en' ? hit.en : hit.zh
  if (preferred) return preferred
  if (hit.zh) return hit.zh
  warnMissingDictionaryText(type, key)
  return null
}

/** 测试或运维脚本用：丢弃进程内缓存 */
export function clearDictionaryCache() {
  cache = null
  inflight = null
}
