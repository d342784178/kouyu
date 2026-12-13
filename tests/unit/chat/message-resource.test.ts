import { describe, it, expect, vi } from 'vitest'
import {
  createMessageResourceStore,
  decideMessageResource,
} from '@/lib/chat/message-resource'

describe('decideMessageResource 幂等三分支', () => {
  it('无结论无在途 → fetch', () => {
    expect(decideMessageResource({})).toBe('fetch')
  })
  it('已有结论 → reuse', () => {
    expect(decideMessageResource({ cached: { x: 1 } })).toBe('reuse')
  })
  it('在途 → wait', () => {
    expect(decideMessageResource({ inflight: true })).toBe('wait')
  })
  it('cached 优先于 inflight', () => {
    expect(decideMessageResource({ cached: { x: 1 }, inflight: true })).toBe('reuse')
  })
})

describe('通用资源：缓存 / 去重 / 失败 / 作废', () => {
  it('请求成功后写缓存，重复 load 不再请求', async () => {
    let calls = 0
    const store = createMessageResourceStore<string, string>({
      request: async (text) => { calls++; return text.toUpperCase() },
    })
    expect(await store.load('m1', 'hi')).toBe('HI')
    expect(await store.load('m1', 'hi')).toBe('HI')
    expect(calls).toBe(1)
    expect(store.status('m1')).toBe('ready')
  })

  it('map 把响应变成缓存值，并把 id 传给 request', async () => {
    const seen: string[] = []
    const store = createMessageResourceStore<string, { id: string; raw: string }>({
      request: async (payload, id) => { seen.push(id + ':' + payload); return { id: '', raw: payload } },
      map: (raw, id) => ({ ...raw, id }),
    })
    expect(await store.load('m7', 'x')).toEqual({ id: 'm7', raw: 'x' })
    expect(seen).toEqual(['m7:x'])
  })

  it('在途去重：两个调用拿到同一个 promise 结果，只发一次', async () => {
    let calls = 0
    let release!: (v: string) => void
    const store = createMessageResourceStore<string, string>({
      request: () => { calls++; return new Promise((resolve) => { release = resolve }) },
    })
    const a = store.load('m1', 'x')
    const b = store.load('m1', 'x')
    expect(calls).toBe(1)
    release('ok')
    expect(await a).toBe('ok')
    expect(await b).toBe('ok')
    expect(store.loadingIds()).toEqual([])
  })

  it('失败不写缓存、置 failed、可重试', async () => {
    let calls = 0
    const onError = vi.fn()
    const store = createMessageResourceStore<string, string>({
      request: async () => { calls++; if (calls === 1) throw new Error('boom'); return 'ok' },
      onError,
    })
    expect(await store.load('m1', 'x')).toBeNull()
    expect(store.isFailed('m1')).toBe(true)
    expect(store.get('m1')).toBeNull()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(await store.load('m1', 'x')).toBe('ok')
    expect(store.isFailed('m1')).toBe(false)
    expect(calls).toBe(2)
  })

  it('forget 后晚到响应 fail-closed，不写缓存也不置失败', async () => {
    let release!: (v: string) => void
    const store = createMessageResourceStore<string, string>({
      request: () => new Promise((resolve) => { release = resolve }),
    })
    const pending = store.load('m1', 'x')
    store.forget(['m1'])
    release('late')
    expect(await pending).toBeNull()
    expect(store.get('m1')).toBeNull()
    expect(store.isFailed('m1')).toBe(false)
    expect(store.isLoading('m1')).toBe(false)
  })

  it('forget 摘掉在途条目：立刻不再 loading，再 load 发新请求', async () => {
    let calls = 0
    const releases: ((v: string) => void)[] = []
    const store = createMessageResourceStore<string, string>({
      request: () => { calls++; return new Promise((resolve) => { releases.push(resolve) }) },
    })
    const first = store.load('m1', 'x')
    store.forget(['m1'])
    expect(store.isLoading('m1')).toBe(false)
    const second = store.load('m1', 'x')
    expect(calls).toBe(2)
    releases[0]('old')
    releases[1]('new')
    expect(await first).toBeNull()
    expect(await second).toBe('new')
    expect(store.get('m1')).toBe('new')
  })

  it('版本号在开始与结算时递增，退订后不再回调', async () => {
    const store = createMessageResourceStore<string, string>({ request: async (x) => x })
    let ticks = 0
    const off = store.subscribe(() => { ticks++ })
    const before = store.snapshot()
    await store.load('m1', 'x')
    expect(store.snapshot()).toBeGreaterThan(before)
    expect(ticks).toBeGreaterThanOrEqual(2)
    off()
    const at = ticks
    store.forget(['m1'])
    expect(store.snapshot()).toBeGreaterThan(before)
    expect(ticks).toBe(at)
  })
})
