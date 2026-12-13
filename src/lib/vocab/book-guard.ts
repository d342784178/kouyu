/**
 * 写操作代数守卫（L0，纯函数）。
 *
 * 为什么需要它：用户快速「收藏 → 取消」时，add 的响应可能晚于 remove 到达，
 * 把已删除的词重新写回收藏集合，句子下划线凭空复活——没有异常、没有日志，
 * 只有「这个功能有点怪」。
 *
 * 做法：每次对该 key 发起写操作前先 bump 一个代数，响应回来时若代数已变，
 * 说明期间又有别的写操作发生，这次结果直接丢弃。
 *
 * 注意：收藏集合（keys）、在途（pending）、代数（gen）是三件不同的事，
 * 不得用同一个 Set 表达——三者语义不同，合并后无法区分「已收藏但正在改」。
 */
export interface GenerationGuard {
  /** 为 key 分配下一个代数（写操作发起时调用） */
  bump(key: string): number
  /** 该代数是否仍是当前代数（响应回来时调用） */
  isCurrent(key: string, gen: number): boolean
  /** 清空（切换设备/重置时用） */
  reset(): void
}

export function createGenerationGuard(): GenerationGuard {
  const gens = new Map<string, number>()
  return {
    bump(key) {
      const next = (gens.get(key) ?? 0) + 1
      gens.set(key, next)
      return next
    },
    isCurrent(key, gen) {
      return (gens.get(key) ?? 0) === gen
    },
    reset() {
      gens.clear()
    },
  }
}
