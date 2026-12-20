'use client'

/**
 * 引导卡的读屏播报（L2）：节点常驻，只有 next 状态且文本变化才播报。
 * 与卡片解耦，避免卡片出现/消失与 aria-live 容器创建发生在同一次提交而丢播报。
 */
import type { GoalGuidance } from '@/lib/chat/flow/plugins/goal-guidance'

export function buildGoalGuidanceAnnouncement(guidance: GoalGuidance): string {
  if (guidance.kind !== 'next') return ''
  return `下一个目标：${guidance.nextFocus.hint}。已完成 ${guidance.coveredCount} / ${guidance.total}`
}

export default function GoalGuidanceLiveRegion({ message }: { message: string }) {
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </p>
  )
}
