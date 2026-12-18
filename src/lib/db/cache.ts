/**
 * 目录类数据的读缓存（主题 / 场景 / 子场景 / 问答 / 练习题）。
 *
 * 分层约定：
 * - DB 客户端（./index.ts）永远 no-store，不在 SQL 层做隐式缓存——SQL 文本作为 key 不可控，
 *   还会把用户进度、作答记录这类易变数据一起缓存。
 * - 目录数据变低频、读高频，在这里做显式 TTL 缓存：函数结果进 Next Data Cache，
 *   到期自动重新取数（默认 60s，可用环境变量 CATALOG_CACHE_TTL_SECONDS 覆盖）。
 *   数据更新后最多延迟一个 TTL 生效，无需重新部署。
 * - 需要立即失效时，在服务端写路径调用 revalidateTag(CATALOG_CACHE_TAG)；
 *   若写操作发生在仓库外的脚本里，就等 TTL 自然过期。
 * - 只包装纯目录读取；带 userId 的进度 / 作答查询不经过这里。
 */
import { unstable_cache } from 'next/cache'

/** 目录缓存的统一 tag：revalidateTag('catalog') 可一次清空全部目录数据缓存 */
export const CATALOG_CACHE_TAG = 'catalog'

export const CATALOG_CACHE_TTL_SECONDS = (() => {
  const raw = Number(process.env.CATALOG_CACHE_TTL_SECONDS)
  return Number.isFinite(raw) && raw > 0 ? raw : 60
})()

/** 用统一的 tag 与 TTL 包装一个目录读取函数（结果按 keyParts + 参数区分） */
export function cachedCatalog<Args extends unknown[], R>(
  keyParts: string[],
  load: (...args: Args) => Promise<R>
): (...args: Args) => Promise<R> {
  return unstable_cache(load, ['catalog', ...keyParts], {
    revalidate: CATALOG_CACHE_TTL_SECONDS,
    tags: [CATALOG_CACHE_TAG],
  }) as (...args: Args) => Promise<R>
}
