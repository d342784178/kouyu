/**
 * 练习完成度：通过率的唯一口径（L0，纯函数）
 *
 * 第一性原理：同一个事实只允许一个算法。此前「通过率」有三份实现，
 * 而且分母不同：
 *   - 练习页：passed / answered（分母=已答，只为本次作答计）
 *   - 复盘页：passed / total（分母=总题）
 *   - 大纲页：passed >= total 才算完成
 * 三者必然漂移，且已经漂了：点「补练没通过的题」之后 results 只剩补练的题，
 * answered 从 4 变 2，同一份数据在练习页显示 2/2（100%）、在复盘页显示 2/4（50%）。
 * 学习者在一屏之内看到两个不同的自己。
 *
 * 收敛后的口径（唯一）：
 *   - 分母永远是 total（本子场景的题目总数）。"本次表现"不是完成度，
 *     要展示它就换个名字（本次通过率），不要占用「通过率」这个词。
 *   - 跳过算「练过」但不算「通过」：学习者确实走到过这题，只是没做对。
 *   - state 只由 total / passed / attempted 决定，页面不许自己再判一遍。
 */

/** 进入 AI 对话的最低通过率，与 V4 的 rules.minCompletionRateForDialogue 一致 */
export const MIN_PASS_RATE = 0.7

export interface PracticeScoreInput {
  /** 本子场景题目总数 */
  total: number
  /** 至少作答过一次的题数（含跳过） */
  attempted: number
  /** 最终答对的题数 */
  passed: number
}

export interface PracticeScore {
  total: number
  attempted: number
  passed: number
  /** 0–1；total 为 0 时是 0 而不是 NaN */
  passRate: number
  /** 0–100 的整数，给界面直接用 */
  passPercent: number
  /** 是否达到进入 AI 对话的门槛 */
  gateOpen: boolean
  /** done=全部答对；active=练过但没全对；todo=一道都没练 */
  state: 'done' | 'active' | 'todo'
  /** 还剩几题没答对（补练按钮的文案要用） */
  remaining: number
}

export function derivePracticeScore({ total, attempted, passed }: PracticeScoreInput): PracticeScore {
  const safeTotal = Math.max(0, total)
  const safeAttempted = Math.min(safeTotal, Math.max(0, attempted))
  const safePassed = Math.min(safeAttempted, Math.max(0, passed))
  const passRate = safeTotal === 0 ? 0 : safePassed / safeTotal
  return {
    total: safeTotal,
    attempted: safeAttempted,
    passed: safePassed,
    passRate,
    passPercent: Math.round(passRate * 100),
    // total 为 0 时不开闸：没有题就没有"练过"，不能因为分母是 0 就放行
    gateOpen: safeTotal > 0 && passRate >= MIN_PASS_RATE,
    state: safeTotal === 0 ? 'todo' : safePassed >= safeTotal ? 'done' : safeAttempted > 0 ? 'active' : 'todo',
    remaining: safeTotal - safePassed,
  }
}

/**
 * 答完一题后应该停在哪个下标。完成态由下标派生，不另设状态。
 *
 * 第一性原理：「当前在第几题」和「练完了没有」描述的是同一件事——下标走完
 * 队列就是练完了。把它们拆成两个 state 就必然能对不上：浏览器实测中快速连点
 * 「下一题」，多次 setIndex((i) => i + 1) 都命中渲染时的旧分支，下标越过队列
 * 长度而完成标志仍是 false，页面两个分支都不渲染，整屏空白。
 *
 * 夹紧到 queueLength 是关键：越界只可能停在上限，永远不会超过，
 * 于是「下标 === 队列长度」成为完成的唯一判据。
 */
export function nextQuestionIndex(index: number, queueLength: number): number {
  const safeLength = Math.max(0, queueLength)
  const safeIndex = Math.max(0, index)
  return Math.min(safeIndex + 1, safeLength)
}
