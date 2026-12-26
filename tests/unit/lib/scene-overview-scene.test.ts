/**
 * 场景大纲页与 generateMetadata 共用一条目录读取：
 * cachedCatalog 只做跨请求 TTL 缓存，不做 in-flight 去重；
 * 必须再由 React.cache 包一层，才能在同一请求的并发调用里只打一次 SQL。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const sqlMock = vi.fn()

vi.mock('@/lib/db/index', () => ({
  sql: (...args: unknown[]) => sqlMock(...args),
}))

vi.mock('next/cache', () => ({
  unstable_cache: <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      // 模拟冷缓存：没有 in-flight 去重时，两次并发调用会各打一次 SQL
      await new Promise((resolve) => setTimeout(resolve, 5))
      return load(...args)
    },
}))

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  const inflight = new Map<string, Promise<unknown>>()
  return {
    ...actual,
    cache: <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
      (...args: A): Promise<R> => {
        const key = JSON.stringify(args)
        let pending = inflight.get(key)
        if (!pending) {
          pending = fn(...args).finally(() => inflight.delete(key))
          inflight.set(key, pending)
        }
        return pending as Promise<R>
      },
  }
})

const row = {
  id: 's-coffee',
  name: '咖啡馆点单',
  description: '在咖啡馆完成一次自然点单',
  category: 'daily',
  difficulty: 'A2',
  tags: '["咖啡","点单"]',
  topic_id: 't-daily',
  topic_name: '日常生活',
}

describe('getSceneOverviewScene 单一真源与请求内去重', () => {
  beforeEach(() => {
    sqlMock.mockReset()
    sqlMock.mockResolvedValue([row])
  })

  it('并发调用只打一次 SQL，并返回大纲页与 SEO 都需要的字段', async () => {
    const { getSceneOverviewScene } = await import('@/lib/db/scenes')
    const [first, second] = await Promise.all([
      getSceneOverviewScene('s-coffee'),
      getSceneOverviewScene('s-coffee'),
    ])

    expect(sqlMock).toHaveBeenCalledTimes(1)
    expect(first).toEqual(second)
    expect(first).toEqual({
      id: 's-coffee',
      name: '咖啡馆点单',
      description: '在咖啡馆完成一次自然点单',
      category: 'daily',
      difficulty: 'A2',
      tags: ['咖啡', '点单'],
      topicId: 't-daily',
      topicName: '日常生活',
    })
  })

  it('场景不存在返回 null，查询失败上抛（不伪装成 404）', async () => {
    const { getSceneOverviewScene } = await import('@/lib/db/scenes')
    sqlMock.mockResolvedValueOnce([])
    expect(await getSceneOverviewScene('missing')).toBeNull()

    sqlMock.mockRejectedValueOnce(new Error('ECONNRESET'))
    await expect(getSceneOverviewScene('s-coffee')).rejects.toThrow('ECONNRESET')
  })
})
