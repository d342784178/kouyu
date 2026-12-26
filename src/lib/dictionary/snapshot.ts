/**
 * 把扁平的字典条目按 type 归并成快照（L0 纯函数）。
 *
 * 服务端预取（layout）和客户端重试（useDictionary）都用这一份，
 * 否则两处各写一个 reduce，group 的边界处理（未知 type、重复 key）迟早分叉。
 */
import type { DictionaryEntry, DictionaryMap, DictionarySnapshot } from './types'
import { DICTIONARY_TYPES } from './types'

export function emptySnapshot(): DictionarySnapshot {
  const snapshot = {} as DictionarySnapshot
  for (const type of DICTIONARY_TYPES) snapshot[type] = {} as DictionaryMap
  return snapshot
}

/**
 * 构建期字典静态快照（仅故障兜底，不是文案真源）。
 *
 * 真源仍是数据库 dictionaries 表；此快照与迁移 0006 的 9 行种子一致，
 * 只在 layout 预取超时/失败时顶上，保证首帧仍是中文而不是 key（HC-002 已确认：
 * 接受字典变更最长延迟到下次构建）。页面依旧展示可重试的告警横幅（ARCH-019）。
 */
const FALLBACK_ENTRIES: DictionaryEntry[] = [
  { type: 'scene-category', key: 'travel', zh: '出国旅行', en: 'Travel Abroad', sortOrder: 1, extra: {} },
  { type: 'scene-category', key: 'food', zh: '日常餐饮', en: 'Food & Dining', sortOrder: 2, extra: {} },
  { type: 'scene-category', key: 'shop', zh: '购物消费', en: 'Shopping', sortOrder: 3, extra: {} },
  { type: 'scene-category', key: 'service', zh: '城市服务', en: 'Everyday Services', sortOrder: 4, extra: {} },
  { type: 'scene-category', key: 'transit', zh: '交通出行', en: 'Getting Around', sortOrder: 5, extra: {} },
  { type: 'scene-category', key: 'social', zh: '社交人际', en: 'Social & Relationships', sortOrder: 6, extra: {} },
  { type: 'scene-difficulty', key: 'beginner', zh: '初级', en: 'Beginner', sortOrder: 1, extra: {} },
  { type: 'scene-difficulty', key: 'intermediate', zh: '中级', en: 'Intermediate', sortOrder: 2, extra: {} },
  { type: 'scene-difficulty', key: 'advanced', zh: '高级', en: 'Advanced', sortOrder: 3, extra: {} },
]

export function staticFallbackSnapshot(): DictionarySnapshot {
  return groupEntries(FALLBACK_ENTRIES)
}

export function groupEntries(entries: DictionaryEntry[]): DictionarySnapshot {
  const snapshot = {} as DictionarySnapshot
  for (const type of DICTIONARY_TYPES) snapshot[type] = {} as DictionaryMap
  for (const entry of entries) {
    if (!snapshot[entry.type]) snapshot[entry.type] = {} as DictionaryMap
    // 同 type 同 key 只可能来自库里的复合主键，后写覆盖前写不会发生；保留防御写法
    snapshot[entry.type][entry.key] = entry
  }
  return snapshot
}
