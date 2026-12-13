'use client'

import type { ReactNode } from 'react'

/**
 * 整屏骨架（L3 组合容器）。
 *
 * 第一性原理：两页对话界面「长得一样」的部分只有骨架——顶部一条、消息区一大块、
 * 输入区一条贴底、可选浮层。差异全部来自插槽里放了什么：
 *   · 自主练习：header 放返回 + 场景名，输入区带轮次与语音通话入口；
 *   · AI 对话：header 由外层阶段头提供；目标清单 portal 进页头右栏，
 *     不占消息区上方的高度（见 CoverageMenu）。
 *
 * 所以这个组件**只排布局**：不持业务状态、不读 store、不发请求、
 * 不知道「第几轮」也不知道「目标有没有覆盖」。它一旦开始判断业务，
 * 差异就会以布尔开关的形式堆进 props，谁也没法再复用它。
 */
export interface ConversationStageProps {
  /** 顶部区域：返回键 + 标题等，由页面决定内容与高度 */
  headerSlot?: ReactNode
  /** 主体：通常是 <ChatSurface> */
  children: ReactNode
  /** 贴底输入区：通常是 <InputDock> */
  inputSlot?: ReactNode
  /** 覆盖层：通话全屏、分析弹层等，渲染在骨架之上但不参与布局 */
  overlaySlot?: ReactNode
  className?: string
}

export default function ConversationStage({
  headerSlot,
  children,
  inputSlot,
  overlaySlot,
  className = '',
}: ConversationStageProps) {
  return (
    <div className={'flex flex-col min-h-0 ' + className}>
      {headerSlot && <div className="shrink-0">{headerSlot}</div>}
      {/*
        主体必须能收缩（min-h-0）：否则内部消息区的 overflow-y-auto 永远不触发，
        长对话会把输入区顶出视口——这是移动端聊天最常见的布局事故。
      */}
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
      {inputSlot && <div className="shrink-0">{inputSlot}</div>}
      {overlaySlot}
    </div>
  )
}
