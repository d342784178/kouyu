/**
 * P-05 缓存例外三件事：显式作废入口（revalidateTag('catalog')）、
 * 同 key 在途去重、不承载跨会话业务状态。
 * 本测试只钉住「在途去重」：冷缓存/失效后并发同 key 只打一次底层读取，
 * 失败不缓存 Promise（下一次请求能重试），不同 key 不互相合并。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/cache', () => ({
  unstable_cache: <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => load(...args),
}))

describe('cachedCatalog 在途去重', () => {
  it('同 key 并发调用只执行一次底层读取，且共享结果', async () => {
    const { cachedCatalog } = await import('@/lib/db/cache')
    let resolveLoad!: (value: string) => void
    const load = vi.fn(
      () => new Promise<string>((resolve) => { resolveLoad = resolve }),
    )
    const read = cachedCatalog(['catalog-dedup'], load)

    const first = read('a')
    const second = read('a')
    expect(load).toHaveBeenCalledTimes(1)
    resolveLoad('value-a')
    expect(await Promise.all([first, second])).toEqual(['value-a', 'value-a'])
  })

  it('不同参数不合并', async () => {
    const { cachedCatalog } = await import('@/lib/db/cache')
    const load = vi.fn(async (id: string) => 'v-' + id)
    const read = cachedCatalog(['catalog-key'], load)

    expect(await Promise.all([read('a'), read('b')])).toEqual(['v-a', 'v-b'])
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('读取失败后在途表释放，下一次调用可重试', async () => {
    const { cachedCatalog } = await import('@/lib/db/cache')
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce('recovered')
    const read = cachedCatalog(['catalog-fail'], load)

    await expect(read('a')).rejects.toThrow('ECONNRESET')
    expect(await read('a')).toBe('recovered')
    expect(load).toHaveBeenCalledTimes(2)
  })
})
