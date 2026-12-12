/**
 * L3 组合容器：只排布局，插槽决定业务差异。
 *
 * 三层职责一句话说明（越界一次就会退回"两份同构代码"）：
 *   · L2 语义组件（src/components/chat/message）——一条消息长什么样、能做哪些动作；
 *   · L3 组合容器（本目录）——消息区 / 输入区 / 整屏骨架怎么摆，插槽里放什么；
 *   · L4 编排（页面）——轮次上限、目标覆盖、完成判定、请求时机。
 *
 * 判据：容器里出现"第几轮""上限""是否达成目标"这类词，就说明业务漏进来了；
 * 页面里出现"滚动到底""打字指示要不要让步"这类词，就说明布局语义漏上去了。
 */
export { default as ChatSurface } from './ChatSurface'
export { default as MessageList } from './MessageList'
export type { MessageListProps } from './MessageList'
export type { ChatSurfaceProps } from './ChatSurface'
export { default as InputDock } from './InputDock'
export type { InputDockProps } from './InputDock'
export { default as ConversationStage } from './ConversationStage'
export type { ConversationStageProps } from './ConversationStage'
