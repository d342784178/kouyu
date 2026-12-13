/**
 * src/lib/scene-learning/audio-bytes.ts 单元测试
 * 覆盖：同源判定、并发去重、失败可重试、LRU 双限额、活动 blob 保护、清空。
 * 环境 node：手工注入 window 与 URL.createObjectURL。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  prefetchAudioBytes,
  getPrefetchedAudioBytes,
  audioBytesCacheSize,
  clearAudioBytesCache,
} from '@/lib/scene-learning/audio-bytes'

const realFetch = globalThis.fetch
const realWindow = (globalThis as any).window
const realCreate = URL.createObjectURL
const realRevoke = URL.revokeObjectURL

let created: string[] = []
let revoked: string[] = []

function installBrowser(): void {
  ;(globalThis as any).window = { location: { href: 'http://localhost:3000/chat' } }
  created = []
  revoked = []
  let seq = 0
  URL.createObjectURL = vi.fn(() => {
    seq += 1
    const url = 'blob:test-' + seq
    created.push(url)
    return url
  }) as any
  URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url) }) as any
}

function mockAudioFetch(size = 16) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    blob: async () => new Blob([new Uint8Array(size)]),
  })) as unknown as typeof fetch
}

describe('audio-bytes 预取', () => {
  beforeEach(() => {
    clearAudioBytesCache()
    installBrowser()
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    ;(globalThis as any).window = realWindow
    URL.createObjectURL = realCreate
    URL.revokeObjectURL = realRevoke
  })

  it('同源 /api/ 音频预取成 blob，并只下载一次', async () => {
    globalThis.fetch = mockAudioFetch()
    const first = await prefetchAudioBytes('/api/open-test/audio/1_2')
    expect(first).toBe('blob:test-1')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const second = await prefetchAudioBytes('/api/open-test/audio/1_2')
    expect(second).toBe('blob:test-1')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(getPrefetchedAudioBytes('/api/open-test/audio/1_2')).toBe('blob:test-1')
  })

  it('跨域 COS 与 blob:/data: 一律不预取', async () => {
    globalThis.fetch = mockAudioFetch()
    expect(await prefetchAudioBytes('https://bucket.cos.ap-shanghai.myqcloud.com/a.mp3')).toBeNull()
    expect(await prefetchAudioBytes('http://other-host/api/a.mp3')).toBeNull()
    expect(await prefetchAudioBytes('blob:already-local')).toBeNull()
    expect(await prefetchAudioBytes('data:audio/mpeg;base64,AAAA')).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('并发调用合并为一次请求', async () => {
    globalThis.fetch = mockAudioFetch()
    const [a, b] = await Promise.all([
      prefetchAudioBytes('/api/open-test/audio/3_1'),
      prefetchAudioBytes('/api/open-test/audio/3_1'),
    ])
    expect(a).toBe('blob:test-1')
    expect(b).toBe('blob:test-1')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
  })

  it('失败不写缓存，下一次会重试', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) })) as unknown as typeof fetch
    expect(await prefetchAudioBytes('/api/open-test/audio/4_1')).toBeNull()
    expect(getPrefetchedAudioBytes('/api/open-test/audio/4_1')).toBeNull()
    globalThis.fetch = mockAudioFetch()
    expect(await prefetchAudioBytes('/api/open-test/audio/4_1')).toBe('blob:test-1')
  })

  it('空 blob 视为失败', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob([]) })) as unknown as typeof fetch
    expect(await prefetchAudioBytes('/api/open-test/audio/5_1')).toBeNull()
    expect(audioBytesCacheSize()).toBe(0)
  })

  it('超过条数上限时淘汰最旧的一项', async () => {
    globalThis.fetch = mockAudioFetch()
    await prefetchAudioBytes('/api/open-test/audio/6_1', { maxEntries: 2 })
    await prefetchAudioBytes('/api/open-test/audio/6_2', { maxEntries: 2 })
    await prefetchAudioBytes('/api/open-test/audio/6_3', { maxEntries: 2 })
    expect(audioBytesCacheSize()).toBe(2)
    expect(getPrefetchedAudioBytes('/api/open-test/audio/6_1')).toBeNull()
    expect(getPrefetchedAudioBytes('/api/open-test/audio/6_3')).toBe('blob:test-3')
    expect(revoked).toContain('blob:test-1')
  })

  it('超过字节上限时按最旧淘汰', async () => {
    globalThis.fetch = mockAudioFetch(100)
    await prefetchAudioBytes('/api/open-test/audio/7_1', { maxBytes: 150 })
    await prefetchAudioBytes('/api/open-test/audio/7_2', { maxBytes: 150 })
    expect(audioBytesCacheSize()).toBe(1)
    expect(getPrefetchedAudioBytes('/api/open-test/audio/7_2')).toBe('blob:test-2')
  })

  it('淘汰时跳过正在播放的 blob', async () => {
    globalThis.fetch = mockAudioFetch()
    await prefetchAudioBytes('/api/open-test/audio/8_1', {
      maxEntries: 1,
      isActive: (url) => url === 'blob:test-1',
    })
    // 第 2 条插入后只允许 1 条：第 1 条在播，不能淘汰，于是暂时超限。
    await prefetchAudioBytes('/api/open-test/audio/8_2', {
      maxEntries: 1,
      isActive: (url) => url === 'blob:test-1',
    })
    expect(getPrefetchedAudioBytes('/api/open-test/audio/8_1')).toBe('blob:test-1')
    expect(revoked).not.toContain('blob:test-1')
  })

  it('clear 释放非活动 blob，活动 blob 只摘出表', async () => {
    globalThis.fetch = mockAudioFetch()
    await prefetchAudioBytes('/api/open-test/audio/9_1')
    await prefetchAudioBytes('/api/open-test/audio/9_2')
    clearAudioBytesCache({ isActive: (url) => url === 'blob:test-2' })
    expect(audioBytesCacheSize()).toBe(0)
    expect(revoked).toEqual(['blob:test-1'])
  })

  it('没有 window 的 SSR 环境直接返回 null', async () => {
    ;(globalThis as any).window = undefined
    globalThis.fetch = mockAudioFetch()
    expect(await prefetchAudioBytes('/api/open-test/audio/10_1')).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
