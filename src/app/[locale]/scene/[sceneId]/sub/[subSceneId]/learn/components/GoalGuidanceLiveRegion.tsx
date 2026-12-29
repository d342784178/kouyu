'use client'

/**
 * 引导卡的读屏播报（L2）：节点常驻，只有 next 状态且文本变化才播报。
 * 与卡片解耦，避免卡片出现/消失与 aria-live 容器创建发生在同一次提交而丢播报。
 */
import type { GoalGuidance } from '@/lib/chat/flow/plugins/goal-guidance'

export interface GoalGuidanceAnnouncement {
  /** 相对 `learn.guidance` namespace 的文案 key 与 ICU 参数；由组件按当前 locale 渲染。 */
  key: 'announcement'
  values: { hint: string; covered: number; total: number }
}

export function buildGoalGuidanceAnnouncement(guidance: GoalGuidance): GoalGuidanceAnnouncement | null {
  if (guidance.kind !== 'next') return null
  return {
    key: 'announcement',
    values: { hint: guidance.nextFocus.hint, covered: guidance.coveredCount, total: guidance.total },
  }
}

export default function GoalGuidanceLiveRegion({ message }: { message: string }) {
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </p>
  )
}
