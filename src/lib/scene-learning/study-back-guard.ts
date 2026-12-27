/**
 * 学习流程的后退守卫 state 协议（纯函数，无 DOM 依赖）。
 *
 * 第一性原理：示范对话 / 逐句精学 / 练习题 / AI 对话（含复盘）各有独立 URL，
 * 一级导航由浏览器自己写历史，不需要业务代码手动压栈；只有「同一页面内的
 * 二级导航（句 / 题 / 轮 / 复盘）已经离开第一页」时才需要拦住浏览器后退。
 *
 * - `__studyBackGuard: { at }`：同 URL 哨兵的标记，`at` = pathname + search。
 *   浏览器后退先落到哨兵下方的页面条目，守卫的 popstate 才有机会在真正离开
 *   前弹确认并原地恢复；确认后再退一条就是上一阶段。
 *
 * 该键会与 Next.js 的内部字段（`__NA` / `__PRIVATE_NEXTJS_INTERNALS_TREE`）
 * 并存于同一条 history.state，所以读写一律以当前 state 浅拷贝为底，不能整体
 * 覆盖，也要容忍任意额外字段与旧版本残留。
 */

export const BACK_GUARD_KEY = '__studyBackGuard'

export interface BackGuardMark {
  /** 哨兵所属页面的 pathname + search，用来区分「同页回退」与「真的离页」。 */
  at: string
  /**
   * 哨兵下方的历史条目数（含本页条目，压哨兵后 `history.length - 1`）。
   * 为 1 说明本页条目是标签页的第一条历史，后面没有可退的页面，
   * 确认离开时改走兜底路由。
   */
  base?: number
}

function asRecord(state: unknown): Record<string, unknown> | null {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null
  return state as Record<string, unknown>
}

export function readBackGuardMark(state: unknown): BackGuardMark | null {
  const record = asRecord(state)
  const mark = asRecord(record?.[BACK_GUARD_KEY])
  const at = mark?.at
  if (typeof at !== 'string') return null
  const base = mark?.base
  return typeof base === 'number' && Number.isFinite(base) && base >= 1 ? { at, base } : { at }
}

export function hasBackGuard(state: unknown, at: string): boolean {
  return readBackGuardMark(state)?.at === at
}

export function withBackGuard(state: unknown, at: string, base?: number): Record<string, unknown> {
  const mark: BackGuardMark =
    typeof base === 'number' && Number.isFinite(base) && base >= 1 ? { at, base } : { at }
  return { ...(asRecord(state) ?? {}), [BACK_GUARD_KEY]: mark }
}
