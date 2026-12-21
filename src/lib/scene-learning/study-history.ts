/**
 * 学习流程的浏览器历史协议（纯函数，无 DOM 依赖）。
 *
 * 第一性原理：四阶段跳转是「一级导航」，必须有一条可回退的浏览器历史条目；
 * 阶段内部的句 / 题 / 轮推进是「二级导航」，不进历史，退出时由 `useBackGuard`
 * 拦截并提醒。历史条目本身不改变 URL，因此用两段带命名空间的 state 通信：
 *
 * - `__studyView`：练习页内 practice / dialogue / review 三个视图，浏览器返回时
 *   由 `train/page.tsx` 读回，避免把页内视图切换做成不可回退的状态变化；
 * - `__studyBackGuard`：后退守卫的「同 URL 哨兵」标记。浏览器后退先落到哨兵下
 *   的页面条目，守卫才有机会在真正离开前拦截。
 *
 * 这里的键会随 `history.state` 一起被 Next.js 的内部字段（`__NA` / 路由树）
 * 合并，读取时必须容忍任意额外字段与旧版本残留。
 */

export const STUDY_VIEW_KEY = '__studyView'
export const BACK_GUARD_KEY = '__studyBackGuard'

export type StudyTrainView = 'practice' | 'dialogue' | 'review'

export interface BackGuardMark {
  /** 哨兵所属页面的 pathname + search，用来区分「同页回退」与「真的离页」。 */
  at: string
}

export const STUDY_VIEWS: readonly StudyTrainView[] = ['practice', 'dialogue', 'review']

function asRecord(state: unknown): Record<string, unknown> | null {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null
  return state as Record<string, unknown>
}

export function readStudyView(state: unknown): StudyTrainView | null {
  const record = asRecord(state)
  const value = record?.[STUDY_VIEW_KEY]
  return typeof value === 'string' && (STUDY_VIEWS as readonly string[]).includes(value)
    ? (value as StudyTrainView)
    : null
}

export function withStudyView(
  state: unknown,
  view: StudyTrainView,
): Record<string, unknown> {
  return { ...(asRecord(state) ?? {}), [STUDY_VIEW_KEY]: view }
}

export function readBackGuardMark(state: unknown): BackGuardMark | null {
  const record = asRecord(state)
  const mark = asRecord(record?.[BACK_GUARD_KEY])
  const at = mark?.at
  return typeof at === 'string' ? { at } : null
}

export function hasBackGuard(state: unknown, at: string): boolean {
  return readBackGuardMark(state)?.at === at
}

export function withBackGuard(state: unknown, at: string): Record<string, unknown> {
  return { ...(asRecord(state) ?? {}), [BACK_GUARD_KEY]: { at } satisfies BackGuardMark }
}

export function withoutBackGuard(state: unknown): Record<string, unknown> {
  const record = { ...(asRecord(state) ?? {}) }
  delete record[BACK_GUARD_KEY]
  return record
}
