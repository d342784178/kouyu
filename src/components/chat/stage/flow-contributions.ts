/**
 * 消息流尾部贡献的装配（L3）：把 flow 快照投影成稳定的可渲染列表。
 *
 * 第一性原理：消息面板是通用容器，不认识覆盖/引导业务；业务插件也不能反向
 * 进入消息模型。贡献声明只给三件事——顺序、何时出现、从快照的哪个键派生、
 * 如何渲染——于是「生成中保留上一张、done 原位更新、完成不出卡」全部由快照
 * 派生，不需要第二份卡片状态。
 */
import type { ReactNode } from 'react'

export interface DialogueFlowContribution<TSnapshot> {
  id: string
  order: number
  when?: (snapshot: TSnapshot) => boolean
  contentKey?: (snapshot: TSnapshot) => string
  render: (snapshot: TSnapshot) => ReactNode
}

export interface ResolvedFlowContribution<TSnapshot> {
  id: string
  order: number
  contentKey: string
  contribution: DialogueFlowContribution<TSnapshot>
  snapshot: TSnapshot
  render: () => ReactNode
}

/** 无贡献时的共享空数组：避免每次渲染换引用导致滚动/列表依赖抖动。 */
export const EMPTY_FLOW_CONTRIBUTIONS: readonly ResolvedFlowContribution<never>[] =
  Object.freeze([])

export function resolveFlowContributions<TSnapshot>(
  contributions: readonly DialogueFlowContribution<TSnapshot>[],
  snapshot: TSnapshot,
): readonly ResolvedFlowContribution<TSnapshot>[] {
  if (contributions.length === 0) {
    return EMPTY_FLOW_CONTRIBUTIONS as unknown as readonly ResolvedFlowContribution<TSnapshot>[]
  }
  const resolved: ResolvedFlowContribution<TSnapshot>[] = []
  const ordered = contributions
    .map((contribution, index) => ({ contribution, index }))
    .sort((a, b) => (a.contribution.order - b.contribution.order) || (a.index - b.index))
  for (const { contribution } of ordered) {
    if (contribution.when && !contribution.when(snapshot)) continue
    resolved.push({
      id: contribution.id,
      order: contribution.order,
      contentKey: contribution.contentKey
        ? contribution.contentKey(snapshot)
        : contribution.id,
      contribution,
      snapshot,
      render: () => contribution.render(snapshot),
    })
  }
  return resolved.length === 0
    ? EMPTY_FLOW_CONTRIBUTIONS as unknown as readonly ResolvedFlowContribution<TSnapshot>[]
    : resolved
}
