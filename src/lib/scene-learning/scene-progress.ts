/**
 * 大纲页的进度派生（设计 7.5）。
 *
 * 「完成了几个环节 / 下一步练哪个」都是 practice_attempts 的投影，
 * 不新增 completed 字段：一旦存一份，练习重做后它就与真实进度不一致。
 *
 * 状态判定不在本文件重新实现：deriveSubSceneState 只是 derivePracticeScore 的
 * 一个投影，保证大纲页、练习页、复盘页说的是同一个自己。
 */
import { derivePracticeScore, type PracticeScoreInput } from './practice-score'

export type SubScenePracticeSnapshot = PracticeScoreInput

export interface SubSceneProgressInput {
  id: string
  order: number
  name: string
  practice: SubScenePracticeSnapshot | null
  lastAttemptAt: string | null
}

export type SubSceneState = 'done' | 'active' | 'todo'

/** 全题通过才算完成；练过但没全对算进行中；没题目或没练过都算未开始 */
export function deriveSubSceneState(practice: SubScenePracticeSnapshot | null): SubSceneState {
  if (!practice) return 'todo'
  return derivePracticeScore(practice).state
}

/**
 * 「继续上次」的目标环节：最近练过但没练完的优先，其次第一个没练完的。
 * 全部完成时返回 null，由调用方改为引导综合演练。
 */
export function pickContinueTarget<T extends SubSceneProgressInput>(subScenes: T[]): T | null {
  const unfinished = subScenes.filter((s) => s.practice && derivePracticeScore(s.practice).state !== 'done')
  if (unfinished.length === 0) return null
  const touched = unfinished
    .filter((s) => s.lastAttemptAt)
    .sort((a, b) => new Date(b.lastAttemptAt as string).getTime() - new Date(a.lastAttemptAt as string).getTime())
  return touched[0] ?? unfinished[0]
}
