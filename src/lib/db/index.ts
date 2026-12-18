import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import * as schema from './schema'

/**
 * 唯一 DB 客户端。
 *
 * fetchOptions.cache = 'no-store' 不是可选项：Next.js 14 的 fetch 数据缓存会把服务端 SQL 请求
 * 按 query 文本写进 Data Cache（auto cache），而该缓存跨部署持久化，于是数据变更后页面仍渲染旧结果
 * （典型症状：子场景数显示 0，同一份数据的 API 却是新值）。DB 读取永远属于动态数据，
 * 必须在客户端这一层关闭缓存——不能指望每个页面都记得写 noStore()。
 */
export const sql = neon(process.env.DATABASE_URL || '', {
  fetchOptions: { cache: 'no-store' },
})

// 创建数据库客户端
export const db = drizzle(sql, { schema })

// 导出 schema
export * from './schema'