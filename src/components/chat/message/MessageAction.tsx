/**
 * 语义层的动作按钮入口（契约路径）。
 *
 * 实现只有一份，放在 src/components/chat/MessageAction.tsx：它是原子件——只认识
 * "一个名字 + 一种色调 + 三种状态"，不认识消息。基础件 ChatBubble 也要用它，
 * 若实现落在本目录，ChatBubble 就得 import ./message/*，目录层面出现
 * "基础件 → 语义层"的反向依赖，环只能靠人记得别踩。
 *
 * 这里保留一行 re-export，是为了让语义层的模块面完整（message/ 下三个组件齐备），
 * 而不是再写一遍实现：两份按钮会出现"一处改了 spinner、另一处还是转圈"这类偏差。
 */
export { default } from '@/components/chat/MessageAction'
export { default as MessageAction } from '@/components/chat/MessageAction'
export type { MessageActionProps, MessageActionTone } from '@/components/chat/MessageAction'
