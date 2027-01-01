import type { VocabBookItem } from '@/lib/vocab/types'

/**
 * 复习册的本地筛选（L0，纯函数）。
 *
 * 为什么在本地筛而不是每敲一个字打一次接口：
 * 个人复习册的量级是几百条，一次拉全量后本地筛选既没有网络往返延迟，
 * 也不会出现「搜索框里的词和列表里的词不是同一批」这种时序错觉。
 * 更重要的是：收藏集合（下划线）与列表如果来自两次不同请求，
 * 就会出现「列表里删了，句子里的下划线还在」——两个真源。
 */

export type BookFilter = 'all' | 'ielts' | 'recent'

/** 「最近加入」的判定窗口：7 天 */
export const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface FilterOptions {
  filter?: BookFilter
  q?: string
  /** 计算「最近」的基准时间，单测可注入；默认 Date.now() */
  now?: number
}

export function filterBookItems(items: VocabBookItem[], options: FilterOptions = {}): VocabBookItem[] {
  const filter = options.filter ?? 'all'
  const q = (options.q ?? '').trim().toLowerCase()
  const now = options.now ?? Date.now()

  return items.filter((item) => {
    if (filter === 'ielts' && !item.isIelts) return false
    if (filter === 'recent') {
      const t = Date.parse(item.createdAt)
      // 解析失败时不因为「算不出时间」就把条目藏起来：藏起来等于数据丢了
      if (!Number.isNaN(t) && now - t > RECENT_WINDOW_MS) return false
    }
    if (q) {
      const haystack = `${item.word.toLowerCase()}\n${(item.meaning ?? '').toLowerCase()}`
      if (!haystack.includes(q)) return false
    }
    return true
  })
}
