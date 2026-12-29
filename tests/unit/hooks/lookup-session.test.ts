import { describe, expect, it, vi } from 'vitest'
import { createLookupSession } from '@/lib/vocab/lookup-session'
import type { LocalizedWordEntry } from '@/lib/vocab/types'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function entry(id: string, meaning: string): LocalizedWordEntry {
  return { id, word: id, meaning } as LocalizedWordEntry
}

describe('lookup session generation guard', () => {
  it('merges same-generation requests and keeps a missing word as a negative cache hit', async () => {
    const response = deferred<Record<string, LocalizedWordEntry | null>>()
    const request = vi.fn(() => response.promise)
    const session = createLookupSession('zh', { request, explainRequest: vi.fn(), notify: vi.fn() })
    const first = session.ensure([{ key: 'commute' }])
    const second = session.ensure([{ key: 'commute' }])
    expect(request).toHaveBeenCalledTimes(1)
    expect(session.loading).toBe(true)
    expect(session.isPending('commute')).toBe(true)
    response.resolve({})
    await Promise.all([first, second])
    expect(session.get('commute')).toBeNull()
    expect(session.isPending('commute')).toBe(false)
    expect(session.loading).toBe(false)
    await session.ensure([{ key: 'commute' }])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('discards an old-locale response that resolves after switching locale', async () => {
    const response = deferred<Record<string, LocalizedWordEntry | null>>()
    const request = vi.fn(() => response.promise)
    const session = createLookupSession('zh', { request, explainRequest: vi.fn(), notify: vi.fn() })
    const oldRun = session.ensure([{ key: 'commute' }])
    session.syncLocale('en')
    expect(session.get('commute')).toBeUndefined()
    expect(session.isPending('commute')).toBe(false)
    expect(session.loading).toBe(false)
    response.resolve({ commute: entry('commute', '通勤') })
    await oldRun
    expect(session.get('commute')).toBeUndefined()
    expect(session.failedKeys.has('commute')).toBe(false)
  })

  it('old response cleanup cannot remove the new locale request or its pending marker', async () => {
    const oldResponse = deferred<Record<string, LocalizedWordEntry | null>>()
    const newResponse = deferred<Record<string, LocalizedWordEntry | null>>()
    let call = 0
    const request = vi.fn(() => (++call === 1 ? oldResponse.promise : newResponse.promise))
    const session = createLookupSession('zh', { request, explainRequest: vi.fn(), notify: vi.fn() })
    const oldRun = session.ensure([{ key: 'commute' }])
    session.syncLocale('en')
    const newRun = session.ensure([{ key: 'commute' }])
    expect(session.isPending('commute')).toBe(true)
    oldResponse.resolve({ commute: entry('commute', '通勤') })
    await oldRun
    expect(session.get('commute')).toBeUndefined()
    expect(session.isPending('commute')).toBe(true)
    expect(session.loading).toBe(true)
    // If old cleanup had deleted inflight/pending, this call would issue a third request.
    const joined = session.ensure([{ key: 'commute' }])
    expect(request).toHaveBeenCalledTimes(2)
    newResponse.resolve({ commute: entry('commute', 'commute regularly') })
    await Promise.all([newRun, joined])
    expect(session.get('commute')).toEqual(entry('commute', 'commute regularly'))
    expect(session.isPending('commute')).toBe(false)
    expect(session.loading).toBe(false)
  })

  it('old request failure cannot mark the same key failed in the new generation', async () => {
    const oldResponse = deferred<Record<string, LocalizedWordEntry | null>>()
    const newResponse = deferred<Record<string, LocalizedWordEntry | null>>()
    let call = 0
    const request = vi.fn(() => (++call === 1 ? oldResponse.promise : newResponse.promise))
    const session = createLookupSession('zh', { request, explainRequest: vi.fn(), notify: vi.fn() })
    const oldRun = session.ensure([{ key: 'commute' }])
    session.syncLocale('en')
    const newRun = session.ensure([{ key: 'commute' }])
    oldResponse.reject(new Error('old zh request failed'))
    await oldRun
    expect(session.failedKeys.has('commute')).toBe(false)
    expect(session.isPending('commute')).toBe(true)
    newResponse.resolve({ commute: entry('commute', 'commute regularly') })
    await newRun
    expect(session.get('commute')).toEqual(entry('commute', 'commute regularly'))
  })

  it('does not start later key chunks from an old-locale ensure after locale changes', async () => {
    const firstChunk = deferred<Record<string, LocalizedWordEntry | null>>()
    const request = vi.fn(() => firstChunk.promise)
    const session = createLookupSession('zh', { request, explainRequest: vi.fn(), notify: vi.fn() })
    const targets = Array.from({ length: 41 }, (_, index) => ({ key: `word${index}` }))
    const oldRun = session.ensure(targets)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]).toEqual([targets.slice(0, 40).map((target) => target.key)])
    session.syncLocale('en')
    firstChunk.resolve({})
    await oldRun
    expect(request).toHaveBeenCalledTimes(1)
    expect(session.loading).toBe(false)
    expect(session.get('word40')).toBeUndefined()
  })

  it('ignores a stale AI explanation and does not cache or notify for it', async () => {
    const oldExplanation = deferred<LocalizedWordEntry | null>()
    const explainRequest = vi.fn(() => oldExplanation.promise)
    const notify = vi.fn()
    const session = createLookupSession('zh', { request: vi.fn(async () => ({})), explainRequest, notify })
    const oldRun = session.explain('commute', 'I commute by train.')
    session.syncLocale('en')
    notify.mockClear()
    oldExplanation.resolve(entry('commute', '通勤'))
    expect(await oldRun).toBeNull()
    expect(session.get('commute')).toBeUndefined()
    expect(notify).not.toHaveBeenCalled()
    explainRequest.mockResolvedValueOnce(entry('commute', 'commute regularly'))
    expect(await session.explain('commute', 'I commute by train.')).toEqual(entry('commute', 'commute regularly'))
    expect(session.get('commute')).toEqual(entry('commute', 'commute regularly'))
    expect(notify).toHaveBeenCalled()
  })

  it('explicit clear also fences old responses from refilling the cache', async () => {
    const response = deferred<Record<string, LocalizedWordEntry | null>>()
    const session = createLookupSession('zh', { request: vi.fn(() => response.promise), explainRequest: vi.fn(), notify: vi.fn() })
    const oldRun = session.ensure([{ key: 'commute' }])
    session.clear()
    response.resolve({ commute: entry('commute', '通勤') })
    await oldRun
    expect(session.get('commute')).toBeUndefined()
    expect(session.loading).toBe(false)
  })
})
