/**
 * Locale-scoped cache and in-flight state for useWordLookup.
 *
 * Kept free of React so stale-response behavior can be tested with delayed
 * promises. A session generation changes on locale switch or explicit clear.
 * Responses and cleanup from an older generation may finish, but must not
 * touch caches, failures, pending/in-flight keys or subscribers of the new one.
 */
import type { LocalizedWordEntry, LookupTarget } from '@/lib/vocab/types'

/** Cache limit: a sentence has roughly a dozen words; 500 covers long sessions with LRU eviction. */
const MAX_CACHE = 500

export interface LookupSessionOptions {
  request(keys: string[]): Promise<Record<string, LocalizedWordEntry | null>>
  explainRequest(word: string, context?: string): Promise<LocalizedWordEntry | null>
  /** Invalidate the hook's derived view when cache/pending state changed. */
  notify(): void
}

export interface LookupSession {
  readonly locale: string
  readonly generation: number
  readonly loading: boolean
  readonly failedKeys: Set<string>
  syncLocale(locale: string): boolean
  ensure(targets: LookupTarget[]): Promise<void>
  get(key: string): LocalizedWordEntry | null | undefined
  isPending(key: string): boolean
  retry(key: string): Promise<void>
  explain(word: string, context?: string): Promise<LocalizedWordEntry | null>
  clear(): void
}

export function createLookupSession(initialLocale: string, options: LookupSessionOptions): LookupSession {
  let locale = initialLocale
  let generation = 0
  const cache = new Map<string, LocalizedWordEntry | null>()
  const lru: string[] = []
  const inflight = new Map<string, Promise<void>>()
  const failed = new Set<string>()
  const pending = new Set<string>()

  function reset(): void {
    generation += 1
    cache.clear()
    lru.length = 0
    inflight.clear()
    failed.clear()
    pending.clear()
  }

  function touch(key: string): void {
    const idx = lru.indexOf(key)
    if (idx >= 0) lru.splice(idx, 1)
    lru.push(key)
    while (lru.length > MAX_CACHE) {
      const evicted = lru.shift()
      if (evicted) cache.delete(evicted)
    }
  }

  async function fetchKeys(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    const startedGeneration = generation
    const promise = (async () => {
      for (const key of keys) pending.add(key)
      options.notify()
      try {
        const data = await options.request(keys)
        if (startedGeneration !== generation) return
        for (const key of keys) {
          const entry = data[key] ?? null
          cache.set(key, entry)
          failed.delete(key)
          touch(key)
        }
      } catch {
        if (startedGeneration !== generation) return
        // A network failure is not a cache miss: never pin "absent" permanently.
        for (const key of keys) failed.add(key)
      } finally {
        if (startedGeneration === generation) {
          for (const key of keys) {
            pending.delete(key)
            inflight.delete(key)
          }
          options.notify()
        }
      }
    })()
    for (const key of keys) inflight.set(key, promise)
    await promise
  }

  async function ensure(targets: LookupTarget[]): Promise<void> {
    const startedGeneration = generation
    const missing: string[] = []
    const seen = new Set<string>()
    for (const target of targets) {
      const chain = [target.key, ...(target.fallbackKeys ?? [])]
      for (const key of chain) {
        if (!key || seen.has(key)) continue
        seen.add(key)
        if (cache.has(key)) continue
        if (inflight.has(key)) continue
        if (failed.has(key)) continue
        missing.push(key)
      }
    }
    if (missing.length === 0) return
    // At most 40 keys per request (the API limit).
    for (let i = 0; i < missing.length; i += 40) {
      // An old component closure must not start its next chunk in a new locale.
      if (startedGeneration !== generation) return
      await fetchKeys(missing.slice(i, i + 40))
    }
  }

  async function retry(key: string): Promise<void> {
    failed.delete(key)
    await fetchKeys([key])
  }

  async function explain(word: string, context?: string): Promise<LocalizedWordEntry | null> {
    const startedGeneration = generation
    try {
      const entry = await options.explainRequest(word, context)
      if (startedGeneration !== generation) return null
      if (entry) {
        cache.set(entry.id, entry)
        failed.delete(entry.id)
        touch(entry.id)
        options.notify()
      }
      return entry
    } catch {
      return null
    }
  }

  function syncLocale(nextLocale: string): boolean {
    if (nextLocale === locale) return false
    locale = nextLocale
    reset()
    return true
  }

  function clear(): void {
    reset()
    options.notify()
  }

  return {
    get locale() { return locale },
    get generation() { return generation },
    get loading() { return pending.size > 0 },
    get failedKeys() { return failed },
    syncLocale,
    ensure,
    get: (key) => cache.get(key),
    isPending: (key) => pending.has(key),
    retry,
    explain,
    clear,
  }
}
