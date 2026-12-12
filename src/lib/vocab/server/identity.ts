/**
 * 当前用户身份（服务端唯一真源）。
 *
 * 第一性原理：身份的判据必须是「库里有一条记录」，而不是「请求带了个字符串」。
 * 之前用 httpOnly cookie 里的 deviceId 当身份，它同时有三种问题：
 * ① 能被本人重设（httpOnly 只挡读，不挡写）；② 猜不到不等于不存在伪造路径；
 * ③ 没有任何一条记录证明这个 id 曾经存在——查不到「它是谁」。
 *
 * 现在是：从 users 表里取那条 `is_default = true` 的记录。
 * 一期没有登录态，所以它恒定是同一个用户；二期登录后，这个函数改为解析会话，
 * 调用方（repo 与路由）一行都不用改——它们只认 `userId`。
 *
 * 为什么不做「按 deviceId 查用户」的中间层：那等于把 deviceId 继续留在身份链上，
 * 只是换了个位置。要么设备是身份，要么用户是身份；一期选后者。
 */
import { neon } from '@neondatabase/serverless'

export interface CurrentUser {
  id: string
  name: string
}

/** 缓存默认用户：它在一期不会变，每次请求查一次库是纯浪费 */
let cached: CurrentUser | null = null

function neonSql() {
  return neon(process.env.DATABASE_URL || '')
}

/**
 * 取当前用户。
 *
 * 找不到默认用户时抛错而不是返回兜底 id：静默兜底会让复习册写到一条不存在的用户上，
 * 读数时表现为「收藏了但列表空」，而错误日志里什么也看不到。
 * 迁移 0003 里已经插入了这条记录；真缺了说明库没迁移到位。
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  if (cached) return cached
  // neon 返回的函数本身就是模板标签：写成 sql()`...` 会先调用一次拿到 undefined 再当 tag 用。
  const rows = (await neonSql()`
    SELECT id, name FROM users WHERE is_default ORDER BY created_at ASC LIMIT 1
  `) as Array<{ id: string; name: string }>
  const row = rows[0]
  if (!row) {
    throw new Error('没有默认用户：请先执行 drizzle/0003_users.sql（会插入 local-default）')
  }
  cached = { id: String(row.id), name: String(row.name) }
  return cached
}

/** 单测与脚本用：清掉缓存，让下一次调用重新查库 */
export function resetCurrentUserCache() {
  cached = null
}
