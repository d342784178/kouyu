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
