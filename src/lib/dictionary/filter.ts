import { isCategoryKey, type CategoryKey } from './types'

/**
 * 解析列表接口的 category 过滤参数（L0 纯函数，/api/topics 与 /api/scenes 共用）。
 *
 * 语义：
 * - 省略 / 空串 / 'all' → 不过滤（category=null）
 * - 合法 key（travel/food/shop/service/transit/social）→ 按 key 过滤
 * - 其余任何值（包括旧中文「全部」「日常」等）→ ok:false，由路由返回 400 INVALID_CATEGORY。
 *   不静默返回空数组：把「参数错」当成「没有数据」时，排查会先怀疑数据。
 */
export type CategoryFilterResult =
  | { ok: true; category: CategoryKey | null }
  | { ok: false; category: string }

export function parseCategoryFilter(raw: string | null | undefined): CategoryFilterResult {
  if (raw == null || raw === '' || raw === 'all') return { ok: true, category: null }
  if (isCategoryKey(raw)) return { ok: true, category: raw }
  return { ok: false, category: raw }
}
