import { describe, it, expect } from 'vitest'
import { createTranslationStore } from '@/lib/chat/translation-store'

function make(impl?: (text: string) => Promise<string>) {
  let calls = 0
  const store = createTranslationStore({
    request: async (text) => {
      calls++
      if (impl) return impl(text)
      return '译:' + text
    },
  })
  return { store, calls: () => calls }
}

describe('翻译缓存：按 id 一次、收起不删', () => {
  it('同一条重复 translate 只请求一次', async () => {
    const { store, calls } = make()
    expect(await store.translate('hello', 'm1')).toBe('译:hello')
    expect(await store.translate('hello', 'm1')).toBe('译:hello')
    expect(calls()).toBe(1)
    expect(store.visible()).toEqual({ m1: '译:hello' })
  })

  it('toggle 收起只改可见性；再展开复用缓存，不再请求', async () => {
    const { store, calls } = make()
    expect(await store.toggle('hello', 'm1')).toBe(true)
    expect(store.isVisible('m1')).toBe(true)
    expect(await store.toggle('hello', 'm1')).toBe(false)
    expect(store.isVisible('m1')).toBe(false)
    expect(store.visible()).toEqual({})
    expect(await store.toggle('hello', 'm1')).toBe(true)
    expect(calls()).toBe(1)
  })

  it('空文本不发请求也不展示', async () => {
    const { store, calls } = make()
    expect(await store.translate('   ', 'm1')).toBeNull()
    expect(calls()).toBe(0)
    expect(store.isVisible('m1')).toBe(false)
  })
})

describe('失败与作废', () => {
  it('请求失败不入缓存、不展示，重试会再发一次', async () => {
    let fail = true
    const { store, calls } = make(async (text) => {
      if (fail) throw new Error('boom')
      return '译:' + text
    })
    expect(await store.toggle('hello', 'm1')).toBe(false)
    expect(store.isVisible('m1')).toBe(false)
    expect(store.get('m1')).toBeNull()
    fail = false
    expect(await store.toggle('hello', 'm1')).toBe(true)
    expect(calls()).toBe(2)
    expect(store.visible()).toEqual({ m1: '译:hello' })
  })

  it('forget 后晚到的译文不写缓存、不变可见（fail-closed）', async () => {
    let release!: (v: string) => void
    const store = createTranslationStore({
      request: () => new Promise((resolve) => { release = resolve }),
    })
    const pending = store.translate('hello', 'm1')
    store.forget(['m1'])
    release('late')
    expect(await pending).toBeNull()
    expect(store.get('m1')).toBeNull()
    expect(store.isVisible('m1')).toBe(false)
  })

  it('forget 立刻清掉可见态与缓存', async () => {
    const { store } = make()
    await store.toggle('hello', 'm1')
    store.forget(['m1'])
    expect(store.isVisible('m1')).toBe(false)
    expect(store.get('m1')).toBeNull()
    expect(store.visible()).toEqual({})
  })
})

describe('订阅与加载态', () => {
  it('开始与结算时递增版本号，loadingId 指向在途消息', async () => {
    let release!: (v: string) => void
    const store = createTranslationStore({
      request: () => new Promise((resolve) => { release = resolve }),
    })
    let ticks = 0
    store.subscribe(() => { ticks++ })
    const before = store.snapshot()
    const pending = store.translate('hi', 'm7')
    expect(store.loadingId()).toBe('m7')
    expect(store.isLoading('m7')).toBe(true)
    release('好')
    await pending
    expect(store.loadingId()).toBeNull()
    expect(store.snapshot()).toBeGreaterThan(before)
    expect(ticks).toBeGreaterThanOrEqual(3)
  })

  it('退订后不再收到通知', async () => {
    const { store } = make()
    let ticks = 0
    const off = store.subscribe(() => { ticks++ })
    await store.translate('a', 'm1')
    const at = ticks
    off()
    await store.translate('b', 'm2')
    expect(ticks).toBe(at)
  })
})
