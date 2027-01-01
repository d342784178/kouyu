/**
 * 把扁平的字典条目按 type 归并成快照（L0 纯函数）。
 *
 * 服务端预取（layout）和客户端重试（useDictionary）都用这一份，
 * 否则两处各写一个 reduce，group 的边界处理（未知 type、重复 key）迟早分叉。
 */
import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/locales'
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
 * 真源仍是数据库 dictionaries 表；只在 layout 预取超时/失败时顶上。
 * 静态兜底只保存 canonical 英文标签：任何语言缺翻译都回退英文，中文兜底不能
 * 被当成其他语言的回退。页面依旧展示可重试的告警横幅（ARCH-019）。
 */
const FALLBACK_LABELS: { type: 'scene-category' | 'scene-difficulty'; key: string; label: string; sortOrder: number }[] = [
  { type: 'scene-category', key: 'travel', label: 'Travel Abroad', sortOrder: 1 },
  { type: 'scene-category', key: 'food', label: 'Food & Dining', sortOrder: 2 },
  { type: 'scene-category', key: 'shop', label: 'Shopping', sortOrder: 3 },
  { type: 'scene-category', key: 'service', label: 'Everyday Services', sortOrder: 4 },
  { type: 'scene-category', key: 'transit', label: 'Getting Around', sortOrder: 5 },
  { type: 'scene-category', key: 'social', label: 'Social & Relationships', sortOrder: 6 },
  { type: 'scene-difficulty', key: 'beginner', label: 'Beginner', sortOrder: 1 },
  { type: 'scene-difficulty', key: 'intermediate', label: 'Intermediate', sortOrder: 2 },
  { type: 'scene-difficulty', key: 'advanced', label: 'Advanced', sortOrder: 3 },
]

export function staticFallbackSnapshot(_locale: AppLocale = DEFAULT_LOCALE): DictionarySnapshot {
  return groupEntries(FALLBACK_LABELS.map((entry) => ({ ...entry, extra: {} })))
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
