'use client'

/**
 * 页面侧引导贡献（L4 装配）：模块级常量数组，保证 MessageList/ChatSurface
 * 的贡献 prop 引用稳定；是否出卡、出哪张、内容 key 全部由 flow 快照派生。
 */
import type { DialogueFlowContribution } from '@/components/chat/stage/flow-contributions'
import {
  selectGoalGuidance,
  type GoalFlowSnapshot,
} from '@/lib/chat/flow/plugins/goal-guidance'
import GoalGuidanceCard from './GoalGuidanceCard'

export const goalGuidanceContribution: DialogueFlowContribution<GoalFlowSnapshot> = {
  id: 'goal-guidance',
  order: 100,
  when: (snapshot) =>
    selectGoalGuidance(snapshot).kind === 'next' &&
    snapshot.health['goal-guidance']?.status === 'ok',
  contentKey: (snapshot) => {
    const guidance = selectGoalGuidance(snapshot)
    return guidance.kind === 'next' ? guidance.nextFocus.id : guidance.kind
  },
  render: (snapshot) => {
    const guidance = selectGoalGuidance(snapshot)
    if (guidance.kind !== 'next') return null
    return (
      <GoalGuidanceCard
        nextFocus={guidance.nextFocus}
        coveredCount={guidance.coveredCount}
        total={guidance.total}
      />
    )
  },
}

export const goalGuidanceContributions: readonly DialogueFlowContribution<GoalFlowSnapshot>[] = [
  goalGuidanceContribution,
]
