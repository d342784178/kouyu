/**
 * L2 语义组件：一条消息长什么样、能做哪些动作。
 *
 * 为什么要有这一层：在抽取之前，两个对话页各写了一遍"气泡 + 动作条"，
 * 于是同一条 AI 回复在一处能翻译、在另一处不能；同一条用户发言在一处能听录音、
 * 在另一处只剩一个灰按钮。这些不是配色差异，而是"这条消息具备什么能力"被复制了两份、
 * 各自演化。语义层把这份契约收敛到一处，页面只负责给数据与回调。
 *
 * 三条硬边界（越界一次就会退回"两份同构代码"）：
 *   1. 不持业务状态：译文、播放中、分析结论都由上层算好再传进来；
 *   2. 不发网络请求、不 new Audio：请求时机与播放实现属于 L1/L4，
 *      组件自己发请求时"连点两次扣两次费"这类问题会在每个调用点各修一次；
 *   3. 不出现布尔式业务开关（isPractice / isAIDialogue）：差异只经 actions 插槽与回调表达。
 *      布尔开关今天表达"要不要显示轮次"，明天会长成"两张页面的并集"。
 *
 * 依赖方向：本目录只依赖 src/lib/chat（数据类型）与 src/components/chat 的公共件，
 * 绝不反向依赖 src/app/**；也绝不被 src/components/chat 的基础件反向依赖。
 *   · MessageAction 是原子件（三态 + 色调，不认识消息），放在 src/components/chat/MessageAction.tsx，
 *     基础件 ChatBubble 与语义组件都从那里取——它若下沉到本目录，ChatBubble 就会 import
 *     ./message/*，目录层面形成"基础件 → 语义层"的反向依赖，环只能靠人记着别踩。
 *   · 这里保留一行 re-export 只是为了语义层的导出面完整，实现只有一份。
 */
export { default as AiMessage } from './AiMessage'
export type { AiMessageProps } from './AiMessage'
/** 重听三态的真源在 L0；语义层 barrel 只做转出。 */
export type { ReplayState } from '@/lib/chat/types'
export { default as UserMessage } from './UserMessage'
export type { UserMessageProps, AnalysisState } from './UserMessage'
export { default as MessageAction } from '@/components/chat/MessageAction'
export type { MessageActionProps, MessageActionTone } from '@/components/chat/MessageAction'
