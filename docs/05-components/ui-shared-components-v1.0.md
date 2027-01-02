# 语习集 - 公共组件与共享能力清单

> 版本: v1.153
> 最后更新: 2027-01-02
> 优先级: P1
> 阅读时间: 30分钟

---

## 文档简介

本文档把仓库里**已经存在**的共享层逐个写清楚：每个条目的路径、一句话职责、真实签名、什么时候该复用它、以及什么时候不该用（反例）。目标是让新增的对话类 UI 与语音能力**直接复用**现有件，而不是在页面里再写一份。

本文档只描述现状，不描述愿景。状态分三档：**已接入**（页面已在用）、**已落地待接入**（文件存在、已过类型检查与单测，但页面还没 import）、**待落地**（文件尚不存在）。

**当前分布（v1.6）**：L0/L1/L2/L3 **全部为「已接入」，「已落地待接入」与「待落地」两档均为空**。`components/ui/BackButton` 已于 v1.6 落地并被 5 个页面接入（`SceneOverviewClient.tsx`、`open-practice/chat/page.tsx`、`open-practice/role-selection/page.tsx`、`TopicDetailClient.tsx`、`phrase-library/ClientComponent.tsx` 均为 `import BackButton from '@/components/ui/BackButton'`），页面内的局部函数已删除。逐项状态见「已知重复与迁移中目标」——看到名字先确认属于哪一档，不要照着名字 import。

---

## 目录

- [分层模型速查](#分层模型速查)
- [L2 语义组件](#l2-语义组件)
- [L3 组合容器与 chat 能力层（已落地）](#l3-组合容器与-chat-能力层已落地)
- [L1 能力 Hook](#l1-能力-hook)
- [L0 纯能力层（scene-learning）](#l0-纯能力层scene-learning)
- [单词查词与复习册（v1.43 新增，已接入）](#单词查词与复习册v143-新增已接入)
- [SSR 首屏注入与请求代际守卫（v1.127 新增，已接入）](#ssr-首屏注入与请求代际守卫v1127-新增已接入)
- [枚举字典层（v1.60 新增，已接入）](#枚举字典层v160-新增已接入)
- [全局基础组件](#全局基础组件)
- [分层边界](#分层边界)
- [已知重复与迁移中目标](#已知重复与迁移中目标)
- [新增代码复用检查清单](#新增代码复用检查清单)
- [相关文档](#相关文档)
- [变更日志](#变更日志)

---

## 分层模型速查

| 层 | 定义 | 判定标准 | 现有代表 |
|----|------|----------|----------|
| L0 纯能力 | 无 React、无页面语义，可在单测里直接跑 | 不 import react，不读 window（或仅做能力探测） | `speech-player`、`speech-queue`、`streaming-narration`、`sse-client`、`conversation-store`、`utterance-context`；新增：`lib/chat/types`、`lib/chat/transports`、`lib/chat/message`；单词：`lib/vocab/tokenize`、`types`、`speech`、`senses`、`book-filter`、`book-guard`；枚举字典：`lib/dictionary/types`、`translate`、`snapshot`、`presentation`、`filter`（L0 数据层 `lib/db/dictionary`）；登录：`lib/auth/{server,client,email,errors,api-guard,next-path,require-login,client-guard}` |
| L1 能力 Hook | 把 L0 接进 React 生命周期，机制与页面无关 | 只接收参数、返回状态与动作，不含业务判定 | `useSpeechRecognition`、`useVoiceCall`、`useVoicePractice`、`useConversationStore`；新增：`useChatStreamTurn`、`useTurnAnalysis`、`useMessageReplay`、`useTranslation`、`useAutoScroll`、`useVoiceTurn`；单词：`useWordLookup`、`useVocabBook`、`useVocabHost`、`useUndoNotice`；枚举字典：`useDictionary`；登录：`useAuthLogin`（发码/验码/Google/倒计时/错误 key，文案由页面翻译）；横滑：`useWheelHorizontalScroll`（PC 滚轮转横向，边界放行） |
| L2 语义组件 | 「一条消息 / 一个输入栏 / 一屏通话」这种有语义的 UI 单元 | 只接收「已经算好的数据」与回调，不发起请求、不持有业务状态 | `AiMessage`、`UserMessage`、`MessageAction`、`ChatBubble` 家族、`AudioInputBar`、`CallOverlay`；枚举字典上下文：`components/dict/dictionary-context`（`useDict()`） |
| L3 组合容器 | 布局骨架 + 插槽，把 L2 拼成一屏 | 只做布局与插槽编排，不决定轮次/覆盖等业务规则 | `ChatSurface`、`InputDock`、`ConversationStage`（两页均已接入） |
| L4 装配件 | app 层跨路由共用的挂载：实例 key、挂载顺序、插槽透传 | 无状态、无请求、无业务判定 | `app/_shared/chat/MessagePanels.tsx`（两个消息抽屉的唯一挂载点）、`app/_shared/vocab/VocabHost.tsx`（词卡的唯一挂载点 + context Provider）、`app/_shared/dict/DictionaryProvider.tsx`（枚举字典唯一挂载点 + 失败告警横幅） |
| L4 页面编排 | 轮次上限、目标覆盖、完成报告等业务策略 | 有分支、有业务状态机 | `practice/chat/page.tsx` + 视图 `ActiveChatView.tsx`、`AIDialogueStage.tsx` |

判断一段逻辑该放哪一层，只问一个问题：**换个页面它还一样吗？** 一样就往下降一层，不一样就留在 L4。

---

## L2 语义组件

### 1. `src/components/chat/ChatBubble.tsx`

**职责**：对话气泡的唯一外观真源。圆角、阴影、左右对齐、说话人标签、动作条位置只在这里定义一次；两个练习（自主练习 / AI 对话）都组合它，不允许各写一份 class 字符串。

**导出与契约**

```ts
export type ChatTone = 'default' | 'hint' | 'goal' | 'interim'

export interface ChatBubbleProps {
  role: 'assistant' | 'user'
  text: string
  /** 语义色调：普通 / 提示 / 目标 / 识别中占位 */
  tone?: ChatTone
  /** 气泡下方的动作按钮，与气泡同侧对齐 */
  actions?: ReactNode
  /** 气泡内额外内容（如译文），渲染在正文下方 */
  children?: ReactNode
  /** 正文流末尾的 inline 内容（流式光标）；必须和 text 同一个行盒 */
  trailing?: ReactNode
  /** 覆盖说话人名字（默认 AI 助手 / 我） */
  label?: string
  /**
   * 正文渲染插槽（v1.43）。存在理由只有一个：让「正文可点词」不必改动气泡的其余部分。
   * 不传时行为与改造前完全一致；传了也只替换正文那一段文本节点，
   * 外壳、色调、动作条、trailing 的位置都不动。
   */
  renderText?: (text: string) => ReactNode
}

export function BubbleShell(props: {
  side: 'left' | 'right'
  tone?: ChatTone
  /** tone 用语义色调，user 用品牌渐变（学习者自己的话） */
  surface?: 'tone' | 'user'
  label?: string
  actions?: ReactNode
  /** 是否做淡入上浮入场；转录消息传 false（见下「进入动画」） */
  animateIn?: boolean
  children: ReactNode
}): JSX.Element

export function ChatBubble({ role, text, tone = 'default', actions, children, trailing, label, renderText }: ChatBubbleProps): JSX.Element

export function TypingBubble({ label }: { label?: string }): JSX.Element

export function InterimBubble(props: {
  text: string
  label?: string
  /** 已定稿字符数（UTF-16）；不传则退回本地启发式 */
  confirmedChars?: number
}): JSX.Element
```

**草稿气泡（`InterimBubble`）的呈现契约——v1.10 起**

签名没变（仍是 `{ text, label? }`），但内部不再是「直接把 `text` 画出来」，而是三层：

1. **节奏**：`useDraftReveal(text, { confirmedChars })`（L1，见第 14 条之后的 `useDraftReveal.ts`）把离散的局部结果铺成连续出字。推进量按「剩余码点 × 一帧时长 / 一阶时间常数 τ」计算（τ 默认 350ms），每帧不足一个字的零头由 `carry` 带到下一帧——所以小增量事件也不会「32ms 吐完再冻住」；`settled` 段（已定稿前缀）直接落屏，不表演成打字。修正型差异仍原子落屏；`dt<=0` 不推进；单帧上限 6 码点；全程按码点，代理对不切半。
2. **分层**：`splitDraftTail(text, confirmedChars?)` 把当前文本拆成「稳定前缀 + 未定稿尾词」，尾词用 `text-gray-500` 略浅显示——ASR 的修正几乎只发生在尾部，这样回改不刺眼；

**定稿长度的真源（v1.12 起）**：`confirmedChars` 来自 `useSpeechRecognition` 的 `interimConfirmedChars`（流式取 `composeDraft(已 final 句子, 当前半句)` 的前缀长度，原生引擎恒 0）。有值时**精确切在边界**，不加 18 字上限、不对齐词边界；**`0` 是有效值**（一个字符都没定稿 → 整段都是尾词），只有 `undefined` 才回退到标点/尾长启发式（`CallOverlay` 这类没有信号的地方）。边界落在代理对中间时整个 emoji 归尾词，不画半个字符。
3. **收尾**：以句末标点（`.!?。！？…`）结尾时判定这一句已定稿，整段转正常色；真正的「这一轮说完」由 hook 侧的静音计时决定，不由这里判断。

**进入动画**：`BubbleShell` 新增 `animateIn`（默认 `true`），`ChatBubble` 固定传 `false`。原因：消息一旦定稿就已经存在，从透明渐显会制造约 200ms 的「草稿没了、正式消息还没出来」空窗——语音定稿交接时最明显。只有 `TypingBubble` 这类「即将出现」的占位保留入场动画。

> **v1.6 起本文件不再导出任何动作按钮**：`ChatActionButton` / `ChatActionTone` 兼容别名已删除（当时调用点为 0）。动作按钮只有 `MessageAction` 一个名字，见第 2 条。

**语义色调的实际含义**

| tone | 视觉 | 用途 |
|------|------|------|
| `default` | `--card` 纸面 + `--hairline` 细边 + `shadow-paper` 三层暖灰影，左下收角 7px（`bubble-partner`） | 普通对话 |
| `hint` | `--peach-tint` 底 + `--peach-soft` 边，气泡内前缀「提示」 | 系统给出的提示句 |
| `goal` | `--card` 纸面 + 左侧 2px `--ember` 书脊，**不做绿底** | 目标句 / 待达成表达 |
| `interim` | `--chip` 灰底虚线 | 语音识别未定稿占位 |
| （学习者） | `.bubble-me`：`linear-gradient(180deg, --peach-soft, --peach-tint)` + `shadow-paper` + 右下收角 7px | 学习者自己说的话 |

> **不要给「我」的气泡用墨色实底（v1.91 纠正）**：墨色是「主行动」的颜色，一屏只能出现一次。
> 气泡一旦也变墨，Reader 屏上「下一步」胶囊就不再是唯一的重点。原型 `.bubble.me` 用的是奶油渐变，
> 这也顺带把「我 / 对方」的区分交给了底色，而不是靠反转配色。

**何时复用它**
- 任何「谁说了什么」的对话气泡，包括全屏通话字幕（`CallOverlay` 已这么做）。
- 需要动作按钮时用 `MessageAction` 挂在 `actions`，不要自写圆形按钮：它已带 `ariaLabel` 强制位、`disabled:opacity-50`、loading 转圈。

**反例**
- 不要用 `ChatBubble` 承载**流式打字机容器**：占位消息文本为空时，页面必须先 `return null`，否则空气泡与 `TypingBubble` 同时出现（屏幕上两个「AI 助手」）。这条判定已收进 `ChatSurface.tsx:92`（空占位不渲染）与 `ChatSurface.tsx:106`（打字指示只在「占位存在且仍为空」时出现），页面不需要再判一次。
- 不要把 `BubbleShell` 当通用卡片用（它固定了 `max-w-[84%]`、说话人标签与气泡内边距）。
- 不要只写图标、不传 `ariaLabel`：`ariaLabel` 是必填字段，读屏与自动化都靠它。

---

### 2. `src/components/chat/message/MessageAction.tsx`（实现体在 `src/components/chat/MessageAction.tsx`）

**职责**：动作条上的单个按钮（L2 最小单元）。外壳、尺寸、三态、无障碍名只定义一次。

**两个路径的分工（改 import 前先看这张表）**

| 路径 | 角色 | 现状 |
|------|------|------|
| `src/components/chat/MessageAction.tsx` | **实现体**：组件与 `MessageActionProps` / `MessageActionTone` 的真实定义 | `AiMessage.tsx:7`、`UserMessage.tsx:7`、`message/index.ts:27` 都直接引这里 |
| `src/components/chat/message/MessageAction.tsx` | **过渡垫片**：只有 `:12`–`:14` 三行 re-export | 当前零调用点 |

垫片存在的唯一理由是让语义层（`message/`）的模块面看起来齐备；实现之所以落在 `chat/MessageAction.tsx`，是因为基础件 `ChatBubble` 也要用它，实现若放进 `message/` 就会形成「基础件 → 语义层」的反向依赖。**新代码引实现体路径**，不要新增对垫片的引用。

```ts
export type MessageActionTone = 'neutral' | 'primary' | 'pass' | 'warn' | 'audio' | 'paper'

export interface MessageActionProps {
  /** 无障碍名：图标按钮的唯一可读文本（必填，title 读屏不读）。 */
  ariaLabel: string
  onClick?: () => void
  tone?: MessageActionTone
  disabled?: boolean
  loading?: boolean
  /** 尺寸：`md` 为 28px（默认）；`sm` 为 26px，用于气泡动作条（原型 `.bubble-actions .circle`）。 */
  size?: 'md' | 'sm'
  /** 该动作已处于生效状态（正在播放 / 译文已展开）。 */
  active?: boolean
  /** 可见文字；不传则渲染成只有图标的圆形按钮。 */
  label?: string
  title?: string
  className?: string
  children?: ReactNode
  /**
   * 测试锚点：透传给 button 的 `data-testid`。
   * 只服务 E2E 选择器（`aria-label` 会随状态变化，testid 不会），不是业务状态。
   */
  testId?: string
}

export default function MessageAction(props: MessageActionProps): JSX.Element
export { MessageAction }
```

**三态契约（互不替代，改之前先分清）**

| 状态 | 含义 | 实现 |
|------|------|------|
| `loading` | 「正在做」：请求/合成就绪中，必须挡住重复点击（否则重复计费） | 转圈，且 `disabled={disabled \|\| loading}` |
| `disabled` | 「当前不可用」：视觉降透明度，但仍留在无障碍树里 | `disabled:opacity-50` |
| `active` | 「已经是这个状态」：正在播放 / 译文已展开 | 只写 `aria-pressed`，**不加视觉**（原型里没有这个态，不要自己发明光环） |

**形状随内容变**：传 `label` → 胶囊（`h-7 px-2.5 rounded-full text-xs`）；不传 → 圆形（`md` `w-7 h-7` / `sm` `w-[26px] h-[26px]`），保证两页动作条纵向居中、间距一致。

**色调 `paper` / `audio` 是「纸面圆钮」**：卡色底 + 发丝边 + 次级墨色图标 + 无投影，对齐原型 `.bubble-actions .circle`。气泡下方的动作条一律用这一档；彩色底（`primary` / `pass` / `warn`）只用于「已展开译文 / 已分析 / 失败」这类状态提示。**投影由色调自己声明**（`shadow-sm` 写在基础类里会和 `shadow-none` 争生成顺序）。

**曾经有两个名字**：`ChatBubble.tsx` 里的 `ChatActionButton` 兼容别名已于 v1.6 删除（调用点为 0）。现在动作按钮只有 `MessageAction` 一个名字、一份实现；`message/MessageAction.tsx` 只是 re-export 垫片。名字收敛之前，同一个契约曾在本文件与语义层各写一份，改一次要记得改两处。

**何时复用它**：气泡动作条、需要「图标 + 可选文字 + 三态」的按钮。

**反例**
- 不要把 `loading` 与 `active` 合并成一个布尔：一个是「正在做」，一个是「已经是」，合并后按钮会在播放中变成不可点。
- 不要自写 `w-7 h-7 rounded-full` 的按钮：尺寸与色调档位就在这里，重复实现必然漂移。

---

### 3. `src/components/chat/message/AiMessage.tsx`

**职责**：一条 AI 回复（L2 语义组件）。外观与可用动作在两条链路上是同一件事——谁说的、说了什么、能不能重听、能不能翻译。只接三类输入：已算好的消息（`UiMessage`）、已算好的状态（`replayState / translating / isStreaming`）、动作回调。

```ts
// ReplayState 的真源在 src/lib/chat/types.ts:25；AiMessage 只 import，不重新定义。
// 语义层 barrel（message/index.ts）转出该类型，调用方从 '@/components/chat/message' 或
// '@/lib/chat/types' 取都可，但不要在本组件再写一份。

export interface AiMessageProps {
  message: UiMessage
  /** 这条回复仍在流式输出：只影响光标与"空占位不渲染"。 */
  isStreaming?: boolean
  onReplay?: (message: UiMessage) => void
  replayState?: ReplayState
  onTranslate?: (message: UiMessage) => void
  /** 已拿到的译文；undefined 表示未翻译（而不是"翻译成空"）。 */
  translation?: string
  translating?: boolean
  /**
   * 分析这条回复的意图（翻译的下游：翻译说"对方说了什么"，
   * 分析说"对方想要什么、我怎么接"）。undefined = 这条不给入口
   * （流式生成中 / 开场白）。
   */
  onAnalyzeIntent?: (message: UiMessage) => void
  /** 意图分析的四值状态：复用单句分析的 AnalysisState，不定义第二份。 */
  intentState?: AnalysisState
  /** 页面额外要挂的动作（AI 对话的目标/提示相关操作等） */
  actions?: ReactNode
  /** 覆盖说话人名字（如角色扮演里的对方身份） */
  label?: string
  /** 正文渲染插槽（可点词，v1.43）；不传则渲染纯文本，行为与改造前一致 */
  renderText?: (text: string) => ReactNode
}

export default function AiMessage(props: AiMessageProps): JSX.Element | null
```

**三条必须保持的判定**
- **空占位不渲染**：`if (!hasText && (isStreaming || message.streaming)) return null`。页面会先插一条空 AI 消息当打字机容器，「正在输入」由 `TypingBubble` 表达；这里若照画空气泡，用户会同时看到两个对话框。判定要 `isStreaming` 与内容为空**同时**成立，避免吞掉用户手动发的空串。
- **tone 必须透传**：`goal/hint` 的边框、底色、角标都挂在 tone 上；组件自己归一成 `default`，AI 对话的目标卡与提示语会退化成普通白气泡。
- **重听门槛是「这条消息说过话」**，不是「有没有现成音频」：有 `text` 就说明能播（没有分段时由页面现合成）。按音频存在与否判断，会出现「已经在播却按钮消失」。
- **流式光标走 `trailing`，不进 `children`**：光标必须和正文在一个行盒里，否则会落到正文块之后、单独占一行（看起来像气泡底部凭空多了个字符）。样式是 4px 圆角方块 + `animate-caret` 呼吸（1.3s，透明度 0.25↔0.85）；2px 细线在中文里会被读成一个 `|` 字符，`animate-pulse` 的硬闪又太扎眼。
- **`renderText` 只替换正文那一段文本节点**（v1.43）：外壳、色调、动作条、`trailing` 的位置都不动。它存在的唯一理由是让「正文可点词」不必改动气泡其余部分——写成一个 `children` 用法会逼调用方自己重画正文容器，光标就会掉到正文块外面。

**动作顺序固定**：`actions`（页面额外）→ 💡 意图分析 → 译文 → 重听，挂在气泡下方动作条。

**💡 的三条约定（v1.30）**
- **入口有无由 `onAnalyzeIntent` 决定，不由状态决定**：页面传 `undefined` 就不渲染。流式生成中（回复还没定稿，分析只能分析半句话）与开场白（它不是「对你上一句的回应」，没有可接的话头）都靠这一条排除。
- **三态走 `MessageAction`，不新增状态机**：`requesting` → `loading`（它自带 `disabled`，是防连点的物理闸）；`ready` → `primary`；`failed` → `warn` + `!` 字形，`aria-label` 写「分析失败，点击重试」。**失败不能只画一个黄点**——用户会理解为「这句有问题」，而不是「分析没拿到」。
- **`intentAction` 必须并入 `actions` 的渲染条件**：只判断 `replayAction || translateAction || actions` 会让「没有译文、没有音频、页面也没挂额外动作」的气泡上 💡 整个不渲染。
- **`testId="reply-intent-trigger"` 在页面上是复数**：每条可分析的 AI 回复各一个，e2e 取入口必须 `last()` 或 `nth()`，直接 `.click()` 必然 strict mode violation（与 `undo-turn-trigger` 同款）。

**何时复用它**：任何 AI 回复气泡。译文与重听实现分别由 `useTranslation` / `useMessageReplay` 注入。

**反例**
- 不要在组件里发翻译请求或 `new Audio`：连点两次扣两次费的问题就会在每个调用点各修一次。
- 不要加 `isPractice / isAIDialogue` 之类的布尔开关：差异只经 `actions` 插槽与回调表达。
- 不要用它承载流式打字机动画：拿到多少字画多少字，自己再补动画会和 L1 抢节奏。

---

### 4. `src/components/chat/message/UserMessage.tsx`

**职责**：一条用户发言（L2）。能做的动作只有两件——看这句的分析、听自己的录音，且两者都必须「随时可见」。

```ts
/** 分析动作的四种已算好的状态。 */
export type AnalysisState = 'idle' | 'requesting' | 'ready' | 'failed'

export interface UserMessageProps {
  message: UiMessage
  /** 点击分析按钮。语义由页面决定（已有结论则打开，没有则请求），组件不区分。 */
  onOpenAnalysis?: (message: UiMessage) => void
  analysisState?: AnalysisState
  onPlayRecording?: (message: UiMessage) => void
  playingRecording?: boolean
  actions?: ReactNode
  label?: string
  /** 正文渲染插槽（可点词，v1.43）；不传则渲染纯文本，行为与改造前一致 */
  renderText?: (text: string) => ReactNode
}

export default function UserMessage(props: UserMessageProps): JSX.Element
```

**四种状态的表现**

| analysisState | 按钮 | 理由 |
|---------------|------|------|
| `idle` | 圆形 `?`，neutral | 还没结论，点下去由页面决定「打开还是请求」 |
| `requesting` | 圆形 + `loading`（`message.isAnalyzing` 也等效） | 请求在途，挡住重复点击=挡住重复扣费 |
| `ready` | 按 `status` 分档：`pass` → ✓ 绿 / `warn` → ! 黄 / 其它 → ? neutral | 色调与字符由「已算好的结论」决定，组件不判分 |
| `failed` | **带文字的胶囊**「分析失败，重试」 | 只画一个黄色 `!` 会被理解成「这句有问题」，与「分析没拿到」是两件完全不同的事 |

**录音地址两个来源**：`message.recordingUrl`（点分析之前就该能听自己）与 `analysis.recordingUrl`（老数据只挂在分析上）。没有录音（打字输入）时不渲染按钮——点了没声音比没按钮更糟。

**何时复用它**：任何学习者发言气泡，分析动作由 `useTurnAnalysis` 注入。

**反例**
- 不要在组件里判 `evaluated === false` 才显示按钮：未评估必须显示 `?`，没有依据的判定比不判定更误导。
- 不要把 `failed` 与 `warn` 合并：一个是「没拿到结论」，一个是「拿到了且需要改进」。
- 不要在组件里建 `Audio` 播录音：播放实现由页面注入（`speech-player`），组件只表达「现在是不是在播」。

---

### 5. `src/components/AudioInputBar.tsx`

**职责**：输入栏的原子组件——按住说话 / 键盘输入两种形态，加上录音波形、识别中、发音评估中、AI 思考中四种忙碌态。它**只负责呈现与转发动作**，麦克风与识别状态全部来自外部。

```ts
export interface AudioInputBarProps {
  isRecording: boolean
  isRecognizing: boolean
  onStartRecording: () => void
  onStopRecording: () => void
  onSendText: (text: string) => void
  isGeneratingResponse: boolean
  isAssessing?: boolean
  audioLevel?: number
  defaultMode?: 'voice' | 'text'
  /** 用户手动切换输入形态时通知外部真源（页面持有 inputMode）。 */
  onModeChange?: (mode: 'voice' | 'text') => void
  disabledReason?: string
  /** 撤销后的草稿回填；只在 token 变化时覆盖，避免父级重渲染打断编辑。 */
  prefill?: InputPrefill
  /** 真实草稿变化：输入、prefill 覆盖、发送清空时都上报；页面据此计算 hasDraft。 */
  onDraftChange?: (text: string) => void
  className?: string
}

export default function AudioInputBar(props: AudioInputBarProps): JSX.Element
```

**与 `useSpeechRecognition` 的关系**

| AudioInputBar 的 prop | 来自 `useSpeechRecognition` 的字段 |
|---|---|
| `isRecording` | `isRecording` |
| `isRecognizing` | `isRecognizing` |
| `isAssessing` | `isAssessing` |
| `audioLevel` | `audioLevel`（0–100，驱动波形条高度） |
| `onStartRecording` / `onStopRecording` | `startRecording` / `stopRecording` |
| `onSendText` | 不来自 hook——键盘输入是纯文本路径，由页面直接处理 |

**输入形态由外部决定**：组件内部 `showTextInput` 只是镜像，`useEffect(() => setShowTextInput(defaultMode === 'text'), [defaultMode])` 会在外部改 `defaultMode` 时跟着切。为什么：用户点「切回打字」时页面把 `defaultMode` 切到 `'text'`，若组件不同步，用户还要再点一次键盘按钮。

**草稿回填与上报（v1.19）**：`prefill.token` 是单调递增令牌，只有变化才覆盖文本，父级每次渲染不会重写用户正在编辑的草稿；`prefill.focus === false` 时切到文本态但不聚焦（语音模式回填不强制弹键盘）。`onDraftChange` 在输入、prefill 覆盖、发送清空三个时机上报真实草稿，`UndoLastTurnControl` 的 hasDraft 只能来自这里，不得猜测组件内部 `textInput`。

**弹性约束（v1.8 修）**：输入框必须 `flex-1 min-w-0`，圆形按钮必须 `shrink-0`。改造前输入框写的是 `flex-1 w-64`（固定 256px 底宽）且按钮没有 `shrink-0`，窄屏下总宽超出容器，被压缩的是**按钮**——48px 的正圆被挤成椭圆，看起来像「键盘按钮变形」。语音态的主按钮同理：原来靠 `px-24`（左右各 96px）撑宽度，等于把按钮宽度写死，窄屏直接溢出；现在改成 `flex-1 max-w-[260px] px-6`。这类 bug 只在 320–390px 宽度上出现，桌面浏览器全屏看不出来，所以不要用「我这儿是好的」当依据。

**波形渲染（v1.127）**：`audioLevel` 驱动录音波形时只改 `transform: scaleY(...)`（合成层），不逐帧改 `height` 触发布局；`audioLevel` 发布已由 `useSpeechRecognition` 节流到 ~15Hz（见第 16 条）。

**何时复用它**
- 任何「语音 + 键盘」二选一的对话输入区。
- 需要通话入口、轮次提示时，**包在外层插槽里**（`InputDock` 的 `leading / voiceEntry`），不要往本组件的 props 里塞布尔开关。

**反例**
- 不要在本组件里加「轮次 N/7」「语音通话入口」「提交评测」这类业务元素——它们由 `InputDock` 的 `leading / voiceEntry / notice` 三个插槽承载，属于 L3/L4。现有接法只有一处：AI 对话页 `ActiveChatView.tsx:303-369`（`leading` 轮次、`voiceEntry` 通话圆钮、`notice` 收束区）。自主练习页 `AIDialogueStage.tsx:851` 只传 `inputBarProps`、一个插槽都没用，所以「练习页有 `statusActions`」这句已不成立——`grep statusActions src` 无命中，不要再照它抄。
- 不要在页面里复制它的录音按钮样式做「停止录音」自定义按钮：四种忙碌态文案（停止录音 / 识别中 / 发音评估中 / AI 思考中）是验收口径，重复实现必然漂移。

---

### 6. `src/components/practice/CallOverlay.tsx`

**职责**：语音通话全屏沉浸层，**纯展示**。它不 start、不 hangup、不订阅适配器——会话所有权在页面（`useVoiceCall` 在 route 组件里）。因此 StrictMode 的 mount→cleanup→mount 不会误杀通话。

```ts
export interface CallOverlayProps {
  state: VoiceCallState
  level: number
  /** 用户实时字幕（ASR partial）：未定稿，渲染成虚线气泡。 */
  partialText: string
  /** AI 当前正在说的完整文本（delta 累积）：未定稿，与已提交气泡同形。 */
  assistantText: string
  /** 已提交的对话（与页面同一真源），字幕开启时按左右气泡呈现。 */
  messages: CallTranscriptMessage[]
  elapsedMs: number
  degraded: boolean
  error: string | null
  sceneName: string
  aiRoleName: string
  subtitlesOn: boolean
  /** 慢网轻提示：ASR 久无 final 或回合请求超时阈值后展示，不改变状态机。 */
  slowHint: boolean
  onToggleSubtitles: () => void
  onHangup: () => void
  /** 切回打字：暂停通话（保留会话），不是挂断。 */
  onUseTyping: () => void
}

export default function CallOverlay(props: CallOverlayProps): JSX.Element
```

**行为要点（改动前必须知道）**
- 状态文案只保留 7 种（`STATUS_TEXT`）：`idle/connecting → 正在接通`、`listening/userSpeaking → 正在听`、`thinking → 思考中`、`speaking → 说话中`、`reconnecting → 重连中`、`closing/ended → 正在挂断`、`degraded → 连接受限`。新增状态必须同时补这张表，否则类型检查会失败——这是有意为之。
- 字幕区**只读 `messages`**：`assistantText` 只用于判断「回复是否已开始出字」（`streamingStarted`），不参与渲染。原因：delta 阶段正文已经写进 `messages` 的临时消息，再读 `assistantText` 会让同一条回复出现两个气泡。
- 表现层去噪（v1.127）：去掉全屏 `backdrop-blur-2xl`（避免每帧合成整屏背景模糊）；电平波形统一固定基准高度 + `transform: scaleY` 合成层变换；字幕跟随新消息只对字幕容器改 `scrollTop = scrollHeight`，不拽动整页滚动。
- 键位：Esc 挂断、空格切换字幕，均在 capture 阶段拦截（避免按钮聚焦时空格被当成点击）。
- `zIndex: 100` 是内联样式：全局 tabbar 是 `z-50` 且后渲染，必须压过它。

**何时复用它**
- 任何需要「沉浸式全屏通话」的页面。当前只有 `practice/chat/page.tsx:787` 在用。
- AI 对话要接通话时，直接复用，不要新建一套 Overlay。

**反例**
- 不要在 Overlay 内部 `useVoiceCall()` 或 `adapter.start()`：会话会被卸载路径误杀，且无法与文字练习共享同一份 `conversation-store`。
- 不要在 Overlay 里放「继续语音」入口：`onUseTyping` 会立刻卸载 Overlay，那个按钮永远不可达。继续语音的入口在页面的输入栏（`inputMode === 'text'` 时）。
- 不要用 `scrollIntoView` 滚字幕，也不要改字幕容器为 `flex-col-reverse`——底部锚点 `subtitlesEndRef` 只用来定位 `[data-testid="call-subtitles"]` 容器，再由 `el.scrollTop = el.scrollHeight` 只滚容器自身。

---

## L3 组合容器与 chat 能力层（已落地）

> 本节描述的是**已经写进仓库、且已被页面 import** 的文件（`ActiveChatView` 与 `AIDialogueStage` 都已接上）。接入位置见「已知重复与迁移中目标」；容器内部契约与页面无关，改之前先读 `stage/index.ts` 的文件头。

### 7. `src/components/chat/stage/`（`MessageList` / `ChatSurface` / `InputDock` / `ConversationStage`）

**统一导出**：`src/components/chat/stage/index.ts` 具名导出四个组件与四个 Props 类型（`MessageList`、`ChatSurface`、`InputDock`、`ConversationStage`）。

**职责**：只排布局。容器里出现「第几轮」「上限」「是否达成目标」这类词，说明业务漏进来了；页面里出现「滚动到底」「打字指示要不要让步」这类词，说明布局语义漏上去了。这条判据写在 `index.ts` 的文件头，改这四个组件前先读它。

```ts
export interface ChatSurfaceProps {
  messages: readonly UiMessage[]
  /** 单条消息的渲染器：由上层注入 AiMessage / UserMessage */
  renderMessage: (message: UiMessage) => ReactNode
  /** 是否正在生成回复：驱动 data-generating 与打字指示 */
  isStreaming?: boolean
  /** 语音识别中的临时文本；有值且 isCapturing 时显示草稿气泡 */
  interimTranscript?: string
  /** 草稿里已定稿的字符数（UTF-16）；缺省时气泡退回本地启发式 */
  interimConfirmedChars?: number
  /** 录音中或收尾识别中：草稿气泡的显示条件之一 */
  isCapturing?: boolean
  /** 空态文案（各页措辞不同，但"空列表要说话"这一点相同） */
  emptyHint?: string
  /** 列表末尾的补充内容：完成卡片、总结卡等 */
  footerSlot?: ReactNode
  /** 对话流快照：只透传给界面贡献，ChatSurface 不解释业务字段 */
  flowSnapshot?: unknown
  /** 消息流尾部的业务贡献（已按 order/when 解析）；不传则无贡献 */
  flowContributions?: readonly DialogueFlowContribution<any>[]
  className?: string
}

export interface InputDockProps {
  /** 输入栏本体：按住说话 / 键盘输入 */
  input?: ReactNode
  /** 状态行（居中）：如「第 3 / 7 轮」。不传则整行不渲染 */
  leading?: ReactNode
  /** 状态行右侧的入口（如语音通话）；右对齐，紧贴行尾 */
  voiceEntry?: ReactNode
  /** 收束提示：有值时替换输入栏本体（轮次到顶时输入已不可能生效） */
  notice?: ReactNode
  /** 直接透传给 AudioInputBar 的输入态与回调（不传 input 时生效） */
  inputBarProps?: Omit<AudioInputBarProps, 'className'>
  className?: string
}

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
```

**状态行排布（v1.26 复原）**：`leading` **居中**（`relative text-center`），`voiceEntry` 用 `absolute -top-2 right-0` 贴在行右端。不要改成 flex 两列：轮次是「整屏的进度」这一条语义要求它在正中，一旦 `leading` 变成 `flex-1 text-left`，它就被推到左边（v1.24 曾这样改过，用户当场指出「原来是居中的」）。

**`statusActions` 插槽已删除（v1.25）**：它原本只放「撤销上一轮」，而撤销针对的是「我说的那一句」——它和「分析这句话 / 播放我的录音」是同一类动作（对这条消息能做的事），就该进同一条动作行。放在输入区状态行里，用户视线和手指都在消息上，动作却在屏幕另一端。现在由 `UserMessage` 的 `actions` 承载。

**三个容器各自承担哪条「固有语义」**

| 容器 | 收进容器的判断 | 为什么不能留给页面 |
|------|----------------|--------------------|
| `ChatSurface` | 空列表空态；流式占位气泡不渲染（改由 `TypingBubble` 表达，二者互斥）；草稿气泡与定稿消息同区不同样式；`data-generating` 机器可读信号；**始终存在的内容包装** `data-flow-content`（空态/消息/草稿/贡献/footer/打字指示都在里面）；**自动滚动**（内部 `useAutoScroll(scrollRef, [messages, isStreaming, interimTranscript], { container: true, observeRef: contentRef })`） | 两页曾各修一次同一个坑：一处漏 `data-generating` 让 E2E 抓到半句话，一处漏互斥让同一条回复出现两个对话框；滚动宿主也只有这里知道（列表挂在 `overflow-y-auto` 容器而非 window），交给页面就会重演「一个用 scrollTop、一个用 scrollIntoView」；贡献卡挂在消息之后时，观察首子元素会漏掉卡高变化，故用稳定包装 |
| `InputDock` | 状态行有无决定整行是否渲染；`notice` 替换而非叠加输入栏 | 用布尔开关（`isPractice`/`showRound`）表达差异，明天就会多出「要不要显示通话」「要不要显示目标」，组件最后变成两张页面的并集 |
| `ConversationStage` | `flex-1 min-h-0` 主体（否则内部 `overflow-y-auto` 永不触发，长对话把输入区顶出视口） | 这是移动端聊天最常见的布局事故，属于骨架职责，不该每页复制一遍 |

**何时复用它**：新写任何对话页先用 `MessageList`——它已经装配好「一条消息 → 气泡」（角色分派 / 重听三态 / 动作属性包 / 额外动作 / 流式光标，契约见 `37）。只有需要自定义单条消息渲染（例如第三类角色或完全不同的气泡）才直接用 `ChatSurface`，此时 `renderMessage` 是它的内部入口，不要把它当成新页面的默认起点。`InputDock` 用插槽表达轮次与通话入口。

**滚动不需要页面操心**：`ChatSurface` 自己调用 `useAutoScroll` 并固定 `container: true`，同时把稳定的 `contentRef` 作为 `observeRef`（它知道宿主是 `overflow-y-auto` 容器，也知道贡献卡会让内容变高）。页面**不要**再挂第二个 `useAutoScroll`，也不要自己 `scrollIntoView`——那会把「用户正在读历史时不打扰」这条判据拆成两份。

**反例**
- 不要给 `ChatSurface` 传「是否要显示打字指示」这类开关：它由 `isStreaming + 是否存在空 assistant 占位` 推导，多一个开关就会多一种互相矛盾的状态。
- 不要用 `InputDock` 的 `leading` 承载非状态内容：它固定居中且行高很小。
- 不要为了「让某块信息出现在页头」而把该块的业务状态提升到页面层。页头是学习流程共用框架，用 portal（如 `CoverageMenu`）表达「内容归我、位置归你」，框架不必知道谁在用它的空位。
- 不要绕过 `ConversationStage` 自己写 `<div className="flex flex-col">` 骨架：`min-h-0` 一旦漏掉，滚动就失效。

---

### 7.5 `CoverageMenu`（目标清单：页头触发器 + 浮层）

**路径**：`src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/CoverageMenu.tsx`（L4 业务组件，只被 AI 对话阶段使用）

**职责**：展示「本次目标还差哪几个功能点」，收起态只占页头右栏一个触发器。

**为什么不放在消息区上方**：这张卡回答的是「还差什么」，而这个答案在多数轮次里并没有变。按块级元素排在消息区上方，等于用约 64px 屏幕高度反复陈述同一句不变的话，把消息区挤成一条缝——而页头右栏那一大片本来就是空的。位置该由「这块信息与谁并列」决定，而不是由「谁先渲染」决定。

**为什么用 portal**：页头（`StudyFlowHeader` → `TopBar`）是学习流程共用的框架，覆盖账本属于 AI 对话阶段。为了把触发器画进页头右栏而把账本提升到页面层，等于让框架反过来依赖某个阶段的数据。portal 表达的是「内容归我、位置归你」，两边都不必知道对方存在。触发器挂在 `AIDialogueStage` 的 `headerSlot` 右栏绝对定位容器中，不撑高页头、也不改变 `TopBar` 的两行内容。

**为什么展开不内联**：内联展开会把页头撑高，消息区整体下移，用户刚读到的位置跳动——「看一眼还差什么」不该改变阅读位置。所以展开态是 `absolute` 浮层，覆盖在消息区之上。

**为什么没有遮罩**：看一眼就该回去说话。遮罩属于「要认真读」的语义（见 `UtteranceAnalysisSheet`）。关闭靠 `document` 级 `pointerdown`（点外部）与 `Escape`，而不是铺一层全屏透明层——透明层会吃掉页面上的一次点击，用户点消息区以为在滚动，实际只是关掉了浮层。

**接入约定**

| 契约 | 说明 |
|------|------|
| `slotId` | 目标 DOM id（当前 `sub-scene-header-slot`）。挂载后才查节点，SSR 阶段返回 `null` |
| 触发器高度 | `h-7`（28px），不得超过页头左栏两行文字的高度，否则页头被撑高，省下的高度又还回去 |
| 进度读数 | 只留触发器内的「已覆盖 / 总数」数字，不再画底边细进度条（读起来像「目标」下面带下划线）；进度展示由 `aria-label` 与展开清单承载 |
| 可读名字 | 收起态可见文字只有「🎯 0 / 1」，语义必须落在 `aria-label` 上（`本次目标，已覆盖 0 / 1，点击展开清单`）。按可见文字定位的测试会失效 |
| `aria-controls` | `coverage-drawer`，收起时该节点**不渲染**（`AnimatePresence` 卸载），测试可直接断言 `count() === 0` |

**反例**：不要给它加「是否默认展开」的 prop。默认收起是结论而不是配置——展开态会遮挡对话，没人希望进页面就被挡住。

---

### 8. `src/lib/chat/types.ts`（`UiMessage` / `TurnResult`）

**职责**：界面层唯一消息模型与「一轮结论」的统一形状。三种历史消息（`ConversationMessage` / open-test `Message` / AI 对话 `ChatMessage`）只在这里做一次映射。

```ts
export type MessageTone = 'default' | 'hint' | 'goal'

export interface UiMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  tone?: MessageTone
  audioUrl?: string
  audioUrls?: string[]
  recordingUrl?: string
  pronunciationAssessment?: PronunciationAssessmentResult
  utteranceAnalysis?: UtteranceAnalysis
  isAnalyzing?: boolean
  /** 已排队：对方回应落地后自动触发分析（此时还没有结论）。 */
  pendingAnalysis?: boolean
  /** 这条回复还在流式输出中。 */
  streaming?: boolean
  timestamp?: number
}

export interface TurnResult {
  text: string
  complete: boolean
  /** 服务端自报的完成标记（仅 open-test 协议有，与 isEnd 语义不同）。 */
  serverComplete?: boolean
  /** 已覆盖的功能点 id（仅目标驱动协议有）。 */
  coverage?: string[]
  nextFocus?: { id: string; hint: string }
  evaluation?: EvaluationResult
}

export function toUiMessage(message: ConversationMessage): UiMessage
export function toUiMessage(message: OpenTestMessage): UiMessage
export function toUiMessage(message: ChatStageMessage): UiMessage
export function toUiMessages(
  messages: readonly (ConversationMessage | OpenTestMessage | ChatStageMessage)[],
): UiMessage[]
```

**为什么 `streaming` 必须由消息自己携带**：用 `text.trim() === ''` 推断「还在说」，第一个 delta 一到就变成 false，同一条回复在上屏过程中半程没有生成指示——E2E 抓到的正是半句话。

**边界**：本文件不 import 任何 `src/app/**`。两条来源链路用镜像接口（`OpenTestMessage` / `ChatStageMessage`）表达，由单测锁定字段对齐；能力层反向依赖页面会让分层失效。

**反例**：不要在页面里另写一套 `{ content | text }` 映射——这正是「有文字没译文」「重听只播第一句」这类随机缺陷的来源。

---

### 9. `src/lib/chat/transports.ts`（协议适配）

**职责**：两条链路真正不同的只有两件事——请求体字段名、done 事件字段名。把它们收在一个文件，页面只剩「什么时候发、拿到之后按业务怎么用」。

```ts
export interface TurnTransport<TDone> {
  request: (signal: AbortSignal) => Promise<Response>
  parseDone: (data: TDone) => TurnResult
}

export function openTestTransport(options: OpenTestTransportOptions): TurnTransport<OpenTestDone>
// POST /api/open-test/continue；parseDone: message→text, isEnd→complete, isComplete→serverComplete

export function goalDialogueTransport(
  options: GoalDialogueTransportOptions,
): TurnTransport<GoalDialogueDone>
// POST /api/sub-scenes/[subSceneId]/ai-dialogue；parseDone: aiMessage→text, isComplete→complete,
// coveredQaIds→coverage, nextFocus, evaluation
```

**边界**：不做任何业务判定。`isEnd` 是否等价于「轮次到顶」、`evaluation` 是否算分，都属于 L4；适配器只保证「协议说什么就传什么」。`request` 接收 `AbortSignal` 而不是自建 controller——中止的生命周期在 Hook 手里。

**反例**：不要在页面里 `fetch` 后自己 `JSON.parse` done 再拼 `TurnResult`：字段语义（`isEnd` vs `isComplete`）的差别只有这里有记录。

---

### 10. `src/lib/chat/useChatStreamTurn.ts`

```ts
export interface ChatStreamTurnOptions<TDone> {
  request: (signal: AbortSignal) => Promise<Response>
  /** 朗读流水线；不传/{null} 表示只打字机上屏 */
  narration?: SegmentCapableNarration | Narration | null
  /** 每个 delta 到达时回调累积全文；也是打字机唯一的驱动口 */
  onText: (fullText: string) => void
  onSegments?: (urls: readonly string[]) => void
  /** 解释 done 载荷。协议差异全部收敛在 transports.ts */
  parseDone: (data: TDone) => TurnResult
}

export interface ChatStreamTurn {
  /** 跑一轮；被 abort 时返回 null（中止是用户意图，不是错误）；失败/无 done 事件抛 Error */
  run: () => Promise<TurnResult | null>
  abort: () => void
  isStreaming: boolean
}

export function useChatStreamTurn<TDone>(options: ChatStreamTurnOptions<TDone>): ChatStreamTurn
```

**关键不变量**
- **同一轮只允许一条流**：`run()` 开头会 abort 上一条——并发两条会让打字机互相覆盖，且 done 归属无法确定。
- **卸载必 abort**：cleanup 里 `abortRef.current?.abort()`，避免切页后继续读流、继续合成、继续 setState。
- **无朗读时不另写 SSE**：`createTextOnlyNarration` 把 delta 累加成全文，让「有朗读/无朗读」走同一条 `runStreamingNarration` 路径。
- **done 全文是权威定稿**：流末尾可能丢半个 chunk，所以 `parseDone` 之后要再 `onText(result.text)` 覆盖一次。
- **只 delta 没有 done 视为失败**（抛错）：半截文本会让对话带着残缺继续。

**反例**：不要把 `request`/`onText` 直接放进依赖数组去驱动 `run` 的身份——它们是每次渲染的新闭包，会让调用方 effect 反复触发；Hook 内部已用 ref 保存。

---

### 11. `src/lib/chat/useTurnAnalysis.ts`

```ts
export type AnalysisDecision = 'analyze' | 'reuse' | 'skip'
export function decideAnalysis(message: {
  role?: 'user' | 'assistant'
  utteranceAnalysis?: UtteranceAnalysis
}): AnalysisDecision

export async function analyzeCompletedTurn(input: {
  messages: readonly AnalysisMessageView[]
  targetId: string
  context: DialogueContext
  patch: (id: string, patch: { utteranceAnalysis?: UtteranceAnalysis; isAnalyzing?: boolean }) => void
  getPronunciation?: (message: AnalysisMessageView) => Promise<{
    pronunciation?: UtteranceAnalysis['pronunciation']
    recordingUrl?: string
  } | null>
}): Promise<UtteranceAnalysis | null>

export function useTurnAnalysis(options: {
  context: DialogueContext
  getMessages: () => readonly AnalysisMessageView[]
  patchMessage: AnalyzeCompletedTurnInput['patch']
  getPronunciation?: AnalyzeCompletedTurnInput['getPronunciation']
}): {
  analyze: (
    messageId: string,
    options?: { messages?: readonly AnalysisMessageView[] },
  ) => Promise<UtteranceAnalysis | null>
  isAnalyzing: (messageId: string) => boolean
  /** 失败自动重试的唯一实现；撤销/卸载时由 invalidate 取消。 */
  analyzeWithRetry: (
    messageId: string,
    options?: { retries?: number; delayMs?: number; messages?: readonly AnalysisMessageView[] },
  ) => Promise<UtteranceAnalysis | null>
  /** 作废这些 id：取消重试、标记 dead、清 analyzing；数组签名与 forget 对齐。 */
  invalidate: (messageIds: readonly string[]) => void
  invalidateAll: () => void
  isDead: (messageId: string) => boolean
}
```

**幂等口径（`decideAnalysis` 是唯一闸门，三个分支必须有单测）**

| 输入 | 结论 | 理由 |
|------|------|------|
| `role !== 'user'` | `skip` | AI 的台词没有「该不该这么说」，请求等于花钱买空结论 |
| 无 `utteranceAnalysis` | `analyze` | 第一次分析，或上次请求失败没写回 |
| `utteranceAnalysis.evaluated === false` | `analyze` | 上次没算出结论，允许重试 |
| 其余（已有真实结论） | `reuse` | 直接复用，不重复请求 |

**顺序不可调**：先 `getPronunciation`（音频是瞬时资源，采集那一刻就该送评估），再 `analyzeUtterance`（文本要等对方回应落地才有判据），最后 `attachPronunciation` 合并并一次 `patch`。失败不写回——「没拿到结论」不能被缓存成永久结论。

**并发去重**：`inflightRef` 按 messageId 存 Promise，连点两次只发一次请求（用 ref 而非 state，因为要在同一同步块立刻生效）。

**撤销与晚到守卫（v1.19）**：`safePatch` 是唯一写回通道，dead 或消息已不存在时直接丢弃；`invalidate(ids)` 同时清 inflight、重试定时器与 analyzing 状态；`analyzeWithRetry` 首次使用调用方传入的快照（必须已含本轮最终 assistant 文本），只有 `null`（请求/解析失败）才重试，`evaluated === false` 直接交回页面标记失败，不再请求。`withAssistantText(messages, id, text)` 用于同 tick 覆盖/追加本轮 assistant 文本，禁止回读 `messagesRef` 猜最终内容。

**反例**：不要在页面里再判一次「有没有结论」——两处判据必然漂移，漂移的代价是重复计费。

**这个反例真实发生过**：AI 对话页曾用「有 `utteranceAnalysis` 就打开弹层」当入口判据，于是 `evaluated === false`（模型这次没判出来）的那一句，点开是空分析、还得再点一次；而 `decideAnalysis` 早就把它判成 `analyze`。现在状态映射、弹层入口、报告过滤与闸门都问 `hasUsableAnalysis`（`evaluated !== false`），只留一个判据。

**自动失败必须可见**：`null`（请求/解析失败）与 `evaluated === false`（模型没判出来）都要记进失败集合，按钮变「分析失败，重试」。只有 `null` 做一次静默重试（网络/超时多能过）；`false` 是模型已经给出的答复，同一提示词再问大概率还是 false，静默重试只是多付一次钱。旧实现两种都静默收场，气泡停在「?」，看起来像根本没自动分析。

---

### 12. `src/lib/chat/useMessageReplay.ts`

```ts
export type ReplaySource = { kind: 'sequence'; urls: string[] } | { kind: 'text'; text: string }
export function selectReplaySource(message: ReplayableMessage): ReplaySource

export function useMessageReplay(options: {
  playSequence: (urls: readonly string[], owner: string) => void
  speak: (text: string, owner: string) => Promise<void> | void
}): {
  replay: (message: ReplayTarget) => Promise<void>
  playingId: string | null
  loadingId: string | null
}
```

**来源优先级（唯一规则，不允许调用方各自判断）**：`audioUrls` → 按序播现成录音 → `audioUrl`（单段，开场白由 initiate 给） → 只有 `text` 才现合成兜底。重听问的是「这条回复原来是什么声音」，不是「再念一遍这段文字」；按文本重合成既重复付费，又可能因切句边界/参数变化听起来不一样。

**反例**：不要在这里对 `urls` 重新排序——分段清单已由合成侧按 `seq` 落位，重排等于替合成侧猜语义。

---

### 13. `src/lib/chat/useTranslation.ts`

```ts
export function useTranslation(options: { request?: (text: string) => Promise<string> } = {}): {
  translate: (text: string, id: string) => Promise<string | null>
  toggle: (text: string, id: string) => Promise<boolean>
  translations: Record<string, string>
  translatingId: string | null
  isTranslated: (id: string) => boolean
  /** 删除这些 id 的缓存与可见态；在途请求晚到不得写回。 */
  forget: (ids: readonly string[]) => void
}
```

**三条行为约定**：按 id 缓存（同一条只翻一次）；再点收起（缓存仍在，重开不重新请求）；失败不写缓存并返回 `false`（把失败当成功会让气泡显示空译文）。

**实现分层（v1.33）**：缓存 / 在途去重 / 失败态 / 作废都在 `src/lib/chat/translation-store.ts`（L0，建立在 `message-resource.ts` 上），hook 只加「哪些 id 正在展示」并订阅版本号。时序约束因此能在 node 单测里直接跑（`tests/unit/chat/translation-store.test.ts`），不依赖 hook 渲染测试。

**反例**：不要用数组下标做译文键：列表一变（插入系统提示、流式占位落地）译文就串到别的气泡上。

**撤销失效（v1.19，v1.33 改为 epoch）**：`forget(ids)` 删除缓存、可见态与在途条目，并给每个 id 递增请求代号；在途请求 `await` 之后代号不匹配则不写缓存、也不展示。`loadingId` 从在途集合派生，被撤销的消息立刻不再转圈——否则 spinner 会指向一条已经不存在的消息。代号与 `Set<id>` 的差别见 `35。

---

### 14. `src/lib/chat/useAutoScroll.ts`

```ts
export function useAutoScroll(
  ref: RefObject<HTMLElement | null>,
  deps: readonly unknown[],
  options?: {
    container?: boolean
    enabled?: boolean
    behavior?: ScrollBehavior
    /** 容器模式的内容观察目标；缺省仍是 firstElementChild → 容器本身 */
    observeRef?: RefObject<HTMLElement | null>
  },
): void
```

**两种宿主，一份行为**：`container: false`（默认）把 `ref` 当底部哨兵、滚 `window`；`container: true` 把 `ref` 当滚动容器自己滚。**跟随判据是「距底部 ≤ 64px」**（`STICK_THRESHOLD_PX`），不是像素级相等——用户往上翻历史时，新消息不该把他拽回底部。

**两种滚动触发，缺一不可**：`deps` 变化滚一次（新消息、流式 delta）；另外用 `ResizeObserver` 观察内容高度（优先显式 `observeRef`，缺省是容器第一个子元素，window 时是 `document.body`），在草稿逐字长高、贡献卡出现/消失这类「deps 不变但内容变高」的场景里静默跟随。只靠 deps 会等下一个 chunk 才滚，最新一行先掉出视口再被猛拽回来；`ResizeObserver` 用 `behavior: 'auto'`，每帧 smooth 会互相打断成抖动。纯函数 `resolveObserveTarget` 固定「显式观察目标 → 首子元素 → 容器」的优先级，node 单测无需 DOM。

**反例**：不要在页面里裸写 `scrollIntoView`：两页各写一种，于是「到底了吗」没有统一答案，也各自漏掉「用户正在读历史」这个边界。

---

### 15. `src/lib/chat/message.ts`

```ts
export function newMessageId(): string
```

消息的不可变身份（`'m' + Date.now().toString(36) + '_' + seq.toString(36)`）。列表、译文、播放态全部按 id 索引。**反例**：用数组下标当 key，插入/删除后第 N 条的身份会变成「新第 N 条」，React 复用它的 DOM 与状态——表现为译文串到别的气泡、动画乱播。

---

## L1 能力 Hook

### 16. `src/hooks/useSpeechRecognition.ts`（1299 行，**只允许调用，不重写**）

**职责**：麦克风采集 + 语音识别的唯一入口。内部按能力自动选三条路径：浏览器原生 `SpeechRecognition`、服务端流式 ASR（`streaming-asr`）、发音评估（`/api/speech/pronunciation-assessment`）。

```ts
export interface UseSpeechRecognitionOptions {
  onResult: (transcript: string) => void
  onError?: (error: string) => void
  lang?: string
  /** 收尾窗口（毫秒），默认 1000：没有句末标点时，静音多久认为这一轮说完了（可能只是换气） */
  silenceTimeout?: number
  /** 已以句末标点收尾时的收尾窗口（毫秒），默认 600：标点本身就是"说完了"的信号 */
  sentenceSilenceTimeout?: number
  /** 云端 ASR 自身的断句阈值（毫秒），默认 900，直传 Speech_SegmentationSilenceTimeoutMs */
  asrEndpointMs?: number
  maxRecordingTime?: number
  /** 是否启用发音评估模式 */
  enablePronunciationAssessment?: boolean
  /** 发音评估的目标文本 */
  referenceText?: string
  /** 发音评估结果回调 */
  onPronunciationResult?: (result: PronunciationAssessmentResult) => void
  /** 捕获到的 16kHz Int16 PCM 音频回调（供外部做发音评估/分析） */
  onAudioCaptured?: (pcmBlob: Blob, transcript: string, playableUrl?: string, sampleRate?: number) => void
}

export interface UseSpeechRecognitionReturn {
  isSupported: boolean
  isRecording: boolean
  isRecognizing: boolean
  /** 本轮实际使用的采集/识别模式：'native' | 'streaming' | 'assessment' */
  recordingMode: 'native' | 'streaming' | 'assessment'
  interimTranscript: string
  /** 草稿中已被识别器定稿的字符数（UTF-16）；0 表示一个都没定稿 */
  interimConfirmedChars: number
  startRecording: () => Promise<void>
  stopRecording: () => void
  error: string | null
  audioLevel: number
  browserCompatibility: BrowserCompatibility
  permissionStatus: PermissionStatus
  checkPermission: () => Promise<PermissionStatus>
  requestPermission: () => Promise<boolean>
  useAzureFallback: boolean
  pronunciationResult: PronunciationAssessmentResult | null
  isAssessing: boolean
  recordingUrl: string | null
  isPlaying: boolean
  playRecording: () => void
  pauseRecording: () => void
}
```

**顺序保证：`onAudioCaptured` 一定在 `onResult` 之前，且在同一个同步栈内**

`commitStreaming()`（约 1036–1070 行）的顺序是：

```ts
const pcmBytes = live ? live.takePcmBytes() : new Uint8Array(0)
if (pcmBytes.byteLength > 0) {
  pcmBlob = pcmBytesToBlob(pcmBytes)
  playableUrl = URL.createObjectURL(pcmBytesToWav(pcmBytes, rate)) // 同步打包
  setRecordingUrl(playableUrl)
}
onAudioCapturedRef.current?.(pcmBlob, trimmed, playableUrl, rate)  // 先：音频就绪
onResultRef.current(trimmed)                                        // 后：文本交给业务层
```

为什么必须这样：调用方按「声明的键」建索引取 PCM（两个页面的缓冲 Map 都已收进 `useVoiceTurn`，两页统一用 `captureKey: 'pending'` 先存后取、`bindPending` 钉到消息 id，都在取用时删除——见第 17 条），若先 `onResult` 再异步补音频，业务层查的时候映射还没写入 → 该句永远没有发音评估，下一句才把上一句的音频塞进去（错位）。**调用方不得用 `setTimeout`/`queueMicrotask` 去「修复」顺序**，顺序是生产侧保证的。

**`enablePronunciationAssessment` 的两种分支**

| 分支 | 条件 | 行为 |
|------|------|------|
| 发音评估模式 | `enablePronunciationAssessment && referenceText` | 录完整段 PCM → `requestPronunciationAssessment` 一次拿 `{success, recognizedText, assessment}`；成功后先 `onPronunciationResult`，再 `onResult(recognizedText)` + `onAudioCaptured`；`isAssessing` 为 `true` |
| 普通识别模式 | 其余情况 | `POST /api/speech/recognize`（FormData: audio + sampleRate）；成功后 `onResult(result.transcript)` + `onAudioCaptured`；`isRecognizing` 为 `true` |

补充：只要注册了 `onAudioCaptured`，即使 `enablePronunciationAssessment` 为 false 也会走服务端流式（`needsAudioRef`），因为拿整段 PCM 需要服务端流式路径。所以「要不要音频」与「要不要就地评估」是**两个独立开关**——AI 对话正是「要音频、不要就地评估」。

**电平发布节流（v1.127）**：`audioLevel` 只驱动波形，60Hz 逐帧 `setState` 会穿透整棵消息树；现节流到 ~15Hz（60ms 间隔），不新增 `AudioContext` / `getUserMedia`（仍复用同一路 `MediaStream`）。三个波形消费方（`AudioInputBar`、`SpeakingPracticeSheet`、`CallOverlay`）统一以 `transform: scaleY` 呈现。

**何时复用它**
- 任何要麦克风的地方。**对话类页面不要再直调本 hook**——它们已经统一经 `useVoiceTurn`（本 hook 现在的唯一内部调用点：`useVoiceTurn.ts:209`）。当前直调 3 处：`PracticeStage.tsx:473`、`components/practice/SpeakingPracticeSheet.tsx:315`、`test-speech/page.tsx:50`。逐句精学的跟读一律经公共面板（`SpeakingPracticeSheet`），页面不再直调。
- 需要「说一句 → 拿文本 + 拿音频 + 拿发音分」时，一次调用就能拿齐，不要自己写 `getUserMedia`。

**反例**
- 不要为了「显示引擎标签」去读 `useAzureFallback`：它只表达「原生引擎不可用」，与实际分支可以不一致。要看真实模式请用 `recordingMode`。
- 不要在页面里再建第二个 `AudioContext` 算电平：`audioLevel` 已由内部复用同一路 `MediaStream` 产出，二次采集会多占一路麦克风。
- 不要在 `onResult` 里 `await` 网络请求再继续：该回调在收尾同步栈内，阻塞会拖住 `finish()`。

---

### 17. `src/lib/chat/useVoiceTurn.ts`

**职责**：语音轮次的机制层——采集 → 归档 → 一句只评估一次 → 释放。改造前两个页面各写一份 `Map<key, pcm>` 与「取用即删」，真正不同的只有两件事，都留在页面：**键是什么**、**参考表达从哪来**。其余收在这里，否则两边迟早写歪（历史事实：AI 对话曾因按文本查找而把同一段音频评估两次）。

```ts
export interface CapturedAudio {
  pcmBlob: Blob
  playableUrl?: string
  /** 采集实际采样率：评估接口必须按它解释 PCM，否则时长/音高整体失真。 */
  sampleRate?: number
}

export interface VoiceTurnBuffer {
  capture(audio: CapturedAudio, key?: string): void
  bindPending(key: string): CapturedAudio | null
  /** 取用即删：同一 key 只可能取到一次。 */
  take(key: string): CapturedAudio | undefined
  /** 按链路键丢弃尚未消费的音频；不存在时无操作。 */
  discard(key: string): void
  /** 丢弃尚未绑定到消息 id 的 pending 音频。 */
  discardPending(): void
  clear(): void
  size(): number
}

export function createVoiceTurnBuffer(): VoiceTurnBuffer

export async function assessCapturedOnce(
  buffer: VoiceTurnBuffer,
  key: string,
  input: {
    transcript: string
    references?: string[]
    assess: (input: PronunciationAudioInput) => Promise<PronunciationResult | null>
    isAlive?: () => boolean
  },
): Promise<PronunciationResult | null>

export interface VoiceTurn {
  captured: VoiceTurnBuffer
  assessOnce: (
    key: string,
    input: { transcript: string; references?: string[] },
  ) => Promise<PronunciationResult | null>
}

export interface UseVoiceTurnOptions {
  lang?: string
  /** 键语义必须显式声明，没有默认值。 */
  captureKey: 'transcript' | 'pending'
  onTurn: (text: string, turn: VoiceTurn) => void
  onError?: (error: string) => void
  enablePronunciationAssessment?: boolean
}

export function useVoiceTurn(options: UseVoiceTurnOptions): {
  voice: VoiceTurn
  isSupported: boolean
  isRecording: boolean
  isRecognizing: boolean
  isAssessing: boolean
  interimTranscript: string
  audioLevel: number
  startRecording: () => void
  stopRecording: () => void
}
```

**三条不变量（写死在本文件，不给开关）**

| 不变量 | 具体行为 | 破坏后的现象 |
|--------|----------|--------------|
| 取用即删 | `take(key)` 取到后立刻从表里删掉，同一 key 第二次取返回 `undefined` | 同一句话的第二遍拿到第一遍的录音，评估结果与这次发音对不上，而接口仍返回 200——静默错误最难发现 |
| 采集先于消费 | `capture` 只做同步写入，绝不排微任务 | 排了微任务，AI 对话在 `bindPending` 时拿到空音频，整句没有发音评估 |
| 卸载即清空 | cleanup 里把存活标记置 false 并 `clear()` 缓冲，在途评估结果直接丢弃 | 页面会写回一条已经离开的消息，React 侧表现为对已卸载组件 patch |

**两页的键语义差异（唯一真正的分叉，必须显式声明）**

| 页面 | `captureKey` | 归档时机 | 取用方式 |
|------|--------------|----------|----------|
| 自主练习 `practice/chat/page.tsx` | `'pending'` | 音频先到、消息后建：`appendUser` 之后立刻 `bindPending(userMessage.id)` | `voice.assessOnce(userMessage.id, { transcript })`，键与 AI 页同口径 |
| AI 对话 `AIDialogueStage.tsx` | `'pending'` | 同上 | `voice.assessOnce(message.id, { transcript, references })`，`references` 来自已覆盖功能点的目标句 |

**两页现在键相同，是刻意收敛的结果（v1.28）**：练习页曾经用 `'transcript'`（按识别文本归档，因为「此刻还没有消息 id」），但消息 id 在 `appendUser` 之后立刻就有了，先 `bindPending` 再评估完全可行。按文本归档留下的是**同文本两条轮次共用一个 Map 键**——撤销其中一轮时 `discard(文本)` 会把另一轮尚未消费的录音一起删掉，评估静默拿不到音频（`take` 返回 undefined，不报错）。撤销功能把「按消息逐条清理」变成必需动作后，这个歧义就从「理论上的」变成「每次撤销都可能踩的」。键语义仍显式声明、仍无默认值——只是两个页面现在选的是同一个值。

`captureKey` **没有默认值**：给默认值会让页面在不知情的情况下接受一种键语义，而键语义决定了撤销时能不能精确到一条消息。

**何时复用它**：任何「说一句 → 拿文本 → 顺带拿发音分」的页面。页面只声明键语义与 `references` 来源，其余机制收在 hook 里。

**反例**
- 不要在页面里再写一份 `Map<pcmBlob>` / `pendingAudioRef` / `audioByTextRef` / `audioByMessageIdRef`：那就是抽出本 hook 之前的形态，两页各写一份的代价已经出现过一次。
- 不要在页面里直接调 `assessPronunciationFromAudio`：会绕过「取用即删」，同一句重听一次就多一次计费。
- 不要把 `enablePronunciationAssessment` 当成「要不要评估」的开关：它只影响识别引擎是否走服务端录音路径以拿到 PCM，是否真的评估由页面调不调 `assessOnce` 决定。两页取值相反（练习页 `true`、AI 对话 `false`）而都在评估，正是这个原因。

---
### 18. `src/hooks/useVoiceCall.ts`

**职责**：把通话适配器（`PracticeCallAdapter`）的事件流映射成可渲染状态。React 只做「订阅 + 映射」，不参与通话决策；唯一事实源是适配器。

```ts
export type VoiceCallState = CallState
// CallState = 'idle' | 'connecting' | 'listening' | 'userSpeaking' | 'thinking'
//           | 'speaking' | 'reconnecting' | 'suspended' | 'closing' | 'ended' | 'degraded'

export type CallTranscriptMessage = PracticeMessage
export type VoiceCallProfile = Omit<PracticeCallStartOptions, 'onEvent'>

export interface UseVoiceCallResult {
  state: VoiceCallState
  level: number
  partialText: string
  assistantText: string
  messages: CallTranscriptMessage[]
  error: string | null
  degraded: boolean
  limitReached: boolean
  slowHint: boolean
  elapsedMs: number
  active: boolean
  start: (profile: VoiceCallProfile, conversation?: ConversationStore) => Promise<void>
  hangup: () => void
  /** 切回打字：释放麦克风与 ASR，但保留通话会话，可用 resume 回来。 */
  suspend: () => void
  resume: () => void
  reset: () => void
}

export function useVoiceCall(): UseVoiceCallResult
```

**状态机与页面持有边界**

```
idle ──start()──▶ connecting ──▶ listening ⇄ userSpeaking
                                   │            │
                                   ├──▶ thinking ──▶ speaking ──▶ listening
                                   ├──▶ suspended ──resume()──▶ listening
                                   └──▶ closing ──▶ ended
任意态 ──error(scope=audio|asr)──▶ degraded
```

- **会话只在 `start()` 回调里创建**，render 期零副作用。
- **页面持有**：`conversation-store` 引用由 `start(profile, conversation)` 透传，本层只保存引用、不读快照、不写入——避免缓存出陈旧的 messages/round。
- **卸载必须收敛**：`useEffect` cleanup 会退订、hangup、清掉 hangup/suspend 定时器。
- `suspend()` 保持 `activeRef = true`：会话还活着，只是没有麦克风。若置 false，页面再点「语音通话」会重开一整通（重播开场、丢当前回合）。
- `SUSPEND_TIMEOUT_MS = 90_000`：暂停超时自动挂断，避免长期占麦；定时器用闭包捕获 adapter 做代次隔离（StrictMode 下上一代的定时器不得挂断新通话）。
- `level` 是**状态包络**，不是真实电平：适配器不转发 rms，UI 用 `state` 驱动 6 根竖条。不要为此另开 `AnalyserNode`。

**何时复用它**
- 需要「全屏语音通话」时：页面 `useVoiceCall()` + `<CallOverlay {...voiceCall} />`，参考 `practice/chat/page.tsx:133,787`。

**反例**
- 不要把通话消息与页面消息各存一份：`hangup` 后应以 `event.report.messages` 整体替换并并入页面真源，否则同一句话在报告与列表里各有一份。
- 不要在 `CallOverlay` 内部调用本 hook（会话会被 StrictMode 的模拟卸载杀掉）。
- 不要用 `level` 做任何业务判定（它是动画包络）。

---

### 19. `src/lib/scene-learning/useVoicePractice.ts`

**职责**：语音练习能力层——朗读（单条 / 句子级流式 / 分段重听）与发音评估。两个练习共用同一个 hook，行为完全一致；覆盖判定、证据核实等编排逻辑不进这里。

```ts
export function useVoicePractice(profile: SpeechProfile = {}): {
  /** 播放服务端已生成音频的 AI 回复（单条）。 */
  playUrl: (audioUrl: string, id: string, rate?: number) => void
  /** 文本 → TTS 合成 → 自动播放（未预生成音频的链路）。 */
  speak: (text: string, id: string, rate?: number) => Promise<void>
  /** 按序播放一条消息已合成好的分段录音（重听），完全不碰合成。 */
  playSequence: (urls: readonly string[], id: string) => void
  /** 启动句子级流式朗读流水线，返回 Narration 控制器交给 runStreamingNarration 驱动。 */
  startStreaming: (
    onText: (fullText: string) => void,
    options?: {
      onSegments?: (urls: readonly string[]) => void
      owner?: string
    },
  ) => Narration
  /** 停止全部播放并作废在途合成/预取；同时清 playingId 与 loadingId。 */
  stop: () => void
  /** 发音评估：references 为空时用识别文本自对齐，有值时按跟读目标对齐。 */
  assess: (input: PronunciationAudioInput & { references?: string[] }) => Promise<
    Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'> | null
  >
  playingId: string | null
  loadingId: string | null
}

// SpeechProfile 来自 ./tts-client，此处复用而非重定义：
//   voice?: string; difficultyLevel?: DifficultyLevel
```

**四个播放入口各自负责什么（选错就是「重听只有第一句」这类 bug）**

| 入口 | 何时用 | 是否合成 | 身份（key / owner） |
|------|--------|----------|---------------------|
| `playUrl(url, id, rate)` | 服务端已给 `audioUrl`（如开场白） | 否 | `key = owner = id` |
| `speak(text, id, rate)` | 只有文本、没有预生成音频 | 是（`ensureSpeechUrl`，命中缓存不再请求） | `key = owner = id` |
| `startStreaming(onText, { owner, onSegments })` | LLM 流式回复，边出字边朗读 | 是（逐句并发合成，上限 3） | `key = owner + ':' + playSeq`，`owner` 恒定 |
| `playSequence(urls, id)` | 消息已持有 `audioUrls`，点重听 | **否** | `key = id + ':' + index`，`owner = id` |

**为什么 key 与 owner 必须分开**：`speech-player` 用 `owner` 判 toggle（同一条消息正在播 → 再点=停），用 `key` 判「这是不是一个新播放实例」。一条消息切成多段 mp3 时，每段要有独立 key 才能各播各的；但它们整体只归属同一条消息。用 key 当 UI 身份，多段播放期间界面就永远对不上——这正是「点了没反应」的由来。

**profile 必须由页面显式传入**：难度决定语速，属于「这次练习的属性」而不是文本属性。`useVoicePractice({ difficultyLevel })` 一路传到合成请求与缓存键（`speechProfileKey`），缺了它切难度会命中旧语速的音频。

**挂载即预热**：`useEffect(() => void warmUpSpeech(voice), [voice])`。Azure 合成耗时几乎全在握手（首包 1.3–7.7s，复用连接 0.27–0.47s），页面刚打开是纯空档。

**朗读开关由页面解析，缺省即开启**：对话页读 `?voice`，只有 `?voice=false` 才不创建 narration。旧写法只认 `=== 'true'`，于是刷新、收藏、从历史记录重进（都没有 query）会静默退回 false——回复照常出字却一声不响。少一个参数不等于用户选择了关闭。

**stop 契约（v1.19）**：`stop()` 递增播放令牌与语音代际、abort narration、`stopSpeech()`，并同时清 `playingId` 与 `loadingId`。`speak` / `startStreaming` 在 `await ensureSpeechUrl` 之后检查代际，代际已变则不再播放、不再写回；撤销后晚到的分段不得开播。

**何时复用它**
- 任何「AI 说一句 / 说一段 / 让用户重听 / 给用户打发音分」的场景。

**反例**
- 不要在页面里 `new Audio(...)` 播 AI 语音：会绕过 `GlobalAudioController` 的全局互斥与 `speech-player` 的缓存，导致两段声音叠放、同一句反复合成。
- 不要在 `startStreaming` 之外自己切句再逐句 `speak`：并发度、乱序重排、abort 语义都在 `createNarration` 里，自己拼必然漏掉其中一条。
- 不要把 `onSegments` 的结果丢掉：丢掉的直接后果是「重听只能听到第一句」，且下次重听会重新合成（重复付费）。

---

### 20. `src/lib/scene-learning/conversation/use-conversation-store.ts`

**职责**：把 `ConversationStore` 接进 React（`useSyncExternalStore`）。快照引用稳定性由 store 保证。

```ts
export function useConversationStore(store: ConversationStore): {
  snapshot: ConversationSnapshot
  appendUser: (message: ConversationMessageInput) => ConversationMessage
  appendAssistant: (message: ConversationMessageInput) => ConversationMessage
  patch: (id: string, patch: Partial<ConversationMessage>) => void
  reset: (init?: { messages?: ConversationMessage[]; maxRounds?: number }) => void
  historyForLLM: () => Array<{ role: 'user' | 'assistant'; content: string }>
  roundForRequest: () => number
}
```

**何时复用它**：页面需要「消息 + 轮次」时。用 `useState` + 同名 ref 各存一份是本轮重构要消除的核心缺陷。

**反例**：不要在页面再维护 `messagesRef` 镜像——`historyForLLM()` 与 `snapshot()` 已经是同一真源的两种视图。

---

### 20. `src/hooks/useAudioPlayback.ts`（L1，v1.51 重写）

**职责**：全局唯一的音频播放**逻辑层**——两种来源（有地址的录音 / 待合成的文本）、全局互斥、加载与播放阶段、失败可见。页面只说「这段声音属于哪个来源」，不再持有播放状态机。

**url 来源的音频分流（v1.58）**：`kind:'url'` 的音频交给 `getAudioUrl`（`lib/audioUrl.ts`）判定——**外部完整 http(s) URL（有道 CDN 等）浏览器直连，不包代理；只有自有相对路径（`COS:/…`）才经 `USE_PROXY_MODE` 走 `/api/audio/proxy`**。判定只在 `getAudioUrl` 一处，调用方（`useAudioPlayback` / `SpeakingPractice` / 学习页词汇按钮）一律传原始 URL，不各判各的。这也是「学习页词汇发音与词卡/复习册一致、都直连有道」的实现依据。

```ts
export type AudioSource =
  | { kind: 'url'; url: string | null | undefined; loop?: boolean }
  | { kind: 'tts'; text: string; profile?: SpeechProfile }

export type AudioButtonState = 'idle' | 'loading' | 'playing' | 'error'

export interface AudioPlayback {
  stateOf: (source: AudioSource) => AudioButtonState
  toggle: (source: AudioSource) => void          // 同源再点 = 停；点别的源 = 顶掉当前
  stop: () => void
  setLoop: (loop: boolean) => void               // 「循环播放」开关
  error: string | null                           // 可重试的失败提示，开播后自动清除
  activeElement: HTMLAudioElement | null         // 需要进度条时用
}

export function audioSourceKey(source: AudioSource): string | null
export function sceneAudioSource(audioUrl: string | null | undefined, text: string): AudioSource
export function useAudioProgress(): { currentTime: number; duration: number; progress: number }
```

**为什么必须是一层而不是每页一份**（三条都是本轮修掉的真实缺陷）：

1. **互斥只能落在单例上**。浏览器同时只该有一段声音。组件各自存 `playingUrl` 只能保证自己内部互斥，跨组件/跨页面必然叠音——练习页与学习页此前各写一套，词汇朗读又是第三套。
2. **状态不是二值的**。合成首包实测 1.3–7.7s，只告诉界面「谁在播」，加载期间只能二选一：假装在播（用户以为坏了）或假装没点（用户重复点）。阶段必须由播放层发布（`loading` → `playing` 由 `playing` 事件驱动）。
3. **兜底不是播放层的事**。旧 `useSceneAudio` 在录音 404 时自动切 TTS，把「录音坏了」伪装成「有声音」。现在**有录音就只播录音**，失败就显示错误态并可重试；要不要合成文本由调用方用 `sceneAudioSource` 决定（无 `audioUrl` 才合成）。

**不变量**（每条都对应一次实测故障）：

- **身份键包含全部影响声音的输入**：`audioSourceKey` = `'url:' + url` 或 `'tts:' + voice + 难度 + 文本`。少一项，切音色/难度后按钮高亮就落到错误的那一条上。
- **阶段由 `playing` 事件发布，不用 `loadedmetadata`**：前者代表「真的出声了」，后者只代表「元数据到了」。
- **停止必须走 `stopSpeech()`**，不要自己 `pause()`：`speech-player` 的模块级 `activeAudio/activeKey` 不清，下一次 toggle 会判成「还在播」。
- **迟到的合成结果必须被代数号拦住**：每次 toggle/stop 自增 `genRef`；`await ensureSpeechUrl()` 回来后代数号不等就丢弃——否则点了 B 却念 A。
- **别人开播时本地 pending 让位**：订阅到快照的 key 与本地 pending 不同，立即作废 pending（同上，防「回马枪」）。
- **非本人结算不得清别人的高亮**：`playAudioUrl` 的 `settle` 只在 `activeAudio === audio` 时才发 `onStateChange(null)`。
- **`onDone` 与 `onError` 分开**：前者推进队列，后者驱动「错误态 + 重试」；混成一个回调，失败会被当下一次正常结束。
- **单测守卫**：`MockAudio` 没有 `addEventListener`，新增监听必须判 `typeof audio.addEventListener === 'function'`。

**已接入**：`PracticeStage`（听力题「播放音频」）、`LearningStage`（逐句精学卡内：主句 / 对方说、对方可能这样答 / 我可以怎么答、换一种说法、这句的词与短语的朗读）、`phrase-detail`（大播放按钮 + 循环）、`test`（听力题）。**页面里不再渲染 `<audio>`，也没有 `audioRef`。**

**反例**
- 不要在页面里 `if (!audioUrl) return null` 把按钮藏掉：数据坏掉时用户连重试的机会都没有。
- 不要在页面里再存一份 `playingUrl` / `isAudioLoading`：那是第二份真源，跨组件互斥立刻失效。
- 不要把 `playAudioUrl` 返回的 `false` 当成「失败」——它表示「本次没有开始播放」（被 toggle 停掉），失败另行通过 `onError` 上报。

---

### 20.5 `src/components/ui/AudioButton.tsx`（L2，v1.51 新增）

**职责**：音频按钮的**唯一 UI 形态**。只接收 `state` 与 `onClick`，不持有任何播放实现，也不知道 TTS 与录音的区别。

```tsx
export interface AudioButtonProps {
  state: 'idle' | 'loading' | 'playing' | 'error'
  onClick: () => void
  label: string                     // 无障碍标签（纯图标时唯一说明）
  size?: 'sm' | 'md' | 'lg'         // 28 / 36 / 64 px
  variant?: 'icon' | 'chip'         // 圆钮 / 带文字的胶囊
  children?: ReactNode              // chip 的文字
  className?: string
  disabled?: boolean
}
```

**四态都要画出来**，这是它与旧按钮的根本差别：`idle` 播放三角、`loading` 转圈、`playing` 三根柱子起伏（`.audio-eq-bar`，纯 CSS、`prefers-reduced-motion` 下静态）、`error` 红底可重试。只用「播放/暂停」两态时，用户无法区分「在响」与「点了没反应」。

**接入方式**（页面侧只需要两行）：

```tsx
<AudioButton
  state={audio.state}
  label={audio.label}
  onClick={audio.onToggle}
/>

// 词表/短语行的 30–32px 纸面喇叭钮另用 PhraseAudioButton（外壳不同，四态字形同源于 AudioStateGlyph）
```

**反例**
- 不要再写页面内的 `AudioButton` / `SpeakButton`：两份实现必然在「加载态」「失败态」上分叉（本轮删掉三份）。
- 音频错误**按题内联**：错误文案挂在触发它的那张卡片下方（`PartnerLine` 底部），不要渲染成页面级横幅。页面级 `playback.error` 会让上一题的失败在后续每一题首屏重现，学习者会误以为当前音频也坏了。错误态按钮的 `aria-label` 改为「重试播放这段音频」，而不是「播放音频」。

### 20.6 练习页（PracticeStage）的装配规范

练习页是 `useAudioPlayback` + `AudioButton` + `practice-guidance` 三个件的装配范例，**只抄接线，不抄机制**：

```tsx
// 播放：页面只回答「这段音频属于哪个来源」
const playback = useAudioPlayback()
const audio = useMemo<AudioControls>(() => ({
  stateOf: (audioUrl, text) => playback.stateOf(sceneAudioSource(audioUrl, text)),
  onToggle: (audioUrl, text) => playback.toggle(sceneAudioSource(audioUrl, text)),
}), [playback])
```

四条不变量（每条都对应一次真实的学习中断）：

1. **反馈后不锁死输入**：失败保留原话，主按钮变「提交修改」（`attemptNo+1`），「先跳过，进入下一题」降为文字链接。清空原话再让学习者说一遍，等于惩罚愿意改的人。
2. **切题回顶、反馈滚入**：练习阶段只有一个滚动容器（`page.tsx` 给 `min-h-0`，容器带 `data-practice-scroll`）；`handleDone` 里 `scrollRef.current?.scrollTo({top:0})`，出反馈时由 `revealInScroller` 对容器做 `scrollTo`。页面不得直接调用元素的自动滚动 API。
3. **操作栏 sticky 吸底**：`sticky bottom-0` 包住「跳过 / 提交 / 下一题」，双列 `justify-between`。按钮被底部导航遮住时，学习者会以为页面卡死。
4. **文案分层**：槽位名经 `slotLabel` 转中文、判定理由经 `humanizeJudgeText` 去内部词、候选词经 `legalCandidates` 过滤。`slotTruth` / `requiredSlots` / `missingSlots` 这些标识符**永不出现在 UI 上**。

   **`slotLabel` 不是「翻译不了就显示原名」，未收录时必须换说法。** 题库的槽位名由生成模型自由命名，实测 35 种且仍在增长（`count` / `place` / `seating_preference` / `reference_object` / `dish_attribute`…），词表永远追不上。因此 `slotLabel` 的 `?? slot` 回退**只能用于内部逻辑**，任何画到屏幕上的位置都必须走下面三个入口之一：

   | 场景 | 用哪个 | 未收录时显示 |
   |---|---|---|
   | 反馈里「还没说到 X」 | `slotLabelForLearner` | `这一项` |
   | 句型支架的空位名 | `scaffoldSlotLabel(slot, i)` | `第 N 个空` |
   | 结果页题目标题 | `knownSlotLabels(slots)` | **整条丢弃**，只留题型 |

   反例（浏览器实测抓到）：句型支架标题显示「count · 还没选」、结果页显示「句型练习 · count」「自由表达 · seating_preference / position」、反馈显示「还没说到 dish_attribute」。三处都发生在 `slotLabel` 被直接用在 JSX 里。

`practice-guidance`（L0，`src/lib/scene-learning/practice-guidance.ts`）是这些文案的唯一真源：

```ts
slotLabel('seat_type')            // '座位偏好'
legalCandidates('number', ['two','four','three'], { number: 'two' })  // ['two']
roleFacts(['name'], { name: 'Smith' })   // [{ slot:'name', label:'预订姓名', value:'Smith' }]
humanizeJudgeText('与 slotTruth 中的信息一致')  // '与场景信息一致'
```

反例（本轮修掉的）：页面各处自己写 `missingSlots.join('、')`，于是「没说到：seat_type」直接出现在学习者眼前；候选词原样渲染，选出 `booth` / `four` 后被判错——那是 App 自己给的词。
- 不要把 `isPlaying`/`isLoading` 两个布尔传进来：它们可以同时为真，也可以都不为真，无法表达四态。
#### 结果页（完成态）的装配

`PracticeStage` 的 `finished` 分支是三题型的**结果视图**，不是第四个渲染器：它只读 `score`、`answers`、`results`，不发请求、不碰播放层。三条约束：

1. **两个出口并排，不叠放**：左「补练这 N 题」`basis-2/5`、右「开始 AI 对话」`flex-1`，同一条 `flex` 行。次要动作用白底描边，主要动作填色；未达门槛时主要动作 `disabled` 置灰但**保留原位**（见 `00-core` 7.2.1）。
2. **底栏在滚动容器之外**：`data-practice-scroll` 的兄弟节点，`flex-none`；放进滚动容器里，题多的时候按钮会被内容和底部导航挤走——这正是上一轮「答完题按钮被遮住」的根因之一。
3. **文案分工**：通过率与门槛刻度由 `derivePracticeScore` 给；槽位名走 `slotLabel`；每题的「可以这样说」由 `questionAnswerHint` 返回 `{ label, value }`**结构化对象**，标签文案不在页面里拼字符串。

反例（本轮改掉）：把 `正确目的：xxx` 整串拼在 helper 里返回，界面只能原样塞进 `<p>`，于是同一句话既是标签又是内容，换版式就得回来改 helper。

#### 四屏统一视觉语言（角色选择 / 对话练习 / 逐句精学 / 复盘）

四屏与结果页共用一套「先给结论、再给动作」的语言。新增练习类页面时照这套写，不要各调各的：

| 元素 | 规格 | 为什么 |
|---|---|---|
| 卡片 | `rounded-[20px]` 白底 + 极浅投影 | 与结果页同一张卡；圆角不一致会被读成两种组件 |
| 小标签 | `text-[11px]` `#9AA1AF` | 标签是注解不是内容，比正文低一档即可，不要再上蓝色 |
| 主次动作 | 横向一行：次要 `basis-2/5` 白底描边、主要 `flex-1` `#4F7CF0` 填色，同 `h-12 rounded-[15px]` | 上下叠放时主按钮离拇指更远，且多占一行高度 |
| 结论字号 | 分数 `text-[50px]` / 标题 `text-[19px]` `#16233A` | 一屏内先读到数字与判断，再读解释 |
| 底色 | 页面 `#F2F4F8`，分隔条 `#E4E9F2` | 与 `#FAFBFC` 渐变区分：练习页是「任务页」，用平底色 |

**吸底栏与滚动容器的两条硬约束**：

1. 底栏 `sticky bottom-0` 必须与滚动容器**底边齐平**：容器不能带 `pb-*`，否则 `bottom:0` 停在 padding 上沿，栏底与容器底之间会露出一条缝（`LearningStage` 本轮就是 `pb-32` + `h-16` spacer 叠出了近 200px 空白，看起来像内容没加载完）。让位只靠栏前那段 `aria-hidden` 的 spacer（高度 ≈ 栏高）。
2. 底栏前必须有 spacer：sticky 元素的可见区止于它自己的顶边，没有 spacer 时最后一行说明（`usageNote`）永远被压在栏下半截。

#### 答题三视图的视觉规格（听力 / 产出 / 已答反馈）——**A 单卡流**

「不好看」的根因通常不是配色，而是**信息密度与视觉层级错配**：一屏由四五张一样白、一样圆、一样投影的卡堆成（情境卡、对方说卡、句型卡、提示条、输入卡），视觉权重没有分层 → 眼睛落下去找不到「现在该做什么」。改版只重排内容、不换风格：**一道题 = 一张白卡，卡内用 1px 分隔线（`#F0F2F7`）分段**，分层靠分隔线 + 字号梯度。

| 位置 | 规格 | 反例（本轮改掉） |
|---|---|---|
| 卡片 | 整题一张 `rounded-[20px]` 白卡 + 轻投影；卡内段落用 `border-t border-[#F0F2F7]` 分隔 | 每题 4–5 张同权重白卡，读者找不到主次 |
| 题型行 | 卡内顶部：左 `#{TYPE_LABEL}` 小胶囊（`bg-[#EEF3FF] text-[#4F7CF0]`），右「可以重听」/ 提示次数 | 题号与题型只在顶部进度条里，卡内看不出这是什么题 |
| 听力播放 | 卡内 `mt-3` 的 `rounded-[14px] border-[#E9EFFB] bg-[#F7F9FE]` 行式播放条（`size="md"` 圆钮 + 两行说明） | 居中大播放键独占一张卡，占掉半屏 |
| 原文揭示 | 作答后 / 录音 error 时：`对方说 —— 播放(chip)` 标题行 + `text-[17px]` 正文 + 中文 | 原文默认可见 → 听力退化成阅读 |
| 选项 | 行式（不是四个圆角块）：行首序号圆标 A/B/C/D + 行尾单选圈；三态——答对 ✓ 绿 `#2E9E6B`、选错 ✗ 红 `#D0685F`、其余 `opacity-50` | 四个同权重白条，答完看不出哪条正确 |
| 判定反馈 | 长在**同一张卡里**：`mt-3 border-t border-[#F0F2F7] pt-3` + 圆标 + 「听对了 / 这次没听对」/「信息传达到位 / 还差一点」 | 反馈另开一张卡，读者要找「结论说的是哪道题」 |
| 产出卡序 | 题型行 → 情境（+ 你要说清 chips）→ 对方说 → 照着句型（虚线「待填」+ 候选 chip）→ 提示批注 → 你的回答 → 判定 | 五块并列，输入框被挤到第二屏 |
| 句型支架 | 「用这句话填进回答框」仅在 `slotsReady` 时出现（不再常驻一个灰死的禁用条） | 常驻禁用按钮，像功能坏了 |
| 提示 | 入口在题型行右侧（`提示 0/2 · 要一点提示`）；内容用左竖线批注（`border-l-2` + 浅底） | 另起一段「还不确定怎么说？」+ 重复的提示入口 |
| 语音输入 | `rounded-[16px] border-[#E9EFFB] bg-[#F7F9FE]` 行式：`h-12 w-12` 圆钮 + 一行说明 | 居中大按钮独占一张卡 |
| 操作栏 | `sticky bottom-0 mt-auto`；两栏同高 `h-11` `rounded-[15px]`，次要 `basis-2/5` 白底描边、主要 `flex-1` 填色 | `rounded-full` 不等高；`mt-auto` 缺位时栏浮在半空 |
| 题头进度 | 「**1** / 4 题 · 听力理解」+ 分段小条（`h-[3px]`，已过 `#4F7CF0`、未过 `#E4E9F2`） | 单条 progress 看不出还剩几题 |

三条附带约束：错误态文案**按题内联**（跨题残留的全局错误会挂到下一题上）；空输入禁用必须由 `disabled` 与样式同源表达，不能只把按钮置灰却仍可点；内容不足一屏时操作栏靠 `mt-auto` 贴底（`sticky bottom-0` 单独用只会在内容后面停住），此时不需要栏前 spacer（内容超高时滚动区仍有尾部空白由容器底部 padding 之外的 spacer 负责，见上两条）。

---

## L0 纯能力层（scene-learning）

### 21. `src/lib/scene-learning/speech-player.ts`

**职责**：单条音频播放的唯一真源——合成 URL 缓存、全局播放互斥、播放状态归属。模块级状态（非组件 state），所以切页不丢缓存、不需要每个页面重写一份 `playAudio`。

```ts
export function getCachedSpeechUrl(text: string, profile?: SpeechProfile): string | null
export async function ensureSpeechUrl(text: string, profile?: SpeechProfile): Promise<string | null>
export function stopSpeech(): void
export function isPlayingOwner(owner: string): boolean

export interface PlayAudioOptions {
  /** 播放实例身份：同一 key 再次播放视为 toggle 暂停。 */
  key?: string
  /** 界面归属身份：这条音频属于哪条消息 / 哪个条目。 */
  owner?: string
  rate?: number
  loop?: boolean
  onStateChange?: (playingOwner: string | null) => void
  onDone?: () => void
  /** 加载/解码/格式不支持/被拦截；与 onDone 分开，失败态要可重试。 */
  onError?: (reason: 'unsupported' | 'network' | 'blocked' | 'unknown') => void
}

export function playAudioUrl(url: string, options?: PlayAudioOptions): boolean
export function resetSpeechPlayerForTest(): void

/** 播放阶段快照：全局唯一，useAudioPlayback 用 useSyncExternalStore 订阅。 */
export type AudioPhase = 'loading' | 'playing'
export interface PlaybackSnapshot {
  key: string
  owner: string
  phase: AudioPhase
  /** 真正承载播放的元素，进度类 UI 直接挂监听。 */
  element: HTMLAudioElement
}
export function subscribePlayback(listener: () => void): () => void
export function getPlaybackSnapshot(): PlaybackSnapshot | null
export function setPlaybackLoop(loop: boolean): void
```

**阶段发布**：`playAudioUrl` 一开始就发布 `phase: 'loading'`，收到元素的 `playing` 事件后改发 `'playing'`，结束/失败发布 `null`。加载态与播放态是两种界面事实，不能合并（否则数秒的合成等待期无法向用户交代）。`stopCurrentAudio()` 必须同时发布 `null`，否则停止后快照会停留在 `playing`。

**owner 与 key 的身份区别**

| 概念 | 回答的问题 | 默认值 | toggle 判据 |
|------|-----------|--------|-------------|
| `key` | 「这是不是同一个播放实例」 | `url` | 否 |
| `owner` | 「这条音频属于哪个界面实体」 | `key` | **是** |

`playAudioUrl` 的 toggle 判据是 `activeOwner === owner && activeAudio && !activeAudio.paused`：同一归属正在播 → `stopCurrentAudio()` 并返回 `false`（表示「本次没有开始播放」）。

**为什么 toggle 必须能在启动队列之前问出来**：`isPlayingOwner(owner)` 是给 `playSequence` 用的。重听一条消息是「先建队列再播」，若等到 `playAudioUrl` 内部才判，队列的 `stopSpeech()` 早已把身份清掉，第二次点击就变成「从头再播一遍」而不是「停下来」。

**缓存键**：`speechProfileKey(profile) + '\u0000' + text.trim()`——声音属性（音色 + 难度）+ 文本。难度不进键，切难度就会命中旧语速的音频。

**何时复用它**：所有音频播放。包括用户自己的录音回放（`recordingUrl`）——同样应该走这里以获得互斥。

**反例**
- **不要 `new Audio(url)`**。页面侧已全部收敛：`ActiveChatView` / `TestAnalysis` / `UtteranceAnalysisSheet` 都改走 `playAudioUrl`。仅剩两处实现本体内部的实例化——`speech-player.ts:125`（本模块自己）与 `useSpeechRecognition.ts:1245`（录音回放自持），不要拿它们当页面范例。
- 不要在这里做排队：多句按序播放是 `createNarration` / `createSpeechQueue` 的职责，本模块只管单条。

**字节预取（`src/lib/scene-learning/audio-bytes.ts`）**

合成返回的是 URL，不是字节。浏览器要等 `new Audio(url)` 那一刻才发 GET，于是「上一段播完 → 下一段出声」之间固定夹一次网络往返；而合成就绪通常比播放早数秒，那段时间字节一直没动。`ensureSpeechUrl` 因此在合成成功后**不 await** 地调一次 `prefetchAudioBytes(url)`，把字节取成 blob；`playAudioUrl` 只做同步取用（`getPrefetchedAudioBytes(url) ?? url`）。

```ts
export interface AudioBytesOptions {
  /** 条目上限，默认 60。 */
  maxEntries?: number
  /** 字节上限，默认 4MB。 */
  maxBytes?: number
  /** 该 blob 是否正在播放；淘汰时跳过。 */
  isActive?: (blobUrl: string) => boolean
}

export function prefetchAudioBytes(url: string, options?: AudioBytesOptions): Promise<string | null>
export function getPrefetchedAudioBytes(url: string): string | null
export function clearAudioBytesCache(options?: Pick<AudioBytesOptions, 'isActive'>): void
export function audioBytesCacheSize(): number
```

四条不变量：

1. **只预取同源 `/api/`**。COS / 跨域会被 CORS 拒绝，`blob:` / `data:` 本来就在本地。
2. **不在播放时补取**。`playAudioUrl` 未命中就退回原 URL——在那里补 fetch 等于同一份字节下两遍。
3. **淘汰不得 revoke 正在播的 blob**。`isActive` 由 `speech-player` 注入（当前 `activeAudio.src` 比对）；全都在播时宁可暂时超限。
4. **blob URL 只活在预取缓存里**。绝不写进 `audioUrls` / conversation-store，否则持久化的是会话结束即失效的地址。

> 与 `speech-player` 的分工：它仍是唯一 `new Audio` 的地方，负责播放与否；本模块不碰媒体元素，只管字节的取、存、淘汰。

**首尾静音裁切（`src/lib/scene-learning/audio-trim.ts`）**

句间停顿有两个来源，必须分开看：网络/排队（传输层）与音频自带的静音（内容层）。实测同一批音频预取前后接缝都是 14–28ms，而 Azure TTS 每段固定输出 **~0.17s 头静音 + ~0.78s 尾静音**，多段拼接时原样累加——每段 ≈0.95s 的空档就是用户听到的「句子中间断了一下」。只修传输层不会改变听感。

所以裁切不猜固定时长：预取拿到字节后解码成 PCM，按能量阈值找真实有声区间，结果随 blob 一起缓存。

**但静音不能裁光**：余量同时承担「保护爆破音」和「句间停顿」两件事。只留 0.02/0.05 时，两段之间只剩 0.07s，听感比原来的 0.95s 空档更差——句子连成一串。真正的参照是真人换气：句内停顿实测 0.32–0.35s，句间应明显更长。因此默认取句首 0.15s + 句尾 0.45s，接缝约 0.60s；想更紧或更松只调这两个值，不要去改阈值。

```ts
export interface AudioTrim { start: number; end: number }

export interface SilenceBoundsOptions {
  threshold?: number    // 默认 0.01 ≈ -40dB
  leadPadding?: number  // 默认 0.15s（句首保留，避免抢拍）
  tailPadding?: number  // 默认 0.45s（句尾保留，与下段 0.15s 合成约 0.60s 换气）
}

export function detectSilenceBounds(samples: Float32Array, sampleRate: number, options?: SilenceBoundsOptions): AudioTrim
export async function decodeMonoSamples(bytes: ArrayBuffer): Promise<{ samples: Float32Array; sampleRate: number } | null>
```

播放侧（`playAudioUrl`）只做两件事：`loadedmetadata` 后跳到 `trim.start`；`currentTime >= trim.end` 时主动 `settle()` 进下一段。收尾用 rAF 逐帧检查（误差一帧），`timeupdate` 作为后台标签页 rAF 被节流时的兜底（~250ms）。**只对预取过的 TTS 音频生效**——录音回放没有 trim，行为完全不变。

> 为什么首段也要预取：首段的尾静音同样会变成第 1→2 段之间的空档。重听链路（`playSequence`）因此对首段做一次**有上限**的等待（`FIRST_SEGMENT_WAIT_MS = 250`，预取先完成就先开播），并用播放代际 token 作废被新点击顶替的那一轮。

---

### 22. `src/lib/scene-learning/speech-queue.ts`

**职责**：多段 URL 的按序调度（入队 / 自动接续 / 清空）。与 `speech-player` 的「怎么播」正交；纯逻辑 + 依赖注入，无 DOM 依赖。

```ts
export interface QueuePlayerOptions {
  play: (url: string, onDone: () => void) => boolean
  clearCurrent: () => void
  /** 队列自然播完（待播为空且最后一段已结束）时调用一次。 */
  onDrained?: () => void
}

export interface SpeechQueue {
  enqueue: (url: string) => void
  clear: () => void
  size: () => number
  isPlaying: () => boolean
}

export function createSpeechQueue(options: QueuePlayerOptions): SpeechQueue
```

**为什么需要 `onDrained`**：逐段回调只知道「这一段完了」，说不出「整条消息播完了」。上层要维持「这条消息正在播」这一个状态跨越所有分段，就必须有整体终点。

**代数隔离**：`clear()` 会让 `generation++`，旧 `onDone` 回调因此失效——防止上一轮队列的迟到回调提前推进新队列。

**何时复用它**：一条消息有多段音频需要连续播放时。当前 `useVoicePractice.playSequence` 与 `createNarration` 内部各建一个。

**反例**：不要用 `await play(); await play()` 串行手写队列——没有 clear 语义，切页/打断后会继续播下一段。

---

### 23. `src/lib/scene-learning/streaming-narration.ts`

**职责**：流式朗读编排层。把「LLM 文本流 → 句子 → TTS → 播放」的依赖方向固定下来：**合成并发（上限 3）、入队严格按句序**。

```ts
export interface NarrationOptions {
  /** 一句文本 → 可播放 URL；返回 null 表示合成失败（跳过该句）。seq 是句子序号（从 0 起）。 */
  synthesize: (sentence: string, seq: number) => Promise<string | null>
  play: (url: string, onDone: () => void) => boolean
  clear: () => void
  onDrained?: () => void
  /** 打字机上屏：参数是累积全文。 */
  onText?: (fullText: string) => void
  segmenter?: SegmenterOptions
  /** 并行合成上限；1 等价于旧的串行行为。 */
  maxConcurrent?: number
}

export interface Narration {
  push: (chunk: string) => void
  finish: () => Promise<void>
  abort: () => void
  isAborted: () => boolean
}

export function createNarration(options: NarrationOptions): Narration
```

**为什么合成必须并发**：实测单句合成耗时与本句播放时长同量级（短句 0.9–3.3s 合成 / 1.9s 播放，中句 1.1–3.7s / 2.7s，长句 2.0–7.7s / 5.4s）。串行时第 N 句只能在第 N-1 句合成完后才开始，余量只剩「播放时长 − 合成耗时」，Azure 首包抖动一吃就断流。并发后所有句子在文本到达时同时开始合成，第 1 句开播时后面几句通常已就绪。

**并发带来的乱序如何解决**：`seq` 是入队顺序的唯一真源，`ready: Map<seq, url>` 做 reorder buffer，`flushInOrder()` 在缺口处停下等前一句。**任何按完成顺序记录的收集都会把第 2 句排到第 1 句前面。**

**`DEFAULT_MAX_CONCURRENT = 3`**：一次 AI 回复通常 1–3 句；再高只会让服务端连接池排队，把首句挤到后面。

**何时复用它**：任何「边出字边朗读」的流式回复。

**反例**
- 不要用 `synthesize` 的 `seq` 之外的下标（比如 `push` 计数）记录顺序：`push` 在 abort 后仍可能到达。
- 不要跳过 `abort()` 直接切页面：`abort` 会清 waiting/ready/queue 并释放 `finish` 的等待者。

---

### 24. `src/lib/scene-learning/streaming-narration-client.ts`

**职责**：客户端胶水——读 SSE 文本流、喂给 `Narration` 流水线、回调页面。只处理 React 生命周期，不重复实现切句/合成/播放。

```ts
export interface StreamCallbacks<T = { message: string; isEnd: boolean; isComplete?: boolean; round?: number }> {
  onDone: (result: T) => void
  onError?: (message: string) => void
}

export async function runStreamingNarration<T = { message: string; isEnd: boolean; isComplete?: boolean; round?: number }>(
  response: Response,
  callbacks: StreamCallbacks<T>,
  narration: Narration,
  signal?: AbortSignal,
): Promise<void>
```

**事件契约**：`delta` 的 `event.data` 是**原始文本**（不是 JSON），直接 `narration.push(event.data)`；`done` 与 `error` 的 data 是 JSON，分别 `parseEventData` 后回调。流结束后 `await narration.finish()`；若 `signal.aborted` 则 `narration.abort()`。

**何时复用它**：拿到任意 SSE `Response` 后驱动朗读。页面不再直接调用——统一经 `useChatStreamTurn`（`src/lib/chat/useChatStreamTurn.ts:77`）间接使用。

**反例**：不要自己 `response.body.getReader()` + 手写 `\n\n` 切分——多字节中文会被 chunk 边界切断，见下一条。

---

### 25. `src/lib/scene-learning/sse-client.ts`

**职责**：SSE 协议解析（纯函数 + 流读取）。HTTP chunk 会在任意位置切断文本，所以解析必须是有状态的：累积 buffer → 提取完整事件 → 保留残片。

```ts
export interface SSEEvent { event: string; data: string }
export interface SSEParseResult { events: SSEEvent[]; rest: string }

export function parseSSEChunk(buffer: string, chunk: string): SSEParseResult
export async function readSSEStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void>
export function parseEventData<T = unknown>(data: string): T | null
```

**实现要点**：`\r\n` 与 `\r` 先归一化为 `\n`，再按 `\n\n` 切事件；`:` 开头的行为心跳注释被忽略；流结束时 `decoder.decode()` 冲刷尾部被切断的多字节字符（中文标点），最后一段无空行结尾的 buffer 也会被解析。

**何时复用它**：任何 SSE 消费方。**页面里不要出现 `getReader()` 或 `fetch` 后手写流解析。**

**反例**：不要用 `response.text()` 等整段——流式的意义就是逐字上屏；也不要在 `onEvent` 里做重活，它跑在读循环里。

---

### 26. `src/lib/scene-learning/conversation/conversation-store.ts`

**职责**：一次练习会话的唯一消息/轮次真源。不依赖 React/DOM，可在页面、适配器、单测中复用。

```ts
export interface ConversationMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  audioUrl?: string
  audioUrls?: string[]
  pronunciationAssessment?: PronunciationAssessmentResult
  recordingUrl?: string
  utteranceAnalysis?: UtteranceAnalysis
  isAnalyzing?: boolean
}

export interface ConversationSnapshot {
  messages: ConversationMessage[]
  /** 已完成的用户轮次；开场白不计轮。 */
  round: number
  maxRounds: number
}

export interface ConversationStore {
  snapshot(): ConversationSnapshot
  historyForLLM(): Array<{ role: 'user' | 'assistant'; content: string }>
  roundForRequest(): number
  appendUser(message: ConversationMessageInput): ConversationMessage
  appendAssistant(message: ConversationMessageInput): ConversationMessage
  patch(id: string, patch: Partial<ConversationMessage>): void
  subscribe(callback: () => void): () => void
  reset(init?: { messages?: ConversationMessage[]; maxRounds?: number }): void
}

export const DEFAULT_MAX_ROUNDS = 7
export function createConversationStore(init?: ConversationStoreInit): ConversationStore
```

**不变量 1：`round ≡ 用户发言条数`（且夹在 `[0, maxRounds]`）**

`round` 不是可写状态，而是 `messages` 的派生量：

```ts
function countUserRounds(messages: ConversationMessage[]): number {
  return messages.reduce((n, m) => n + (m.role === 'user' ? 1 : 0), 0)
}
```

这样 `setRound`/`incrementRound`/`patch({role})` 都不可能绕过不变量——唯一能改变轮次的入口就是 `appendUser`（它唯一能增加 user 消息）。`patch` 内部显式剔除 `id` 与 `role`。

**不变量 2：`appendUser` 有写入侧硬上限**

```ts
if (role === 'user' && state.round >= state.maxRounds) {
  throw new RangeError('ConversationStore.appendUser: 已达到轮次上限，拒绝收录新发言')
}
```

上限是**写入侧硬约束**，不是渲染侧的好意：第 `maxRounds + 1` 条用户发言直接抛错，任何 UI 分支漏判都无法把它写进会话（报告因此不会出现 7/7 却 8 条发言）。

**`roundForRequest()` 返回 `Math.max(1, state.round)`**：调用方必须「先 `appendUser`（同步计轮）再发请求」，此时 `round` 就是本轮序号，**不能再 +1**——否则服务端以为少了一轮，7 轮上限提前一轮触发（只能聊 6 轮）。

**何时复用它**：任何多轮对话。文字输入与语音通话只是两种输入形态，消息与轮次不能各存一份。

**反例**
- 不要在 `appendUser` 外面再判一次上限就当安全了：判完到写入之间还有 await，第 7 句流式期间仍可能发出第 8 句。
- 不要用 `reset` 做「重新加载同一会话」——它是彻底替换，会丢分析/发音等补丁字段。
- 不要用 `patch` 改 `role` 或 `id`：会被静默忽略（不报错），排查时极易误判。

---

### 27. `src/lib/scene-learning/utterance-context.ts`

**职责**：单句分析的**上下文唯一真源**——判断一句话得不得体、说清楚了没有，只取决于五件事：说话人是谁、对方是谁、要达成什么交际目的、在什么场景、对方听到后的反应。三条入口（子场景 / 自由练习 / 开放测试）必须用同一份结构，否则口径漂移。

```ts
export interface DialogueContext {
  sceneContext?: string
  userRole?: string
  aiRole?: string
  dialogueGoal?: string
  difficultyLevel?: string
}

export interface AnalyzeUtterancePayload extends DialogueContext {
  userText: string
  aiMessage?: string
  aiResponse?: string
  conversationHistory?: { role: string; content: string }[]
  pronunciation?: PronunciationAssessmentResult
  pronunciationBasis?: 'self' | 'target'
  recordingUrl?: string
}

export interface HistoryWindowOptions { recent?: number; keepLeading?: number }

export function selectHistoryWindow<T extends { role: string }>(messages: T[], options?: HistoryWindowOptions): T[]
export function labelForRole(role: string, context: DialogueContext): string
export function formatDialogueForPrompt(history: { role: string; content: string }[], context: DialogueContext): string
export function buildAnalyzePayload(input: BuildPayloadInput): AnalyzeUtterancePayload
export function buildPayloadForMessage(input: BuildPayloadForMessageInput): AnalyzeUtterancePayload | null
export function difficultyRubric(level?: string): string
```

**载荷组装口径**
- `buildPayloadForMessage`：上下文 = 「它之前的全部历史」+「它之后对方的第一句回应」。`aiMessage` 取历史里最后一条 assistant，`aiResponse` 取之后第一条 assistant。
- `selectHistoryWindow`：默认 `recent = 8`、`keepLeading = 1`。**两端都保留**——身份通常在第一条开场白里交代，而「刚才聊到哪」在末尾。旧实现只 `slice(-4)`，第 5 轮起开场白被切掉，模型再也看不到身份。
- `formatDialogueForPrompt`：历史带角色名（`AI（前台）` / `学习者（顾客）`），而不是「用户/AI」两个干瘪标签。
- `difficultyRubric`：三档不同尺子（easy 只要求听懂；medium 要求语法正确、表达自然；hard 要求语域得体、接近母语者）。

**何时复用它**：任何要发起单句分析的地方。页面**不允许**自己拼 `sceneContext`、自己截历史。

**反例**
- 不要传已截好的窗口进 `buildAnalyzePayload`：窗口策略是这一层的唯一真源，`history` 要传全量。
- 不要用 `ai-dialogue` 返回的内联 `evaluation` 冒充分析结果：那是覆盖判定用的，不是单句分析。它经 `TurnResult.evaluation` 搬运到 L4，单句分析一律走 `analyzeUtterance`。

---

### 28. `src/lib/scene-learning/utterance-analysis-client.ts`

**职责**：单句分析与发音评估的网络能力层（单一真源）。formData 拼装 + 结果解析只在这里做一次。

```ts
export type { AnalyzeUtterancePayload }

export async function analyzeUtterance(payload: AnalyzeUtterancePayload): Promise<UtteranceAnalysis | null>

export interface PronunciationAudioInput {
  pcmBlob: Blob
  transcript: string
  playableUrl?: string
  /** 跟读目标句列表；为空时用识别文本自对齐（自由回答）。 */
  references?: string[]
  /** 这段 PCM 的实际采样率（默认 16000）。 */
  sampleRate?: number
}

export async function requestPronunciationAssessment(
  pcmBlob: Blob,
  referenceText: string,
  sampleRate = 16000,
): Promise<{ success: boolean; recognizedText?: string; assessment: PronunciationAssessmentResult | null; error?: string; status?: number }>

export function toPronunciationAssessment(result: any): PronunciationAssessmentResult | null

export async function assessPronunciationFromAudio(
  input: PronunciationAudioInput,
): Promise<Pick<UtteranceAnalysis, 'pronunciation' | 'pronunciationBasis' | 'recordingUrl'> | null>
```

**幂等与降级口径**
- `analyzeUtterance`：失败返回 `null`（不抛），调用方据此决定是否降级，保证主对话流程不被分析接口拖垮。
- 幂等由**调用方**保证：已有真实结论不重复请求；`evaluated === false` 允许重试。能力层不做缓存。
- `assessPronunciationFromAudio`：`pcmBlob.size < MIN_PCM_BYTES_FOR_ASSESSMENT`（`10 * 1024`）时跳过评估，只回 `{ recordingUrl }`；接口失败也只 `console.warn` 并返回 base——发音评估永远不能阻塞主流程。
- 对齐基准：`references` 为空 → 用识别文本自对齐（`basis='self'`）；非空 → `pickPronunciationReference` 选词级重合率 ≥ 0.8 的目标句（`basis='target'`）。
- `sampleRate` **必须由采集端上报**：`AudioContext({sampleRate:16000})` 只是「请求」，浏览器可忽略，真实值可能是 48000/44100。按 16k 解释 48k 字节 = 时长变 1/3、音高变 3 倍，评估分全错而接口仍返回 200——静默错误比报错更难发现。

**何时复用它**：所有单句分析与发音评估请求。页面里不应出现 `fetch('/api/utterance-analysis')` 或 `fetch('/api/speech/pronunciation-assessment')`。

**反例**：不要在页面里重新拼 `FormData` 调评估接口——`useSpeechRecognition` 的评估分支与这里共用 `requestPronunciationAssessment`，两条路径的字段名必须一致。

---

### 29. `src/lib/chat/undo-turn.ts`（L0，v1.19 新增）

**职责**：撤销的纯逻辑——**任意轮次**切分（末轮只是 `turnIndex` 取满的特例）、预览截断、可撤销性判定、提交模式与一轮运行的结论结构。不碰 React、不碰 store、不发请求。

```ts
export interface TurnPair { user: UiMessage; assistant?: UiMessage }
export interface SplitTurn { remaining: UiMessage[]; turn: TurnPair; removed: UiMessage[] }
/**
 * 唯一的切分原语。turnIndex 1 起 = 「第几条 user 消息」；末轮 = countUserTurns(messages)。
 * v1.28 删除 findLastTurn / splitLastTurn：末轮不是另一种切分。
 */
export function countUserTurns(messages: readonly UiMessage[]): number
export function findTurnAt(messages: readonly UiMessage[], turnIndex: number): TurnPair | null
export function splitAtTurn(messages: readonly UiMessage[], turnIndex: number): SplitTurn | null
/** user 消息 id → 轮次号；两页共用，避免各算一套轮次。 */
export function buildTurnIndex(messages: readonly UiMessage[]): Map<string, number>
export function truncateByCodePoints(text: string, maxCodePoints?: number): string
export function previewUndoTurn(turn: TurnPair, maxCodePoints?: number): { userText: string; assistantText: string }
export type SubmitMode = 'normal' | 'regenerate'
export function resolveUndoAvailability(input: UndoAvailabilityInput): UndoAvailability
export interface TurnRunOutcome {
  status: 'ok' | 'failed' | 'aborted'
  userMessageId: string
  assistantMessageId: string
  result?: TurnResult
  /** ok=result.text；failed+normal=FALLBACK_LINE；regenerate/aborted='' */
  assistantText: string
  coverageDraft?: CoverageTurnDraft
}
```

**不变量**：切分只认 user 的 id（末轮认最后一条，任意轮次认第 k 条），不认展示序号或文本；`remaining` 与 `removed` 互斥且并集等于原数组；被截断轮次及其后所有 assistant 全部计入 removed；assistant 缺失或空文本时预览与快照统一为「（无回复）」。判定优先级固定为 report_locked → loading → undoing → generating → recording → call_active → inconsistent → opening_only → enabled。

**任意轮次撤销（v1.27）**：`splitAtTurn(messages, k)` 把数组切成「前 k-1 轮」与「第 k 轮起全部」。为什么是「起全部」而不是「只切第 k 轮」：第 k+1..n 轮是在第 k 轮已发生的前提下生成的，单独删中间一轮留下的是断链历史（AI 的下一句在回答一句已经不存在的话）。所以从第 k 轮撤回，语义上必然连更晚的轮次一起消失——这一点必须写进确认层文案（见 `32），否则用户点的是「第 2 轮」却看着 2–3 轮一起没。`buildTurnIndex` 是两页共用的唯一轮次口径：不要在页面里各写一份计数（AI 页数 `messages`、练习页数 `uiMessages`，两边一旦不同源，同一个按钮在两页撤销的就是不同轮）。

---

### 30. `src/lib/chat/coverage-ledger.ts`（L0，v1.19 新增）

**职责**：覆盖证据逐轮账本。每条用户轮次记一条 `CoverageTurnRecord`（`seq/outcome/success 字段/wasHintedBefore/After/completeAfter`），派生量由 `rebuildCoverageLedger` 从零重放；撤销 = `truncateCoverageTo` 保留前 k-1 条后重建，**禁止减一**。

```ts
export function emptyCoverageLedger(): CoverageLedger
export function rebuildCoverageLedger(records: readonly CoverageTurnRecord[]): CoverageLedgerState
export function appendCoverageTurn(ledger: CoverageLedger, draft: CoverageTurnDraft): CoverageLedger
/** 唯一的截断原语：keep = turnIndex-1；越界或非整数返回 null。撤销最后一轮 = turnIndex 取记录数。 */
export function truncateCoverageTo(ledger: CoverageLedger, turnIndex: number): { ledger: CoverageLedger; removed: CoverageTurnRecord[] } | null
export function diagnoseCoverageLedger(records: readonly CoverageTurnRecord[], userMessages: readonly { id: string }[]): string | null
```

**重建规则**：success 只认第一次出现的 qaId，`turnCount += 1`，`wasHinted = wasHintedAfter`，`isComplete = completeAfter`；failed 不合并覆盖、不增 turnCount、`wasHinted = true`；aborted 不合并覆盖、不增 turnCount、`wasHinted = wasHintedAfter（=before）`。success 的 `assistantMessageId / wasHintedAfter / completeAfter` 全部必填，缺失时 `append` 抛错；failed/aborted 的覆盖字段强制清空。越界/非整数返回 null 且不修改账本；调用方若要用 id 校验目标轮，自行比对 `records[k-1].userMessageId`。

`truncateCoverageTo(ledger, k)` 保留前 k-1 条后**从零重放**，不是从派生量里做减法。`k = records.length + 1` 是 no-op（返回原账本、`removed = []`）；`k <= 0`、`k > length + 1` 与非整数返回 null。

**只有一个截断原语（v1.27 删除 pop/restore）**：`popCoverageTurn` 与 `restoreCoverageTurn` 已删除。前者退化成 `truncate(k = records.length)`；后者只在「弹出后需要原位放回」时有用，而多轮截断的回滚形态是**整体放回**（`restoreTruncated(removed)` 在 `useCoverageLedger` 里重建 `kept + removed` 后重放），不需要按 seq 逐条校验。保留两套入口只会让「末轮」与「任意轮」的语义慢慢分叉——这正是本轮改造要消除的那种重复。原来 pop 的 `expectedUserMessageId` 校验改由调用方对比 `records[turnIndex-1].userMessageId` 完成，等价且对任意轮成立。

---

### 31. `src/lib/chat/useCoverageLedger.ts` + `useUndoLastTurn.ts`（L1，v1.19 新增）

**useCoverageLedger**：账本唯一真源。返回 `records/derived/reader/commitTurn/truncateTo/restoreTruncated/alignmentError`（`truncateTo(k)` 返回被删记录供失败回滚；`restoreTruncated(removed)` 整体还原）；`reader` 是 ref 的同步视图，同一 tick 组装请求必须读它，不能读渲染闭包。页面不得再保留 coverageRef / wasHintedRef / userTextByQaRef / turnCount 四份缓存。

**useUndoLastTurn**：单飞协调器。`confirmUndo()` 先检查 `undoingRef`，再同步重读 `readAvailability().enabled`；执行期间 `undoing=true`，异常复位。适配器 `applyUndo` 返回快照表示成功、null 表示未删除任何东西（原子性由适配器保证）。

**useUndoToast（v1.29 收窄）**：撤销提示的唯一所有者。`showUndo(snapshot)` 按 `removedTurnCount` 生成文案并起表，`clear()` 停表并清空，`notice: string | null` 是唯一对外状态。**它不再携带动作**：`error` 与「直接重新生成」按钮已于 2026-12-11 按产品要求下线——撤销后要重说，用户在输入框里直接发一次就是同一件事，多一个按钮只是把「撤销」和「重发」缝在一起，还要额外维护寿命与单飞。寿命仍保留（4s）：常驻提示会一直压在输入栏上方变成噪声；到期收起的只是提示，原话（键盘输入态）仍在输入框里。

**`UndoSnapshot` 只有两个字段（v1.29）**：`turnIndex`（落点）、`removedTurnCount`（这一次一共删掉几轮，数 `removed` 里的 user 消息条数）。提示文案据 `removedTurnCount` 在「已撤销上一轮」与「已撤销到第 N 轮」之间切换——删了 2 轮却只说「上一轮」，用户会以为另一轮是别的原因没的。不要把「删除量」与「`turnIndex` 落点」混用。曾经还带 `removedMessageIds / captureKey / captureScope / hadRecording / hadAnalysis / hadAudio` 六个字段：写侧齐全、读侧 0 处，且多轮撤销后语义就对不上（`hadRecording` 只反映目标轮，`hadAnalysis` 反映整段）。清理动作由适配器直接做，交接物不必携带「做过什么」。`userText` 也随「直接重新生成」下线一并删除——回填由适配器直接写输入框，不需要跨调用传递。

**三阶段顺序（两页共同）**：prepare 只读（切分 + 消息 id 与账本 `records[turnIndex-1]` 比对，失败零副作用）→ commit 同步无 await（先弹账本，再删真源；删除失败时 AI 走 L0 `swapMessagesWithRollback`——回写 `originalMessages` 与 `restoreTruncated` 由 `finally` 绑定，回写二次抛错也不跳过账本恢复；practice 由 store 原子性保证）→ cleanup 每步独立 try/catch（取消延迟播放、invalidate 分析、forget 译文、voice.stop、discard 语音缓冲、清本轮 ref、清界面态、条件回填 + 提示）。

**回填只在键盘输入态发生（v1.29）**：两页都持有 `inputMode`（`'voice' | 'text'`，由 `AudioInputBar` 的 `onModeChange` 上报）。撤销时只有 `inputMode === 'text'` 才把原话写回输入框。语音态下输入栏的替身是「按住说话」按钮，把文本塞进一个此刻不显示的输入框，用户看不见；等他一开口，识别结果又会覆盖它——回填不但没用，还会在 `hasDraft` 上留下一个假的「有草稿」信号。要把那句再说一遍，语音用户直接按住说即可。这也意味着**确认层不再有「输入框会被替换」的提示**（它依赖 `hasDraft`，而 `hasDraft` 已随该提示一起从 `UndoLastTurnControl` 移除）。

---

### 32. `src/components/chat/UndoLastTurnControl.tsx`（L2/L3，v1.19 新增）

```ts
export interface UndoLastTurnControlProps {
  availability: UndoAvailability
  /** 这条入口要回到第几轮开始（1 起）。不传 = 撤销最后一轮。 */
  targetTurn?: number
  /** 这一次会一起删掉几轮（含目标轮）：只参与确认层文案。 */
  removingTurns?: number
  onConfirm: (targetTurn?: number) => void
  variant?: 'action' | 'notice' | 'summary'
  className?: string
}
```

**职责**：按钮 + 确认弹层 + 禁用原因。不请求、不删除、不持会话状态。`visible=false` 不渲染（报告锁定/加载中）；`inconsistent` 文案为「当前会话状态需要刷新后才能撤销」；默认焦点在「取消」。测试选择器：`undo-turn-trigger / undo-turn-confirm / undo-turn-toast`。

**确认层刻意保持最小（v1.29）**：标题（`撤销上一轮？` / `撤销到第 N 轮？`）+ 一行说明（`这一轮的对话将被删除` / `第 N 轮及之后共 M 轮将一起删除`）+ 取消/撤销两个按钮。原来的「你说：… / AI 回复：…」预览块和「录音、发音评估、单句分析、朗读音频、目标进度」这串清单已删除：用户点的是自己刚看过的那条气泡，复述一遍不增加信息，只让每次确认多读五行字。**删除量仍然必须说**——那是用户看不出的事（点第 2 轮会连第 3–n 轮一起没），所以「共 M 轮」留在副文案里。

**弹层必须 portal 到 `document.body` 且 z-index 高于全局 tabbar（v1.20）**：tabbar 是 `fixed z-50` 且晚于页面内容渲染，同层级的确认弹层会被它盖住并吃掉点击（e2e 里表现为 `subtree intercepts pointer events` 无限重试）。这与 `CallOverlay` 用 `zIndex: 100` 的理由是同一条——阻塞式决策层必须压在导航之上。`action`（v1.25，当前两页使用的形态）与 `notice` 是同一个动作的两种位置：轮次到上限时只渲染 `notice` 那一份，否则屏幕上会出现两个一模一样的「撤销上一轮」。`action` 由 `UserMessage` 的 `actions` 插槽承载，**每一条用户气泡各挂一个**（v1.27：任意轮次撤销后不再只有最后一条有入口），与「分析这句话 / 播放我的录音」同一行、同 28px 圆形语法，名字走 `aria-label`（动作行里塞四个字会把气泡撑到换行）。因此 `undo-turn-trigger` 在页面上是**复数**：e2e 取入口必须用 `nth(turnIndex - 1)` 或 `last()`，直接 `getByTestId('undo-turn-trigger').click()` 必然 strict mode violation。

**多轮确认文案（v1.27 起，v1.29 精简）**：`removingTurns > 1` 时标题为「撤销到第 N 轮？」，副文案写「第 N 轮及之后共 M 轮将一起删除」。这不是装饰：用户点的是第 2 轮的按钮，删的却是第 2–n 轮，不写清楚就是一次意外删除。弹层的可访问名（`aria-label`）保持固定的「确认撤销上一轮」，多轮语义只走标题与正文——用 `getByRole('dialog', { name })` 断言标题会永远匹配不到。

---

### 33. `src/components/chat/ReplyIntentSheet.tsx`（L2，v1.30 新增）

```ts
export interface ReplyIntentSheetProps {
  /** 已就绪的分析结论。页面只在它非 null 时渲染本组件。 */
  intent: ReplyIntent
  /** 说话人标签（如「AI 前台」），缺省不显示。 */
  label?: string
  onClose: () => void
  /** 朗读一句建议（页面传 useVoicePractice().speak）；不传则不渲染朗读按钮。 */
  onSpeak?: (text: string, id: string) => void
  /** 正在朗读的那一句（位置键 angle.key-i）。 */
  speakingKey?: string | null
  /** 正在合成的那一句（位置键）：合成期 0.3–1s 真空档必须可见。 */
  loadingKey?: string | null
  /** 停掉当前朗读；传了朗读按钮才是 toggle。 */
  onStopSpeak?: () => void
  /** 把一句建议作为用户发言发出去；不传则不渲染发送按钮。 */
  onSend?: (text: string) => void
  /** 非空时快速发送禁用，文案即原因（透到 title / aria-label）。 */
  sendBlockedReason?: string | null
}

export default function ReplyIntentSheet(props: ReplyIntentSheetProps): JSX.Element | null
```

**职责**：`AiMessage` 的 💡 按钮展开后的面板（底部抽屉）。自上而下四块：**原句 + 中文意思**（`sourceText` / `aiTranslation`）→ 一句话说清「这条回复在等什么」（`summary.tag` 定性 + `summary.line` 点破潜台词）→ 按固定角度列可借鉴的英文句，每句带中文意思 → 每句的朗读/复制/发送动作。翻译说「对方说了什么」，这里说「对方想要什么、我怎么接」。

**为什么原句必须摆在面板里（v1.34）**：摘要讲的是「潜台词」，那是判断，不是事实。没有原句可对照时，用户只能凭记忆核对——而气泡往往已经滚出屏幕。原句与译文成对出现（`sourceText` 由 store 从请求体 `aiText` 回填，`aiTranslation` 由模型同源产出），缺任何一半都只渲染另一半，不占位。

**双语是同一块可点区域（v1.34）**：例句的英文与中文同在一个 `reply-intent-chip` 按钮里，英文 `text-sm`、中文 `text-xs` 灰字在下。做成两个可点区域会让「点哪里是复制」含糊，而复制永远只复制英文（`onCopy(slotKey, text)`）——译文是解释，不是要发出去的内容；快速发送同理只发 `pendingSend.text`，把中文发进去会被当成学习者发言再翻一次。

**入场与退场是物理阶段，不是挂载/卸载（v1.40）**：旧版点开即出现在最终位置、点关即消失——那不是抽屉，是一张贴图。抽屉的语义全在「从边缘滑进来、再滑回去」，所以组件持 `phase: 'enter' | 'open' | 'exit'` 三态：初始 `enter`（`translateY(100%)`，整体在视口外）→ 双 `requestAnimationFrame` 后 `open`（`translateY(0)`，`ENTER_MS = 260`）→ 关闭时先 `exit`（滑回 `translateY(100%)`，`EXIT_MS = 200`）再真正卸载。三条不变量：① 入场必须等**两帧**再切 `open`——单帧时浏览器常把初始样式与终态合并成一次样式计算，过渡被跳过，表现为「动画写了却不出现」；② 位移用**百分比**不用像素——抽屉高度随内容变（手风琴展开几个角度都不一样），写死像素要么滑不到底露白边、要么滑过头；③ 入场比退场慢（260 vs 200）——打开要看清内容，关闭只想它快点让开。
**`requestClose` 是唯一关闭入口（v1.40）**：遮罩、X、`Esc`、拖拽过阈值、发送后收起，五条路径全部走它，不允许任何一条直接调 `onClose`。理由是这个函数现在是「退场动画 + 卸载」两件事的唯一编排点：绕过它就等于出现一条无动画的旁路，而这类旁路不会报错、只会让某些关闭方式突然变回「突然消失」（用户第一次就是这么发现的）。`closingRef` 防重入（动画期间再点遮罩不该排队两次卸载）；`prefers-reduced-motion: reduce` 时延迟设 0 但**仍走同一条路径**，不是另开一条「立即卸载」分支；退场定时器必须在卸载时 `clearTimeout`，否则会对已卸载组件 `setState`。
**`data-phase` 是回归判据（v1.40）**：抽屉 div 上挂 `data-phase={phase}`。动画期间 `toBeVisible()` 为真但元素还在视口外——E2E 若不等 `open` 就 `boundingBox()`，取到的坐标按不到（按在遮罩上），表现为「拖了没反应」或「点不到」。同理回弹也是动画，第二次拖拽前必须 poll `transform` 回到 `matrix(1, 0, 0, 1, 0, 0)` 再重取坐标，否则按下点落在「已让开的那 20px」上。

**L2 硬边界**：只渲染 props，不发请求、不持加载态、不碰播放与滚动机制。三值状态（`requesting / ready / failed`）与请求全部由页面持有；组件拿到的永远是**已就绪的结论**——`null` 时页面根本不渲染它，所以组件里没有 `loading` 分支，也不需要「空结论」占位。

**四件事必须保持**
- **portal 到 `document.body` + `z-[100]`**：与 `UndoLastTurnControl` / `CallOverlay` 同一条理由——全局 tabbar 是 `fixed z-50` 且晚于页面内容渲染，同层级的抽屉会被它盖住并吃掉点击（e2e 表现为 `subtree intercepts pointer events` 无限重试）。阻塞式浮层必须压在导航之上。
- **四通道关闭**：遮罩点击、右上角 X、`Esc`、**下拉拖拽**（v1.33 起）。面板本体 `onClick` 必须 `stopPropagation`，否则点内容区（复制芯片、滚动条）会穿透成关闭。
- **拖拽是真通道，不是视觉提示（v1.33 修）**：旧版只画了一根 4px 拖拽条并注释「真正关闭走遮罩/按钮/Esc」——手势在用户脑子里是「可以拉」，拉下去却什么都不发生，比不画更糟。现在：拖拽区 = 视觉条 + 标题行（触摸区远大于那根条）；`touch-action: none` 是生效前提（默认值会让浏览器把竖直手势判成滚动）；`setPointerCapture` 保证手指滑出拖拽区后事件仍回来；位移跟手 `translateY`，遮罩同步变淡。关闭判定是**位移或速度取其一**（`DRAG_CLOSE_DISTANCE = 88` px / `DRAG_CLOSE_VELOCITY = 0.6` px·ms⁻¹）：只判位移会让「快速一甩 60px」弹回去。不过阈值则回弹 `translateY(0)`。从按钮上按下不算拖拽（`closest('button')` 早退），否则点 X 会先被判成一次 0px 拖动。
- **手风琴：同时只展开一个角度，默认展开第一个（v1.33）**：`openKey` 单个 state 而非 `Set`——`Set` 允许全展开，那就不是手风琴。点已展开的那个 = 收起（允许全收起，用户可能只想扫标题）；点别的 = 展开它并自动收起上一个。`hint` 留在标题行、**不**放进展开区：它回答「这个角度什么时候用」，正是用户决定展开哪个的依据。折叠态的内容**不在 DOM 里**（条件渲染，不是 `hidden`），所以 E2E 数 chip 必须逐组展开。
- **朗读与发送必须回调上抛（v1.33）**：合成与播放住在 L1（`useVoicePractice.speak` / `stop`），`boundary-check.sh` 的「语义组件不得持有播放实现」对 `src/components` **全目录**下的 `new Audio` / `playAudioUrl` 判红（v1.39 起扫描根由 `components/chat` 扩到 `components`）。因此本组件只表达「读这一句」「停」的意图，两页分别接 `speak` 与 `handleUserSubmit` / `handleVoiceInput`。朗读按钮在 `speakingKey === slotKey` 时是 **toggle 的「停」**，不是「再播一遍」——亮着却停不下来，用户唯一的出路是关面板（而关面板并不保证停音频）。
- **快速发送必须二次确认（v1.33）**：发送是不可撤销的副作用（进对话、触发 AI 回复、消耗一轮），而这句话是模型给的、用户只是觉得合适——一次误触的代价是一整轮。确认层是**第二个 portal**、`zIndex: 110`（压在面板 `z-[100]` 之上），必须把将要发出的原句显示出来（只写「发送这句话？」等于让用户盲签）。`Esc` 先退确认层再关面板（`pendingSendRef`），否则一次 Esc 会把「正在确认的发送」连面板一起关掉，用户会以为自己确认过了。禁用发送必须带原因（`sendBlockedReason` → `title` / `aria-label`）：按钮灰着而没有任何解释，用户只会反复点。
- **打开期间锁 `body` 滚动**：读完建议前不该串动底下气泡。清理时还原 `prev` 而不是写死 `''`——同屏可能有别的层也在管这个值。
- **复制反馈 1.5s 自清**：高亮键是 `copiedKey`，取值 `angle.key + '-' + i`（位置键，**不是文案**——模型可能在同一角度给出两句一字不差的话，按文案比对会两句同时亮）。定时器必须在卸载时清掉，避免对已卸载组件 `setState`。
- **「已复制」只能在写入成功之后亮（v1.31 修）**：`navigator.clipboard.writeText` 返回 Promise，非安全上下文（http 局域网调试、部分内嵌 WebView）里它是 **reject 而不是 throw**，`try/catch` 接不到。旧写法先 `setCopiedText` 再吞掉 Promise，结果是控制台一条 unhandled rejection、界面上却已经打出「已复制，去输入框粘贴吧」——用户粘出上一句旧内容时只会怀疑自己点错了。现在 `.then(onOk, onErr)`：成功才亮反馈，拒绝静默不亮。
- **芯片 `key` 不能用文案**：模型完全可能在同一角度里给出两句一字不差的话，文案撞 key 会触发重复 key 警告并让 React 复用错节点，「已复制」高亮会串到另一句上。用 `angle.key + '-' + i`。

**角度标题由谁给（多语言 v1.143）**：`angles[].key` 只有四个固定值（`direct / confirm / expand / followup`）。模型只产 `key` 与 `examples`（每句是 `{ text, translation }`），标题/提示由服务端路由注入当前 locale 的 `replyIntent` 目录 translator 后，调用 L0 `parseReplyIntent(result, rt)` 从固定 key 的 `angles.<key>.title/hint` 回填。`ANGLE_LABEL` 旧中文常量表已移除；新增支持语言只需补目录翻译，不让模型自由写标题（会得到同义短语），也不让面板自造文案。

**例句辅助解释必须与英文同源（v1.34；多语言 v1.143）**：`translation` 与 `text` 出自同一次 LLM 调用，**不要**事后调 `/api/translate` 补。这里的 `translation` 是支持语言的学习者解释（说明这句在此情境传达什么），不一定是直译。模型刚生成的建议除了它自己没人知道想表达什么；事后翻译多一次往返/缓存，且会让策略意图与字面意思错位。`zh` 显示中文解释；`en` 显示英文解释性 note，`aiTranslation` 为空不显示英文译英文。字段为空串（`en` 的 `aiTranslation` 或模型漏给）时面板不渲染那一行，句子仍可复制/朗读/发送；旧字段名与 `reply-intent-source-zh` / `reply-intent-example-zh` 是兼容 DOM 选择器，非中文界面不保证其节点存在。

**面板只读数据，不查表（v1.32 修，v1.143 延续）**：服务端 `parseReplyIntent` 已经把当前 locale 的 `title` / `hint` 写进响应 `angles[]`，面板渲染时直接读 `angle.title` / `angle.hint`，**不要**在组件里引入 `replyIntent` 目录查表或保留旧 `ANGLE_LABEL`。否则同一份文案有两个真源（服务端与客户端可能来自不同 locale/版本），而且面板查表会绕过「未知 key 在解析时丢弃」闸门。组件只依赖 API 响应；切换界面语言由 React 重挂清掉旧 locale 的意图资源，不把上一个语言的标题混进当前响应。

**测试选择器**：`reply-intent-sheet / reply-intent-close / reply-intent-source / reply-intent-source-zh / reply-intent-summary / reply-intent-angle / reply-intent-angle-toggle / reply-intent-chip / reply-intent-example-zh / reply-intent-drag / reply-intent-speak / reply-intent-send / reply-intent-send-dialog / reply-intent-send-cancel / reply-intent-send-confirm`，以及抽屉本体上的属性选择器 `[data-phase]`（值 `enter / open / exit`，用于断言「真的滑了」）。`reply-intent-angle`、`reply-intent-angle-toggle`、`reply-intent-chip`、`reply-intent-speak`、`reply-intent-send` 在页面上都是**复数**，断言要 `count()` 或 `nth()`，直接 `getByTestId(...).click()` 必然 strict mode violation。折叠态 chip 不在 DOM 里：要数「每组至少一句」必须逐组点 `reply-intent-angle-toggle` 展开。

**E2E 的 intent mock 必须照服务端出参，不是模型出参（v1.33 修；v1.143 更新）**：`/api/reply-intent` 返回的 `angles[]` 已由路由传当前 locale translator、经 `parseReplyIntent` 回填 `title` / `hint`（源文案在 `messages/<locale>/reply-intent.json` 的 `replyIntent.angles.*`），模型原始出参只有 `key` / `examples`。mock 若照模型出参写，面板角度标题行只剩箭头空白；而 `aria-expanded` 断言完全免疫，测试照样绿。所以 mock 要带 `title` / `hint`，至少一处断言标题文案与当前 locale 目录一致（例如 zh 的「直接回答」）；默认英文界面下的测试用英文目录值，不能把历史中文硬编码期望套到所有语言。

**何时复用它**：任何「AI 说了什么、我该怎么接」的展开面板。数据由 `useReplyIntent` + `reply-intent`（L1/L0）准备。

**反例**
- 不要在组件里发分析请求或持缓存：连点两次扣两次费的问题就会在每个调用点各修一次（`useTranslation` 同一条教训）。
- 不要给它加 `isPractice / isAIDialogue` 开关：两页差异只经 `label` 表达。
- 不要用 `summary.line` 做 `dangerouslySetInnerHTML`：模型输出里的 `[潜台词]` 这类方括号已在 prompt 层禁掉，界面层不要再给一条执行通道。

---

### 34. `src/lib/chat/reply-intent.ts` + `useReplyIntent.ts`（L0/L1，v1.30 新增）

```ts
// L0：纯函数，可在单测里直接跑
export type ReplyAngleKey = 'direct' | 'confirm' | 'expand' | 'followup'
export interface ReplyExample { text: string; translation: string }
export interface ReplyAngle { key: ReplyAngleKey; title: string; hint: string; examples: ReplyExample[] }
export interface ReplyIntentSummary { tag: string; line: string }
export interface ReplyIntent {
  id: string
  sourceText: string          // 被分析的原句，store 从请求体 aiText 回填
  aiTranslation: string       // 原句中文意思，模型产出；缺失为空串
  summary: ReplyIntentSummary
  angles: ReplyAngle[]
}
export type RawReplyIntent = Omit<ReplyIntent, 'id'>   // 服务端响应形态：不带 id

export function buildReplyIntentRequest(input: {
  messages: readonly { id: string; role: string; content: string }[]
  targetId: string
  context: DialogueContext
}): ReplyIntentRequest | null
export function parseReplyIntent(raw: string): RawReplyIntent | null
export function decideReplyIntent(state: {
  cached?: boolean; inflight?: boolean
}): 'fetch' | 'reuse' | 'wait'

// L1：React 接入口
export function useReplyIntent(options?: { request?: (body: ReplyIntentRequest) => Promise<RawReplyIntent> }): {
  analyze: (id: string, body: ReplyIntentRequest) => Promise<ReplyIntent | null>
  get: (id: string) => ReplyIntent | null
  isLoading: (id: string) => boolean
  isFailed: (id: string) => boolean
  /** 删除这些 id 的缓存与失败态；在途请求晚到不得写回。 */
  forget: (ids: readonly string[]) => void
}
```

**分工**：`reply-intent.ts` 是唯一懂「这条消息能不能分析」和「模型输出怎么变成四个角度」的地方；`useReplyIntent` 只管缓存与在途去重，不含任何页面语义。服务端 `POST /api/reply-intent` 只负责调模型与解析，历史窗口由 L0 截好送来。

**v1.33 起时序逻辑下沉**：`createReplyIntentStore` 改为 `message-resource.ts` 通用宿主的薄包装（`35），只声明「请求怎么发 + 响应补 id」；`analyze / get / isLoading / isFailed / forget` 公开形态不变，`tests/unit/chat/reply-intent-store.test.ts` 全部原样通过。

**四条必须保持的判定**
- **`buildReplyIntentRequest` 的三种 `null`**：target 不存在、target 不是 `assistant`、内容为空——都返回 `null`，页面据此不渲染 💡。这不是防御式编程，是「没有可分析的对象」的唯一定义。
- **`parseReplyIntent` 的闸门**：`summary` 为空、或有效角度 < 2 → `null`（服务端据此回 502，绝不 200 空壳）。未知 `key` 直接丢弃而不是兜底成 `direct`；`examples` 截 3 条。兜底会让「模型编了个新角度」看起来像正常结论。
- **`decideReplyIntent` 不看作废状态**：只看 `cached / inflight`。把作废放进决策，会让「撤销后重新分析同一条」被自己的作废记录误杀（`useTranslation` 的 `forget` 也踩过同一个坑）。
- **失败不写缓存、只进 `failed` 集合**：失败进缓存等于把一次网络抖动固化成结论；而 `failed` 必须可重试，所以它不参与 `decideReplyIntent` 的 `reuse` 分支。

**`sourceText` 与 `aiTranslation` 必须配对（v1.34）**：`aiTranslation` 是模型对 `aiText` 那段文字的翻译，所以原文由 store 从**同一个请求体**回填（`{ id, sourceText: requestPayload.aiText, ...raw }`），页面不再单独传一份。两处各取一次就会出现「原句是 A、译文在说 B」——而这类错配在界面上完全看不出来（两句都通顺，只是不是同一句）。

**作废用「请求代号（epoch）」，不用 `Set<id>`（v1.32 修）**：`forget(ids)` 删缓存、删失败标记、删在途条目，并给每个 id `bumpEpoch(id)`；`analyze` 开头也 `bumpEpoch` 占一个新代号，响应回来先比号 `if (epoch.get(messageId) !== myEpoch) return null` 才写回。

为什么不用 `invalidated: Set<id>`：作废是**这一次请求**的属性，不是这个 id 的属性。用 Set 记有个必须清标记的动作——`forget('m1')` 之后又 `analyze('m1')`，为了让新请求能写回就得 `invalidated.delete('m1')`，可这一清**旧的那次在途请求也重新获得写回权**，旧响应晚到会覆盖新结论（用户看到撤销前那条的摘要）。代号把两者分开，且不需要清任何标记。

`forget` 还必须**删掉在途条目**：留着它，被撤销的 id 在旧请求 settle 前 `isLoading` 仍为 `true`，此时再 `analyze` 同一条会走 `decideReplyIntent` 的 `'wait'` 分支，拿到那个注定返回 `null` 的旧 promise——界面表现为「点了没反应」，要等旧请求自己结束。旧 promise 的 `finally` 用 `inflight.get(id) === pending` 判等，摘掉后不会误删新条目。

撤销掉的那条消息连同它的 💡 一起从界面消失，晚到的响应若写回缓存，会留下一条永远打不开的孤儿结论。

**反例**
- 不要在页面里自己写 `if (intent.get(id)) return`：幂等判断必须只有一处（`decideReplyIntent`），两页各写一份就会出现「一处复用缓存、一处重复计费」。
- 不要用数组下标做缓存键：列表一变（撤销、插入系统提示）结论就串到别的气泡上。
- 不要在 store 里存 `UiMessage`：它只认 id，消息真源在 `conversation-store`。

---
### 35. `src/lib/chat/message-resource.ts` + `useMessageActions.ts`（L0/L1，v1.33 新增）

```ts
// L0：消息级异步资源的通用宿主（不依赖 React，时序约束可在 node 单测里钉住）
export type MessageResourceStatus = 'idle' | 'loading' | 'ready' | 'failed'

export function createMessageResourceStore<P, R, V = R>(options: {
  request: (payload: P, id: string) => Promise<R>
  map?: (raw: R, id: string) => V
  onError?: (error: unknown, id: string) => void
}): {
  load(id: string, payload: P): Promise<V | null>
  get(id: string): V | null
  status(id: string): MessageResourceStatus
  isLoading(id: string): boolean
  isFailed(id: string): boolean
  loadingIds(): string[]
  forget(ids: readonly string[]): void
  subscribe(listener: () => void): () => void
  snapshot(): number
}

// L1：一条消息上的动作控制器（翻译 / 💡 意图 / 句子分析 / 听录音）
export function useMessageActions(options: {
  messages: readonly UiMessage[]
  intentContext?: DialogueContext
  intentGoal?: string
  /** 哪些 AI 消息给 💡；流式中、开场白返回 false；缺省全给 */
  intentEnabled?: (message: UiMessage) => boolean
  /** 用户消息的分析请求；不传则不给分析入口 */
  onRequestAnalysis?: (messageId: string) => Promise<UtteranceAnalysis | null>
  /** 分析结论是否可用；AI 页传 hasUsableAnalysis（空壳算失败） */
  analysisUsable?: (analysis: UtteranceAnalysis | null | undefined) => boolean
}): MessageActionsApi
```

`MessageActionsApi` 的公开面：`intentStateOf / analyzeIntent / activeIntent / closeIntent`、`analysisStateOf / openAnalysis / activeAnalysis / closeAnalysis`、`playRecording / playingRecordingId`、`analysisFailed / clearAnalysisFailures / clearAnalysisFailure / markAnalysisFailed`、`forget(ids)`、`aiActionProps(m) / userActionProps(m)`。

**为什么要有 `35**：译文、意图分析、句子分析、听录音本质是同一种东西——「这条消息上的一次异步能力 + 一个面板选择」。改造前两页各写一份，代价不是多几行，而是同一组不变量出现两份细微差异：一页有「最后一次点击」守卫、另一页没有；一页撤销后清缓存、另一页漏清；新增一个动作要在两页各接一次线，文档里的行号注释逐步全部失效。v1.33 把状态机收进 L0/L1，页面只保留「入口要不要给」与「弹层画在哪」。

**通用宿主的四条不变量（写一遍，所有消息级能力共用）**：
- **按 id 缓存**：同一条只请求一次；重复点开不再扣费。
- **在途去重**：并发调用拿到同一个 promise，不会发两次。
- **失败不写缓存、只记失败态**：失败写进缓存等于把一次网络抖动固化成结论；失败态可重试。
- **作废用请求代号 epoch**：`forget` 与 `load` 都递增代号，响应回来先比号。用 `Set<id>` 记作废有个死结——`forget('m1')` 后再 `load('m1')` 必须清标记才能让新请求写回，可这一清，旧的在途请求也重新获得写回权，晚到就覆盖新结论。代号把「这一次请求」与「这个 id」分开，且不需要清任何标记。`forget` 还必须摘掉在途条目，否则再次点击会走 `'wait'` 拿到注定返回 `null` 的旧 promise（表现为「点了没反应」）。

**控制器只做编排，不碰业务事实**：消息真源由页面或会话内核（`message-session`）持有，控制器不存消息；请求实现由页面注入；控制器负责面板选择（含「最后一次点击」守卫）、失败标记、录音播放态，以及「消息数组变小 → 清理缓存与面板」的统一 effect。页面用 `{...actions.aiActionProps(message)}` / `{...actions.userActionProps(message)}` 一次展开，不再逐项接线。

**反例**：
- 不要在页面里再存一份 `activeIntentId` / `intentSeqRef` / `failedAnalysisIds`——那就是把刚收敛的真源又拆成两份。
- 不要把「撤销」做成控制器的插件回调：撤销改的是消息真源与账本，属于内核原语；控制器只负责收到 `forget(ids)` 后清派生态。
- 不要给控制器加 `isPractice` 之类的布尔开关：差异只经 `intentEnabled` / `onRequestAnalysis` / `analysisUsable` 这类能力参数表达。

### 36. `src/lib/chat/message-session.ts`（L0，v1.34 新增）

```ts
// 消息会话内核：消息序列 + 轮次；消息形状是泛型 M，不依赖 React
export interface ChatMessageLike { id: string; role: 'user' | 'assistant'; timestamp?: number }

/** 消息至少要有 id + role；其余字段（text/content/tone/streaming…）由各链路自己定义。 */
export interface MessageSessionSnapshot<M> {
  messages: M[]
  round: number
  maxRounds: number
}

/** append 入参：id/timestamp 可省略；role 不在入参里（由 appendUser / appendAssistant 决定）。 */
export type MessageSessionInput<M> = Omit<M, 'id' | 'role' | 'timestamp'> & {
  id?: string
  timestamp?: number
}

export interface RemovedTurn<M> {
  user: M
  assistant?: M
  removed: M[]
  roundBefore: number
  roundAfter: number
}

export function createMessageSessionStore<M extends ChatMessageLike>(init?: {
  messages?: M[]
  /** 省略 = 不按轮次拦截；有限值 = 写入侧硬上限 */
  maxRounds?: number
  /** 仅创建时生效；reset 不接受它。 */
  createId?: () => string
}): {
  snapshot(): MessageSessionSnapshot<M>
  appendUser(input: MessageSessionInput<M>): M
  appendAssistant(input: MessageSessionInput<M>): M
  patch(id: string, patch: Partial<Omit<M, 'id' | 'role'>>): void
  subscribe(listener: () => void): () => void
  /** 缺省 maxRounds = 保持当前闸门。 */
  reset(init?: { messages?: M[]; maxRounds?: number }): void
  removeFromTurn(turnIndex: number): RemovedTurn<M> | null
}
```

**定位**：两条对话链路真正共用的不是「消息字段」，而是**写入协议**。字段形状（`content` / `text`、`tone`、`streaming`）各有各的事，用泛型 `M` 表达；消息序列、轮次、原子截断只有一份实现。

- **`conversation-store.ts` 是它的 content 模型特化**：方法签名与行为与改造前一致（错误文案前缀随内核，为 `MessageSessionStore.appendUser`），内部委托给内核；改行为只改内核一处。
- **AI 对话页以 `UiMessage` 为 M，但不再直接持 store**（v1.71）：`dialogue-flow` 内核复用这里的纯写入原语（`createChatMessage` / `patchMessageList` / 轮次切分），把消息、轮次与插件切片收进同一个 `commitTurn` / `undoFromTurn` 事务；页面经 `useDialogueFlow` 读快照，不再 `reset({ messages: remaining })` 或持有 `messagesRef`。

**不变量（写在内核里，所有链路共享）**：
- **round ≡ 用户发言条数**，由 `appendUser` 内部计数，调用方无法漏记或改写（`patch({ role })` 被忽略）。
- **有限 `maxRounds` 是写入侧硬约束**：第 `max+1` 条用户发言直接 `RangeError`，UI 分支漏判也写不进去；省略 `maxRounds` 才表示「这条链路由页面自己的完成条件管」（AI 页）。
- **`removeFromTurn` 是唯一截断入口**：一次 commit、一次 emit，round 由剩余消息重算；越界返回 `null` 且不通知。
- **`reset` 缺省 `maxRounds` 保持当前闸门**，不会因为换消息把上限悄悄关掉。

**反例**：
- 不要在页面里再写 `setMessages(prev => [...prev, ...])` / `messagesRef` / 自己数轮次——那就是第三份会话内核。
- 不要为两种消息形状各建一个 store 再写转换表：转换表正是 v1.34 删掉的东西。
- 不要把「流式 delta 逐字 patch」改成「map 全量复制对象」：内核每次只替换命中的那一条，未命中的消息对象保持引用；数组本身仍每次重建（这是 `useSyncExternalStore` 需要的新快照）。

### 37. `src/components/chat/stage/MessageList.tsx`（L3，v1.35 新增）

```ts
export interface MessageListProps {
  messages: readonly UiMessage[]
  /** 消息动作控制器（翻译 / 💡 / 分析 / 录音），两页同一份接口 */
  actions: MessageActionsApi
  isStreaming?: boolean
  /** 正在上屏的那条 id；只有它显示流式光标 */
  streamingId?: string | null
  /** 光标是否真的在输出（缺省 = isStreaming）；AI 页的 isProcessing 比流更早为真 */
  streaming?: boolean
  playingId?: string | null
  loadingId?: string | null
  onReplay: (message: UiMessage) => void
  /**
   * 用户消息额外要挂的动作（如撤销入口），按消息返回，没有就不给。
   * 只对 user 分支生效：AiMessage 没有 actions 插槽，AI 侧入口走 actions 控制器。
   */
  userActions?: (message: UiMessage) => ReactNode
  interimTranscript?: string
  interimConfirmedChars?: number
  isCapturing?: boolean
  emptyHint?: string
  footerSlot?: ReactNode
  /** 透传给 ChatSurface 的对话流快照与尾部贡献；MessageList 不派生、不缓存 */
  flowSnapshot?: unknown
  flowContributions?: readonly DialogueFlowContribution<any>[]
  className?: string
}
```

**为什么要有 `37**：两页的 `renderMessage` 曾是两份同构代码——角色分派、重听三态、`{...actions.aiActionProps(message)}`、页面额外动作、流式光标。差异只有「哪些消息给撤销」「playingId 从哪来」，其余完全一样。复制一份的代价是：重听状态优先级（playing > loading > idle）要在两处保持一致，改一处忘一处就会出现「按钮转圈但其实在播」。

**收进来的三条规则**：
- **重听状态优先级只有一份**：`resolveReplayState(id, playingId, loadingId)`（L1 纯函数），playing 先于 loading。`ReplayState` 的真源在 `src/lib/chat/types.ts:25`，组件只 import；语义层 barrel（`message/index.ts`）转出，`MessageList` 不再多开一个类型入口。
- **装配本身可单测**：角色分派抽成纯函数 `buildMessageRenderers(options)`，返回 `{ assistant, user }` 两个渲染闭包；`tests/unit/chat/message-list.test.ts` 在 node 环境钉住「非目标消息不挂光标」「只传 streamingId 不传 streaming/isStreaming 时光标为 false」「AI 分支不消费 userActions」「动作属性包原样展开」。
- **动作属性包只展开一次**：气泡的翻译 / 💡 / 分析 / 录音由 `useMessageActions` 算好，页面不再逐项接线。
- **流式光标只属于正在上屏的那一条**：`streamingId` + `streaming` 两个输入共同决定，历史消息不会挂光标。

**页面差异全部经 props 表达**：撤销入口走 `userActions(message)`；AI 页的 `isProcessing` 早于流开始，v1.71 起用 `streaming={snapshot.activeTurn !== null}` + `streamingId={activeTurn?.assistantMessageId}` 收窄光标条件（表面状态仍用 `isStreaming` 驱动打字指示）。

**反例**：
- 不要在页面里再写一遍 `message.role === 'assistant' ? <AiMessage …/> : <UserMessage …/>`——那就是第三份渲染映射。
- 不要把「撤销要不要给」做成 `MessageList` 的布尔开关：它属于页面编排，用 `userActions` 返回 `undefined` 表达。
- 不要给 AI 气泡挂 `userActions`：AiMessage 没有 actions 插槽，传了也会被丢弃（类型注释已写明）。
- 不要让 `MessageList` 发请求或持播放实现：它只装配 L2 组件与 L1 状态。

---

### 37.5 对话流内核、插件与引导卡贡献（v1.71 新增，已接入）

> 这一节记录 Slice 0/1 的真实落地：消息 + 轮次 + 业务切片只有一份真源；引导卡是快照的派生贡献，不是消息。完整设计与迁移切片见 [`arch-dialogue-flow-plugin-design-v1.0.md`](../01-architecture/arch-dialogue-flow-plugin-design-v1.0.md)。

**分层与文件（全部「已接入」）**

| 层 | 文件 | 职责 |
|---|---|---|
| L0 | `src/lib/chat/flow/types.ts` | `DialogueFlowSnapshot<TSlices>`、`ActiveTurnHandle`、`CommittedTurn`、`DialogueFlowEvent<TData>`、`DialogueFlowPlugin<TSlice,TData>`、`PluginHealth`、`UndoFlowResult` 等纯类型 |
| L0 | `src/lib/chat/flow/registry.ts` | 校验非空唯一 id、有限 `order`；按 `order` 升序、同序按注册顺序稳定冻结；创建时逐个 `createInitialState()`，抛错即组合失败 |
| L0 | `src/lib/chat/flow/runtime.ts` | 回合状态机、单次发布提交、原子撤销、插件归并/隔离、`diagnoseFlowAlignment` |
| L0 | `src/lib/chat/flow/goal-turn-data.ts` | `GoalTurnData`、`GoalFlowSlices`、`normalizeGoalDone`、`normalizeNextFocus` |
| L0 | `src/lib/chat/flow/plugins/coverage.ts` | 覆盖插件（order 10），复用 `coverage-ledger` 的纯重建/截断 |
| L0 | `src/lib/chat/flow/plugins/goal-guidance.ts` | 引导插件（order 20）与纯派生 `deriveGoalGuidance` |
| L1 | `src/lib/chat/useDialogueFlow.ts` | `useSyncExternalStore` 绑定 + 稳定命令；卸载只释放订阅（StrictMode 安全）；插件数组需 memo，身份变化时重建 runtime |
| L1 | `src/lib/chat/useGoalDialogueTurn.ts` | 一轮异步驱动：组请求 → `beginTurn` → 流式草稿 → `commitTurn`；失败/中止同一收口 |
| L3 | `src/components/chat/stage/flow-contributions.ts` | 贡献类型、`resolveFlowContributions`、冻结空数组 |
| L3 | `src/components/chat/stage/ChatSurface.tsx` / `MessageList.tsx` | 稳定内容包装 + 贡献渲染 + `observeRef`；只透传快照，不解释业务 |
| L2/L4 | `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/GoalGuidanceCard.tsx` / `GoalGuidanceLiveRegion.tsx` / `GoalGuidanceContribution.tsx` | 纯卡片、常驻 live region、页面贡献常量 |

**内核契约（L0）**

```ts
createDialogueFlow<TSlices, TData>(plugins): {
  getSnapshot(): DialogueFlowSnapshot<TSlices>
  subscribe(listener: () => void): () => void
  appendAssistantMessage(input: { text: string; tone?: UiMessage['tone']; timestamp?: number }): UiMessage
  beginTurn(input: { userText: string }): (ActiveTurnHandle & {
    userMessageId: string
    assistantMessageId: string
  }) | null
  patchAssistantDraft(handle: ActiveTurnHandle, patch: AssistantDraftPatch): boolean
  patchMessage(id: string, patch: MessageAnnotationPatch): boolean
  abortTurn(handle?: ActiveTurnHandle): boolean
  commitTurn(input: CommitTurnInput<TData>): CommittedTurn | null
  undoFromTurn(turnIndex: number): UndoFlowResult | null
  dispose(): void
}
```

不变量：

- **同一时刻最多一个活跃回合**；`beginTurn` 在非 `idle` 或已有活跃回合时返回 `null`，不写消息、不发布。返回的 handle 带 `turnId + epoch`，旧 handle 的 delta/abort/commit 一律拒绝。
- **delta 不通知插件**：`patchAssistantDraft` 只改草稿；首次真实变化把 `requesting` 切到 `streaming`。`patchMessage` 只写 `MessageAnnotationPatch` 白名单注解（`utteranceAnalysis` / `isAnalyzing` / `recordingUrl` / `pronunciationAssessment`），不改 `id/role`、不触发插件；正文、`tone`、`audioUrls`、`streaming` 等事务字段在类型与运行时均被拒绝（混入越界键整包拒绝、不发布）。
- **`commitTurn` 一次发布**：成功必须带非空 `data`；失败/中止带 `data: null`。消息定稿、`turns +1`、全部插件 reduce、快照替换、订阅通知在同一个同步事务里完成。单插件抛错只隔离该插件（保留旧切片、`health.failed`），其他插件与核心提交继续。
- **撤销原子截断**：仅 `idle` 且 `turnIndex` 为 `1..turns.length` 的整数；一次 `turns/truncated`、一次发布、`epoch +1`。插件抛错时该插件重置为 `createInitialState()` 并标记失败，核心截断不回滚。
- **`dispose` 只清订阅**，不把内核标记为永久销毁；React StrictMode 的 effect cleanup → setup 不会让热更新后的页面失去响应。

**插件协议**

```ts
type DialogueFlowEvent<TData> =
  | { type: 'turn/committed'; turn: CommittedTurn; userMessageText: string; data: TData | null }
  | { type: 'turns/truncated'; keepThroughSeq: number; removedTurnIds: readonly string[] }

interface DialogueFlowPlugin<TSlice, TData> {
  readonly id: string
  readonly order: number
  readonly createInitialState: () => TSlice
  readonly reduce: (state: TSlice, event: DialogueFlowEvent<TData>, context: {
    turnId: string | null
    turnSeq: number | null
    flowEpoch: number
  }) => TSlice
}
```

- 只允许同步纯 reducer，只有 `turn/committed` 与 `turns/truncated` 两个事件；v1 不做异步 effect、middleware、动态注册。
- 插件拿不到完整快照，不能读其他插件切片；需要事实时由事件携带或页面在装配层显式传只读投影。
- `health[id].status === 'failed'` 的插件在后续事件中被跳过；错误日志只含 `pluginId/eventType/turnId/turnSeq/flowEpoch/error`，不含用户文本。

**两个插件**

| 插件 | 输出 | 关键规则 |
|---|---|---|
| `coverage`（order 10） | `CoverageLedger` | success 才计入 `turnCount`；按上一轮 `wasHinted` 标 `fluent/prompted`；证据只取本轮新增；记录可选 `nextFocus/terminal`；撤销按 seq 截断并整体重放 |
| `goal-guidance`（order 20） | `GoalGuidanceState` | 只认最新 success；覆盖数为所有保留 success 的并集；失败/中止不清掉上一张卡；最新 success 无合法 `nextFocus`（null/缺失/畸形）→ `unavailable`，不回退旧目标；完成 → `complete`，不出卡 |

**L1 `useGoalDialogueTurn`**

```ts
useGoalDialogueTurn({
  flow, subSceneId, sceneGoal, rubric, maxTurns,
  createNarration(onText, onSegments, ownerId?),
  onBegin?({ turnId, epoch, userMessageId, assistantMessageId }),
}): {
  submit(text: string): Promise<GoalTurnSubmitOutcome | null>
  abort(): void
  isStreaming: boolean
}
```

- `submit` 在 `beginTurn` 前读取最新快照的覆盖投影与历史；`onBegin` 让页面把已采集音频绑定到用户消息 id（语音 I/O 仍留在宿主）。
- 成功：重新 `normalizeGoalDone` 后提交 `data`（去掉展示文本）；服务端/解析失败：`failure: 'no_result'`；网络/流失败：`failure: 'transport'`；两者都用兜底文案提交 `failed`，不丢轮次。中止：先 `abortTurn` 再提交 `aborted`，页面不再对中止轮做单句分析。
- 只有 `commitTurn` 成功后才算这一轮落地；晚到 done/回调由 `turnId + epoch` 拒绝。`beginTurn` 成功后才写本轮 transport / 原始 done / handle refs；`onBegin` 在 `try` 内调用，抛错按 `failed` 提交收尾。
- `useDialogueFlow(plugins)` 要求调用方 memo 插件数组；同一实例重渲染复用 runtime，插件身份变化则重建并释放旧 runtime。`createGoalGuidancePlugin({ total })` 的 `total` 可为 getter，AI 页以稳定插件 + `() => rubricLengthRef.current` 读取最新目标数。

**L3 贡献与引导卡**

```ts
interface DialogueFlowContribution<TSnapshot> {
  id: string
  order: number
  when?: (snapshot: TSnapshot) => boolean
  contentKey?: (snapshot: TSnapshot) => string
  render: (snapshot: TSnapshot) => ReactNode
}

resolveFlowContributions(contributions, snapshot): readonly ResolvedFlowContribution[]
```

- 贡献按 `order` 升序、同序按声明顺序；`when` 为 false 时不调用 `contentKey/render`；无可见贡献时返回共享冻结空数组，避免滚动依赖抖动。
- `ChatSurface` 的 React key 固定用贡献 `id`，内容变化只更新 props；卡片内部动画 key 用 `nextFocus.id`，覆盖数变化不重播入场。
- 引导卡只在 `guidance.kind === 'next'` 且 `health['goal-guidance']` 正常时出现；位于流尾、仅最新一张；生成中保留上一张已提交卡，done 后原位更新；完成/轮次用尽不出卡只出总结；撤销后回到上一张或消失。
- 卡片**不进入** `UiMessage`、历史、朗读、单句分析或动作条；它没有 `role=status`。常驻 `GoalGuidanceLiveRegion` 只在 `next` 时播报「下一个目标：…；已完成 x / y」，避免卡片出现才挂载导致读屏漏播。
- 视觉原型：白底、`rounded-[16px]`、`#DDE7FB` 描边、中性阴影、`#3563E9` 12px 小字「下一个目标」、右侧 `已完成 n / total`、16px `#16233A` 目标文案、辅助文案「下一句试着用英语说出来，说法和顺序都不限」；无 chip、无进度点。
- `DialogueSummary` 本期仍是 `footerSlot`，不改成贡献；`open-practice` 链路零改动。

**降级与测试**：`coverage` 插件 `health.failed` 时页面 fail-closed——禁用输入并显示「覆盖进度暂不可用，请刷新页面后重试。」，不继续在坏账本上提交。单测见 `tests/unit/chat/dialogue-flow-runtime.test.ts`、`goal-guidance.test.ts`、`flow-contributions.test.ts`，并补充 `transports.test.ts` / `auto-scroll.test.ts`；E2E 用例尚未在本环境执行。

---

## 单词查词与复习册（v1.43 新增，已接入）

> 场景：用户在任意英文句子上点一个词 → 底部抽屉弹词卡（音标/英美发音/标签/义项/例句/来源）→ 可加入复习册 → `/vocab-book` 管理。
> 三条**唯一真源**是这一节的全部要点，其余都是它们的推论：
> 1. **tokens 只算一次**：由 L4 页面/组件 `useMemo(() => tokenize(text), [text])` 得出，不在渲染里现算；
> 2. **词条缓存以归一化键 `sw` 为键**，不用消息 id、不用下标；
> 3. **发音只有 `speech-player` 一条链路**，本功能不新开播放实现。

### 38. `src/lib/vocab/tokenize.ts`（L0）

```ts
export type TokenType = 'word' | 'contraction' | 'hyphenated' | 'number' | 'punctuation' | 'space'
export interface Token {
  raw: string            // 原样字符
  surface: string        // 展示/送 TTS 用的形态
  lookupKey: string | null   // 查词主键（= sw）；不可查为 null
  fallbackKeys: string[]     // 回退键（don't → do not → donot；连字符词拆成单词）
  type: TokenType
  start: number          // 在原文中的起点（含）
  end: number            // 终点（不含）
}
export function normalizeKey(word: string): string   // toLowerCase().replace(/[^a-z0-9]/g, '')
export function tokenize(sentence: string): Token[]
export function isLookupable(token: Token): boolean
```

**五条不变量**（`tests/unit/vocab/tokenize.test.ts`，24 条）：拼回等于原句；`t.raw === s.slice(t.start, t.end)`；幂等；不可查 token 的 `lookupKey` 为 `null`；`don't` 的 `lookupKey === 'dont'` 且 `fallbackKeys` 含 `'donot'`。

**`normalizeKey` 是三处同构的唯一一份**：它必须与 ECDICT 的 `sw` 列、`prepare/vocab/scripts/import_vocab.py` 的 `norm()` 完全一致——分词器算出的 key 直接当 `vocabulary.id` 查，中间不做第二次映射。三处任一漂移，表现是「这个词明明在库里，点开却说没收录」。

**撇号必须同时认弯的**：语料实测 U+2019 出现 3163 次、U+0027 出现 1903 次、U+2018 出现 14 次。`APOSTROPHES` 收 `' ‘ ’ ´ ʼ ′` 与反引号；`HYPHENS` 收 `-` 与 U+2010–U+2015。撇号/连字符**只在「前有字母且后是字母」时并入词**（`Rosie's` 是一个 token，`well-known` 是一个 token，但 `3-4` 是两个数字）。

**反例**
- 不要用正则 `\w+` 一把梭：它会把 `don't` 切成 `don` + `t`，把 `well-known` 切成两个词——前者会去查一个不存在的 `t`，后者丢掉整体释义。
- 不要在渲染函数里现算 token：一条消息每帧重切一次就是每帧一次全句预取。

### 39. `src/lib/vocab/types.ts` + `speech.ts` + `senses.ts` + `book-filter.ts` + `book-guard.ts`（L0）

```ts
// 词卡视图（判别联合）住在这里而不是 components/vocab/WordCard：
// L1 的 useVocabHost 要推导它，而 L1 不得依赖 L2（ARCH-037）。
export type WordCardView =
  | { status: 'loading'; word: string }
  | { status: 'ready'; entry: LocalizedWordEntry; fallbackFrom?: string }
  | { status: 'notfound'; word: string }
  | { status: 'error'; word: string }

// canonical（vocabulary 表 / 写入边界）：只含英文，例句带稳定 id 供 overlay 对齐
export interface CanonicalWordExample {
  id: string; en: string; from: 'dict' | 'scene' | 'ai'
}
export interface CanonicalWordEntry {
  id: string; word: string; type: 'word' | 'phrase'
  phonetic: string | null; phoneticUs: string | null
  definition: string | null; examples: CanonicalWordExample[]
  frequency: number; bnc: number; tags: string[]
  isIelts: boolean; collins: number | null; oxford: boolean
  exchange: string | null; source: 'ecdict' | 'ai' | 'manual'
}
// localized（API / UI 读取边界）：按当前 locale 合并；en 例句 translation 为空串
export interface WordExample { en: string; translation: string; from: 'dict' | 'scene' | 'ai' }
export interface LocalizedWordEntry {
  id: string; word: string; type: 'word' | 'phrase'
  phonetic: string | null; phoneticUs: string | null
  meaning: string | null; definition: string | null   // meaning=当前支持语言展示释义（可回退英文）；definition=canonical 英文
  examples: WordExample[]
  frequency: number; bnc: number; tags: string[]
  isIelts: boolean; collins: number | null; oxford: boolean
  exchange: string | null; source: 'ecdict' | 'ai' | 'manual'
}
// 兼容别名，已废弃：新代码在读取/UI 边界用 LocalizedWordEntry，存储边界用 CanonicalWordEntry
export type WordEntry = LocalizedWordEntry
export interface LookupTarget { key: string; fallbackKeys?: string[] }
export interface WordLookup {
  ensure(targets: LookupTarget[]): Promise<void>
  get(key: string): LocalizedWordEntry | null | undefined   // null=查过没有，undefined=还没查
  loading: boolean
  isPending(key: string): boolean
  failedKeys: Set<string>
  retry(key: string): Promise<void>
  explain(word: string): Promise<LocalizedWordEntry | null>
  clear(): void
  /** 缓存版本号：每次缓存变化 +1。这是消费方判断「缓存变了」的唯一信号（见下面的坑）。 */
  version: number
}

// speech.ts（有道 URL 构建收口在 lib/audioUrl.ts）
export type Accent = 'uk' | 'us'  // re-export from lib/audioUrl
export function playWord(word: string, accent: Accent, owner?: string): boolean
export async function playSentence(sentence: string, owner?: string): Promise<boolean>
// lib/audioUrl.ts
export function buildYoudaoAudioUrl(word: string, accent: Accent): string

// senses.ts
export function splitSenses(meaning: string | null | undefined): string[]

// book-filter.ts
export function filterBookItems(items: VocabBookItem[], options?: FilterOptions): VocabBookItem[]

// book-guard.ts
export function createGenerationGuard(): GenerationGuard

// add-outcome.ts（收藏失败码 → 三态，B-1 的判定唯一处）
export function readAddOutcome(res: { ok: boolean; status: number; code: string | null }): AddOutcome

// view.ts（回退链解析：命中 > 在途 > 失败 > 全空）
export function resolveWordView(input: ResolveInput): WordCardView
```

**`splitSenses` 存在的理由（一次真实的显示缺陷）**：旧 ECDICT 释义（现由 zh overlay 投影为 `meaning`）里义项分隔符**有两种并存**——真实换行，与**字面量反斜杠 + n**（CSV 导入时转义未还原）。库里两种都有，不处理就会在词卡上显示成一整行带反斜杠的乱码。实现必须先 `replace(/\\r\\n|\\n/g, '\n')` 再按 `\n` 切。词义的展示字段已统一为 `meaning`；凡是消费这类多义项释义（包括兼容层映射出的 `meaning`）的地方都走它，不要各自 `split('\n')`。

**`buildYoudaoAudioUrl` 为什么收口在 `lib/audioUrl.ts`**：有道发音链接（英式 type=1 / 美式 type=2）只在一处拼，词卡与复习册都 import 它，不让「口音→type」与词编码逻辑散落。实测 type=0 与 type=2 是同一段美音（md5 一致）；有道只认词/词组，整句带标点返回 500，所以例句 `playSentence` 仍走服务器 TTS。`playWord` 直连播放、无 TTS 兜底——有道失败时按 error 态重试，不偷偷换声源。

**`filterBookItems` / `createGenerationGuard` 是纯函数**：筛选（`all / ielts / recent`、关键词同时匹配词形与释义）与「晚到响应不覆盖新状态」的代数守卫都不需要 React，放 L0 才能在 node 单测里钉住（`tests/unit/vocab/book-filter.test.ts` 9 条、`book-guard.test.ts` 5 条）。

### 40. `src/hooks/useWordLookup.ts`（L1）

```ts
export function useWordLookup(options?: {
  request?: (keys: string[]) => Promise<Record<string, LocalizedWordEntry | null>>
  explainRequest?: (word: string, context?: string) => Promise<LocalizedWordEntry | null>
}): WordLookup
```

**五条缓存规则**：命中不发请求；在途合并（同 key 的第二次 `ensure` 复用同一个 promise）；查无写 `null` 负缓存；**网络失败不写缓存**（只进 `failedKeys`，可重试）；**缓存、在途、失败与待处理集合按 locale 代次隔离**。切换 locale 或调用 `clear` 会换代并同步清空；旧代请求的响应/异常/清理不得写新代缓存、标记新代失败、删除新代 inflight/pending 或触发 `notify`，旧闭包的 `ensure` 也不得继续发起下一分片。`ensure` 只查缺失的 key，按 40 个一片（与服务端 `MAX_WORDS` 对齐）。LRU 上限 500。纯状态机在 L0 `src/lib/vocab/lookup-session.ts`（`createLookupSession`），Hook 负责在 render 时同步 locale、持有最新请求实现引用并暴露 `version`；延迟 Promise 回归见 `tests/unit/hooks/lookup-session.test.ts`。

**所有「要不要发请求」的判断读同步会话状态，不读 React `state`**：`setState` 的 updater 不是同步执行的，靠它里面的副作用决定流程等于让判断晚一拍——连点两次会发两次请求。当前会话的 Map/Set/代次由 L0 控制器闭包同步读写（原实现为 Hook 的 `ref`），`version` 只负责通知再渲染。这条教训的原文在 `src/lib/chat/useTranslation.ts:16-18`。

**必须暴露 `version`（一次真实缺陷，值得单列）**：缓存住在会话控制器内（原为 Hook 的 `cacheRef`），查完只调 `forceRender()` 触发重渲染；但返回对象是 `useMemo` 出来的，依赖里没有任何「缓存变了」的信号，引用不变。下游 `useVocabHost` 的 `view = useMemo(..., [active, explaining, lookup])` 因此永远算出 `status: 'loading'`——**词卡一直转圈，直到点第二个词才显示第一个词的内容**。修法是在接口上加 `version: number`（每次缓存变化 +1），并让消费方把它写进依赖数组（`[active, explaining, lookup, lookup.version]`）。

> 通用结论：**以 ref 为存储的 Hook，返回对象必须带一个可比较的版本信号**。否则「缓存变了」这件事在 React 的依赖图里不可见，下游 `useMemo` 会把它缓存成常量。

### 41. `src/hooks/useVocabBook.ts` + `useUndoNotice.ts`（L1）

```ts
// useVocabBook
export function useVocabBook(options?: {
  listRequest?: (params) => Promise<{ items: VocabBookItem[]; stats: VocabBookStats }>
  keysRequest?: () => Promise<string[]>
  addRequest?: (sw, meta) => Promise<AddOutcome>
  removeRequest?: (sw: string) => Promise<void>
}): {
  keys: Set<string>; items: VocabBookItem[]; stats: VocabBookStats; loading: boolean
  add(entry: LocalizedWordEntry, meta?: BookMeta): Promise<AddOutcome>
  remove(sw: string): Promise<void>
  /** 只拉收藏键（几十字节）：句子下划线用，首次点词时触发 */
  ensureKeys(): Promise<void>
  /** 拉全量列表 + 统计：仅复习册页进入时调用 */
  refresh(): Promise<void>
}

// AddOutcome = 'created' | 'existed' | 'skipped'
// BookMeta = { sceneId?, sceneName?, sentence? }

// useUndoNotice
export const UNDO_NOTICE_TTL_MS = 5000
export function useUndoNotice(ttlMs?: number): {
  message: string | null
  show(message: string, onUndo: () => void): void
  dismiss(): void
  runUndo(): void
}
```

**收藏失败必须按 `code` 判，不能按状态码（v1.44 修，B-1）**：服务端用**同一个 400** 表达三种语义——`UNKNOWN_WORD`（词不在词库，什么都没写）、`INVALID_BODY`、`INVALID_WORDS`。按状态码归一等于把第一种当成功：乐观更新已把 key 塞进 `keys`，下划线一直显示、`stats.total` 一直虚高，直到冷启动才无声消失。判定收在 `lib/vocab/add-outcome.ts` 的 `readAddOutcome`（纯函数，6 条单测）：2xx → `created`/`existed`；400 + `UNKNOWN_WORD` → `skipped`；其余抛错。`skipped` 必须**回滚乐观更新并给可见提示**，不能静默——用户点了收藏什么都没发生，会以为是自己没点上。

**取数时机归属页面，不归 L1 的 mount effect（v1.44 修，B-3）**：`ensureKeys`（键，几十字节）与 `refresh`（整份列表，需翻 ⌈N/100⌉ 页）拆成两个入口。装配件挂在根布局，若在 Hook 里 mount 即拉全量，则首页/详情页的每次冷启动都付整份复习册的代价，而绝大多数会话根本没打开词卡。现在的调用点只有两个：`openWord` 里 `ensureKeys()`、`/vocab-book` 页进入时 `refresh()`。

**`keys` 与 `items` 必须来自同一次 `refresh`**：`Promise.all` 并发拉列表与键，**键失败时退回从 `items` 推导**——宁可少几个下划线，也不能让「已收藏集合」变成空集（那样所有下划线会一起消失，看起来像收藏全丢了）。

**`remove` 的回滚要单独维护 `itemsRef`**：乐观删除失败要还原被删条目，而闭包里读到的 `items` 是渲染时那一份旧值，还原回去的是过期快照。所以另存 `itemsRef` 同步快照。

**代数守卫按 key bump**：`add`/`remove` 各自 `bump(key)` 占一个代号，响应回来 `isCurrent(key, gen)` 不符就丢弃。与 `message-resource` 的 `epoch` 是同一条原则（`P-21` / `ARCH-035`）在非消息场景的形态。

### 42. `src/hooks/useVocabHost.ts` + `src/app/_shared/vocab/VocabHost.tsx`（L1 + L4 装配件）

```ts
export function useVocabHost(): VocabHostValue   // 组合 useWordLookup + useVocabBook + active 态
// 暴露：openWord / closeWord / view / inBook / meta / bookedKeys
//       bookItems / bookStats / bookLoading / addToBook / removeFromBook / refreshBook
//       onPlay / onPlayExample / onToggleBook / onExplain / onRetry
```

`VocabHost` 在 `src/app/layout.tsx` 里挂一次，Provider 包住 `main`，并渲染**唯一**的 `WordSheet`/`WordCard`。它是 L4 装配件：只做挂载与回调透传，不持状态、不发请求（状态与请求都在 `useVocabHost`）。

> **context 值是 `const ctx: VocabContextValue = host` 直接赋值，不是 `useMemo` 手写镜像（v1.47 修）**。这里曾经是 `useMemo(() => ({ openWord: host.openWord, ... }), [host.openWord, ...])`——字段列一遍、依赖再列一遍，**依赖数组漏了 `activeKey`**。症状：点开过一次的词永远蓝着（`rgb(79,124,240)` + inset 下划线），关词卡、点别的词都擦不掉，刷新页面才复原。根因不是「忘了某一项」而是「这个结构允许忘记」：少写一个字段对象依然满足形状，编译与单测都过。直接赋值后，漏字段是编译错误。

**context 暴露 12 项**：`openWord` / `closeWord` / `prefetch` / `bookedKeys` / `activeKey` / `bookItems` / `bookStats` / `bookLoading` / `addToBook` / `removeFromBook` / `ensureBookKeys` / `refreshBook`。其中 `ensureBookKeys` 与 `refreshBook` 分开是刻意的：前者只拉键（下划线用，首次点词触发），后者拉整份列表（仅复习册页）。合成一个入口就等于把「什么时候付翻页代价」交给装配件替所有路由决定。

**`prefetch(text, tokens)` 是整句预取（v1.45 补，HC-003）**：一句话 12–18 词，逐个查就是十几条往返，表现是「点第一个词后面的还没到」。触发时机是**本句第一次点词**，不是挂载——挂载即预取会让每个含英文的页面在冷启动时各发一条批量请求。守卫在 L1：`prefetchedRef` 按句文本去重（同一句在对话里被反复渲染只取一次），整句全部失败才放开守卫以便下次重试；只要有一个成功就记为已预取，避免网络抖动时反复重打同一句。

**为什么复习册页也从 context 取数据，而不是自己再调一次 `useVocabBook`**：那样会得到**第二个 keys 集合**——页面里删掉一个词，句子上的下划线不会消失；词卡里点收藏，列表不会多一条。跨页共享的收藏集合必须只有一份。

**`useVocab()` 未挂载时直接抛错**，不静默降级成空集合：静默降级的表现是「词能点但什么都没发生」，比报错难查得多。

### 43. `src/components/vocab/ClickableText.tsx` + `ClickableSentence.tsx`（L2）

```ts
export interface ClickableTextProps {
  text: string
  sentence?: string     // 来源句子（收藏时存下），默认取 text
  sceneName?: string    // 词卡底部「来自本场景」
  sceneId?: string      // 收藏时存下，复习册按场景筛选用
  disabled?: boolean    // 关闭点词（如练习题答案区）
  className?: string
}
export function ClickableText(props: ClickableTextProps): JSX.Element
```

**全站唯一入口**：12 个渲染点都用它，不各自 `tokenize` + 拼 `ClickableSentence`。三件套（下划线样式、禁用态、预取时机）收在一处，否则会漂成「对话页能点、场景学习点不了」。

**它调 `useVocab()` 不违反「L2 不发请求」**：拿到的是「打开某个词」的动作引用，真正的网络往返在 `useVocabHost`（L1）。反例是把查词请求写进本组件。

**下划线有两种语义**：`active`（当前打开的词，蓝字 + inset 下划线）与 `booked`（已在复习册，绿色 `textDecorationColor: rgba(52,211,153,.55)`）。两个集合都来自 context，不在本组件里算。

> **`activeKey` 必须由 context 提供（v1.44 修，M-4）**：此前恒传 `null`，`ClickableSentence` 的 active 分支成了永假代码——用户点开词卡后，原句里没有任何「我点的是哪个词」的定位反馈。现在 `VocabHost` 把 `active?.key ?? null` 放进 context。

**`openWord` 收 `Token` 不收裸字符串（v1.44 修，M-1/M-2）**：`token.lookupKey` 是主键、`token.fallbackKeys` 是回退链（`well-known → well/known`、`don't → do/not`）。只传 `surface` 会逼钩子再算一遍归一化键，那就是第四处同构（与 ECDICT `sw`、`import_vocab.py` 的 `norm()`、`tokenize.normalizeKey` 各写一份）。回退解析在 `lib/vocab/view.ts` 的 `resolveWordView`（纯函数，7 条单测），判定顺序不可换：**命中 > 在途 > 失败 > 全空**。

**已接入的渲染点**（改 tokenize 或 ClickableText 契约前先对一遍）：
`LearningStage`（5 处）、`PracticeStage`（2 处：`ChoiceQuestion` / `FillBlankQuestion`）、`ReviewStage`（1 处）、`AIDialogueStage`（1 处，经 `renderText`）、`ActiveChatView`（1 处，经 `renderText`）、`phrase-detail/ClientComponent`（2 处）、`phrase-library/ClientComponent`（1 处，**`disabled`**）。

> **`phrase-library` 那一处必须 `disabled`**：整张卡片是 `<a>`，词按钮嵌在链接里会抢走导航（点了词不跳详情），而 `<button>` 套在 `<a>` 内本身也是非法嵌套。列表只做跳转，点词留给详情页——那里没有外层链接。

`sceneId` 沿组件链一路透传（`page.tsx` → 阶段组件 → 子组件 → `ClickableText`），**不通过 context 反查**：某个句子属于哪个场景是页面才知道的事实。

`sceneName` 传的是**当前学习单元的展示名**（场景学习里是子场景名「入座问候」，短语页是 `phrase.scene`），而收藏时存的 `sceneId` 是**场景级 id**（`daily_001`）——复习册列表 JOIN `scenes` 得到的是场景名「餐厅点餐」。两者层级不同是刻意的：词卡要回答「这句话我在哪看到的」，复习册要回答「这批词属于哪个场景」。

### 44. `src/components/vocab/WordSheet.tsx` + `WordCard.tsx`（L2）

```ts
export type WordCardView =
  | { status: 'loading' }
  | { status: 'ready'; entry: LocalizedWordEntry }
  | { status: 'notfound'; word: string }
  | { status: 'error'; word: string }

export interface WordCardProps {
  view: WordCardView
  inBook: boolean
  sourceSentence?: string
  sourceSceneName?: string
  onPlay(accent: 'uk' | 'us'): void
  onPlayExample(sentence: string): void
  onToggleBook(): void
  onExplain(): void
  onRetry(): void
  onClose(): void
}
```

`WordSheet` 是底部抽屉外壳（与 `UtteranceAnalysisSheet` 同构）：遮罩用 `BOTTOM_SHEET_SCRIM_CLASS`（`bg-black/40`，普通透明黑，不染橙、不模糊）、面板 `borderRadius: 24px 24px 0 0`、抓手条 38×4（触摸热区 24px，`touch-action:none`）、`maxHeight: 78vh`、`paddingBottom: calc(20px + env(safe-area-inset-bottom))`、`z-[70]`、`role="dialog"` `aria-modal`、锁 body overflow、Esc 关闭、**抓手条下拉关闭**（`useSheetDrag`，88px 或 0.6px/ms）、framer-motion `y: 100% → 0`（0.28s，`[0.32,0.72,0,1]`；拖拽位移挂在内层 div，与外层入场动画不抢同一个 `y`）。

`WordCard` 只接数据与回调，**不自己查词、不自己发请求**。信息层级：词头（24px）+ 音标 + 英/美按钮 → 标签行（雅思 / 短语 / 柯林斯★ / BNC）→ 当前支持语言的展示义项 `meaning`（最多 4 条，多条带序号；英文界面无中文时回退英文 canonical）→ 英文释义 `<details>` **默认折叠**（功能词的英文释义极长，`of` 有十余条，展开会淹没中文）→ 例句（最多 2 条，可发音）→ 来源 → 主按钮「加入复习册 / 已在复习册」。

**`view` 是判别联合而不是 `entry | null` + `loading` 布尔**：`loading` / `notfound` / `error` 三态在界面上的动作完全不同（转圈 / 「AI 释义」/「重试」），用布尔拼会让「查过没有」和「还没查」共用同一个分支。

### 45. `src/app/vocab-book/`（L4 页面）

`page.tsx` 用 `Suspense` 包 `VocabBookClient`；后者**只从 `useVocab()` 取数据，不自己发请求**。结构：标题 → 渐变统计卡（total / scenes；`dueToday` 与 `mastered` 暂不渲染，见下）→ 搜索框 → 三个筛选 chip（`aria-pressed`）→ 列表（词形 + 音标 + 雅思标签 + 首条义项 + 来自场景 + 播放/移出）→ 两种空态文案 → 底部「移出 + 撤销」浮层（`fixed` above nav、`z-[60]`、`bg-[#1F2937]`、5s 自动消失）。

**撤销时用列表项字段重拼一个最小 `LocalizedWordEntry`** 交给 `addToBook`（`source: 'ecdict'`，其余空）：撤销的语义是「把刚才删掉的那条放回去」，不是「重新查一次词」。

**`VocabBookItem` 必须带 `sceneId`（v1.44 修，M-8）**：只带 `sceneName` 时，撤销会把那条收藏的场景归因永久丢掉（行已删除，`COALESCE(EXCLUDED.scene_id, ...)` 无从取旧值）。`listBook` 的 SELECT 本来已取 `uv.scene_id`，只是没映射出来。

**「今日待复习 / 已掌握」暂不渲染（v1.45，HC-005 定稿，取代 v1.44 的「显示 \`—\`」）**：SRS 字段一期留空（`due_at` 恒 NULL、`status` 恒 `'new'`），这两个数结构性为 0。

- 显示 `0` 是**错误信息**：它会被读成「今天没有要复习的」——一个由无数据推导出的结论。
- 显示 `—` 虽然诚实，但统计卡是「一眼看指标」的位置，占位符仍需解释，等于把「功能未启用」的解释成本转嫁给每个用户。
- 结论：**没有值的指标不占位置**。统计卡只保留 `total`（已收藏单词）与 `scenes`（来自几个场景）。

`VocabBookStats` 仍保留 `dueToday` / `mastered` 两个字段：SRS 调度落地时只改这一处渲染，不动接口形状与客户端映射。这个取舍写进了 `types.ts` 的字段注释与页面注释里——两处都在提醒下一个改这里的人「不是忘了渲染，是刻意不渲染」。

**底部导航第三位已从「短语库」换成「复习册」**（首页 / 场景学习 / 复习册 / 我的）。`/phrase-library` 仍可从首页「复习提醒 → 去复习」进入。

---

## 示范对话页（v1.59 新增，已接入）

页面 `src/app/scene/[sceneId]/sub/[subSceneId]/demo/`（`page.tsx` + `DialogueClient.tsx`）展示单个环节的示范对话。气泡复用 AI 对话页的公共外壳 `BubbleShell`（与 `ChatBubble` 同一实现）：无头像，说话人标签「对方」/「我」在气泡上方，左右对齐、16px 圆角、白底细边 / 蓝紫渐变、阴影、内边距与 14px 正文完全沿用公共件，页面不再自写圆角、渐变色、字号或发光。顶部由统一页头 `StudyFlowHeader` 提供：与场景大纲页完全一致的 44px 返回圆钮 + 眉标「分类 / 主题」+ 衬线场景名（v1.121）。

| 契约 | 说明 |
|------|------|
| 台词来源 | `buildSubSceneAudioDialogue(qaPairs)` 由 qa_pair 派生（只读视图，不落库）：按 qa.order 排序，触发句取 `qa_pairs.audio_url`；`user_asks` 的对方回答与 `user_responds` 旧数据回退用的 `followUps[0]` 取 `followUps[0].audio_url`；`user_responds` 新数据的学习者回应取 `alternatives[0]`（没有预生成音频，`audioUrl=null`）；台词与音频一一对应，不编造路径。每条台词仍带 `qaTitleCn`（所属问答对的 `triggerTextCn`）供数据层使用，页头不再展示它（v1.121） |
| 说话人 | `user_responds`：对方(trigger)→我(`alternatives[0].text`，为空时回退 `followUps[0].text`)；`user_asks`：我(trigger)→对方(`followUps[0].text`)；左气泡=assistant=对方（直接组合 `BubbleShell side="left" surface="tone"`：白底 `bg-white`、`border-gray-100`、`text-[#1F2937]`、`shadow-md`）、右气泡=user=我（`side="right" surface="user"`：`bg-gradient-to-r from-[#4F7CF0] to-[#7B5FE8]` 白字），标签「对方」/「我」在气泡上方，不再有圆形头像「对」/「你」 |
| 整段可见 + 游标状态 | 整段台词（示例 8 句）进入页面即全量铺在滚动区，所有气泡始终保持与 AI 对话页一致的外观（不按已播/未播淡化，也不加蓝色外发光）。`cursor` 游标只驱动当前句与底栏进度 `cursor+1 / N`；**气泡内不再有任何随播放变化的内容**（v1.87 撤掉 `PlayingBadge`「播放中」状态条，气泡高度恒定）；下一句出现前也**不再画三点打字指示**（v1.87 撤掉 `TYPING_MS` / `typing`），台词依次直接开播。游标是唯一随时间变化的量，不自持消息数组 |
| 音频 | **只播后端预生成链接**（v1.88）：有 `audioUrl` 时经 `getAudioUrl` 解析后交 `playAudioUrl`（owner=`demo-dialogue`、每句 key=`demo-line-{index}`，全局互斥），加载期间按钮转圈，播放失败或播完按节奏推进（`onError` / `onDone` → `SILENT_READ_MS` / `GAP_MS = 220`）。**不做实时 TTS 合成**（不调用 `ensureSpeechUrl` / `generateSpeech`）；没有 `audioUrl` 的句子（如待补录音的 `user_responds` 学习者回应）按阅读节奏停留 1300ms 后直接跳过，缺失音频由数据补全（回填 audio_url），页面不兜底 |
| 每句音频按钮 | **只给有预生成 `audioUrl` 的句子渲染**（v1.88；`hasAudio = Boolean(line.audioUrl && getAudioUrl(line.audioUrl))`，无地址的句子气泡下方为空、不渲染按钮），挂在 `BubbleShell` 的 `actions` 插槽（气泡外壳之外、与气泡同侧对齐、`mt-1.5`），复用 `MessageAction tone="audio"`（28px 圆形 `w-7 h-7`，`bg-blue-50 text-[#4F7CF0]`）：平时 Play 图标，音频加载中转圈（仅播放层 `phase === 'loading'`），出声时 Pause 图标 + `active`；`aria-label` 三态「播放 / 正在准备 / 暂停这句示范音频」，`aria-pressed` 由播放层快照决定。点当前句按钮 = 暂停（`onLineAudio → pause`），点其他句 = 从该句起播并继续往下轮播（`playFrom`）；播放态来自 `useSyncExternalStore(subscribePlayback, getPlaybackSnapshot)`，页面不自己猜 phase |
| 播放控制 | 暂停（停播+清计时器+代数+1 使旧回调失效）/ 继续（`resume → playFrom(cursorRef.current)` 从当前游标续播）/ 重播（游标归零）；`start` / `resume` / `playFrom` 统一先作废旧一轮再开播，代数防止跨轮竞态推进 |
| 回退拦截 | 进页由 `useBackGuard` 压一条同 URL 哨兵，页头返回键与浏览器后退走同一条 `popstate`。第一轮还没播完时直接回上一阶段；已进入后续轮次时弹 `BackGuardDialog`「退出示范对话？」，取消留在原位，确认后停播并退一条。不再用 `history.go(-2)` + `router.replace` 的硬编码兜底（v1.79） |
| 完成态 | 全部播完时底栏并排「重播」与「听完了，去学这 N 句」→ `/scene/[sceneId]/sub/[subSceneId]/learn` |
| 顶部页头 | `<StudyFlowHeader scene={scene} onBack={goBack} />`：`scene` 来自 `demo/page.tsx` 的 `getSceneOverviewScene(sceneId)`，渲染结果与大纲页 `TopBar` 完全一致；不再随播放游标切换面包屑，也不画四阶段轨 |
| 底栏按钮 | `idle` 为墨胶囊主按钮「播放对话」+ 右侧小按钮「跳过」（停播并直达 `/learn`）；左侧 44px 播放圆钮与「播放对话」重复已去掉，不再有第二个同义入口。`playing` / `paused` 为暂停 / 继续 + 次按钮「重播」；`done` 为 CTA 与「重播」并排。播放 / 暂停 / 重播 / 退出确认机制不变 |
| 点词 | 英文台词经全站唯一入口 `ClickableText` 渲染（`text` + `sentence` 均传原句，带 `scene.name` 与 `sceneId`），与 AI 对话页一样点词看词卡、收藏时带原句与场景；中文译文保持纯文本 |

**反例**：不要在对话页自持 `useState<UiMessage`／`setMessages`（boundary 硬规则）；台词是只读剧本，用游标而非消息数组。不要在页面 `new Audio`（走 speech-player）。不要把 `qa_pairs.audio_url` 当 TTS 输入重新合成——它是现成 mp3。

---

## 逐句精学页（v1.64 新增 / v1.67 重排 / v1.68 句内跟读入口 / v1.69 句级跟读数据层 / v1.70 每句听读工具条 + 单主按钮底栏，已接入）

页面 `src/app/scene/[sceneId]/sub/[subSceneId]/learn/`（`page.tsx` + `components/LearningStage.tsx` + `learning-stage-model.ts`），跟读走公共面板 `src/components/practice/SpeakingPracticeSheet.tsx`，结果口径在 `src/lib/scene-learning/practice-result.ts`。2026-12-19 起学习页从旧的「整页词表 + 逐句跟读」两屏改为**逐句精学**：词表不再整页平铺，语言资源也不再来自 `sub_scenes.vocabulary / patterns`（两列与对应类型已删除），而是跟着每条 `qa_pairs` 的 `vocabulary` / `alternatives` 走；每句一张卡，卡片内完成「看懂这一句 → 学这句的词 / 换一种说法 → 吸底跟读这一句 → 下一句」。

2026-12-27（v1.133 / v1.134 / v1.135 / v1.136 / v1.137 / v1.138 / v1.139，当前实现，用户 m02381「区分提问与回答场景 / 并列展示 / 词与短语排版」、两轮视觉主次反馈与「感觉没有原来的好看」的美感回补）：**视觉按教学主次分三档，组内全部并列同级；跟读资格按角色判定**。数据层新增 `isPracticeSentence(role)`，仅 `ask` / `alternative`（我方句）可跟读，`utterance` / `reply`（对方句）只保留喇叭听音。页面删除 `PracticeControls` / `PrimaryReply` / `PhraseRow` / `PossibleReplies` / `LevelTag` / `LEVEL_STYLE` 与 CSS `.pullquote` / `.pullquote-label`，统一由 `SentenceControls` 按角色渲染「喇叭」或「喇叭 + 麦 + 跟读」，由 `ParallelSentenceList` + `ParallelSentenceRow` 渲染所有并列句（发丝线分隔、句首 `.alt-tag` 等级标注、右侧控件）：
- v1.134 把视觉重心移到「谁要说」：我方要开口说的话进 `.focus-paper`（纸白 + 发丝线、无投影），主句 22px、并列句 17px 衬线墨字；`.assist-card` 与「对方说」桃色竖线停用，两种模式角色 pill 统一浅底。
- v1.135 你问屏改三级主次（`TIER_STYLE` + `data-emphasis="focus" | "reference" | "support"` 供单测钉住）：`focus`「我该怎么说」主句独占 `.focus-paper` 22px 墨字 → `reference`「对方可能这样答」裸纸面 15px `--text-body` 只听 → `support`「换一种说法」裸纸面 13px `--muted` + 24px 轻喇叭（仍听 + 跟读）。组内仍全部并列、无「唯一推荐句」；你答屏「对方说」统一为 15px `reference`，「我可以怎么答」仍是唯一 `focus-paper`（17px）。
- v1.136 材质三分回补美感、不改主次顺序（用户反馈「感觉没有原来的好看啊 你再优化优化」）：主句「我该怎么说」从白卡回到晨光画布（裸纸 24px / 1.24 / −0.35px 墨字，听 + 跟读）；「对方可能这样答」恢复纸白托盘 `.paper-tray`（圆角 22px + `--shadow-paper`、15.5px / 1.34 墨字、只听）；「换一种说法」整组收进 `.alt-note` 桃雾旁注（`rgb(var(--peach-tint-rgb) / 0.66)`、圆角 18px、无渐变无书脊、14.5px / 1.36 `--text-body`、译文 `--peach-ink`，听 + 跟读，喇叭 quiet 改 `--peach-ink` 24px）；角色 pill 两种模式统一墨色胶囊（`--ink` 底 + `--on-ink` 字）；你答屏「对方说」恢复浅桃竖线引文（`border-l-2 border-[var(--peach-soft)] pl-3`、16px / 1.38 `--text-body`，只听），「我可以怎么答」为 `.paper-tray` 18px / 1.3 / −0.2px 墨字并列组（听 + 跟读）；删除 `.focus-paper`，新增 `--peach-line`、`.paper-tray`、`.alt-note`。
- v1.137 去掉精学屏左上「你问 / 你答」角色胶囊（用户 m03491「把左上角的 你问 你答给去掉吧」）：模式由句区标题「我该怎么说 / 对方说」直接表达，`StudyHead` 只保留右上「第 x / N 句」（`justify-end`），不再用墨色胶囊抢主句的视觉重心；材质三分与三级主次不变。
- v1.138 应用户要求恢复左上角色胶囊（用户「还是把你问跟你答加回去吧，然后还是黑色的背景」）：`StudyHead` 恢复 `mode` 参数与 `justify-between`，`RolePill` 两种模式统一墨底白字（`bg-[var(--ink)] text-[var(--on-ink)]`），右上仍保留「第 x / N 句」进度；材质三分与三级主次不变。
- v1.139 重排你问屏三档为严格单调递减（用户「重点是你需说什么；然后是用户可能怎么回答；最后才是你还可以怎么回答」）：`.paper-tray` 纸白托盘 + 三层纸影只给「我该怎么说」主句（24px 墨字，听 + 跟读）；「对方可能这样答」改裸纸面 15px `--text-body`（只听）；「换一种说法」改裸纸面 13px `--muted` + 24px `--tertiary` 轻喇叭与 10px `--muted` 跟读；删除 `.alt-note` 与 `--peach-line`；黑底角色胶囊不变。你答屏维持「对方说」浅桃竖线引文 16px 与唯一 `.paper-tray`「我可以怎么答」18px。
- `user_asks`（你问，v1.139 当前）：「我该怎么说」主句（唯一 `.paper-tray` 纸白托盘 + 三层纸影、`focus` 24px 墨字，听 + 跟读）→「对方可能这样答」（裸纸面 `reference` 15px `--text-body`，提示「先听清，再回应」，最多 3 条发丝线并列行，**只听、无跟读**）→「换一种说法」（裸纸面 `support` 13px `--muted`，提示「换句式，同样意思」，空则不编造；**听 + 跟读**）→「这句的词与短语 · 点词看释义」。主句示范音优先 `audioUrl`，无录音交 TTS。
- `user_responds`（你答，v1.139 当前）：「对方说」（浅桃竖线引文 `reference` 16px `--text-body`，提示「先听清问题」，**只听、无跟读**）→「我可以怎么答」（唯一 `.paper-tray` 纸白托盘 `focus` 18px 全部并列同级发丝线行，提示「听一听，挑一句跟读」，**听 + 跟读**，删除「也可以这样说」「挑一句说」与暖底斜体推荐句）。
- 词区标题改「这句的词与短语 · 点词看释义」，去掉定高 `nowrap` 的 `.chip`，改自适应换行的圆角小卡（词/短语可长可短、数量不固定，点词弹 `WordSheet`，独立 22px 圆形喇叭按钮）。

2026-12-22（v1.86）按用户选定的 **B + ②**（真机 360×645 实测，对比稿 `.temp/design-demos/learn-density-lab2.html` / `learn-tag-lab.html`）把精学卡的字号与间距降成**一档阶梯**，目标是把「首屏能读到的内容」从 1 句抬到 1 句 + 2 条可能回答：① 卡片内边距 `p-5`→`p-3.5`、`PossibleReplies` 托盘 `mt-3 rounded-[16px] px-3 py-2.5`→`mt-2 rounded-[13px] px-3 py-2`；② 字号阶梯：`SectionHead` 15→12.5 / hint 10.5、`RolePill` 26px 高 12px 字→22px 高 11px 字、`StudyHead` 12→11、主句 24→21/1.32、`PrimaryReply` 21→19/1.32、`Utterance` 18→17、`PhraseRow` 16→15、中文统一 12.5–13.5（`#5F6A7E` 正文 / `#7A8699` 译文）；③ **等级徽章句首内联**（`LevelTag variant="inline"`，`h-4 rounded-[5px] px-1.5 text-[9.5px]`）——实测三种放法：独占一行 138px、句首内联 120px、并入译文行首 139px，句末角标因长句必掉行而放弃；④ **句内行只留图标形跟读**（`PracticeControls iconOnly`：`h-6 w-6` + `MicIcon 12`，`data-practice-trigger` 与 `aria-label="跟读：…"` 保留），主句 / 对方说 / 首选回应仍用带「跟读」二字的按钮——句内行再塞文字会把英文挤到三行（实测同一句从 2 行变 3 行）；⑤ 「对方说」去白卡改左侧紫色竖线 `border-l-[2.5px] border-[#D9D2FA] pl-2.5`，播放键并进标签行；⑥ 底栏 `px-4 pb-3 pt-2`→`px-3.5 pb-2.5 pt-1.5`、圆形返回 48→40（图标 20→18）、主按钮 17→15px。**跟读入口一个都没少**（`learning-stage-render.test.ts` 的逐句入口计数用例原样通过），减少的是「每条句子都占一行 40px 控制条」的重复。


2026-12-20（v1.67）按「重点突出」重排：词区收成一行可换行的胶囊列表（只留词 + 喇叭，点词才弹 `WordSheet`）；跟读从卡内录音条改为**公共面板**（点一下即开、自动开录、结束出结果）；`user_asks` 以「我该怎么说」为主、对方回答降为听觉参考，`user_responds` 先让对方提问可听、再突出「我可以怎么答」并把首选回应做成跟读目标。

2026-12-20（v1.70）按用户选定的 B 方向落地**每句听读工具条 + 单主按钮底栏**：每一句英文下面固定一行 `PracticeControls`——左边一个无底色的喇叭 icon（只播这一句的示范音，无「示范」二字），右边「麦克风 icon + 跟读」文字按钮（蓝 `#3563E9`、12.5px / 600）；主句、对方说、对方可能这样答、换一种说法 / 也可以这样说全部接入，原句尾 44px 圆喇叭与 v1.68 的 `SpeakingPracticeTrigger` 胶囊都撤掉。**跟读结果本版不保存**：页面不再持有 `passedResults`，不显示「已通过 N 分 / 再练一次」，卡片与底栏也不因通过状态变形；面板由页面条件渲染，关闭或切句即卸载并丢弃这一轮评分；再点任意一句「跟读」（包括同一句）都会重新挂载 `SpeakingPracticeSheet`，从头录音、重新评分。底部因此永远只有「圆形返回 + 蓝色主按钮」一种形态：非末句「下一句」，末句「完成本节」。与全局 80px `BottomNav` 分层共存（`data-learn-dock` 贴其上，Tab 栏自身白底 + 上投影不动）。


2026-12-20（v1.68，历史口径，入口与底栏已被 v1.70 取代）按反馈收掉吸底大按钮：跟读入口改为**贴在要跟读的那一句旁边的小胶囊**（`user_asks` 在「我该怎么说」标题行右端，`user_responds` 在首选回应浅蓝卡顶部左端），底部只做翻句导航（未通过时「下一句 / 跳过」是轻量文字，通过或无跟读内容时才是蓝色主按钮）；卡片改为 `scrollbar-hide` + `overflow-x-hidden`，去掉滚动条占位，右侧圆角不再被裁掉。当前实现见上方 v1.70 段与下表（`PracticeControls` + 单主按钮底栏，不再按通过态分流）。

| 契约 | 说明 |
|------|------|
| 逻辑层 | `learning-stage-model.ts` 是纯数据层（无 React、无 DOM），页面与单测共用同一口径；只 `import type { LanguageLevel, VocabularyItem } from '@/lib/db/schema'`，不把 drizzle 带进客户端包 |
| 卡片构建 | `buildLearningCards(qaPairs, failedQaIds)` 按 `order` 升序；`failedQaIds` 非空时只保留这些 qa（`?retry=` 定向重练），再逐条 `buildLearningCard(qa)` |
| `user_asks`（你问，v1.139 当前） | 「我该怎么说」主句（唯一 `.paper-tray` 纸白托盘 + 三层纸影、`focus` 24px / 1.24 / −0.35 墨字，听 + 跟读）→「对方可能这样答」（裸纸面 `reference` 15px / 1.36 `--text-body`，提示「先听清，再回应」，最多 3 条发丝线并列行，**只听、没有跟读**）→「换一种说法」（裸纸面 `support` 13px / 1.40 `--muted`、译文 `--faint`，提示「换句式，同样意思」，空则不编造；**听 + 跟读**）→「这句的词与短语 · 点词看释义」。主句示范音优先 `audioUrl`，无录音交 TTS |
| `user_responds`（你答，v1.139 当前） | 「对方说」（浅桃竖线引文 `reference` 16px / 1.38 `--text-body`，提示「先听清问题」，**只听、没有跟读**）→「我可以怎么答」（唯一 `.paper-tray` 纸白托盘 `focus` 18px / 1.3 全部并列同级发丝线行，提示「听一听，挑一句跟读」，**听 + 跟读**；旧数据 `alternatives` 为空时回退 `followUps`，新数据的 `followUps` 是对方听到回答后的反应，不展示）→「这句的词与短语 · 点词看释义」。不再有「也可以这样说」「挑一句说」、暖底斜体首选句或 `PrimaryReply` |
| 逐句词汇（v1.67，v1.133 改版） | `parseVocabulary` 清洗 `vocabulary`：无 word 丢弃、按 word 去重、非法 level 归 `natural`；空数组时整块隐藏。标题「这句的词与短语 · 点词看释义」（`aria-label="这句的 N 个词与短语"`）；列表 `ul mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-2`，每项 `li inline-flex max-w-full items-center gap-0.5 rounded-[9px] bg-[var(--chip)] py-[3px] pl-[10px] pr-[3px]`：可点词 `ClickableText`（11.5px / 500 / 1.45、`min-w-0 break-words`，点词弹 `WordSheet`）+ 独立 22px 圆形喇叭按钮（`sceneAudioSource(buildYoudaoAudioUrl(word,'us'), word)`）。单词与短语（如 `table for two`、`in English`）按内容自然换行，不再用定高 `nowrap` 的 `.chip`；主视图不展开释义 / 档位，也不整卡 `role="button"` |
| 每句听读控件（v1.139 当前） | `SentenceControls` 按 `isPracticeSentence(sentence.role)` 渲染两种形态：① 全部句子都有 `ListenButton variant="plain" size="sm"` 无底色喇叭 icon（`aria-label` 平时「播放：{sentence}」、播放中「播放：{sentence}（停止）」；`sceneAudioSource(audioUrl, text)` 有录音播该句原示范音，空才按文本 TTS，失败进红色错误态；`support` 档另传 `quiet`，缩为 24px / 13px `--tertiary` 轻喇叭）；② 仅 `ask` / `alternative` 并列显示「麦克风 icon + 跟读」文字按钮（focus / reference 档 `h-6 px-[3px] text-[10.5px] font-semibold text-[var(--ember)]`，`support` 档 `quiet` 用 `text-[10px] text-[var(--muted)]`（弱化橙色，不抢主句），`data-practice-trigger`、`aria-label="跟读：{sentence}"`），贴在同一行右侧。句子文本为空时不渲染。**点击跟读先停当前播放，再以该句 key 打开公共面板**（面板自己开录、评分、给结果） |
| 单主按钮底栏（v1.70，v1.120 真悬浮） | `footer[data-learn-dock]` 改为 `absolute inset-x-0 bottom-0 z-[5]`，浮在滚动区之上；`.bottom-fade` 极轻渐隐（≤0.14）+ `.dock reader-dock` 透明玻璃胶囊（左 44px 返回圆钮 + 右侧 flex:1 墨胶囊），滚动容器 `SentenceCard` 补 `pb-[88px]` 让最后一行词 chip 可滚到胶囊上方。切句 / 关闭面板都先 `playback.stop()`；v1.82 的 `data-merged-dock` 白面板已在 v1.84 撤销 |
| 跟读结果（v1.70 暂不保存） | 页面**不持有** `passedResults`，不渲染 `PassedBanner`，不显示「✓ 已通过 N 分 / 再练一次」，也不因结果改变卡片或底栏。`SpeakingPracticeSheet` 不传 `onPassed`；面板关闭/切句时条件卸载即丢弃本轮评分。再点同一句：组件重新挂载（`key={practiceSentence.key}` 只是稳定标识，卸载后重挂即新实例），从头开录、从零评分。模型输出中 `sentences` 被页面读取用于逐句渲染（角色、文本、示范音），`studySentenceKey` 生成各句稳定 key；`practiceKey` 与 `practice` 仅为兼容/将来持久化保留，v1.70 页面不读 |
| 卡片滚动与圆角（v1.68） | 卡片 `section` 用 `scrollbar-hide flex h-full min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden rounded-[20px] bg-white p-5`：隐藏滚动条避免占位挤压右侧圆角，`overflow-x-hidden` 防止横向溢出破坏圆角裁切 |
| 完成态 | `advanceSentence(index, total)` 在最后一句再点下一句时返回 `{ index: total-1, finished: true }`；`buildCompletionView(total)` 给出 `count`、全 `true` 的 `dots`、标题「N 句都学完了」与副标题「接下来用 3 道题巩固这些说法」；完成卡「去练习 →」走 `onProceed` 进同子场景 `train`，「再跟读一遍」重置索引 / 完成态 / 当前跟读句 |
| 顶部页头 | `<StudyFlowHeader scene={sceneHeader} onBack={goBack} />`：`sceneHeader` 从 `learn/page.tsx` 的 `data.scene` 透传，与大纲页 `TopBar` 完全一致；句级进度由卡内「第 x / N 句」与正文表达，不再画页头点阵；返回键走浏览器回退（停在第 1 句时直接回上一阶段，`qaIndex > 0` 或已完成时由 `useBackGuard` 拦截确认） |

### 逻辑层导出（`learning-stage-model.ts`）

| 导出 | 行为 |
|------|------|
| `buildLearningCard(qa)` | 输出 `LearningCard`：`mode`、`roleLabel` / `roleNote`、`triggerText` / `triggerTextCn` / `triggerAudioUrl`、`followUps`（最多 3）、`alternatives`（`user_responds` 为空时回退 `followUps`，最多 3）、`vocabulary`、`practice: { text, textCn, demoAudioUrl }`（主目标句，保留给现有入口）、`sentences: StudySentence[]`、`practiceKey` |
| `studySentenceKey(cardId, role, index?)` | 句级 key 的唯一生成处：`role` ∈ `ask` / `utterance` / `reply` / `alternative`；不带序号得 `id:role`（主句与对方说），带序号得 `id:role:index`（`reply` / `alternative`）。同卡内不重名、跨卡不撞，句序变化不会改掉主句与对方说的 key |
| `isPracticeSentence(role)`（v1.133） | 跟读资格唯一真源：`ask` / `alternative`（我方句）返回 `true`，`utterance` / `reply`（对方句）返回 `false`；页面 `SentenceControls` 与单测共用 |
| `LearningCard.sentences` / `practiceKey` | `StudySentence = { key, role, text, textCn, audioUrl, level? }`，按展示顺序排列：`user_asks` = 主句 `ask` → `followUps` 各一条 `reply` → `alternatives` 各一条 `alternative`；`user_responds` = 对方说 `utterance` → `alternatives`（或回退的 `followUps`）各一条 `alternative`。每句只带自己的示范音（`audioUrl`），不共用主句录音；空文本不入列。`practiceKey`：`user_asks` 为 `id:ask`（主句空则为空串），`user_responds` 为 `id:alternative:0`（无可回应句则为空串） |
| `buildLearningCards(qaPairs, failedQaIds = [])` | 排序 + 可选定项过滤 + 逐条构卡 |
| `collectVocabularyHints(qaPairs)` | 练习页词提示：遍历各 qa 的 `vocabulary`，按 `word` 去重汇总。`train/page.tsx` 用它从 `data.qaPairs` 生成 `vocabularyHints` 传给 `PracticeStage`，不再读已删除的 `data.subScene.vocabulary` |
| `advanceSentence(index, total)` | 推进游标；`total <= 0` 直接完成，最后一句再点返回完成态并停在最后一句 |
| `buildCompletionView(total)` | 完成视图：`count`、`dots`、`title`、`subtitle` |
| `parseVocabulary` / `parseAlternatives` / `parseFollowUps` 等 | 宽松解析旧数据与未迁移 `followUps`（snake_case / camelCase 字段兼容）；坏项跳过不抛错；`parseVocabulary` 对非法档位回退 `natural`，`parseAlternatives` 对非法 `level` 不输出档位（页面 `levelLabel` 回退「自然」）；`parseFollowUps` 无档位概念 |

配套单测 `tests/unit/scene-learning/learning-stage-model.test.ts` 钉住：两种模式的跟读主目标、`user_asks` 的「对方可能这样答」最多 3 条、`user_responds` 空 `alternatives` 回退 `followUps` 且主目标为第一条、非法档位过滤与词汇去重、`collectVocabularyHints` 汇总去重、推进到完成态与完成视图文案；v1.69 追加句级用例：`sentences` 的角色 / key / 顺序（`user_asks` 与 `user_responds` 两种）、各句只带自己的示范音与中文、`user_responds` 回退 `followUps` 时仍生成 `alternative`、连可回应句都没有时 `practiceKey` 为空且只剩对方说、`studySentenceKey` 的跨卡唯一性；v1.133 追加 `isPracticeSentence` 按角色的跟读资格断言。

另有 `tests/unit/scene-learning/learning-stage-render.test.ts`（v1.70，v1.133 / v1.134 / v1.135 / v1.136 / v1.137 / v1.138 / v1.139 收紧）用 `renderToStaticMarkup` 钉住页面渲染契约：我方句（主句 + 并列句）各有「喇叭 + 跟读」，对方句只有「播放：」没有「跟读：」（你问 2 个跟读 / 4 个播放、你答 2 个跟读 / 3 个播放）；无 `pullquote`、无「也可以这样说」「挑一句说」；v1.135 起追加三级主次断言、v1.136 改为钉住材质三分（`data-emphasis="focus" | "reference" | "support"`：「我该怎么说」focus 裸纸面 24px、「对方可能这样答」reference 走 `.paper-tray` 白纸托盘 15.5px 墨字、「换一种说法」support 走 `.alt-note` 桃雾旁注 14.5px `--text-body` 且排在 reference 之后；无 `focus-paper`；你答屏「对方说」保留浅桃竖线引文、「我可以怎么答」走 `.paper-tray` 18px）；v1.138 改回左上墨色「你问 / 你答」角色胶囊、右上「第 x / N 句」进度共存的断言；v1.139 钉住唯一 `.paper-tray`（`count=1`，落在「我该怎么说」focus 上）、15px `--text-body` reference 与 13px `--muted` support、无 `.alt-note`；词汇区为「这句的词与短语」换行卡片；页面不出现「已通过 / 再练一次 / 跟读通过」；底栏只有返回 + 主按钮（单卡末句直接「完成本节」，无跳过文字）；跟读面板初始不预挂；并用源码守卫禁止 `passedResults` / `PassedBanner` / `onPassed` 回到页面。

### 公共跟读面板 `SpeakingPracticeSheet`（v1.67 新增，已接入）

L2 共享件，路径 `src/components/practice/SpeakingPracticeSheet.tsx`。它把「跟读」收成一个闭环：**页面给触发按钮 → 面板打开并自动开录 → 录音结束出评估结果 → 下一句 / 再试一次 / 跳过**。面板不依赖路由、不发请求、不自持业务状态：识别与评估走 `useSpeechRecognition`（`enablePronunciationAssessment + referenceText`），示范音走 `useAudioPlayback`，结论口径走 L0 `buildPracticeVerdict`。按「打开即挂载」使用（父级条件渲染），卸载即归还麦克风与音频。

| 导出 / prop | 契约 |
|-------------|------|
| `SpeakingPracticeTrigger({ onClick, label = '跟读练习', className?, disabled? })` | 句内轻量胶囊按钮（v1.68：`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#C9DAFF] bg-[#EEF4FF] px-3.5 text-[13px] font-semibold text-[#3563E9]` + `MicIcon size 14` + `data-practice-trigger`，带 hover / active / disabled 态）。只负责「把面板叫出来」，不做录音；放在哪一句旁由页面决定。v1.70 起学习页改用页面内 `PracticeControls`，该导出仅为兼容保留，`src` 与 `tests` 已无消费者 |
| `SpeakingPracticeSheet(props)` | `subSceneId` / `qaId` / `answerIndex`（保留给埋点与上报，hook 不需要）、`sentence` / `sentenceCn?` / `demoAudioUrl?`、`stepLabel?`（如「第 2 / 3 句」）、`passThreshold = 60`、`onPassed?(result)`、`onNext?(result)`、`onSkip?`、`onClose`、`nextLabel = '下一句'`、`skipLabel?` |
| 打开即开录 | 挂载 320ms 后自动 `startRecording()`；用 ref 取最新的 `isSupported` / `startRecording`，避免 `useSpeechRecognition` 首帧 `isSupported=false` 造成误判，`startedRef` 防重入。不支持麦克风时直接进 error 态 |
| 波形渲染 | `.audio-eq-bar` 呼吸动画占用 `transform` 时，由外层承载实时 `scaleY` 电平；固定 26px 基准高度，逐帧只改合成层，不触发布局 |
| 阶段派生 | `starting`（正在打开麦克风）/ `recording`（正在听你读 + `LiveWaveform` + 实时识别文本）/ `processing`（正在评分）/ `result` / `error`，全部由 `verdict` / `errorMessage` / `isRecording` / `isRecognizing` / `isAssessing` 派生，不另设状态机 |
| 结果呈现 | 148px `ScoreRing`（通过 `#2E9E6B` / 未通过 `#D9662E`，44px 分数 + 右上角 ✓ / ! 徽标）+ `verdict.title` / `comment` + 三维度 `ScoreBar`（准确度蓝 / 流畅度绿 / 完整度紫）+ 「再练这几个词」橙色标签（`weakWords`）+ 有录音时「听我的录音 / 暂停」 |
| 底部动作 | `recording`：「说完了，评分」（`stopRecording`）；`result` 通过：「再读一遍」+ 主按钮 `nextLabel`（→ `onNext(assessment)`）；`result` 未通过：「听示范」+「再试一次」+ 可选 `skipLabel`（→ `onSkip`）；`error`：「关闭」+ 支持时「重试」 |
| 关闭契约 | `stop()` 示范音 + `pauseRecording()` + `onClose()`；`Escape` 关闭；**抓手条下拉关闭**（`useSheetDrag(close)`，走同一条 `close` 停音停录）；遮罩 `BOTTOM_SHEET_SCRIM_CLASS`（`bg-black/40`，普通透明黑，不用橙褐色）；打开时锁 `body` 滚动（关闭恢复），portal 到 `body`、`z-[60]`（低于 `WordSheet` 的 `z-70`、高于 tabbar），底部抽屉 `rounded-t-[24px]` + `max-h-[92dvh]` |

### 结果口径 `practice-result.ts`（v1.67 新增，L0）

| 导出 | 行为 |
|------|------|
| `PRACTICE_PASS_THRESHOLD = 60` / `WEAK_WORD_THRESHOLD = 60` | 通过线与「需要再练」的词阈值，面板与单测共用，不在组件里另写 |
| `buildPracticeVerdict(result, threshold = 60)` | `{ score, passed, title, comment, weakWords }`。`score` 取 `pronunciationScore` 四舍五入并 clamp 0–100（非有限数按 0）；`passed = score >= threshold`；通过标题「说得不错」（≥85「发音清楚，节奏也很稳，继续保持这个状态」，否则「已经顺利通过，再跟读一遍会更流利」）；40–59「差一点，再试一次」；<40「慢一点，再读一遍」；`weakWords` 取 `wordFeedback` 中 `accuracyScore < 60` 的词，按分数升序、去空、最多 6 个 |

**反例**：不要在页面或卡片里再写一份「多少分算过」；不要在面板里直接调翻译 / `new Audio` / 自己算电平；不要把 `subSceneId` / `qaId` 当成录音依赖（hook 不看它们）；v1.70 起学习页不要顺手把评分再存回页面状态或本地存储（当前口径是「练完即弃」，要持久化得先改契约与页面两处）；不要让底栏重新按「是否通过」分叉出文字按钮 / 双主按钮。

**反例（学习页装配）**：不要在 `LearningStage` 里重新按 `subScene.vocabulary` / `patterns` 取词（列与类型已删除）；不要在页面里重写卡片装配 / 推进判定（放 `learning-stage-model.ts`，与单测共用）；不要把新数据 `user_responds` 的 `followUps` 当学习者参考句或展示成回应区。

---

## 学习流程统一页头（v1.75 引入 / v1.121 与场景大纲页统一，已接入）

用户反馈：学习页的页头与场景大纲页（图 1）完全是两套视觉——大纲页是「44px 返回圆钮 + 居中两行（分类 / 主题 + 衬线场景名）」，学习页却是「34px 小圆钮 + 子场景 / 句子面包屑 + 四阶段轨道 + 点阵」。**同一个场景从大纲走进任一学习阶段，不该换一套「我在哪」的视觉语法**。

### 第一性原理

页头只回答「我在哪个场景、怎么回上一层」，与大纲页共用同一份数据与同一套视觉；阶段进度与句/题/轮计数归正文所有，不塞进页头。这样进入任一学习阶段时页头高度、返回圆钮尺寸、眉标与标题位置一帧不跳。

### 组件 `learn/components/StudyFlowBar.tsx`（L2 纯呈现）

| 导出 | 契约 |
|------|------|
| `StudyFlowHeader({ scene, onBack, className? })` | 直接复用公共 `TopBar`（`grid-cols-[44px_1fr_44px]`、`BackButton` 默认 `md` 44px、眉标 `text-[10px] text-muted`、标题 `serif text-[17px] text-ink`），并标记 `data-study-flow-header`。`scene: SceneHeaderInfo = { name, category, topicName }` 与大纲页同源（`getSceneOverviewScene` → `GET /api/sub-scenes/[subSceneId]` 的 `scene` 字段）；眉标 = `useDict().t('scene-category', scene.category) + ' / ' + scene.topicName`（主题为空时只留分类），标题 = `scene.name`。`onBack` 必填，由调用方从 L1 `useHistoryBack()` 取回注入，L2 不触碰 `window.history` |

**布局**：与 `TopBar` 逐像素一致（见「公共页头 `TopBar`」与 `SceneOverviewClient`），不再有 `FlowSteps` / `StageDots` / `h-[30px]` 二级行，也不再把子场景名或当前 qapair 中文放进页头。

**页头数据来源**：`GET /api/sub-scenes/[subSceneId]` 的 `scene` 字段由 `getSceneOverviewScene(subScene.sceneId)` 派生；`demo/page.tsx` 服务端直接调用同一函数，故大纲页与四个学习阶段的眉标、标题完全同源，不再各自拼装。

**返回键 = 浏览器回退（v1.79 起，v1.80 收口分层）**：页头通过必填 `onBack` 回调触发回退，各页面 / 阶段从 L1 `useHistoryBack()` 取回同一个 `goBack`（内部唯一一处 `window.history.back()`）再注入；L2 页头本身不触碰 `window.history`。`useBackGuard` 的 `confirm` / 未 armed 放行同样走浏览器后退；若本页是标签页的第一条历史（深链 / 新标签直达，没有可退的上一页），则改用 `window.location.replace(fallback)` 兜底到子场景列表页。阶段间跳转是**一级导航**，由各页 `router.push` 写进浏览器历史（`/train` → `/dialogue` 为一次换 URL 的一级导航，由浏览器自动压历史）；页面内部的句 / 题 / 轮 / 段 / 复盘视图推进是**二级导航**，不进历史，由 `useBackGuard` 在离开前拦截。因此「返回」的含义与浏览器后退完全一致：用户按浏览器后退键与按页头返回键走同一条路径，回到的也永远是上一个阶段。

> **v1.80 拆页**：练习题页与 AI 对话 + 复盘页拆成两条路由——`/train` 只承载 `PracticeStage`（练习题页）；`/dialogue` 承载 `AIDialogueStage` 与 `ReviewStage`（同一页面内 `dialogue` / `review` 两个视图）。复盘是 `/dialogue` 页内的二级视图：点「查看详细反馈」不压历史条目，由同页的复盘守卫接管后退拦截。拆页带来的取舍：跨页后退（如从 `/dialogue` 回 `/train`）会重新挂载练习题页，未持久化的练习进度从头开始；同页内 `dialogue ↔ review` 切换不丢对话结果。

> **v1.81 深链兜底**：哨兵额外记录压哨兵后 `history.length - 1`（`base`，即哨兵下方的历史条目数，含本页条目）。当 `base <= 1`（本页就是标签页的第一条历史）时，页头返回 / 确认离开不再调用 `history.back()`（无可退），而是 `window.location.replace('/scene/[sceneId]/overview')` 回到所属场景的子场景列表页；`replace` 不新增历史条目。各页面 / 阶段把 `fallback` 传给 `useBackGuard`，兜底路由不进 L1。

### 四个阶段的页头来源

| 阶段 | 页头位置 | `scene` 来源 |
|------|----------|--------------|
| 示范对话 `DialogueClient` | `DialogueClient` 顶部 | `demo/page.tsx` 的 `getSceneOverviewScene(sceneId)` |
| 逐句精学 `LearningStage` | `LearningStage` 顶部（含空态） | `learn/page.tsx` 的 `data.scene` |
| 练习 `PracticeStage` | `PracticeStage` 顶部（加载/错误/空/答题/结果五分支共用 `flowHeader`） | `train/page.tsx` 的 `data.scene` |
| AI 对话 `AIDialogueStage` | 经 `ConversationStage.headerSlot` 进入顶部；`#sub-scene-header-slot` 作为页头右栏空位的绝对定位容器，供 `CoverageMenu` portal（不改变 `TopBar` 内容与高度） | `dialogue/page.tsx` 的 `data.scene` |
| 复盘 `ReviewStage`（`/dialogue` 页 review 视图） | `dialogue/page.tsx` 自带，固定在上方 | `data.scene` |

阶段内进度（轮/句/题/目标）全部由各阶段正文自己表达：示范对话底栏进度、精学卡第 x/N 句、练习题号与提示、AI 对话「本次目标」触发器与复盘卡。

### 页头归属：页面/阶段画，不放进外壳

`SubSceneLearnShell` 只负责数据加载/重试、错误与加载态、`h-[calc(100dvh-var(--bottom-reserve))]` 高度约束与 `max-w-[430px]` 画布，不再画 `StageProgressBar`、`SubSceneHeader` 或任何页头，也没有 `variant` / `showHeader` / `currentStage` 三个旧开关。各阶段自画同一个 `StudyFlowHeader`（`TopBar` 包装）并各自注入 `onBack`，既保持页头视觉只有一份、又不让共用框架直接触碰浏览器历史；`scene` 由页面从同一份 API 数据传下来，不依赖阶段内游标。

- demo：页头在 `DialogueClient` 顶部。
- learn：页头在 `LearningStage` 顶部。
- `/train` 练习：页头在 `PracticeStage` 顶部（loading / error / empty / 答题 / 结果五个分支都在同一位置）。
- `/dialogue` AI 对话：页头通过 `ConversationStage.headerSlot` 进入 `AIDialogueStage` 顶部；`CoverageMenu` 继续 portal 到 `#sub-scene-header-slot`，两边仍互不知道对方实现。
- `/dialogue` 复盘：页头由 `dialogue/page.tsx` 自带，固定在上方，内容区独立滚动；复盘视图与对话视图**同页常驻挂载**、只切显隐（`hidden` + 激活时 `animate-slideIn`），切回时对话结果仍在；`AIDialogueStage` 在 `active=false` 时停止朗读（`stopSpeech`）。离开 `/dialogue` 后整页卸载，`dialogue/page.tsx` 以 `key={subSceneId}` 重新开始会话状态。

### 浏览器历史协议（v1.79 起，v1.80 拆页后方向不变：一级导航进历史、二级导航拦截）

页头返回键与浏览器后退走同一条 `history.back()` 后，各阶段共用一套历史约定，页面里不再各写一份 `pushState` / `popstate`：

| 文件 | 层 | 职责 |
|------|----|------|
| `src/lib/scene-learning/study-back-guard.ts` | L0 纯函数 | 历史 state 的 `__studyBackGuard` 哨兵（`{ at, base? }`，`at` = 压哨兵时的 `pathname + search`，`base` = 哨兵下方的历史条目数（含本页条目，压哨兵后 `history.length - 1`），仅合法正整数写入）。`readBackGuardMark` / `hasBackGuard` / `withBackGuard`：读写都以当前 `history.state` 浅拷贝为底，保留 Next.js 的 `__NA` / `__PRIVATE_NEXTJS_INTERNALS_TREE` 与其它 Next 字段；畸形值视为无守卫。v1.79 的 `__studyView` 三视图协议随拆页删除 |
| `src/hooks/useHistoryBack.ts` | L1 | `useHistoryBack() → () => void`：返回键导航策略的唯一实现（`window.history.back()`）。页面 / 阶段取回 `goBack` 后以必填 `onBack` 注入 `StudyFlowHeader`，L2 不直接触碰 `window.history` |
| `src/hooks/useBackGuard.ts` | L1 | `useBackGuard({ active, armed, onLeave?, fallback? }) → { open, cancel, confirm }`。`active` 时压同 URL 哨兵（已有则不重复压，StrictMode 安全），先压哨兵再以 `history.length - 1` 记为 `base`（`pushState` 会截断前进栈，压栈前的 length 不可靠）；`popstate` 且 URL 未变时：`armed` 弹确认框，未 `armed` 直接放行；`cancel` 补压哨兵（沿用首次 `base`），`confirm` 先 `onLeave` 再离开。离开时若 `base <= 1` 且有 `fallback`，`window.location.replace(fallback)` 兜底到子场景列表页（深链 / 新标签直达没有上一页），否则 `history.back()`。`at` 进入 effect 依赖：同一实例内 URL query 变化时按新 URL 重挂哨兵。L1 不依赖 Next router 上下文 |
| `src/components/ui/BackGuardDialog.tsx` | L2 | 统一确认框（framer-motion + `role="dialog"`，`data-back-guard-dialog` / `-cancel` / `-confirm`）；默认文案「返回上一阶段？」，各页可换标题与按钮；只有按钮/遮罩点击关闭，**未实现 Esc 关闭** |

**为什么压同 URL 哨兵**：浏览器的 `popstate` 只在后退发生后才触发，此时页面条目已经被消耗；先压一条同 URL 条目，后退先落到哨兵下的页面条目，守卫才有机会在真正离开前拦截并原地恢复。确认离开时再退一条就是上一阶段，不需要 `history.go(-2)` 这类依赖「进页时恰好压了几条」的硬编码。

**二级导航的 armed 口径**（各阶段自己定义「是否已经离开第一页」）：

| 阶段 | 二级单位 | `armed` |
|------|----------|---------|
| 示范对话 `DialogueClient` | 轮 | 当前游标已进入第一轮之后（`cursor + 1 > rounds[0].length`；v1.87 起游标为 0 基下标 `cursor`，等价于原来的 `revealed > rounds[0].length`） |
| 逐句精学 `LearningStage` | 句 | `qaIndex > 0 || finished` |
| 练习 `PracticeStage` | 题 | `index > 0`（`active` 还要求 `!isLoading`） |
| AI 对话 `AIDialogueStage` | 轮 | `userTurnCount > 0`（已达标进入复盘后本守卫 `active=false` 停用，由复盘守卫接管；从复盘退回对话再后退仍拦截） |
| 复盘（`dialogue/page.tsx`） | 视图 | 恒 `true`（复盘视图一旦可见后退即确认「退出复盘？」） |

**拆页后的历史形态（v1.80）**：

- `/train`（练习题页）：仅挂载 `PracticeStage`，`active` 恒为 `!isLoading`；页头 / 浏览器后退按题的二级导航处理（首题直接回上一阶段，已推进弹「返回上一阶段？」）。
- `/dialogue`（AI 对话 + 复盘页）：`dialogue` 视图 `AIDialogueStage` 的守卫 `active=true`；点「查看详细反馈」`onProceed` 只 `setView('review')`，**不压历史条目**，`AIDialogueStage` 守卫 `active=false`（`stopSpeech` 先停朗读、弹框状态清空），同页 `reviewGuard = useBackGuard({ active: view === 'review', armed: true })` 接管，共用同一条同 URL 哨兵；复盘确认后清理并再退一条，回到上一阶段（练习题页 `/train`）。两守卫监听互斥，切换视图不需要重新压栈。
- 跨页返回：`/dialogue → /train` 由浏览器后退直接完成（一级导航，`/train → /dialogue` 是 `router.push` 压的历史条目）；`/train` 重新挂载，练习题从第一题重新开始。

### 验证

- 单测：`tests/unit/scene-learning/study-flow-header.test.ts`（v1.121 重写）钉住 `StudyFlowHeader` 渲染结果与同参数 `TopBar` 完全一致、眉标「分类 / 主题」+ 衬线场景名、44px 返回圆钮、不含 qapair/阶段轨/点阵/目标槽位、`onBack` 必填注入且源码不触碰 `window.history`，并守卫 API 用 `getSceneOverviewScene` 同源下发 `scene`。`tests/unit/scene-learning/study-back-guard.test.ts` 钉住哨兵协议：`__studyBackGuard` 按 URL 精确匹配、`withBackGuard` 以当前 state 浅拷贝为底保留 Next.js 内部字段与额外字段且不共享引用、`null`/字符串/数组为底可写入、畸形哨兵视为无守卫。`tests/unit/scene-learning/sub-scene-learn-shell.test.ts` 钉住外壳只负责加载/高度；四阶段与复盘统一渲染 `StudyFlowHeader` 且不再传 `qapairTitle` / `dots`，其中复盘页头只在 `dialogue/page.tsx`，`train/page.tsx` 不含 `StudyFlowHeader` / `AIDialogueStage` / `ReviewStage`。
- 浏览器实测（v1.80，Chromium `next dev` 实际交互，用户数据 `travel.airport.1_sub_1` 四题四轮）：① `/learn` 学完 4 句点「去练习」→ `/train` 只显示练习题面板；② `/train` 第 2 题（先「跳过这题」推进）按浏览器后退 → 弹「返回上一阶段？」且仍在第 2 题，点「继续学习」关闭并补回哨兵，再后退再次弹框；③ `/train` 跳过练习 → 确定 → `/dialogue` 对话视图（`__studyBackGuard.at` 指向 `/dialogue`），未开口后退直接回 `/train` 且不弹框；④ `/dialogue` 首轮 AI 对话后端可用（text 输入四轮，目标 1/4→4/4、出现「查看详细反馈」），开口 1 轮后后退弹「返回上一阶段？」（对话通关文案），取消后留在原位；⑤ 四轮达标点「查看详细反馈」→ 同 URL 切到复盘（`data-dialogue-panel` 由 dialogue 可见变 review 可见，`history.length` 不变），页头面包屑为最后一条历史 qapair 中文；⑥ 复盘视图后退弹「退出复盘？」（取消留复盘并补回哨兵，再后退再次弹），确认后回 `/train` 且练习页重新加载（从第 1 题重来）；⑦ 新标签直达 `/train`（`base=1`）跳过这题到第 2 题后退 → 弹框取消后仍 `base=1`，再后退再弹，确认后 `window.location.replace` 到 `/scene/travel.airport.1/overview`；⑧ 新标签直达 `/dialogue` 未开口点页头返回 → 不弹框、直接到 `/scene/travel.airport.1/overview`。深链兜底（v1.81）实测通过（最终实现 `base` 取压哨兵后 `history.length - 1`，复测 ⑦ 取消/再后退/确认全链路通过）。
- 浏览器（v1.121）：390×844 实测大纲页与 `/demo`、`/learn`、`/train`、`/dialogue` 四屏页头逐像素一致（44px 返回圆钮 + 眉标「出国旅行 / 机场与航班」+ 衬线「机场值机与行李托运」），AI 对话页 `#sub-scene-header-slot` 的「本次目标」触发器仍在页头右栏且可展开 `#coverage-drawer`，0 页面错误。

**反例**：不要在页面里另写流程条 / 点阵 / 子场景面包屑；不要把 `StudyFlowHeader` 同时放进外壳和阶段，造成一屏两个页头；不要把 `#sub-scene-header-slot` 放回面包屑右上，会压掉中文 qapair；不要恢复 `SegmentProgress` / `StageProgressBar` / `FlowSteps` / `StageDots` / `variant` / `showHeader` 这套旧分叉；不要在可见导航里加英文副标题或主题路径；不要为了画页头把练习索引、AI 覆盖账本提升成页面状态。

---

---
## SSR 首屏注入与请求代际守卫（v1.127 新增，已接入）

首页 `/` 与练习题页 `/train` 改为 Server Component 取数 + 客户端展示两段式：页面 `page.tsx` 调 L0 目录取数（`getHomeData` / `getTrainData`），随首屏把结果注入客户端组件（`HomeClient.tsx` / `TrainClient.tsx`），消除「挂载 → effect → 串行 HTTP」瀑布。

| 契约 | 位置 | 口径 |
|------|------|------|
| `useSubSceneDetail(subSceneId, initialData?)` | `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell.tsx` | 返回 `{ data, isLoading, error, retry }`；`initialData` 非空时用它初始化 `data` 且 `isLoading=false`，首帧跳过 HTTP，仅显式 `retry()` 走 `/api/sub-scenes/[subSceneId]`；`requestIdRef` 单调递增作**请求代际守卫**（P-21 / ARCH-035），`subSceneId` 变化或卸载时旧请求晚到响应一律丢弃，不覆盖当前子场景 |
| `PracticeStage.initialQuestions?: PracticeQuestion[]` | `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/PracticeStage.tsx` | 非空时直接作为题目与队列初值、`isLoading=false` 并跳过客户端拉取；错误重试改 `retryTick` 本地重试，不再整页 `location.reload()`；`phrase-detail` / `test` 的 `ClientComponent` 同步去掉 `alert` / `location.reload()` |
| `TrainClient` 装配 | `src/app/scene/[sceneId]/sub/[subSceneId]/train/TrainClient.tsx` | 接 `train/page.tsx`（Server Component，调 `getTrainData` 并行取齐 `detail` 与 `questions`）的 `initial`，把 `initial?.detail` 传 `useSubSceneDetail`、`initial?.questions` 传 `PracticeStage`；词提示仍由 `collectVocabularyHints(data?.qaPairs ?? [])` 派生 |

**不变量**：SSR 注入的 `initialData` / `initialQuestions` 只避免首帧请求，不改变失败可重试契约；显式重试仍走 API 并经代际守卫校验；客户端组件不得改从 `window` 或全局对象读取服务端数据。

---

## 枚举字典层（v1.60 新增，已接入）

分类/难度等枚举的「key → 展示文案」唯一真源在数据库 `dictionaries` 表；前端只认 key，展示时统一查字典。该层不是 UI 组件，但按 L0/L1/L2/L4 分层复用，禁止在页面里另写中文映射表或模块级缓存。

| 层 | 位置 | 职责与真实签名 |
|----|------|----------------|
| L0 | `src/lib/dictionary/types.ts` | 白名单与类型：`DICTIONARY_TYPES`、`CATEGORY_KEYS`、`SCENE_DIFFICULTY_KEYS`、`isCategoryKey` / `isSceneDifficultyKey` / `isDictionaryType`；对外契约 `DictionaryValue`（`status` / `error` / `snapshot` / `t(type, key, lang?)` / `retry`）只在此定义，L1/L2 共用，不承载任何中文文案 |
| L0 | `src/lib/dictionary/translate.ts` | `translate(snapshot, type, key, lang)`：回退链 目标语言 → zh → key；缺 key `console.warn`（生产每 key 一次）。纯函数、无 React |
| L0 | `src/lib/dictionary/snapshot.ts` | `emptySnapshot()`、`groupEntries(entries)`（按 type 分组并保序）、`staticFallbackSnapshot()`（迁移 0006 的 9 行构建期静态中文种子；仅 layout 预取超时/失败兜底，DB 仍是唯一真源，HC-002 已确认接受字典变更延迟到下次构建） |
| L0 | `src/lib/dictionary/presentation.ts` | `categoryStyle(key)` / `difficultyStyle(key)`：emoji 与配色样式收口，跳过未知 key 给默认样式，不含文案 |
| L0 | `src/lib/dictionary/filter.ts` | `parseCategoryFilter(raw)`：`null`/空串/`all` → 不过滤；合法 key → 该 key；其余返回 `ok:false`，由 `/api/topics`、`/api/scenes` 路由返回 400 `INVALID_CATEGORY`（不静默返回空数组） |
| L0 数据层 | `src/lib/db/dictionary.ts` | `getDictionarySnapshot()` / `listDictionaryEntries()` / `listDictionaryEntriesByType()` / `resolveDictionaryText()`：60 秒进程内缓存（只缓存成功、失败下次重试、并发共享 inflight Promise）、byType 复用全量缓存；查询加 4000ms 超时上界（Neon 冷连接可到 2–3s 不误判健康 DB）；读失败一律上抛；`resolveDictionaryText` 缺项/空文案告警后回退 null；`digest === 'DYNAMIC_SERVER_USAGE'` 不包装成数据库故障日志 |
| L1 | `src/hooks/useDictionary.ts` | `useDictionary({ snapshot, error })` → `DictionaryValue`；`status` 三态 `loading` / `ready` / `error`；`retry()` 拉取 `/api/dictionaries?fresh=1`（绕开 CDN 旧条目）并 `groupEntries`，inFlight ref 去重，失败保留 error，不复用旧快照以外的第二份缓存 |
| L2 | `src/components/dict/dictionary-context.ts` | `DictionaryContext` 默认值 `null`；`useDict()` 未挂 Provider 时抛错（不静默降级）；`export type DictionaryContextValue = DictionaryValue` |
| L4 | `src/app/_shared/dict/DictionaryProvider.tsx` | 唯一挂载点：接收 layout 服务端预取的 `initialSnapshot`/`initialError`，零 fetch、零缓存；`status !== 'ready'` 全程渲染 `role="alert"` 顶部黄条——error 显示「分类文案加载失败，当前显示的是静态兜底文案（错误码）」+「重试」，loading 显示「正在重新加载分类文案…」并禁用按钮；被 `layout.tsx` 包住全站 |

`layout.tsx` 的 `loadDictionary()` 在预取超时/失败时返回 `{ snapshot: staticFallbackSnapshot(), error: 'DICTIONARY_LOAD_FAILED' }`（原始错误含 SQL 片段只进服务端日志）；首帧即中文文案，不再闪英文 key，但告警横幅仍可见可重试（ARCH-019 / HC-002）。

**不变量**

1. 页面/组件只写 `t(type, key)`（非 React 处用 `translate`），不得出现中文分类/难度映射表或裸 key 直接展示给用户；`translate` 回退到 key 仍是最后一道保护，不是正常展示（首帧异常兜底已由 `staticFallbackSnapshot()` 顶上）。
2. 展示文案只存 `dictionaries` 表；`staticFallbackSnapshot()` 与迁移 0006 的 9 行种子一致，仅作故障兜底、不是文案真源，代价是字典变更最长延迟到下次构建；代码里的 `CATEGORY_KEYS`/`SCENE_DIFFICULTY_KEYS` 只是防手滑的类型白名单。
3. 字典加载失败必须可见、可重试（ARCH-019）：Provider 横幅保留到恢复 `ready`，文案明确「当前显示的是静态兜底文案」；消费页（如 `/scene` 主题列表）自己的接口失败也要有显式错误与重试，不能把失败显示成空数据。
4. 告警条只展示稳定机器码（如 `DICTIONARY_LOAD_FAILED`），原始错误（可能含 SQL）只进服务端日志。
5. 值域隔离：`scene-difficulty` 只用于 `scenes.difficulty`；语音练习 `easy/medium/hard` 与短语难度不纳入本字典。

---

## 插件契约（消息级能力，v1.36）

> 这里说的「插件」不是动态加载的模块，而是**旁挂在消息上的能力**：翻译、重听、意图分析、句子分析、录音回放、覆盖判定。它们共享同一套宿主，不各建缓存。

### 契约

| 项 | 规定 |
|---|---|
| 状态宿主 | `useMessageActions`（内部含 `message-resource` / `translation-store` / `useReplyIntent` / `useTurnAnalysis`）。页面只调用属性包与动作，不持有第二份状态 |
| 状态四值 | `idle / requesting / ready / failed`。`failed` 只由宿主记录，页面不得自建失败集合 |
| 身份 | 一切写回按**消息 id**；请求返回前先比号（点击顺序）与存活（消息是否还在），两条都过才落地 |
| 失效 | 消息从真源消失（撤销 / 重建）时，宿主按 id 清理缓存、面板选择、播放态与失败标记；页面不需要也不应再手写 `forget` |
| 页面职责 | 只声明页面才知道的三件事：`intentEnabled`（流式中 / 开场白不给入口）、`onRequestAnalysis`（本页怎么发分析）、`analysisUsable`（空壳算不算失败） |
| 依赖方向 | 插件只依赖内核契约与 L1/L2；不得 import `src/app/**`（boundary-check 强制） |

### 新增一个消息级能力（检查单）

1. 能力属于「旁挂、可独立失效、页面无关」吗？是 → 宿主 + 插件；否（轮次上限、完成判定、prompt 主体）→ 留在页面或内核。
2. 状态、在途、失败、失效是否都进宿主？页面只留「怎么发请求」与「给不给入口」。
3. 写回是否带消息 id 与点击序号？撤销后晚到的结果是否被丢弃？
4. 是否需要改 `AiMessage` 的 props？先确认能否走 `actions` 控制器（属性包），否则两页又会各接一次线。
5. 文档与单测：宿主契约进本节，纯函数进 `tests/unit/chat/`；涉及气泡行为的补 E2E。

### 反例

- **插件各自 `fetch` + 各自缓存**：三个能力就有三份在途表与三套作废逻辑，撤销时漏一处就是「面板还开着、消息已经没了」。
- **页面自建失败集合**：宿主已经记录 `failed`，页面再存一份只会在撤销后不同步。
- **把插件状态提升成页面布尔开关**（`isAnalyzingIntent` 等）：开关之间的组合状态会指数增长，最后没人能说清「按钮为什么转圈」。

---

**缓存位置（v1.37 补）**：插件请求的模块级缓存必须落在 L1 模块（范例：`lib/chat/expression-alternatives.ts` 的 `loadExpressionAlternatives`——按请求体去重、失败即删、`cancelled` 只负责不落 state）。组件只调用 L1，不自带第二份 Map；否则「同一句不重复打模型」的保证会随组件卸载/挂载失效。

## 全局基础组件

| 路径 | 一句话职责 | 关键 props | 何时用 | 反例 |
|------|-----------|-----------|--------|------|
| `src/components/Loading.tsx` | 双环旋转加载（含文案与进度点）；另导出 `LoadingSpinner` 与 `InlineLoading` | `Loading`: `message?/subMessage?/size?: 'sm'\|'md'\|'lg'/variant?: 'primary'\|'purple'\|'green'\|'orange'/fullScreen?/className?`；`LoadingSpinner`: `size?/variant?/className?`；`InlineLoading`: `message?/size?: 'sm'\|'md'` | 页面/整屏等待用 `Loading`，按钮内联用 `LoadingSpinner`（`AudioInputBar` 就用它） | 不要在页面里手写 `animate-spin` 的 div：尺寸与配色档位已经统一，重复实现会出现两种转圈 |
| `src/components/BottomNav.tsx` | 底部四项导航（首页/场景学习/复习册/我的），含激活态与安全区 | 无 props；读 `usePathname()`。**盒高由 token 决定**：内层 `h-[calc(var(--bottom-nav-h)-1px)]`（减 1px 补 `nav` 自己的 `border-t`），不得靠内容撑高 | 由 `src/app/_shared/shell/AppShell.tsx` 按路由唯一挂载（沉浸页隐藏） | 不要在子页面再挂一个；导航项与 `isActive` 规则（`/scene`、`/topic` 前缀；`/vocab-book`、`/phrase-library`、`/phrase-detail` 归入复习册）改动会影响全局；不要把高度改回内容驱动（曾因此比 `--bottom-nav-h` 矮 3px，全站 fixed 底栏都得自己补白底板） |
| `src/components/Breadcrumb.tsx` | 层级导航条：非当前级灰、当前级深色加粗、可点击级带 hover | `items: { label: string; onClick?: () => void }[]` | 场景概览、主题详情这类「A / B / C」层级页 | 不要把 `onClick` 给最后一级（组件会忽略它，但语义上最后一级就是当前页） |
| `src/components/ui/BackGuardDialog.tsx` | 二级导航后退确认框（见「浏览器历史协议」） | `open/onCancel/onConfirm/title?/description?/cancelLabel?/confirmLabel?` | 任何需要拦截浏览器后退的阶段，配合 `useBackGuard` | 不要在页面里手写遮罩与确认按钮：文案、按钮层级、关闭路径会各写一套（当前关闭路径只有「取消 / 确认」两个按钮，未实现 Esc 与点遮罩关闭） |
| `src/app/_shared/audio/GlobalAudioController.tsx` | 全局音频互斥：任何媒体开始播放时自动暂停其他媒体 | 无 props，返回 `null` | 只在根布局挂一次 | 不要用事件委托替代它：`new Audio()` 的元素不在 DOM 树里，`play` 事件不冒泡到 `document`，只有拦截 `HTMLMediaElement.prototype.play` 才能覆盖全部实例 |

### 视觉原语与页面外壳（v1.89 新增，已接入）

改造前的情况：颜色是散在页面里的 778 处硬编码 hex（`#4F7CF0` 出现 140 次），层级靠「加粗 + 彩色浅底 + 投影」，
同一件事（返回键、主按钮、区段标题、读数、空态）在 4–6 个页面各写一份。这一节是那次收敛的产物：
**页面的排版与配色只能组合这里的件，不再内联 class 字符串。**

| 路径 | 一句话职责 | 关键 props | 何时用 | 反例 |
|------|-----------|-----------|--------|------|
| `src/app/_shared/shell/AppShell.tsx` | 页面外壳：挂全局 `BottomNav`，并按路由前缀判定**沉浸页**（`/sub/**`、`/test**`）/ `QuotaNoticeHost`（额度超额 toast，0014）；沉浸页把 `--bottom-reserve` 覆盖为 `0px` 并写 `data-chrome="immersive"` | 无 | 只在 `src/app/layout.tsx` 用一次 | 不要在页面里再挂 `BottomNav`，也不要靠页面私有标记去改导航（见底部导航带三条契约） |
| `src/components/ui/Haze.tsx` | 雾团：晨光之下的第二层柔光（三颗模糊彩圆：桃/雾蓝/薄荷） | `variant: 'home'\|'hero'\|'reader'` | 任何有晨光的页面都该配一层；表里没列变体就说明该屏不该有雾团 | 自己写 `filter: blur()` 的装饰圆：半径/位置/透明度一散就再也对不齐原型 |
| `src/components/ui/PageShell.tsx` | 索引页外壳：画布底 + 一层晨光 + 430px 内容列 + `pb-[var(--bottom-reserve)]` | `glow: 'g1'\|'g2'\|'g3'\|'g4'`（按页面固定分配）、`haze?: 'home'\|'hero'\|'reader'`、`bare?`、`className?` | 首页 / 场景学习 / 复习册 / 我的 / 短语库这类一级页 | 页面自己写 `min-h-screen bg-… max-w-[430px] mx-auto`：三处细节会各自漂移（历史上有的带 max-w、有的自己写 `pb-20`） |
| `src/components/ui/PageHead.tsx` | 索引页大标题：眉标 + 衬线 31px 标题 + 副标题 + 右上动作位 | `kicker?/title/sub?/trailing?` | 一级页顶部 | 用 `text-2xl font-bold` 自己拼标题：层级会退回「靠字重和颜色」 |
| `src/components/ui/TopBar.tsx` | 二级页页头：返回圆钮 + 居中两行标题（眉标 + 衬线 17px）+ 右侧动作位 | `onBack?/backLabel?/kicker?/title?/trailing?` | 主题详情、短语详情这类二级页 | 让标题跟着左右内容宽度自适应：不同页面会一行左一行右地抖（三列定宽 44/1fr/44 就是为此） |
| `src/components/ui/BackButton.tsx` | 返回圆钮（**玻璃**：`rgb(var(--card-rgb)/.86)` + `1px rgb(255 255 255/.9)` + `0 4px 12px rgb(90 70 50/.08)` + `backdrop-blur(6px)`，压在 hero 封面上会透出底图）；两档尺寸都来自原型——`md` 44（`.circle`，页头默认）、`sm` 34（`.rail-crumb .circle.sm`，旧学习流程面包屑行） | `onClick: () => void`（必填）、`size?: 'md' \| 'sm'`（默认 `md`）、`label?`、`className?` | 任何需要返回的页头；`StudyFlowHeader` 经 `TopBar` 用默认 `md` 44px，与大纲页一致 | 页面内自定义返回按钮（`boundary-check.sh` 已定为硬规则）；也不要为了「差不多」覆盖它的圆角与尺寸，那是上一版 4 份实现漂移的起点 |
| `src/components/ui/InkPill.tsx` | 一屏唯一的墨色主行动（可渲染成 `<button>` 或路由 `<Link>`） | `children/onClick?/href?/type?='button'/size?='md'\|'sm'/glass?/wide?/disabled?` | 每个区域至多一个，放在该区域唯一的「下一步」上 | 开 `primary/secondary` 色调开关：需要第二种按钮时用 `CircleButton` 或文字链，不要再造彩色主按钮 |
| `src/components/ui/CircleButton.tsx` | 图标圆钮（返回、播放、筛选、设置） | `ariaLabel`（**必填**）、`onClick?`、`size?: 'md'\|'sm'\|'xs'`、`tone?: 'paper'\|'ink'` | 只有图标、没有文案的动作 | 省略 `ariaLabel`：这些按钮大多只有图标，读屏用户会点不到（所以做成必填，而不是写注释提醒） |
| `src/components/ui/Chip.tsx` | 标签 / 筛选 chip | `onClick?`（给了才可点）、`active?`、`tone?: 'default'\|'ink'\|'paper'\|'ember'` | 分类筛选、场景类别、难度标签 | 选中态用蓝色浅底：全站「选中」与「主行动」是同一个墨色，颜色语义只留两档 |
| `src/components/ui/TurnDots.tsx` | 回合点：一排 16×3 短条 + 「1 / 4」读数（原型 `.turn-dots`），点亮到第几轮就亮几条 | `current`（1 起）、`total`（上限 12）、`className?` | 对话/练习的**回合**记账（AI 对话输入区上方、练习轮次） | 拿进度条表达离散回合：`progress` 会读成「还剩 3/4 的路」，而回合是「第几句」的计数；也不要在页面里手画一排名 `<i>` |
| `src/components/ui/Paper.tsx` / `PaperList.tsx` | 纸面容器（`--card` 底 + `--hairline` 边 + `--shadow-paper`）与分组列表容器 | `Paper`: `pad?: 'sm'\|'md'\|'none'`、`size?`、`as?`；`PaperList`: `children/className` | 任何成块内容；列表用 `PaperList` + 行内 `divide-y` | 每条列表项各给一张带投影的卡：一屏十几张浮卡会让列表读成十几个并列结论 |
| `src/components/ui/SectionHead.tsx` | 区段标题：衬线标题 + 右侧读数或「更多」 | `size?: 'lg'\|'md'\|'sm'`（`lg` 21/400 索引页、`md` 22/400、`sm` **17/650 场景列表分类**）、`title/meta?/link?: {label, href}`、`className?` | 页内分节 | 两种场景用同一档：分类标题是扫读锚点，21/400 在列表里会「虚」，17/650 在索引页又会「吵」；右侧读数也不要加浅底 chip（原型 `.group-head span` 只是 10.5px 三级字） |
| `src/components/ui/StatBlock.tsx` | 读数块：小标签 + 衬线大数字 + 单位 + 说明 | `label/value/unit?/detail?` | 统计数字（首页两格、复习册顶格）。**我的页三格不用它**：原型是 `.stat-trio`（数字在上、说明在下、无纸卡无分隔线），v1.103 已改为页内内联 | 每处自己写 `text-2xl font-bold`，字号档位会互不相同 |
| `src/components/ui/TimeScale.tsx` | 时间刻度：细刻度 + 每段主刻度 + 余烬指针 | `total/done/left/right?` | 首页章节头、场景大纲 hero | 用进度环：环只表达百分比，回答不了「总共几段 / 走到第几段」；而且两处若各算一遍，分母会一个写 6 一个写 5。细刻度步长由主刻度步长 / 8 派生（`--tl-major-step` / `--tl-minor-step` CSS 变量），保证大刻度与小刻度严格对齐，不再各用一套固定百分比 |
| `src/components/ui/ActionDock.tsx` | 贴底动作区：渐隐遮罩 + 安全区 + 贴在全局导航之上 | `children`、`fade?: 'sm'\|'md'` | 底部主行动（学习流程里的「下一句 / 提交」） | 自己写 `fixed bottom-0`：`fixed` 不参与 `main` 的 padding 让位，会被不透明的导航压住并点不到（历史上 review / test 两页都踩过） |
| `src/components/ui/EmptyState.tsx` | 空态 / 失败态：图标 + 结论 + 说明 + 动作 | `icon?/title/desc?/action?` | 列表为空、请求失败 | 「加载失败」在 4 个页面被写过 4 遍、文案与重试按钮位置各不相同 |
| `src/components/ui/Icon.tsx` | 线性图标集（12/16/20px，`stroke` 1.55，与原型 `.ic` 同值） | `name: IconName`、`size?`、`className?`、`strokeWidth?` | 页面内一切小图标 | 再引入第二套图标库：线宽与端点会不一致（项目里仍存量的 emoji 属于待收口内容，不要新增）。`play` / `speaker` 的路径照抄原型 `<symbol id="i-play">` / `#i-volume`，不要换成「看起来差不多」的自绘三角/喇叭 |
| `src/components/ui/RouteLoading.tsx` | 路由切换骨架（L2 纯呈现）：与目标页同 `glow`、同高度、同版式的静态占位，消除点击后「点了没反应」的等待真空 | `glow?: PageGlowVariant`、`preset?: 'index'\|'topbar'\|'scene-list'\|'topic'\|'overview'\|'immersive'`、`label?` | 仅由 `src/app/loading.tsx` 渲染；glow / 形态 / 沉浸态全部来自 L0 `@/lib/route/visual` 的 `resolveRouteVisual()`，骨架不自带第二份映射 | 逐页新增 `loading.tsx`、骨架自带 `motion.` / 网络请求或写死某一档 `page-glow--gX`：前者造成「通用骨架→专属骨架→内容」两段闪烁，后者与真实页漂移 |

**路由加载与错误边界（v1.116 新增，v1.118 收口单一真源，v1.148 对齐骨架几何）**：全站只有根 `src/app/loading.tsx`（`'use client'` 薄适配层，`usePathname()` → `resolveRouteLoading()` → `RouteLoading`）与根 `src/app/error.tsx`（`EmptyState` + `InkPill onClick={reset}`，只记录 `error.digest`）。`glow` / `immersive` / `skeletonPreset` 的唯一真源是 L0 `src/lib/route/visual.ts`（`resolveRouteVisual`）：`AppShell`（导航显隐）、`PageShell`（默认 glow）、`SubSceneLearnShell`、`DialogueClient` 与 `RouteLoading` 全部从这一份派生，页面不再传 `glow="gX"`、沉浸骨架的高度与色温随同一 `immersive` 标志切换。根 `loading.tsx` 挂在 `AppShell` 的 `{children}` 插槽上，`AppShell` 常驻边界之外，因此骨架与沉浸态由同一次 commit 确定，不闪底部导航；不得新增路由级 `loading.tsx`、`template.tsx` 或客户端页 `loading.tsx`。

六套骨架预设与目标页版式逐项对齐（v1.148 起，v1.149 拆出 `scene-list`）：`index` 用 `PageHeadBones`（左对齐大标题、无返回钮）服务 `/`、`/vocab-book`、`/profile`；`scene-list` 服务 `/scene`，沿用 `PageHeadBones` 并画 `SectionHead size="sm"` 分类标题 + 横向 248×158 `bg-cover-holder` 主题封面轨（标题、场景数胶囊与右下箭头骨都落在 `TopicCard` 同坐标）；`topbar` 用 `TopBarBones`（44px 返回圆钮 + 眉标/标题）服务 `/phrase-library`、`/phrase-detail` 及非示范的 `/sub/*`、`/open-practice/*`；`topic` 为 240px 封面 hero + `SectionHead` + `paper rows` 序号场景行；`overview` 为 24px 纸面 hero（雾团位 + 84×118 小封面 + 单 42px 墨胶囊）+ `SectionHead size="md"` + 发丝线路线 + 综合演练卡；`immersive` 仅服务示范对话，气泡骨用 18px/7px 收角、说话人标签与音频位，底栏用 `.dock.reader-dock` + 50px 墨主按钮 + 跳过位，不再画 48px 裸灰胶囊。页内骨架同步收口：`SubSceneLearnShell` 去掉未定义的 `rounded-card` 并补 TopBar 占位与 `paper` 卡，`scene/page.tsx` 分类标题骨对齐 `SectionHead size="sm"` 与 `bg-cover-holder` 封面骨，`ReviewStage` 改发丝线分隔行。

**三条硬性约束（v1.89 起）**

#### 底部输入区三段式与光层锚定（v1.103 新增，已接入）

三件在原型里是「一条规则」、在我们这里曾经各写一份、于是逐屏漂移的东西，统一收口如下：

| 件 | 原型依据 | 实现约定 |
|----|----------|----------|
| 输入 dock 的三段式 | `.dock{height:62px;padding:6px;border:1px solid rgba(255,255,255,.65);border-radius:999px;background:transparent;backdrop-filter:blur(16px);box-shadow:var(--shadow-dock)}` + `.reader-dock .dock{gap:6px}` | `globals.css` 的 `.dock` / `.reader-dock` 是唯一几何与玻璃真源（v1.109 示范页、v1.110 精学页、v1.112 底部导航接入）；`InputDock` 与示范/精学/导航共用；真半透明，页面晨光与雾团可透过胶囊。收束态（`notice`）不套这个壳 |
| 底部渐隐层 `.bottom-fade` | 原型 `.dock-fade{height:136px;bottom:0;position:absolute;background:linear-gradient(0deg,rgba(250,248,245,.14),transparent)}` | `globals.css` 的 `.bottom-fade` 是全部 5 处底部胶囊共用的渐隐真源，最大 alpha ≤ 0.14（v1.120 由 0.42 降到 0.14/0.05）：只做轻雾过渡，不得在浅色晨光上形成实底白横带；悬浮栏一律 `absolute`/`fixed` 覆盖滚动区，滚动容器用 `pb-[88px]` 让位，不让 footer 占文档流切断词 chip |
| dock 内的圆钮 | `.reader-dock .circle{box-shadow:none;border-color:var(--hairline);background:var(--card);color:var(--text)}` | `globals.css` 的 `.dock .circle-btn` 压平玻璃层并改 `color: var(--text-body)`；示范页播放圆钮内 `Icon name="play" size={20}`；页面把「进通话」放进 `InputDock` 的 **`leadingAction`** 插槽（左），键盘切换由 `AudioInputBar` 自带（右） |
| 麦克风胶囊 | `.reader-dock .ink-pill{flex:1;height:50px;font-size:13px;padding:0 12px;gap:9px}`；文案在前、图标在后 | `globals.css` 的 `.reader-dock .ink-pill` 同时服务示范页/精学页 `InkPill` 与 `AudioInputBar` 主按钮（13px/600、px 12、gap 9，色 `var(--canvas)`），行间距 `gap-1.5` |
| 对话流底色 | 11 屏 `page-glow g4` 直接衬在气泡下，**没有**对话区自铺底色 | `ActiveChatView` 的 `ConversationStage` 不再写 `bg-[var(--canvas)]`：一写就把洗色盖死 |
| 晨光层的锚定 | 原型每屏是固定 844px 的 `.screen`，`.page-glow{position:absolute;inset:0}` 挂在**视口**上 | `PageShell` 的光层用 `fixed inset-0`（注意别被 `.page-glow` 里的 `position:absolute` 反压）；写成随文档高度会纵向抻长 radial，长页面读出另一种色温 |
| 暖底正文色 | `#8A6448`（`.open-hint p` / `.streak-banner span` / `.bubble.me .zh`） | 新增 token `--peach-ink`；暖底上的说明文字用它，不要用灰字 `--faint` |

另外两条本轮定稿：

- **目标/提示这类气泡角标**里的图标必须**内联 SVG**，不要 `import Icon from '@/components/ui/Icon'`——chat 内核不允许 import `@/components/**`（分层硬规则），且 `Icon` 在模块顶层展开 JSX，被单测加载会撞 `React is not defined`。
- **句内「跟读」行**不要用负外边距把它顶到卡片边上：`-mr-1` 会吃掉卡片内边距导致文字被裁；用 `px-[3px]` 补水平内边距即可。


1. **颜色只能来自 token**：`src/styles/globals.css` 的 `:root` 是唯一真源（帆布/纸面/chip/发丝线/墨与字/余烬/晨雾/结果语义/两档投影/两套字族）。页面与组件不得新增一次性 `#hex` 或 `rgba(...)`；`tailwind.config.js` 里的旧色阶（`gray-*`、`blue-*`、`purple-*` 等）已重映射到语义 token，**属于过渡层**，新代码不要再用（迁移完成后整层删除）。
2. **余烬橙只标「现在」**：当前环节、正在播的那一句、今日点。一屏最多一个墨色胶囊主行动；橙色不做大面积填色。
3. **层级靠字号 / 字族 / 发丝线**：中文标题与数字用衬线（`.serif`），界面标签与按钮用无衬线。

**排版骨架：间距一律照抄原型 CSS（v1.96）**

原型真源是 `.temp/design-demos/style-refresh/dawn/dawn.css`（不在仓库内）。**间距、内边距、栅格列宽从它里面抄，
不靠目测对齐**——目测最容易错的是「差 3px」，而 3px 在一屏里只表现为「整体比原型松散一点」，说不清、也改不准。

对齐工具（都在 `.temp/`，一次性脚本，不入库）：

| 脚本 | 作用 | 关键点 |
|------|------|--------|
| `mkcompare.mjs` | 逐屏截原型与实现 | 原型抓 `figure.frame > .screen`（**不是整页**：十六个机身横向排列，抓整页会拿到旁边两屏）；实现侧 390×844 @2x，并每 400ms 移除 `#__vconsole` |
| `pair.py` | 左右拼图 `pair-<屏>.png` | 两侧统一缩到高 1000，便于逐屏比对 |
| `parity.mjs` | 字号/字重/斜体/衬线直方图差异 | 只给「我们缺哪一档」，不给位置；定位用下一个 |
| `boxcheck.mjs` | 指定文案的盒子几何（padding/margin/gap/宽高/y） | 两侧取「最深匹配元素 + 父 + 祖父」，直接读出哪个值不一样 |

**视口差要记住**：原型 `.screen` 是 374px 宽（390 的机身里含 8px 边），我们是 390px。
所以我们的可用宽度多 16px，**换行点会比原型晚**（同一个 22px 句子在原型折两行、我们一行）。
这不是字号错，不要去调字号来「凑折行」。

**三条结构判定（v1.96 定稿，改版式前先看这里）**

| 判定 | 具体 | 反例 |
|------|------|------|
| 卡片只装「题面」 | 练习页 `.question-card` 里只有题型 / 情境 / 提示块；`提示 N / M` 行（`.hint-row`）与回答区（`.answer-zone`，含 84px 录音球、跳过这题）都在**卡片之外**的帆布上 | 把回答区塞进卡里：题面与操作挤成一块，录音球看起来像卡内的图标，而不是本页的主行动 |
| 四条学习流程的底栏统一是 `.dock` | 卡片色胶囊（`rounded-full` + `p-1.5` + `shadow-float`），左右内缩 16、离底 14；示范 / 精学 / 练习 / 对话四屏一致 | 用「整条实心条 + 顶部 `border-t`」：一屏底部出现第二条发丝线，和卡片边缘互相打架（示范页曾经这样） |
| 示范对话不套白卡 | 气泡直接铺在 `.body` 上，段间距 14；`BubbleShell` 自带底色与投影，外面再加一层卡会得到「卡里再卡」 | 给整段对话套一张 `Paper`：气泡的白底与卡的白底同色，细边消失、只剩阴影，读起来像列表而不是对话 |

**关键骨架的确定数值（v1.97 定稿，改这些值前先量原型）**

| 件 | 值 | 原型出处 |
|----|----|----------|
| 底部导航 | 外壳 `left/right 16`、`.nav-float`（安全区 + 14px 离底缝）；胶囊复用 `.dock`（`h 62` / `p 6` / `radius 999` / `background:transparent` / `border 1px rgba(255,255,255,.65)` / `blur(16px)`），`.nav-float .dock` 叠 `var(--shadow-paper), var(--shadow-dock)` 增加纸卡层次；单项 `h 50` / `min-w 50` / `px 11` / `gap 6` / `font 10.5/500`（选中 `bg ink` + `600` + `--shadow-pill`）；图标 19；`.nav-tab` 按压与 `.ink-pill` 同源（`transform scale .98`、保留 `--shadow-pill`），未选中轻染 `chip` | `.nav-float` / `.dock` / `.nav-tab` |
| 学习流程面包屑 | `grid-template-columns: 34px 1fr`（**不是** `44px 1fr 44px`）——中间要放「子场景 / 当前句子」整行，留空尾列会把它压成省略号；圆形返回键 34、图标 15、`box-shadow: none` | `.rail-crumb` |
| 场景卡片（封面轨） | `248 × 158`、`radius 18`、轨 `gap 12` + `margin 0 -16` + `padding 2 16 6` + 右侧 3% 渐隐 | `.cover-rail` / `.cover-card` |
| 示范对话段间距 | 气泡之间 `14`，气泡不套卡 | `.body` 上的直接子元素 |
| 首页快捷三格 | `grid 3` / `gap 8` / `mt 12`；格子 `radius 16` / `padding 10 4` / `gap 5` / `font 10`；**字形用 emoji（16px / line-height 1）**，不是线描图标 | `.quick-row` / `.quick` |
| 首页头像 | 纸白圆 + 墨字（`bg card` + `border hairline` + `shadow-paper`），不是实心墨圆 | `.circle.aa` |

**投影共四档（v1.92 收口三档，后补 `--shadow-dock` 为第四档）**

| token | 用在哪 | 为什么是它 |
|-------|--------|------------|
| `--shadow-paper`（`shadow-paper` / Tailwind `shadow-card` 别名） | 一切卡片、纸面、列表、浮层内的控件 | 贴地接触影 `0 1px 2px .04` + 中距抬升影 `0 4px 10px -2px .06` + 远端扩散影 `0 12px 26px -8px .08`（暖灰 `90,70,50`）；单层 6% 在浅色晨光上读不出高度，三层轻叠加让「纸浮在帆布上」清晰可感又不发脏；内嵌浅底块（`bg-chip` / `bg-peach` / 提示条）不是纸卡，不加影 |
| `--shadow-float`（`shadow-float`） | 弹层、抽屉、toast | 需要离开页面平面时才用；同一屏出现两个 float 会让「谁在最上」失去唯一答案 |
| `--shadow-dock` | 所有底部悬浮胶囊 `.dock`（含底部导航） | 接触影 + 抬升影 + 顶边内高光三层；单层 `shadow-float` 压在四段 `.bottom-fade` 上高度感被洗白，不要再退回单层；底部导航另叠 `--shadow-paper` 呈纸卡高度，不新增第五档 token |
| `--shadow-pill`（`shadow-pill`） | **只给墨色主行动胶囊** | 影子是「墨在纸上的一点厚度」（`rgba(28,26,23,.13)`），不是光晕；与 float 的暖灰不同源，混用会让贴底按钮看起来像浮起的卡片 |

四个**状态描边环**（`0 0 0 Npx <半透明色>`，录音中的余烬环、通话挂断的危险环等）不是投影，而是「正在发生」的信号，保留并就地写在组件里；除此之外页面与组件不得再出现裸露的 `shadow-[…]`，也不要再在 JS 里写投影字符串常量——四档都在 `globals.css`，用 `var(--shadow-*)` 引用。

**可点纸卡的按压反馈 `.card-press`（v1.123）**

与 `.ink-pill:active`（`scale .98`）、`.circle-btn:active`（`scale .94`）共用同一套 0.16s 收缩语法，卡片幅度更轻（`scale .985`）；不新增投影档位。带 `.paper` / `shadow-paper` / `shadow-card` 的纸面卡按下时抬升影收平、底色轻染 `--chip`（保留 `--tw-ring-shadow` 选中环），内联投影封面卡（首页当前场景封面、主题封面卡）只做收缩；按压反馈只针对指针/触摸，键盘可达性由既有 `focus-visible` 承担。实现位于 `src/styles/globals.css` 的 `.paper` 段后：用独立 `scale` 属性而非 `transform`，避免被 Framer Motion 写入的内联 `transform` 覆盖；`:active` 沿祖先链命中，所以「`Paper` 包 `button`」的结构只需标在外层 `Paper` 上，禁用守卫用 `:has` 覆盖后代按钮，`cursor: pointer` 规避 iOS Safari 对非直接可点祖先不触发 `:active` 的 quirk。凡整卡可点的纸面（首页推荐场景行、首页当前场景封面、主题封面卡、综合演练卡、生词本词条卡、角色选择卡、分析报告维度卡）统一挂 `card-press`，并去掉原先分散的 `whileTap`；不可点的纸卡（首页读数卡、快捷三格、加载骨架）不得挂。

**录音球的动效复用（v1.125）**

练习页 84px 录音球（`PracticeStage`）不新造机制：录音时的呼吸晕复用 `.recording-animation`（`pulse-ring 1.5s`），球内三根跳动柱复用 `.audio-eq-bar`（`audio-eq 0.9s`、错峰 0.16s），点击一次性涟漪用 `.mic-tap`（`mic-tap 0.48s` 扩出淡出，`tapKey` 换 key 重放、不 remount 按钮），按下收缩用 `active:scale-[.94]`（静态按下变换，无持续动画）。前三者都登记在 `prefers-reduced-motion: reduce` 的关闭清单里；`.mic-tap` 规则必须写在该清单**之前**并设基态 `opacity: 0`，否则同权重后定义会覆盖 `animation: none` 且禁用动画后残留常驻环。对话输入条的 `RecordingWaveform` 与短语详情的 `.recording-animation` 各自按既有机制工作，不强行统一。

**两个容易踩的 token 细节**

| token | 为什么单独存在 |
|------|----------------|
| `--on-ink: #FFFDFA` | 压在墨色上的字/图标。它和 `--card` 同值但语义不同：卡片底色改深时不该连带改变墨底上的字。**历史坑**：这个 token 曾缺失，页面写 `text-[var(--on-ink)]` 会静默失效、继承正文深色，表现为「墨色按钮上的字几乎看不见」 |
| `--line-strong: #DCD5CA` | 控件边框（输入框、圆钮）。`--hairline` 只用于内容分隔线，两档混用会让输入框看起来「没有边」 |

**旧色阶与 token 同值（`tests/unit/styles/palette-sync.test.ts` 守着）**

全站仍有约 280 处改造前就写下的 `text-gray-*` / `bg-emerald-*` 类名，它们靠 `tailwind.config.js`
重定向到同一套 Dawn 调色板。于是同一个颜色有两个落点：`:root` 的 token 和 config 里的十六进制。
两边一旦漂移，页面会一半新纸色、一半旧灰白——两处都「看起来对」，最难发现。因此：

| 旧色阶 | token | 说明 |
|--------|-------|------|
| `gray-200 / 300 / 400 / 500 / 600 / 800 / 950` | `--hairline / --line-strong / --tick / --faint / --muted / --text-body / --ink` | **同值**，写 `text-gray-600` 与 `text-muted` 视觉等价 |
| `gray-50 / 100 / 700 / 900` | 无对应 token | 过渡调色板的补充步进（`#FBF9F6` / `#F5F1EA` / `#5F5951` / `#26231F`），只在旧页面里出现 |
| `ember-*` / `moss-*`（= `emerald` 等）/ `clay-*`（= `red` 等） | `--ember / --ember-ink / --peach-*`、`--ok / --ok-tint`、`--err / --err-tint` | 关键步进同值，中间步进是调色板补全 |
| `blue / indigo / purple / violet / fuchsia / pink` | `--ink` 系 | 旧品牌第二色没有语义，整条收进墨色——「选中 / 主行动」只剩一档 |

改 `:root` 里上述 token 的值时**必须同步** `tailwind.config.js` 的 `neutral` / `ember` / `moss` / `clay`
（否则 `palette-sync` 用例红）。新代码仍只写语义名，旧名只减不增。

> 自查一行：`node -e "…"` 式的 token 审计已进 `scripts/` 之外的临时脚本；提交前至少要确认**没有 `var(--x)` 引用了 `:root` 未定义的变量**（v1.89 收敛时一次性查出并修掉了 5 个别名：`--body`→`--text-body`、`--line`→`--hairline`、`--line-2`→`--line-strong`、`--icon-dim`→`--tick`、`--ink-2`→`--text-body`）。

### 计算样式对齐的四条经验（v1.95，全屏逐项比对后沉淀）

1. **同一「区段标题」在原型里不是一档**：`.group-head h2` = 21px/400（短语详情、角色选择、精学的「标准发音」「对话角色」），`.section-head h2` = 22px/400（首页「推荐场景」、场景大纲「学习路线」），`.scene-body .group-head h2` = 17px/650（场景列表分类）。`SectionHead` 因此保留 `lg`（21）/ `md`（22）/ `sm`（17·650）三档，不要合并。
2. **原型文件尾部有覆盖规则，只看第一处定义会读错**：`dawn.css` 在 v2.9/v2.10 段里给首页 `.home-content.chapter` 覆写了 `.home-title` 24px/700、`.stat-card b` 26px、`.hero-bottom .ink-pill` 11.5px、`.reader-dock .ink-pill` 13px、`.tl-head b` 12px/600。改字号前必须搜完整文件、取最后一条命中的规则，并以 computed style 为准。
3. **`<button>` 会吃掉继承来的 `font-style`**：点词句子里的每个词都是按钮，UA 样式把 `font-style: italic` 归零，于是「暖底斜体引用」一点词就整句变正体。`ClickableSentence` 用 `[font:inherit]` 一次性继承 family/style/weight/letter-spacing（保留 `whitespace-pre-wrap`）。
4. **探针先校准路由再比数字**：`.temp/parity.mjs` 早前把「主题详情」指到 `/scene/{id}`（其实是场景大纲）、「短语详情」指到 `/phrase-library`，得到的差异全是假阳性；加上 `waitUntil:'networkidle'` 才不会把异步加载中的空屏当成「字号缺失」。

### 晨光与层叠的三条硬约束（v1.93 新增，事故驱动）

背景「看着不一样」通常不是色值错，而是三层实现细节被忽略。三条都是实测踩出来的：

1. **动态拼出来的类名不要写进 `@layer components`**。Tailwind 会按源码文本裁剪这一层的组件类；
   `` `page-glow--${glow}` `` 这种模板字符串，扫描器只看得到字面量出现过的那一档——改造中四个变体
   只生成了 `g2`，其余页面背景退回纯画布色，肉眼判断成「背景颜色和原型不一样」。这些规则现在放在
   `globals.css` 的 `@layer` **之外**，不参与裁剪。新增同类「按枚举拼类名」的样式必须照此办理。
2. **光层用 `z-0`、内容用 `z-[1]`，不要用负 `z-index`**。负值只在最近的层叠上下文里生效；
   容器不创建上下文时，光层会被容器自己那张不透明背景盖死（计算样式里有渐变、像素全是画布色）。
   给容器加 `isolate` 能救光层，但会把页面里的 `position: fixed`（跟读面板、语法浮层、贴底动作区）
   关进局部层叠上下文。两档正 `z-index` 同时避开这两个坑。
3. **页面壳已经铺了画布底色，页面内层不要再铺一次**。`LearningStage` 根节点曾自带
   `bg-[var(--canvas)]`，整块把晨光挡在后面。需要「局部换底」时才用 `--card` / `--chip`。

> 排查手法（可复用）：Playwright 取 `getComputedStyle(光层).backgroundImage`，沿父链打印
> `z-index/isolation/opacity/transform/filter/background`，再对截图上无文字的水平带取平均 RGB，
> 与原型同一带位对比。字符串看起来对、像素不对时，问题一定在层叠或覆盖，不在色值。

### 底部导航带（v1.83，v1.84 去掉「合并面板」）

| 契约 | 说明 |
|------|------|
| 唯一事实源 | `--bottom-nav-h: 3.875rem`(62px，v1.86；原 5rem/80px) / `--bottom-nav-safe: env(safe-area-inset-bottom)` / `--float-gap: 14px` / `--bottom-reserve = 导航高度 + 14px 悬浮缝 + 8px 呼吸留白 + 安全区`（v1.113 再加 8px，避免最后一行紧贴胶囊上沿）。in-flow 内容用 `main` 的 `pb-[var(--bottom-reserve)]` 让位；固定悬浮动作栏用 `bottom: var(--bottom-dock-bottom)`（`.bottom-above-nav`：有导航时 `62 + 2×14 + 安全区`，与导航胶囊隔开 14px；沉浸页 `14 + 安全区`），**不写 `bottom-0`，也不叠 `safe-bottom` 以免双算** |
| 导航盒高必须等于 token | 导航内层 `h-[calc(var(--bottom-nav-h)-1px)]` + `box-border`，`nav` 本身只有 `border-t`。v1.82 之前导航高由内容撑出（1+16+60=77px）而 token 写 80px，全站因此长期存在 3px 灰缝，各页只能自己拿白底板盖——那是糊症状。改导航内边距 / 图标尺寸 / 字号时，盒高不变（内容居中），所以不会再漂 |
| 紧凑档只装三件东西（v1.86） | 62px 里放「21px 图标 + 10.5px 一行文字（`gap-0.5`）+ 2px 底部活动点」：`py-1` 外层 + 每项 `gap-0.5 px-3 py-1.5`。真机 360×645 上原 80px 导航吃掉 12% 屏高，而内容只需 45px，所以收下 18px。**要加第四件东西（角标、副标题、第二行）就必须同时改 token 与本表**，不允许再让内容反推高度（`tests/unit/components/bottom-nav.test.ts` 钉住 token 值 ≤ 4.5rem） |
| 层叠顺序（v1.90 修正） | 滚动内容 < `.nav-fade` 渐隐带（`AppShell`，z-40）< `ActionDock` 贴底动作区（z-45）< 底部导航（z-50） | 渐隐带原来挂在 `<nav>` 里面：`<nav>` 是 fixed + z-50 的定位祖先，它画的 136px 渐隐永远盖住页面贴底动作区，`/phrase-detail` 实测把墨胶囊洗成 `rgb(86,84,81)`（纯墨应为 `rgb(28,26,23)`）。同时 `PageShell` 根节点不能有 `isolate`——那会把 fixed 子元素关进 z-index:auto 的层叠上下文，动作区的 z-45 直接失效。两条必须一起满足 |
| **不做合并面板**（v1.84） | 页面底栏与全局导航**各自分层**：底栏用页面底色、导航用白底 + `border-t` + `-4px` 上投影。v1.82 试过「底栏改白底 + `data-merged-dock` + `:has()` 让导航投影让位」合成一整块白面板，v1.84 按用户意见撤销（`data-merged-dock` 与 `:has()` 规则一并删除）：那块「面板」把导航也画成了页面的一部分，两块都失去边界。**不要**再给 `BottomNav` 加 `showXxx` / 业务 prop 来换视觉，也不要靠页面私有标记去改导航 |


### 逐屏迁移状态（v1.90，16 屏）

改造口径：**只改呈现层**，业务逻辑、数据流、路由与 props 契约不动（唯一例外是已确认的三项：
首页 hero 的「继续学习」直跳当前环节、去掉首页搜索框、学习流程内隐藏底部导航）。
「已迁移」= 页头 / 动作区 / 卡片层级已换成原语，且 390×844 实测无横向溢出。

| # | 屏 | 路由 | 状态 | 备注 |
|---|----|------|------|------|
| 1 | 首页 | `/` | 已迁移 | hero = 第一推荐场景（深链 `…/sub/<id>/demo`），刻度代替进度环；快捷三格曾是「看着能点但其实没有 `onClick`」的按钮，已改成只读块 |
| 2 | 场景列表 | `/scene` | 已迁移 | `SceneCard` 重写为横向滚动封面 + 标题 + 「继续/开始」chip；分类 chip 吸顶 |
| 3 | 主题详情 | `/topic/[topicId]` | 已迁移 | 大封面 + 幽灵读数；主题卡不写自己的跳转目标，一律给 `/overview` |
| 4 | 场景大纲 | `/scene/[sceneId]/overview` | 已迁移 | 背景封面 + 章节刻度 + 环节行发丝线；底栏唯一墨胶囊「开始第 N 节」 |
| 5 | 示范对话 | `…/sub/[id]/demo` | 已迁移 | 页头换 `StudyFlowHeader`；「我」的气泡改墨色，播放钮统一 `CircleButton` |
| 6 | 逐句精学 | `…/sub/[id]/learn` | 已迁移 | 句子用 `.serif`（正体，无暖底斜体推荐句）；「对方可能这样答 / 换一种说法 / 我可以怎么答」发丝线并列分段，「这句的词与短语」自适应换行 |
| 7 | 练习 | `…/sub/[id]/train` | 已迁移 | 题头读数与「跳过」同一行；提示/改用打字从彩色文字链降为下划线正文色 |
| 8 | AI 对话 | `…/sub/[id]/dialogue` | 已迁移 | 气泡统一 `BubbleShell` 语法；播放条与输入条不再各写一套圆角阴影 |
| 9 | 自主练习·选角色 | `…/open-practice/role-selection` | 已迁移 | 分析结论一张纸面卡（发丝线分段），难度选中 = 墨色实心；底部唯一墨胶囊 |
| 10 | 自主练习·对话 | `…/open-practice/chat` | 已迁移 | `PageShell` 提供栏宽，输入区落在 `100dvh` 列底（不 fixed：键盘与收束态更稳）；撤销 toast 改墨底 |
| 11 | 短语库 | `/phrase-library` | 已迁移 | 搜索框改纸面胶囊、分类 chip 吸顶滚动、短语卡 18px 圆角 + 发丝线 |
| 12 | 短语详情 | `/phrase-detail` | 已迁移 | 词条主词 `.serif`；发音三块换 `SectionHead`；录音钮静止墨色 / 录音态余烬橙 |
| 13 | 复习册 | `/vocab-book` | 已迁移 | `PageHead` + 渐变进度条（今日学习/时长，`--chip` 槽 + 余烬填充）+ `PaperList`；已掌握/待复习用刻度条而不是彩色块 |
| 14 | 我的 | `/profile` | 已迁移 | 三格读数、今日进度发丝线条、徽章改衬线字标；设置项 `PaperList` |
| 15 | 测试 | `/test` | 已迁移 | 报告页：总分 `.serif num` + 等级 chip（不再色块横幅）、维度分数只取 ok/err、建议用 `PaperList` 序号；**修掉「报告比视口长时滚不动」**（根节点 `overflow-y-auto`） |
| 16 | 语音测试 | `/test-speech` | 已迁移 | ASR 自检页：诊断信息排正文、唯一墨胶囊「开始录音」 |

三个已知遗留（不是本轮的迁移范围内）：

| 遗留 | 现状 | 为什么不在这轮顺手做 |
|------|------|----------------------|
| 约 80 处 emoji 当图标 | 角色卡、徽章、环节提示仍在用 emoji | 需要为每个语义补 `Icon` 名称，并同步 `tests/unit` 里断言 emoji 文本的用例；混进视觉改造会让 diff 无法评审 |
| `tailwind.config.js` 的旧色阶（`gray-*` / `blue-*` / `purple-*` / `primary`） | 已重映射到语义 token，但键名保留 | 删键会波及未迁移的页面；等这 16 屏稳定后再删，删完跑一次全站截图对比 |
| `08-dialogue` 挂载即 `POST /api/open-test/speech` 返回 500 | 改造前就坏（`curl` 可复现，`git status` 无 `src/app/api/**` 改动） | 属语音服务配置问题，不是样式；需要单独排查 |

---

### 一处 padding 只由一方给（v1.90 修正）

底部让位只有一处真源：`AppShell` 的 `<main class="pb-[var(--bottom-reserve)]">`。
`PageShell` 内层**不再**重复写同一个 padding——两处叠起来就是 124px 的空白尾巴，
页面滚到底会看到一大块什么都没有（`/phrase-detail`、`/test` 都曾如此）。

## 分层边界

### 新增一个 UI，按这个顺序找复用

```
要加一块对话 UI
  ├─ 它是一整屏对话吗？      → L3：ConversationStage（header/goal/input/overlay 插槽）
  ├─ 它是消息列表？          → L3：MessageList（消息 → 气泡装配；底层 ChatSurface 负责空态 + 占位互斥 + data-generating + 滚动）
  ├─ 它是贴底输入区？        → L3：InputDock（leading/voiceEntry/notice 插槽）
  ├─ 它是一条 AI 回复？      → L2：AiMessage（重听/译文由 useMessageReplay / useTranslation 注入）
  ├─ 它是一条用户发言？      → L2：UserMessage（分析由 useTurnAnalysis 注入）
  ├─ 它是动作按钮？          → L2：MessageAction（三态：loading/disabled/active）
  ├─ 它是气泡外壳/占位？     → L2：ChatBubble / TypingBubble / InterimBubble
  ├─ 它是输入栏本体？        → L2：AudioInputBar
  ├─ 它是一屏通话吗？        → L2：CallOverlay
  ├─ 它要播音频吗？          → L1：useVoicePractice（playUrl / speak / playSequence / startStreaming）
  │                            单条消息重听优先用 L1：useMessageReplay
  ├─ 它要麦克风吗？          → L1：useSpeechRecognition
  ├─ 它要「说一句 → 文本 + 发音分」吗？ → L1：useVoiceTurn（内部用 useSpeechRecognition）
  ├─ 它要通话状态吗？        → L1：useVoiceCall
  ├─ 它要拉一轮流式回复吗？  → L1：useChatStreamTurn + L0：transports
  ├─ 它要消息+轮次吗？       → L0+L1：createConversationStore + useConversationStore（+ toUiMessages）
  ├─ 它要单句分析吗？        → L1：useTurnAnalysis（内部 L0：buildPayloadForMessage + analyzeUtterance）
  ├─ 它要译文吗？            → L1：useTranslation
  ├─ 它要自动滚动吗？        → L1：useAutoScroll
  └─ 以上都不覆盖            → 先问「是不是缺一层」，而不是在页面里写第三份实现
```

### 五条硬性禁止

| 禁止 | 为什么 | 正确做法 | 现存违规点 |
|------|--------|----------|--------------------|
| 页面里 `new Audio(...)` | 绕过 `speech-player` 的缓存与 `GlobalAudioController` 的互斥，两段声音叠放、同句反复合成 | `useVoicePractice` 的 `playUrl/speak/playSequence`，或 `playAudioUrl` | 已收敛（页面侧 0 处；实现本体见 `speech-player.ts:125`） |
| 页面里 `fetch` + `getReader()` 手写 SSE | chunk 会切断多字节中文；abort 语义要自己实现 | `readSSEStream` / `runStreamingNarration` | 无（已收敛） |
| 页面里 `scrollIntoView` / 手改 `scrollTop` | 依赖顺序与「流式占位是否已出字」耦合，也漏掉「用户正在读历史」这个边界 | `ChatSurface` 内部自带 `useAutoScroll(container: true)`；页面不要另挂第二个 | 已收敛（唯一剩余 `CallOverlay.tsx:142`：字幕锚点跟随，属沉浸层自身职责） |
| 页面里自己拼 `sceneContext` / 自己截历史 | 三条链路口径会漂移，判定退化成「像不像在聊天」 | `buildPayloadForMessage` / `buildAnalyzePayload` | 已收敛（两页均经 `useTurnAnalysis`；`done.evaluation` 只作覆盖判定） |
| 页面里自己写 `function BackButton(` | 4 份拷贝漂移过一次：`TopicDetailClient` 那份悄悄少了 `shadow-sm`/`border`/`hover`，肉眼分不清是漏写还是刻意变体 | `components/ui/BackButton`（只收 `onClick`，可选 `label`/`className`） | 已收敛（5 页均 import；`boundary-check.sh` 会 FAIL） |

### 层间依赖方向

```
L4 页面编排 ──▶ L3 容器 ──▶ L2 语义组件 ──▶ L1 Hook ──▶ L0 纯能力
                    │                          │
                    └────────── 只允许单向 ─────┘
```

反向依赖（L0 import L2、L2 import L4）一律视为分层破坏。**同层例外**：app 层装配件（`src/app/_shared/**`）可以 import 同层其它 app 目录的展示件（例如 `MessagePanels` 引用 `UtteranceAnalysisSheet`）——它们同属 L4，不是下层反向依赖；但装配件自己不得持状态、发请求或做业务判定，否则它就成了「藏起来的页面」。L2 组件只接收「已经算好的数据」与回调：**不发起请求、不持有业务状态、不读 store**。需要 store 的是 L3/L4。

### 判断某段逻辑该不该下沉

- 换个页面还一样 → 下沉。
- 只有一处调用、且未来不会第二处 → 留在页面（过早抽象与重复实现同样是债）。
- 差异是**业务策略**（7 轮 vs 目标覆盖、完成去向、开场白来源）→ 留在 L4，**不要塞进组件 props 变成布尔开关堆**。

---

## 已知重复与迁移中目标

> **状态：L0/L1/L2/L3 全部已接入，两个页面（自主练习 `practice/chat` + AI 对话 `AIDialogueStage`）都已接线，无「待落地」项。**
>
> - **已接入**：`message-resource` / `translation-store` / `useMessageActions`（v1.33 新增，两页均改由 `useMessageActions` 统一接线）；`ReplyIntentSheet` / `useReplyIntent` / `reply-intent`（v1.30 两页均接入，v1.32 按评审结论收敛，v1.33 时序逻辑下沉到 `message-resource`）；`UndoLastTurnControl` / `useUndoLastTurn` / `undo-turn`（v1.19 两页均接入）；`useCoverageLedger` / `coverage-ledger`（v1.71 起 AI 页改由 `coverage` flow 插件持有账本，Hook 暂留供其他消费者/回退，不再由 AI 页引用）；`MessageList`（v1.35，两页 renderMessage 已统一）/ `resolveReplayState`（v1.35）；`MessagePanels`（v1.38，app 层装配件，两页面板挂载统一，见下）；`ChatSurface` / `InputDock` / `ConversationStage` / `AiMessage` / `UserMessage` / `MessageAction` / `useChatStreamTurn` / `useTurnAnalysis` / `useMessageReplay`（含 `selectReplaySource`）/ `useTranslation` / `useAutoScroll`（只经 `ChatSurface` 间接调用）/ `useVoiceTurn`（两页都用，键语义各自声明）/ `types` / `transports` / `message`；`dialogue-flow` 内核、`coverage` / `goal-guidance` 插件、`useDialogueFlow` / `useGoalDialogueTurn`、`flow-contributions`、`GoalGuidanceCard` / `GoalGuidanceLiveRegion` / `GoalGuidanceContribution`（v1.71，仅 AI 对话页接入）。
> - **意图面板（v1.39 合并 v3 线）**：`ReplyIntentSheet` 已带拖拽关闭 / 角度手风琴 / 朗读 / 快速发送 / 双语化；两页不再各自直连，统一经 `MessagePanels` 的 `intentVoice` / `intentSend` 两个对象透传（朗读、停止、发送闸门仍在页面域）。
> - **待落地**：无。`components/ui/BackButton` 已于 v1.6 落地（4 个页面均改为 import 共享件，页面内局部函数已删）。
>
> 因此：**不要**因为某个名字出现在本节就以为可以随便复制——**也不要在页面里重写一遍**。下面两表记录的是「谁取代了谁」，用于判断新代码该往哪一层落，而不是让你照着旧实现抄。

### 两个页面的接入事实（改代码前先对一遍）

| 页面 | 装配 | L1 / L0 使用 |
|------|------|--------------|
| 自主练习 `src/app/scene/[sceneId]/open-practice/chat/page.tsx`（视图在 `src/app/_shared/scene-test/components/open-test/ActiveChatView.tsx`） | `ConversationStage`（`ActiveChatView.tsx:279`）→ `MessageList`（`:257`）+ `InputDock`（`:303`）+ 面板走 `overlaySlot` → `MessagePanels` | `useChatStreamTurn`（page `:228`）、`useTurnAnalysis`（`:334`）、`useVoiceTurn`（`:457`，`captureKey: 'transcript'`）、`useVoiceCall`（`:148`）、`useMessageActions`（`ActiveChatView.tsx`，统一持有翻译 / 💡 意图 / 句子分析 / 听录音）、`selectReplaySource`（`:255`）、`playAudioUrl`（`:272`） |
| AI 对话 `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx` | `ConversationStage` → `MessageList` + `InputDock` + 面板走 `overlaySlot` → `MessagePanels`；消息流尾贡献走 `flowContributions`，常驻 `GoalGuidanceLiveRegion` | `useDialogueFlow` + `coverage` / `goal-guidance` 插件（唯一会话真源）、`useGoalDialogueTurn`（替代页面直接组 transport/写消息/提交账本）、`useTurnAnalysis`、`useVoiceTurn`（`captureKey: 'pending'`）、`useMessageReplay`、`useMessageActions`（统一持有翻译 / 💡 意图 / 句子分析 / 听录音）、`playAudioUrl` |

两页都**不再**持有：`new Audio`、`scrollIntoView` / 手改 `scrollTop`、`fetch('/api/translate')`、`fetch('/api/utterance-analysis')`、自写的 done 解析、自写的分析幂等判断。若你在某个页面又看到其中一项，那是回退，不是范本。

**消息级动作接入事实（v1.33）**：两页各调一次 `useMessageActions({...})`，由它统一持有 `useReplyIntent` / `useTranslation` / 分析失败集合 / 两个面板的选中 id / 录音播放态；页面只声明三件「页面才知道的事」：`intentEnabled`（流式中与开场白不给 💡）、`onRequestAnalysis`（本页怎么发分析）、`analysisUsable`（AI 页传 `hasUsableAnalysis`，空壳算失败）。撤销仍由页面显式调 `actions.forget(removedIds)`，控制器只清缓存与派生态。

**「最后一次点击」守卫（v1.33 收敛到一处）**：`intentSeqRef` / `analysisSeqRef` 与「有缓存直开也要占号」的逻辑只存在于 `src/lib/chat/useMessageActions.ts`，两页不再各写一份。两块面板都要守：💡 与句子分析都是「点 A（在途）→ 点 B（有缓存，立刻开）→ A 晚到」，缺一个就有一半场景会把用户刚打开的面板顶掉。**分析结论随面板一起存对象**（`{ id, value }`），不从 `messages` 派生——派生等于隐含要求 `onRequestAnalysis` 必须把结论写回消息，而那不是契约。竞态现场没变：点 A（在途）→ 点 B（B 有缓存，面板立刻开 B）→ A 的响应回来把 B 顶掉，用户点的是 B 却看到 A。**有缓存直开那条路径也必须占号**——它同样是一次点击，晚到的旧请求不该越过它。E2E 钉在 `tests/e2e/tests/dialogue-reply-intent.spec.ts` 的 `[11]`。

**意图面板朗读/发送接线事实（v1.39 合并后）**：两页都只给 `MessagePanels` 传 `intentVoice` / `intentSend` 两个对象，由它原样转发给 `ReplyIntentSheet`——面板挂载只有一处，接线漂移也就只剩一处可能。
- **朗读**：AI 页 `onPlayAudio([], text, key)`（空 `audioUrls` = 请现合成，见 `useMessageReplay` 的来源优先级）；练习页走本页 `useVoicePractice().speak(text, key)`。`speakingKey` / `loadingKey` 直接透传页面的 `playingMessageId` / `loadingMessageId`（练习页是 `playingId` / `loadingId`），**不另建一份播放态**——面板只比对位置键。
- **停**：AI 页经 `ActiveChatViewProps.onStopAudio` ← `page.tsx` 的 `stopSpeech`；练习页直接 `stopSpeech`。这是「再点同一句是停不是重播」的唯一实现点。
- **发送**：AI 页 `onSend={onSendText}`（← `handleVoiceInput`，含单飞与轮次闸门）；练习页 `onSend={(text) => void handleUserSubmit(text)}`。面板**不**自己判断能不能发，只把 `blockedReason` 透到按钮上：AI 页 `intentSendBlockedReason`（轮次上限 / 正在生成），练习页 `isComplete` / `isProcessing`。
- **为什么不在面板里做**：发送会 append 一条用户消息、触发一轮 AI 回复、推进覆盖与轮次——那是 L3/L4 的编排，面板只有 `text`。

「开场白不给入口（v1.33）」：两页都保存开场消息 id、再经 `intentEnabled` 传给控制器，但来源不同——练习视图 `ActiveChatView.tsx` 在 `uiMessages[0].role === 'assistant'` 时记 `openingIdRef.current`（`practice/chat/page.tsx` 的两条 reset 路径都 `resetConversation({ messages: [initialMessage] })`，开场白恒为第 0 条）；AI 页 `AIDialogueStage.tsx` 在开场消息创建处写入 `openingIdRef.current`，因为它不保证在 `messages` 首条这个位置上。两处都是「页面才知道的事」，不要下沉到 `AiMessage`。

`buildReplyIntentRequest` 的 `UiMessage → content` 映射现在只在 `useMessageActions.ts` 内部发生一次（`{ id, role, content: m.text }`）；页面不再自己拼请求，也就不存在两页各写一份映射的漂移。`content` 是协议字段、`text` 是界面字段，这个不一致是刻意的。

**撤销接入事实（v1.19，AI 页 v1.71 内核化）**：AI 对话改为调用 `flow.undoFromTurn(turnIndex)` 一次原子截断消息/轮次/插件切片（覆盖与引导一起回退），页面只负责清理消息级缓存、播放态与 pending 音频；不再有 `swapMessagesWithRollback`、账本 `truncateTo` 与消息 `reset` 的两次提交。入口在「我最后一句」气泡的动作行里（`UserMessage.actions` + variant=action）与 `DialogueSummary`（summary）。自主练习仍用 `ConversationStore.peekLastTurn/removeLastTurn` 原子删除，入口同上；延迟播放统一收口到 `schedulePlayback`，撤销先清定时器并提升 `playbackEpoch`；`isSubmittingRef` 同时守 normal 与 regenerate，regenerate 失败不写错误气泡。两页 Toast 都提供「直接重新生成」。

### 取代关系（按层）

| 目标 | 层 | 真实路径 | 取代的现有内联实现 | 关键约束 |
|------|----|----------|----------------------|----------|
| `ChatSurface` | L3 | `src/components/chat/stage/ChatSurface.tsx`（自 `chat/stage` 具名导出） | 改造前两页各写一份的「滚动容器 + 空态 + 列表 + 草稿气泡 + 打字指示 + `data-generating` + 气泡下方的动作行」 | 单条消息由 `renderMessage` 注入；空 assistant 占位不渲染（`:92`），与 `TypingBubble`（`:106`）互斥；滚动固定在内部 `useAutoScroll(container: true)`（`:62`）；`footerSlot` 渲染在消息列表之后（完成摘要、报告入口），不属于某一条消息 |
| `InputDock` | L3 | `src/components/chat/stage/InputDock.tsx` | 改造前两页各写一份的状态行 + 通话入口 + 提交评测 + `AudioInputBar` 条件渲染 | 差异用插槽 `leading/voiceEntry/notice` 表达，**不加布尔开关**；`notice` 替换输入栏而非叠加；`statusActions` 已于 v1.25 删除（撤销改由 `UserMessage.actions` 承载） |
| `ConversationStage` | L3 | `src/components/chat/stage/ConversationStage.tsx` | 两个页面的整屏骨架 | `headerSlot/inputSlot/overlaySlot`；主体必须 `flex-1 min-h-0`。`goalSlot` 已于 v1.9 删除（目标清单改为 portal 进页头，见 `CoverageMenu`） |
| `MessageAction` | L2 | `src/components/chat/MessageAction.tsx`（`message/MessageAction.tsx` 只做 re-export） | 各页裸 `motion.button`（`ChatBubble` 里的 `ChatActionButton` 兼容别名已于 v1.6 删除） | 三态（loading/disabled/active）互不替代；`ariaLabel` 必填；名字只有 `MessageAction` 一个 |
| `AiMessage` | L2 | `src/components/chat/message/AiMessage.tsx` | 两页各自的 AI 分支（翻译 + 重听 + 译文展开 + 气泡 tone） | 空占位在 `isStreaming` 时不渲染；tone 必须透传；重听门槛是「说过话」不是「有音频」 |
| `ReplyIntentSheet` | L2 | `src/components/chat/ReplyIntentSheet.tsx` | 两页各自手写的「意图分析」弹层（若写过） | 只渲染已就绪结论、无 loading 分支；portal + `z-[100]`；四通道关闭（含下拉拖拽）；角度手风琴同时只展开一个；朗读/发送只回调上抛，本层不持播放实现；`reply-intent-angle` / `reply-intent-chip` 是复数；入场/退场是 `phase` 三态的物理动画，`requestClose` 是唯一关闭入口 |
| `reply-intent` / `useReplyIntent` | L0/L1 | `src/lib/chat/reply-intent.ts` + `useReplyIntent.ts` | 页面里自写的「这条能不能分析 / 分析过没有 / 撤销后要不要清」 | 幂等判断只有 `decideReplyIntent` 一处；失败不写缓存；作废按**请求代号 epoch**（不是 `Set<id>`），`forget` 后晚到响应 fail-closed 不写回，且 `forget` 必须一并摘掉在途条目 |
| `UserMessage` | L2 | `src/components/chat/message/UserMessage.tsx` | 两页各自的「分析中三点 + 分析按钮 + 播放我的录音」 | 四态 `idle/requesting/ready/failed`；`failed` 必须是带文字的可重试按钮，不能只是一个 `!` |
| `UiMessage` / `TurnResult` | L0 | `src/lib/chat/types.ts` | 三种消息模型各自映射 | 只在这里做字段映射；不 import `src/app/**` |
| 协议适配器 | L0 | `src/lib/chat/transports.ts` | 两页各自的 `fetch` + done 解析 | `isEnd` 与 `isComplete` 语义不同，不可合并；不做业务判定 |
| `newMessageId` | L0 | `src/lib/chat/message.ts` | 各页自写的 `msg_ + Date.now()` 等 | 消息身份不可变，禁止用下标当 key |
| `useChatStreamTurn` | L1 | `src/lib/chat/useChatStreamTurn.ts` | 两页各自建 `AbortController` + 直调 `runStreamingNarration` + 空 Narration 兜底 | 一轮只允许一条流；卸载必 abort；只 delta 无 done 视为失败；abort 不抛错 |
| `useTurnAnalysis` | L1 | `src/lib/chat/useTurnAnalysis.ts` | 两页各自的「组载荷 + 请求 + 合并发音 + 写回 + 幂等」 | 幂等闸门是 `decideAnalysis`；`inflightRef` 按 id 去重；失败不写回；`isAnalyzing` 必须 finally 收口 |
| `useMessageReplay` | L1 | `src/lib/chat/useMessageReplay.ts` | 两页各自的播放态 + `audioUrls/audioUrl/text` 分支 | 来源优先级固定：`audioUrls` → `audioUrl` → `text`；空数组表示「请用 text 现合成」 |
| `useTranslation` | L1 | `src/lib/chat/useTranslation.ts`（状态机在 L0 `translation-store.ts`） | `ActiveChatView` 的 `toggleTranslation` 与 `fetch('/api/translate')` | 按 id 缓存；失败不写缓存；收起不删缓存；缓存/在途/作废由 `message-resource` 承担，hook 只加可见态 |
| `message-resource` | L0 | `src/lib/chat/message-resource.ts` | 两页各自维护的「缓存 Map + 在途 Set + 失败集合 + 作废标记」 | 按 id 缓存 / 在途去重 / 失败不写缓存 / epoch 作废且 `forget` 摘在途；不 import React，时序可在 node 单测里钉住 |
| `useMessageActions` | L1 | `src/lib/chat/useMessageActions.ts` | 两页各自的 `activeIntentId` / `activeAnalysisId` / `failedAnalysisIds` / `playingRecordingId` 与四个 handler | 只做编排：消息真源仍在页面；撤销不进控制器，只接 `forget(ids)`；差异用能力参数表达，不加 `isPractice` 开关 |
| `useAutoScroll` | L1 | `src/lib/chat/useAutoScroll.ts` | 两页的 `scrollIntoView` / `scrollTop` effect | 宿主由 `container` 决定；贴底 64px 内才跟随；页面不要另挂第二个 |
| `useVoiceTurn` | L1 | `src/lib/chat/useVoiceTurn.ts` | 两页各自的「采集缓冲 Map + 取用即删 + 一次评估」（原 `audioByTextRef` / `pendingAudioRef` / `audioByMessageIdRef` 与页面内直调 `assessPronunciationFromAudio`） | 三条不变量：取用即删、采集先于消费、卸载即清空；`captureKey` 必填且无默认值；页面只声明键语义与 `references` 来源 |
| `BackButton` | L2 | `src/components/ui/BackButton.tsx` | 4 处拷贝的返回按钮：`SceneOverviewClient.tsx`、`practice/chat/page.tsx`、`practice/role-selection/page.tsx`、`TopicDetailClient.tsx`（四份局部函数，其中 `TopicDetailClient` 那份已悄悄少了 `shadow-sm` / `border` / `hover`） | 只接收 `onClick`，可选 `label`（默认「返回」）与 `className`（仅真需要变体时追加）；视觉只在此定义一次；新增页面若再写同名局部函数，`boundary-check.sh` 会 FAIL |

### 待落地（文件尚不存在，不要 import）

当前为空。任何新增条目必须同时写清「层 / 将取代的现有内联实现 / 关键约束」三列，否则下一个人只会照着名字猜。

### 已知遗留（有意暂不收敛，别当范本抄）

> **面板 overlay 已于 v1.38 收敛**，但收敛方式不是「下沉 sheet」：两页改走 app 层 `src/app/_shared/chat/MessagePanels.tsx`，sheet 仍在页面域。理由：sheet 自己调 `playAudioUrl` 与 `useTeacherSpeech`（6 个「老师慢读/常速」按钮 + 1 个「听自己」），按边界规则不能进 `components/chat`；为搬目录而新造一套 speech 注入契约（key/owner/loading 表）收益低于成本。装配件在 app 层落地的规则：只做挂载与关闭回调透传，不持状态、不发请求、不碰播放。

| 项 | 现状 | 为什么暂不收敛 | 收敛前提 |
|---|---|---|---|
| 开场白 id 两种记法 | 练习页「首条 assistant 冻结」，AI 页「创建点写入」 | 两页对「开场白是否恒为首条」的契约不同；统一会隐含位置假设，判定失效时是静默的 | 内核提供显式「开场标记」（事件或 `appendOpening`），两页都改为登记而非推断 |

### 迁移期的写法约定（避免别人误用旧写法）

1. **不要把本节的两页当成范本抄内联实现**。它们现在是「装配范例」：只该抄它们的接线方式（哪个 Hook 接哪个插槽），不该抄任何机制代码。
2. 页面接入容器与 L1 Hook 时，只改页面（L4）与本文件，不改容器与 Hook 的内部契约；契约要改先在 PR 说明里写清原因。
3. `normalizeExpressionAnalysis`（原 `src/lib/scene-learning/utterance.ts`）已于 v1.6 **删除**，连同一个只测它的 `describe` 块。它从来不该有单人版：真正在跑的是 `normalizeExpression`（`utterance.ts:53`，由 `utterance-analysis.ts:134` 的 `mergeExpression` 调用），而语用层字段由 `mergeExpression` 自己合并——旧函数虽然透传 `pragmatic*`，但**没有** `appropriate=true` 时的自洽裁剪，跑起来会与现网行为分叉。要用就调 `normalizeExpression`，不要再造第三份。
4. 任何一项从「待落地」变「已落地」、或从「已落地」变「已接入」，都必须同步本节，否则文档会变成第二个真源。
5. `ChatBubble` 里的 `ChatActionButton` / `ChatActionTone` 兼容 re-export 已于 v1.6 删除（当时调用点为 0）。动作按钮只有一条路径：`import MessageAction from '@/components/chat/MessageAction'`；`message/` 下的那份 `MessageAction.tsx` 只做 re-export，不是第二份实现。

---

## 新增代码复用检查清单

提交前逐条自查：

- [ ] AI 回复用 `AiMessage`、用户发言用 `UserMessage`、动作按钮用 `MessageAction`；没有新写一份 class 字符串或裸 `motion.button`。
- [ ] 音频播放走 `useVoicePractice` / `playAudioUrl`，代码里没有 `new Audio(`。
- [ ] SSE 走 `readSSEStream` / `runStreamingNarration`，代码里没有 `getReader()`。
- [ ] 单句分析走 `buildPayloadForMessage` + `analyzeUtterance`，页面里没有 `fetch('/api/utterance-analysis')`。
- [ ] 消息与轮次只有一个真源（`conversation-store`），没有 `useState` + 同名 `ref` 双份。
- [ ] 轮次上限在**写入侧**拦截（`appendUser` 抛错），不是只在渲染侧藏按钮。
- [ ] 滚动只出现在一处（`useAutoScroll` 或 `ChatSurface` 内），页面没有裸 `scrollIntoView`。
- [ ] 流式请求走 `useChatStreamTurn` + `transports`，页面里没有自拼的 done 解析。
- [ ] 分析走 `useTurnAnalysis`，页面里没有自己的幂等判断。
- [ ] 意图分析走 `buildReplyIntentRequest` + `useReplyIntent`，页面里没有 `fetch('/api/reply-intent')`、没有自己的缓存 Map、没有「分析过没有」的判断。
- [ ] 新增一种「点开某条消息上的异步结果」时，先落 `message-resource` 宿主、再由 `useMessageActions` 暴露，页面里不新写缓存 Map / 在途 Set / 作废标记；两页已有的 `activeIntentId` / `activeAnalysisId` / `failedAnalysisIds` / `playingRecordingId` 不要复活。
- [ ] 语音轮次走 `useVoiceTurn`，页面里没有自己的 PCM 缓冲 Map，也没有直调 `assessPronunciationFromAudio`。
- [ ] 页面（L4）只做装配：翻译、播放、滚动、分析请求都有对应的 L1 承接方；页面里出现的只剩「什么时候调、按业务怎么用」。
- [ ] 只有图标的按钮都传了 `ariaLabel`。
- [ ] 新组件没有把 L4 的业务策略变成 props 布尔开关。
- [ ] 依赖方向：共享件没有 import `@/app/**`，chat 内核没有 import `@/components/**`（`boundary-check.sh` 会 FAIL）。
- [ ] 如果引入了本文档没有的新共享件，同步更新本文件；新增文档时把它登记进 `docs/README.md` 的「文档清单」（唯一索引源）。

---

## 相关文档

- [项目结构](../01-architecture/arch-project-structure-v1.0.md) — 目录划分与文件组织规范
- [编码规范](../02-development/dev-coding-standards-v1.0.md) — 组件规范、TypeScript 规范、注释规范
- [API 接口文档](../03-api/api-endpoints-v1.0.md) — `/api/utterance-analysis`、`/api/speech/*` 的请求/响应格式
- [技术栈详解](../01-architecture/arch-tech-stack-v1.0.md) — Azure 语音服务与 TTS 选型
- [测试说明](../tests/README.md) — 文档结构测试的运行方法

---

---

## 多语言接入约定（已落地 zh / en）

- **字典 Provider**：`src/app/_shared/dict/DictionaryProvider.tsx` 由 `[locale]/layout.tsx` 以 `key={locale}` 重挂并传入当前 locale 的服务端快照，切换语言不会保留旧快照；`useDictionary` 的 retry 请求显式带 `locale` 且 `no-store`，错误横幅使用 next-intl `common` 词条，字典 label 按当前 locale 查表。
- **页面导航与文案**：站内导航使用 `src/i18n/navigation.ts` 的 locale-aware `Link/useRouter`，不要直接 `next/link` 绕开前缀；基础/功能/自动抽取文案分别从 `messages` 或 `useAutoT()` 取，英文不能回退展示中文常量。页面不得直接调翻译/生词服务；词卡通过 `useWordLookup`/`VocabHost` 现有边界传 locale，服务端返回本地化视图。
- **Hook 与运行时消息**：`src/i18n/runtime-messages.ts` 仅把 Hook 冒出的已知中文运行时错误映射为英文，未知消息原样保留；`useSpeechRecognition` 等语音 Hook 不改变英语识别/合成目标。新增 Hook 错误优先返回稳定 code 或同时登记消息目录，不要靠逐字符串替换。
- **语言切换器**：`src/app/[locale]/profile/LocaleSwitcher.tsx` 已接入「我的」的设置列表首行（首屏可见，不被固定底部导航遮挡），属页面/设置区私有装配，不提升为通用原语。它用 `language` 消息命名空间的 `switch/zh/en` 词条，两个选项为带 `aria-pressed` 的按钮；切换经 next-intl `router.replace` 写 `NEXT_LOCALE`，保留 pathname、query 与 hash，随后由 `[locale]/layout` 按新 locale 重挂 Provider。只切界面/解释语言，语音与题目目标语仍固定英语；滑块/按钮的墨色选中态沿用 `bg-ink/text-on-ink` 与 `bg-chip`。旧中文硬编码注释/兜底不属于已完成中性化，范围与残余见多语言架构文档第十二节。修改共享件签名或新增消息接口时同步本节与架构文档。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.153 | 2027-01-02 | 额度超额提示宿主 `src/app/_shared/quota/QuotaNoticeHost.tsx`（L4 装配件，Provider 状态 + L0 `quota-notice.ts` 事件通道，挂 `AppShell`）；`AppShell` 行补挂载说明 | AI |
| v1.152 | 2027-01-02 | `PageShell` 新增 `wide?: boolean` 宽度变体（PC 宽内容列 `max-w-[1200px] px-8 py-8`，与默认 430px 移动列同属一个组件的显式变体，不新增第二份布局真源），供 `/admin` 管理后台宽表使用；`visual.ts` 把 `/admin` 登记为沉浸路由 + g1 + `overview` 骨架预设 | AI |
| v1.151 | 2027-01-02 | `/scene` 横滑主题轨新增 PC 滚轮转发：L1 `useWheelHorizontalScroll` 用单个 `{ passive: false }` 委托 listener 将纵向滚轮映射到 `[data-hscroll]` 轨道的 `scrollLeft`；到达左右边界时不 preventDefault，滚轮交还页面纵向滚动；不拦截 ctrlKey 与横向触控板手势；页面只挂 ref 与 `data-hscroll` 标记，对应 `arch-project-structure` v4.7 | AI |
| v1.150 | 2027-01-01 | 登录一期（0011）：分层速查表登记登录能力 L0 `lib/auth/*` 与 L1 `useAuthLogin`（独立登录页 `/login` 装配，邮箱 OTP + Google）；`vocab/server/identity` 改为会话解析（未登录 401 `UNAUTHORIZED`，不回退默认用户） | AI |
| v1.149 | 2027-01-01 | `/scene` 从 `index` 预设拆出 `scene-list`：骨架按 `SectionHead size="sm"` + 横向 248×158 `TopicCard`（`bg-cover-holder`、标题/场景数胶囊/箭头骨同坐标）重画，`scene/page.tsx` 页内骨架同步到同一几何；`route-loading.test.ts` 补封面轨坐标断言；对应 `ui-interaction-style` v5.12 | AI |
| v1.148 | 2027-01-01 | 骨架几何与目标页版式对齐：`RouteLoading` 预设 `generic` 拆为 `index` / `topbar`，`immersive` 收窄到示范对话；`TopicBody` / `OverviewBody` / `CardListBody` / `BubbleBones` / `ImmersiveDockBones` 按真实页的页头、连续 `PaperList`、`SectionHead`、24px hero、7px 气泡收角与 `.dock.reader-dock` 重画；页内骨架修 `SubSceneLearnShell` 未定义 `rounded-card` 与缺失页头、`scene/page.tsx` 标题/封面骨、`ReviewStage` 发丝线行；`route-loading.test.ts` 补几何守卫；对应 `ui-interaction-style` v5.11 | AI |
| v1.147 | 2026-12-31 | 对话双方气泡统一带 `shadow-paper`：`BubbleShell` 不再对 `surface=user` 省略阴影，示范对话右侧「我」的桃色气泡与 AI 对话页用户气泡均获得与对方气泡相同的三层暖灰投影（仍保持 `bubble-me` 奶油渐变与右下收角，不用墨色）；补渲染契约断言双方气泡均含 `shadow-paper`、仅对方含 `bubble-partner`；同步 `ui-interaction-style` v5.10 | AI |
| v1.145 | 2026-12-29 | §40 `useWordLookup` 缓存规则增补 locale 代次隔离：旧响应/异常/最终清理不得污染新代；实现拆出纯 L0 `lookup-session.ts`，并补延迟 Promise 回归 | AI |
| v1.146 | 2026-12-29 | §40 多义项释义消费字段由旧 `translation` 表述校正为 `meaning`（兼容层映射后统一走 `splitSenses`）；其余无行为变更 | AI |
| v1.144 | 2026-12-29 | §39/40/41/44 词表类型同步：`LocalizedWordEntry` 为主（`meaning` + 例句 `{ en, translation, from }`），新增存储边界 `CanonicalWordEntry` / `CanonicalWordExample`，明确 `WordEntry` 废弃别名与原 `WordExample`；`splitSenses(meaning)`、Hook/WordCard/撤销签名及词卡展示描述同步 | AI |
| v1.143 | 2026-12-29 | 多语言可扩展性收尾同步：ReplyIntent 角度标题/提示由服务端按 locale 的 `replyIntent` 目录回填（移除 ANGLE_LABEL）；辅助解释字段改为支持语言解释、en 无英文译文，兼容字段/选择器边界；mock 断言改按目录当前 locale | AI |
| v1.142 | 2026-12-28 | 补记语言切换器落地：`profile/LocaleSwitcher.tsx` 接入「我的」设置列表首行，展开 `language.switch/zh/en` 使用方式、保留 query/hash 与写 cookie、Provider 重挂及只切支持语言的边界 | AI |
| v1.141 | 2026-12-28 | 新增多语言接入约定：`DictionaryProvider` 按 locale 重挂/清缓存、locale-aware 导航与消息读取、Hook 运行时消息映射边界、语音目标不变；标明 LocaleSwitcher 非通用原语及残余范围 | AI |
| v1.133 | 2026-12-27 | 逐句精学页三项优化（用户 m02381）：① 数据层新增 `isPracticeSentence(role)`，跟读仅归我方句（`ask` / `alternative`），对方句（`utterance` / `reply`）只听；② 删去 `PracticeControls` / `PrimaryReply` / `PhraseRow` / `PossibleReplies` / `LevelTag` / `.pullquote`，改 `SentenceControls` + `ParallelSentenceList` 渲染全部并列同级句（你问：对方可能这样答只听、换一种说法听+跟读；你答：对方说只听、我可以怎么答全并列听+跟读）；③ 词区改「这句的词与短语」自适应换行圆角小卡，兼容不定数量单词与短语；同步渲染契约单测与视觉风格文档 | AI |
| v1.134 | 2026-12-27 | 修正逐句精学页视觉重心：按「谁要说」分 focus / reference 两档，我方要开口说的话进 `.focus-paper` + 17px 衬线墨字（主句仍 22px），对方句退为裸纸面 14px 次级字 + 24px 轻喇叭；停用 `.assist-card` 与「对方说」桃色竖线，角色 pill 统一浅底；组内仍全部并列无推荐句；同步渲染契约单测与 `ui-interaction-style` v5.3 | AI |
| v1.135 | 2026-12-27 | 你问屏改三级主次：`focus` 主句「我该怎么说」独占 `.focus-paper` 22px → `reference`「对方可能这样答」裸纸面 15px → `support`「换一种说法」裸纸面 13px + 轻喇叭；你答屏「对方说」统一 15px `reference`；`SectionHead` / `ParallelSentenceList` / `ParallelSentenceRow` 以 `EmphasisTier` 三档表 `TIER_STYLE` 收敛；同步渲染契约单测与 `ui-interaction-style` v5.4 | AI |
| v1.136 | 2026-12-27 | 精学屏材质三分回补美感（用户反馈「感觉没有原来的好看啊 你再优化优化」）：主句「我该怎么说」裸纸面 24px / 1.24 墨字（听 + 跟读）；「对方可能这样答」恢复 `.paper-tray` 白纸托盘（圆角 22px + `--shadow-paper`、15.5px / 1.34 墨字、只听）；「换一种说法」整组 `.alt-note` 桃雾旁注（0.66 桃雾底、圆角 18px、无渐变无书脊、14.5px / 1.36 `--text-body`、译文 `--peach-ink`，听 + 跟读，quiet 喇叭改 `--peach-ink`）；角色 pill 统一墨色胶囊；你答屏「对方说」恢复浅桃竖线引文 16px，「我可以怎么答」为 `.paper-tray` 18px / 1.3 墨字并列组；删除 `.focus-paper`，新增 `--peach-line` / `.paper-tray` / `.alt-note`；渲染契约单测与 `ui-interaction-style` v5.5 同步 | AI |
| v1.137 | 2026-12-27 | 去掉精学屏左上「你问 / 你答」角色胶囊（用户 m03491）：`RolePill` 删除，`StudyHead` 去掉 `mode` 参数、改 `justify-end` 只留右上「第 x / N 句」；句区标题已表达模式，材质三分与三级主次不变；同步渲染契约单测与 `ui-interaction-style` v5.6 | AI |
| v1.138 | 2026-12-27 | 恢复精学屏左上墨色角色胶囊（用户「还是把你问跟你答加回去吧，然后还是黑色的背景」）：`RolePill` 回归，`StudyHead` 恢复 `mode` 与 `justify-between`，胶囊两种模式统一 `bg-[var(--ink)] text-[var(--on-ink)]`，右上仍为「第 x / N 句」；材质三分与三级主次不变；同步渲染契约单测与 `ui-interaction-style` v5.7 | AI |
| v1.140 | 2026-12-27 | 练习页与对话页交互收敛：`PracticeStage` 每次录音识别结果覆盖前一次（不再拼接）、两类题底部导航统一加「上一题」圆钮（第 1 题禁用）、去掉底栏「已答对 / 已达成这一题的目标」重复状态文字；`CoverageMenu` 去掉「目标」下方细进度条，只留 `0 / N` 读数 | AI |
| v1.139 | 2026-12-27 | 重排你问屏三档为严格单调递减（用户「重点是你需说什么；然后是用户可能怎么回答；最后才是你还可以怎么回答」）：唯一 `.paper-tray` 托盘 + 三层纸影给「我该怎么说」24px 墨字；「对方可能这样答」裸纸 15px `--text-body`；「换一种说法」裸纸 13px `--muted` + 轻控件；删除 `.alt-note` 与 `--peach-line`；黑底角色胶囊保留；渲染契约单测与 `ui-interaction-style` v5.8 同步 | AI |
| v1.132 | 2026-12-27 | 示范对话英文台词接入全站唯一入口 `ClickableText`，与 AI 对话页一样支持点词看词卡（收藏时带原句、场景名与 sceneId）；测试补点词渲染契约与 `VocabContext` mock | AI |
| v1.131 | 2026-12-27 | 示范对话 idle 底栏去掉与「播放对话」重复的 44px 播放圆钮，只保留主按钮 + 右侧「跳过」 | AI |
| v1.130 | 2026-12-27 | 示范对话 idle 底栏改「播放对话」主按钮 + 右侧小按钮「跳过」（停播并直达 `/learn`），补渲染契约测试 | AI |
| v1.129 | 2026-12-27 | `TimeScale` 细刻度步长改由主刻度步长 / 8 派生（CSS 变量 `--tl-major-step` / `--tl-minor-step`），消除大/小刻度错拍；首页 hero 去掉与「本场景 0 / N」「开始第 1 节」重复的「从第 1 节开始」小字 | AI |
| v1.128 | 2026-12-27 | `useDictionary.retry()` 改拉 `/api/dictionaries?fresh=1`，绕开 CDN 5 分钟缓存，避免 DB 仍故障时重试命中旧条目把告警条误关 | AI |
| v1.127 | 2026-12-26 | 同步性能/体验优化：字典层 4000ms 超时 + `staticFallbackSnapshot()` 构建期静态中文兜底（HC-002，告警改「当前显示的是静态兜底文案」，DB 仍唯一真源）；新增「SSR 首屏注入与请求代际守卫」节（`useSubSceneDetail(subSceneId, initialData?)` 请求代际守卫 P-21/ARCH-035、`PracticeStage.initialQuestions` 跳过客户端拉取与本地重试、`TrainClient` 首屏注入）；`audioLevel` 节流 ~15Hz（60ms）、`AudioInputBar` / `SpeakingPracticeSheet` / `CallOverlay` 波形统一 `transform: scaleY`、`CallOverlay` 去全屏 `backdrop-blur-2xl` 且字幕改 `scrollTop`；`scene/page.tsx` 滚动监听改 passive | AI |
| v1.126 | 2026-12-26 | 架构师评审修正：`.mic-tap` 规则移到 `prefers-reduced-motion` 关闭清单之前并补基态 `opacity: 0`（修关闭规则被级联覆盖 + 禁用后残留常驻环）；`.nav-tab` 选中按压收敛为 `.ink-pill` 同源 `transform scale(.98)` 保留 `--shadow-pill`；`bottom-nav.test.ts` 补四档投影数量与 `.mic-tap` 规则顺序静态守卫 | AI |
| v1.125 | 2026-12-26 | 底部导航加纸卡阴影（`--shadow-paper` + `--shadow-dock` 组合，不新增档位）与整枚 `.nav-tab` 按压反馈（移除图标上的 `motion.span whileTap`）；练习页录音球补录音呼吸晕、均衡器波形与点击涟漪，全部复用既有动画类并纳入 reduced-motion 清单 | AI |
| v1.124 | 2026-12-26 | 评审修正：`.card-press:active` 收影改为只保留 `--tw-ring-offset-shadow` / `--tw-ring-shadow`，不再抹掉角色选择卡选中环；禁用守卫用 `:has` 覆盖后代按钮；补 `cursor: pointer` 规避 iOS Safari 祖先 `:active` quirk；`SceneCard` 退化为普通 `div`（移除空 `motion.div`）；文档与 `globals.css` 注释的投影档位统一为「四档」，并收窄按压契约对内联影封面卡与键盘按压的表述 | AI |
| v1.123 | 2026-12-26 | 新增 `.card-press` 统一可点纸卡按压反馈（`scale .985` + 纸影收平 + 轻染 `chip`，0.16s），接入 7 处整卡可点纸面并收口原先分散的 `whileTap`；不可点纸卡不加按压态 | AI |
| v1.122 | 2026-12-26 | `--shadow-paper` 由单层 `0 6px 18px rgba(90,70,50,.06)` 升级为三层轻暖灰影（接触 `.04` + 抬升 `.06` + 扩散 `.08`），全站纸卡统一立体感；补齐 `src/app/test/ClientComponent.tsx` 四张题目/结果卡与 `src/app/page.tsx` 三张加载骨架的 `shadow-paper`，13 条路由 Playwright 计算样式巡检无漏网卡片；不新增第四档投影 | AI |
| v1.121 | 2026-12-26 | 学习页页头与场景大纲页完全统一：`GET /api/sub-scenes/[subSceneId]` 新增 `scene: { name, category, topicName }`（与大纲页 `getSceneOverviewScene` 同源），`StudyFlowHeader` 收敛为 `TopBar` 包装（44px 返回圆钮 + 眉标「分类 / 主题」+ 衬线场景名），删除 `FlowSteps` / `StageDots` / 子场景与 qapair 面包屑 / 四阶段轨；`demo` 服务端直接调用 `getSceneOverviewScene`，`learn` / `train` / `dialogue` 经 `data.scene` 透传；AI 目标触发器仍 portal 到页头右栏 `#sub-scene-header-slot`（绝对定位，不撑高 `TopBar`）；重写 `study-flow-header.test.ts` 为与 `TopBar` 逐像素一致守卫 | AI |
| v1.120 | 2026-12-26 | 底部操作栏真悬浮收口：精学页 `LearningStage` footer 由流内 `relative flex-none` 改 `absolute inset-x-0 bottom-0`，滚动区 `pb-[88px]` 让最后一行词 chip 可滚到胶囊上方；`.bottom-fade` 最大 alpha 由 0.42 降到 0.14/0.05，消除晨光上的纸白横带（全站 5 处 dock 同步受益）；`bottom-nav.test.ts` 渐隐 alpha 断言收紧到 ≤0.2 并补 footer 绝对定位守卫 | AI |
| v1.119 | 2026-12-26 | 抽屉交互与遮罩收口：新增 L0 `src/lib/sheet/drag.ts` 与 L1 `useSheetDrag`，`WordSheet` / `SpeakingPracticeSheet` / `UtteranceAnalysisSheet` / `ReplyIntentSheet` 四抽屉抓手条均可下拉关闭（原 `ReplyIntentSheet` 内联手势也归入同一机制）；`BottomSheet` 导出 `BOTTOM_SHEET_SCRIM_CLASS = 'bg-black/40'` 作遮罩唯一真源，替换跟读页 `bg-ember-ink/45` 橙褐遮罩与词卡冷蓝模糊底；新增 `sheet-drag.test.ts` 两份契约守卫 | AI |
| v1.118 | 2026-12-26 | 按架构评审 P-15 抽 L0 `src/lib/route/visual.ts` 作为路由视觉契约唯一真源（glow / 沉浸态 / 骨架预设），`AppShell`、`PageShell`、`SubSceneLearnShell`、`loading.tsx`、`RouteLoading`、`DialogueClient` 全部派生，删除各页 `glow="gX"` 与骨架硬编码 `g2`；`RouteLoading` 预设 `dialogue` 改 `immersive` 以覆盖 4 类沉浸路由；`error.tsx` 只记 digest；`route-loading.test.ts` 改为契约单一真源守卫 | AI |
| v1.117 | 2026-12-26 | `resolveRouteLoading()` 补齐顶层页 glow 映射（`/scene`·`/phrase-library` g2、`/vocab-book` g3、`/profile` g4），与各自 `PageShell glow` 一一对应，消除切换完成帧的色温跳变；`route-loading.test.ts` 补顶层映射断言 | AI |
| v1.116 | 2026-12-26 | 页面跳转流畅度优化：新增 L2 `RouteLoading`（4 预设与目标页 glow/高度对齐）与唯一根 `app/loading.tsx`（pathname 驱动，避免双骨架闪烁）、根 `app/error.tsx`（可重试失败态）；`getSceneOverviewScene` 以 `React.cache(cachedCatalog(...))` 统一场景大纲与 SEO 读取并删除 `getSceneMetadata`，`getLanguageResourceCountsBySceneId` / `getSceneBasicInfo` 纳入目录缓存；取消 `/topic/[topicId]` 与 `/demo` 的 `force-dynamic`，主 CTA 改 `<Link>` / `usePrefetchOnIntent` 预热。新增 `tests/unit/components/route-loading.test.ts` 与 `tests/unit/lib/scene-overview-scene.test.ts` | AI |
| v1.108 | 2026-12-25 | P2 第 1–3 项收口：抽 `BottomSheet`（含 `BOTTOM_SHEET_OVERLAY_CLASS` / `BOTTOM_SHEET_PANEL_BASE_CLASS`，4 处抽屉共用圆角/遮罩/限宽，保留各自进出动画）；错误/空/加载态复用 `EmptyState` / `LoadingSpinner` / `PreparingState`（`test` 页三态、`PracticeStage` 三态、`SubSceneLearnShell`、`InitializingView`）；删 `ActionDock.fade="sm"` 与 `BackGuardDialog` 默认业务文案、`InkPill` href 分支补 `disabled`；`AudioInputBar` 增 `placeholder`；`.bottom-fade` 成为导航渐隐与动作区遮罩唯一真源，清理 globals 里 `--shadow-pill` / `#B4552A` / `#CFC4B1` 重复字面量；`SpeakingPracticeSheet` 删 `PANEL_SHADOW`/`PRIMARY_SHADOW` 内联常量 | AI |
| v1.110 | 2026-12-25 | 06 精学屏按原型 `.words` / `.reader-dock` 收口：词区 `mt-[9px]`、`words-head` 改 10px `--tertiary` 整行（原误用 11.5/650 墨色 `SectionHead`）、词 chip 喇叭图标改 `Icon name="speaker"` 12px `--tertiary`；`.alt-line` 分隔线由 `border-t` 改 `border-b`（对齐原型 `.alt-line{border-bottom}`）；底栏去掉不透明 `bg-[var(--canvas)]` 白条，改 `.bottom-fade` 136px 渐隐 + `.dock reader-dock` 悬浮胶囊，让底部晨光与雾团透出 | AI |
| v1.111 | 2026-12-25 | 修流式录音「点停止后没反应」：`commitStreaming()` 在 `finalTranscriptRef` 为空时不再 `finish()`/abort 在途 SSE——服务端 `endSession` 排空分片与端点检测常慢于 `STOP_COMMIT_GRACE_MS`(250ms)，此前会丢掉即将到达的 `final`；改由 `onDone` 统一提交迟到文本或报「未检测到语音，请重试」。新增 `speech-recognition-stop.test.ts` 三条回归守卫。另将 `BackButton` 的返回箭头对齐原型 `#i-back`（15/20px、1.55、`--ink`），`.circle-btn--sm` 颜色改 `--ink` | AI |
| v1.112 | 2026-12-25 | 底部导航改为真悬浮透明玻璃：`.nav-float` 离底 14px + 安全区，`.dock` 统一 `bg rgba(255,253,250,.45)` / `border rgba(255,255,255,.65)` / `blur(16px)`，`BottomNav` 复用 `.dock` 替代页面内手写 92% 不透明胶囊；`--bottom-reserve` 纳入 14px 悬浮缝；`.bottom-fade` 改四段渐隐（底部 14px 收实遮字、胶囊区透出晨光与雾团） | AI |
| v1.115 | 2026-12-26 | 悬浮胶囊背景由 45% 纸白改为真正 `transparent`（仅靠 `blur(16px)` + 白边 + `--shadow-dock` 定义玻璃边界）；`.bottom-fade` 三段最大 alpha 由 0.96 降到 0.42；示范页底栏改绝对定位覆盖滚动区、`pb-[104px]` 对齐原型 `.demo-scroll`，使滚动内容从透明胶囊后穿过；补 `bottom-nav.test.ts` 与 `demo-dialogue-render.test.ts` 源码守卫 | AI |
| v1.114 | 2026-12-25 | 悬浮胶囊新增专属 `--shadow-dock`（`0 2px 5px rgba(90,70,50,.12)` 接触影 + `0 14px 30px -8px rgba(90,70,50,.20)` 抬升影 + `inset 0 1px 0 rgba(255,255,255,.72)` 顶边高光），`.dock` 用它替换 `shadow-float`，提升离开渐隐层的立体感；同步文档 v1.114 | AI |
| v1.113 | 2026-12-25 | 全站导航与操作栏统一悬浮：`ActionDock`、`test` 底栏、`InputDock`、练习页两条 sticky 操作栏、示范页底栏全部收口 `.dock` + `.bottom-fade`，消除剩余贴底白条；新增 `--bottom-dock-bottom` 与 `--float-gap`，`--bottom-reserve` 加 8px 呼吸留白避免正文被遮挡；同步 `bottom-nav.test.ts` 让位公式 | AI |
| v1.109 | 2026-12-25 | 示范对话页音频按钮与原型计算样式逐项对齐：`Icon` 的 `play`/`speaker` 路径照抄原型 `#i-play`/`#i-volume`、线宽 1.55；气泡下方 26px 圆钮图标 12px/1.55；`.dock` / `.reader-dock` / `.reader-dock .ink-pill` 与 `.dock .circle-btn` 的颜色收进 `globals.css` 作为唯一真源（62px 胶囊、半透明纸白+白边+12px 模糊、gap 6、44px 播放圆钮 20px 图标色 `--text-body`、右侧 50px/13px/600 墨胶囊色 `--canvas`），示范页底栏改组合公共类，不再页面内另写一份几何与配色 | AI |
| v1.107 | 2026-12-25 | P1 复用收口（全量审查后）：抽 `BottomToast`（4 处撤销/提示统一）、`PhraseAudioButton`（4 处词表/例句圆钮）与 `AudioStateGlyph`（3 份播放四态字形归一）；`TurnDots` 加 `mode="current"` 供开放对话复用；`Haze` 加 `detail` 档并替换场景大纲/短语详情内联雾团；`BackButton`/`SectionHead` 复用 `CircleButton`/`Icon`，`Chip` 支持 `tone="done"`、`id`；删 4 个零引用死文件与 profile 页 5 个死按钮；5 处状态光环改语义类 `.ring-recording`/`.ring-complete`/`.mic-orb-glow*`，17 处 `shadow-sm/lg/xl/2xl` 收敛到三档；修 `Icon.tsx` 顶层 JSX 在 Vitest 下 `React is not defined`；同步 BottomNav/AudioButton/CircularProgress 文档 | AI |
| v1.106 | 2026-12-25 | 全量改动审查后的 P0 修复：`CallOverlay` 三处 `bg-[var(--card)]/[0.85]` 等 Tailwind v3 零产出语法改 `bg-card/85`、`hover:bg-card/15`、`bg-card/[0.04]`；`:root` 补 11 个 `-rgb` 通道并把 `tailwind.config.js` 的 `ok/err/muted/faint/body/tick/haze-*` 改为 `rgb(var(--x-rgb) / <alpha-value>)`（修 `border-ok/20` 透明度静默失效）；`AIDialogueStage` 去掉 `bg-[var(--chip)]` 不透明底色，让 08 屏洗色可见 | AI |
| v1.105 | 2026-12-25 | 复用回收（子代理审查落地）：新增 `PreparingPractice`（原型 16 屏 `.loading-orb` 收进 globals.css，替换 open-practice / role-selection / chat 三处重复 `Loading`）；`Chip` 补 `id`、`Icon` 补 `repeat`，短语库 6 处与短语详情 2 处手写 `.chip` 改 `<Chip>`；短语详情收藏改 `<CircleButton>`、循环图标改 `<Icon name="repeat">`（去掉唯一剩余 lucide 依赖）；删短语库页内残留的洗色垫层（v1.104 已把洗色统一到 `PageShell`）。13 屏 hero 与 11 屏页头按原型收口 | AI |
| v1.104 | 2026-12-25 | 光层锚定落到 CSS：`.page-glow` 由 `position:absolute` 改 `fixed`（此前 PageShell 的 `fixed` utility 被 @layer components 里的 `absolute` 反压，长页面仍把渐变纵向抻长）；删除短语库/详情页各自的页面局部洗色垫层，洗色唯一真源回到 `PageShell`；`:root` 补 `--tertiary: #ADA69C`（原型同值，与 `--faint` 一致，修掉 4 处 `var(--tertiary)` 未定义而继承墨色的静默失效，含 02 屏「N 个主题」读数与 13 屏提示小字） | AI |
| v1.103 | 2026-12-25 | dock 收口为三段式（`InputDock.leadingAction` + 62px 纸壳 + `.dock .circle-btn` 压平）；对话框区去掉自铺底色（11 屏洗色可见）；`PageShell` 光层改 `fixed` 视口锚定（修「整页背景渐变不一样」）；新增 `--peach-ink`；场景页分类标题回到 `SectionHead size="sm"`（17/650）并去掉读数浅底；复习册删「共 N 个词」行、我的三格改内联 `.stat-trio`（不再用 `StatBlock`） | AI |
| v1.102 | 2026-12-25 | 精学屏去掉「段间分隔线」：原型在 `.reader` 里不用线断段（`.assist` / `.words` 只靠 `margin-top: 9px`），我们原来的 `<Rule className="my-3" />` 每处平白多出 25px，三段叠起来把「换一种说法」挤到首屏之外；改为显式 `mt-[9px]` / `mt-3.5`。 | 精学屏左右对照（m04925） |
| v1.101 | 2026-12-25 | 图标与选中语义对齐原型 markup（不是凭截图猜）：① `Icon` 补 `filter`（漏斗）与 `bookmark`（书签），路径照抄原型 `<symbol>`；底部导航「复习册」`cards`→`book`、短语库筛选 `sliders`→`filter`、短语详情收藏 `Heart`→`bookmark`。② `BottomNav` 只有**激活项**渲染文字——原型里只有 `.tab.active` 内含 `<span>`，未选中三枚是纯图标（各带 `sr-only` 名字）；上一轮「全 tab 都显示文字」是误判，已回退。③ 角色卡按 `.role-card` 重排：内边距 15、`你扮演` 改灰底小药丸（`.role-card .you`）、右侧常驻 chevron 取代「选中才出现的勾点」，选中态补 `inset 0 0 0 1.5px var(--tick-read)` 描边（`.role-card.on`）；难度档 padding 9/8、圆角 14、激活说明文字 72% `on-ink`。④ 首页标题回到 `.home-content.chapter .home-title` 的 24/400（原 700 偏粗）、副标题限宽 300 居中，并把整页顶部 18 与封面间距拆开补足（`PageHead` 共用基线仍是索引页的 14）。 | 图标/选中态逐项核对原型 HTML(m04860 起) |
| v1.100 | 2026-12-25 | 视觉三审计（高度 / 背景色+图标 / 字号字重字距）回填：基础色改 `rgb(var(--x-rgb) / <alpha-value>)` 双写法（修好 52 处零产出的透明度修饰）；`.circle-btn` 改玻璃质感；衬线标题行高 1.2→1.38/1.41；新增 `--cover-holder`；主题封面补 150° 余烬薄雾层；角色卡选中改暖染渐变 | 颜色/高度/排版三份逐元素审计（`.temp/audit/`） |
| v1.99 | 2026-12-25 | 定高审计回填：`BackButton` 增 `size`（44 / 34 两档对应原型 `.circle` 与 `.rail-crumb .circle.sm`）；句子工具钮 27、精学底栏与主按钮 50、提示 chip 28、首页头像 48 / 主 CTA 48、观看记录缩略图 50、角色开关 24×40、通话入口 44、短语详情收藏 44 / 发音钮 30 | 固定高度 = 视觉契约（m04442） |
| v1.98 | 2026-12-25 | 补交互与骨架复核：`MessageAction` 增 `paper` 色调与 `sm`(26px) 尺寸（对齐原型 `.bubble-actions .circle`，投影改由色调声明），示范对话每句都渲染音量圆钮（无预生成录音时为禁用态 + 「这句还没有示范录音」，不再整行消失）；新增 `TurnDots` 并接入 AI 对话输入区上方（`turnCount + 1` / 问答对总数）；AI 对话输入区去掉会刷出通栏白带的 `className="bg-[var(--card)]"` | AI |
| v1.97 | 2026-12-25 | 补「关键骨架的确定数值」：底部导航 62/50 与胶囊内外边距、学习流程面包屑改 `34px 1fr`（原 `44px 1fr 44px` 会把「子场景 / 当前句子」压成省略号）、场景封面卡 248×158、示范对话段间距 14、首页快捷格用 emoji、首页头像改纸白圆；练习页提示槽位移到卡外、回答区移出卡片、四屏底栏统一 `.dock` | AI |
| v1.96 | 2026-12-25 | 新增「排版骨架：间距一律照抄原型 CSS」：对齐工具链（`mkcompare` / `pair` / `parity` / `boxcheck`）、374↔390 视口差的结论（换行点晚于原型不算错），以及三条结构判定（卡片只装题面、四条学习流程底栏统一 `.dock`、示范对话不套白卡）；`TimeScale` 补 `size` 两档、`StatBlock` 说明行回到 10px、`SceneCard` 首列 46px、练习页提示槽位改行内加粗＋下划线 | AI |
| v1.95 | 2026-12-24 | 按原型计算样式逐屏对齐第二轮（探针 `.temp/parity.mjs`，14 屏对比图在 `.temp/compare/`）：① 页头统一：`StudyFlowHeader` 面包屑由 10px 灰 + 17px 衬线两行改回原型 06 屏一行 10px 淡字 / 10.5px/600 墨字；短语库 `PageHead` 31px 改 `TopBar` 17px（原型 12 屏 `.page-top`）；「我的」头像 56 渐变 + 22px 名 + 三格 32px 数字（原型 `.profile-head`/`.stat-trio`）。② 气泡与文案：`ChatBubble` 正文 15.5px 衬线、说话人 9.5px、译文 10.5px、`.goal-line` 10.5/650 `#B4552A`；示范对话示例英/中 15.5/10.5；短语详情例句 `.en-line` 14px 与译文 10.5px；首页按 `.home-content.chapter` 终稿覆写（标题 24/700、读数 26、主按钮 48/13、刻度头 12/600、推荐场景 22）。③ 练习/角色/大纲：题干 17px 衬线、题型 10/600 余烬橙 + ✦、提示与跳过改文字链；角色选择分析卡 19px 标题 / 11px 描述 / 11.5px 目标 + `.chip--done`；大纲 hero 主按钮新增 `InkPill size="xs"`（11.5/600，塞下整句）；场景列表分类 17/650。④ 组件原语加档：`SectionHead` 三档、`StatBlock` `sm|md|lg`、`InkPill` `md|sm|xs`、`Chip` `sm`、`.h-section-sm` / `.h-section-md` / `.chip--done`，收掉「21 vs 22 一号之差」的重复定义。⑤ 首页 hero 探测由串行查 20 个场景并发化（前 6 个 `Promise.all`），避免首屏十几秒；同步更新 `demo-dialogue-render.test.ts` 的译文分隔契约 | AI |
| v1.94 | 2026-12-24 | 逐屏第五轮：把 12 个屏逐条对齐原型计算样式（方法见下），并补齐两个原语的档位：① **气泡**（`ChatBubble`/`BubbleShell`）改原型 `.bubble`：说话人 10→9.5、内边距 `px-4 py-3`→`px-[13px] py-[10px]`、正文字号 14→**15.5/1.32/-0.1**；示范对话的中英双行改 `serif 15.5/1.32` 与 `10.5/1.45`，分隔线由 `border-gray-200/70`、`border-white/25` 改 token（`--hairline` / `rgba(107,74,52,.14)` + `#8A6448`），CTA 15→13/600。② `SectionHead` 增 `size: 'lg'\|'sm'`，新增 `.h-section-sm`（17/650/`ls .01`，原型 `.scene-body .group-head h2`）；场景列表分类标题改 `sm`、主题卡标题字重 600→**650**（原型 16/650）。③ `StatBlock` 增 `size: 'lg'`（32px），「我的」三格改 lg。④「我的」页头由索引页大标题（31px）改为原型 `.profile-head`：56px 渐变头像 + **22px** 衬线名 + 11px 副行，连续学习一行 11.5→10；徽章由圆底小图标改为原型 `.badge-cell`（19px 衬线字形 + 10.5/600 名 + 9 条件）；设置行 13→12px、内边距 14/13。⑤ 短语库页头由 `.index-head`（31px 左对齐）改回原型 `.page-top`（返回圆钮 + 居中 17 衬线标题 + 筛选圆钮），走 `TopBar`。⑥ 练习屏：`提示 N/M` 加 `font-medium`、`要一点提示`/`改用打字` 11.5→10.5 且去 minor 下划线偏移、`跳过练习` 由描边按钮改回原型 `.skip-link` 文字链、`提交回答` 14→13、`本题会用到` 的裸 `text-gray-500` 改 `--faint`、`你的回答` 11.5→11、语音提示 12→10.5。⑦ 麦克风主按钮 14/500→**13/600**，「轮到你说了」10.5/500→**12/650**，角色等级卡 12.5/500→11/600 与 10→9。**验证方法**（可复用）：`.temp/parity.mjs` 逐屏 dump 两侧全部文本元素的 `font-size/weight/italic/serif` 直方图并只打印「只在一侧出现」的档位；`.temp/cssdump.mjs` 打印逐元素明细（含 class 与文本）；`.temp/mkcompare.mjs` + `.temp/compose.py` 生成 `.temp/compare/` 的逐屏左右对照图与 `index.html` 总览。 | AI |
| v1.93 | 2026-12-24 | 逐句精学屏按原型「计算样式」对齐 + 晨光层叠修复（用户 m02400「要 1 比 1 还原」）：① **晨光没画出来**的根因是 `.page-glow--g1…g4` 写在 `@layer components` 里、靠模板字符串拼类名，Tailwind 只保留了恰好有字面量的一档（实测只剩 `g2`）；四条规则移到 `@layer` 之外，四档全部生成。② 光层由 `isolate` + `z-index:-1` 改为光层 `z-0`、内容 `z-[1]`（`PageShell`、`SubSceneLearnShell`、`DialogueClient` 三处），`.page-glow` 去掉 `z-index:-1`；`LearningStage` 两处根节点删掉 `bg-[var(--canvas)]`（不透明底色会盖住晨光）。③ 精学屏逐项对齐原型：主句 19→22px/1.28/-0.3、中文 11.5→12.5/1.55、assist 卡 `mt-[9px] p-2.5`、reply 15.5/1.26 与 11/1.45、暖底引用 17 italic/1.3 与 10.5/1.45、细线行 14/1.3 与 10/1.4、词条 chip 改 card 底 + hairline 边、页头 44/1fr/44 + `pt-[10px] pb-1` + 标题 17/1.15。④ 「我该怎么说」标签由 ember 胶囊改为 11.5/650 墨字；句首标签（基础/礼貌）从衬线 `<p>` 里搬出来走新增 `.pullquote-label` / `.alt-tag`，否则继承衬线+斜体像句子的一部分；跟读钮由 ember 胶囊改为原型 `.act`（无底色文字）。⑤ 暖底引用不再挂单句播放/跟读按钮（原型只有句子，按钮会挤掉约 60px 行宽、改变折行）；`learning-stage-render.test.ts` 改 4→3，`study-flow-header.test.ts` 改「当前阶段是奶油 chip」 | AI |
| v1.82 | 2026-12-22 | 移动端纵向空间（用户 m08442→m08542，定稿 `dir-a3`）：① `StudyFlowHeader` 把 `StageDots` 并进 `FlowSteps` 那一行（`h-[30px]`，点阵靠右），页头 116px→86px；`#sub-scene-header-slot` 从「独占一行、绝对定位」改为「同行、流内」，因为绝对定位实测会压掉最后一个阶段名「AI 对话」；`FlowSteps` 连线由 `mx-1 min-w-[16px]` 改 `mx-0.5 min-w-[6px]`，让位给 76px 覆盖触发器后四个阶段名与触发器仍同排。② 精学页底部 `footer` 改白底 + 顶部分隔 + 上投影，与全局 `BottomNav` 合成一块面板（`data-merged-dock`）；`globals.css` 新增 `body:has([data-merged-dock]) .bottom-nav-shadow{box-shadow:none}`，并用 `data-merged-dock-underlay` 白底板补掉 `--bottom-nav-h`(80px) 与导航实际高度(77px) 的 3px 口径差。③ 主题封面解析抽成 `src/lib/scene-learning/topic-cover.ts`（`resolveTopicCover`：DB `cover_image` → 主题策展图 → 分类兜底 → 默认图），场景列表页改复用它，主题详情页头部由渐变文字卡改为「168px 封面 + 信息块」（信息与按钮不变）。面包屑与返回按钮按用户要求维持原状。`study-flow-header.test.ts` 增「轨道与点阵同行」用例、原 `min-h-[22px]` 断言改为 `h-[30px]` | AI |
| v1.83 | 2026-12-22 | 评审修复（子代理 `contract-reviewer` 的 V-1/V-2 与 `runtime-reviewer` 的 A1/A4/B7/B8）：① **导航盒高改由 token 决定**（`BottomNav` 内层 `h-[calc(var(--bottom-nav-h)-1px)]`），实测导航 77→80px、精学页 footer 底边与导航顶边缝 **3px→0**，删除 v1.82 的 `data-merged-dock-underlay` 白底板（只盖了 `/learn` 一页，另两处 `.bottom-above-nav` 消费者仍带缝）；② **页头窄屏档位**：`FlowSteps` 在 ≤389px 用短名（示范/精学/练习）、≤359px 收起已完成勾选，实测 320/340/360/375/390/414/430 × demo·learn·dialogue 共 21 组无溢出、无重叠，页头恒 86px（v1.82 在 375/360/320 上对话阶段分别盖掉 6/21/56px）；③ 文档修正：`05-components` 的「布局」段与「验证」段改回单行契约（原文仍写「第三行 22px、绝对定位、页头 118px、`min-h-[22px]`」，与新契约互斥）、`arch-project-structure` 的 `scene-learning/` 职责补上「纯派生/映射逻辑」、新增「底部导航带」契约表；④ `resolveTopicCover` 对纯空白 `cover_image` 做 `trim` 兜底并新增 5 条单测，`study-flow-header.test.ts` 的「同一行」改用 div 开闭深度判定（旧写法把点阵拆回第二行也能通过）；⑤ 新增 `bottom-nav.test.ts` 钉住「导航盒高只能来自 token」 | AI |
| v1.84 | 2026-12-22 | 撤销「底栏与导航合成一块白面板」（用户 m09093：底栏先不用和导航合成一块白面版）：精学页 `footer` 回到页面底色 `bg-[#F2F4F8]`，去掉 `data-merged-dock`、白底、`border-t` 与上投影；`globals.css` 删除 `body:has([data-merged-dock]) .bottom-nav-shadow{box-shadow:none}` 并留注释说明为何不再加回。保留 v1.83 的导航盒高 = token 与页头窄屏档位 | AI |
| v1.88 | 2026-12-22 | 更正 v1.87：示范对话只播后端预生成音频，**不做实时 TTS**（用户反馈「不用补，这个要补音频路径的，不用实时 TTS，现在没有音频地址时就跳过」）。`DialogueClient` 删除 `ensureSpeechUrl` 引入、`preparing` 状态、按文本现合成分支与下一句 TTS 预热；`advance` 在 `audioUrl` 为空时直接 `noSound()` 按 `SILENT_READ_MS = 1300` 停留后推进下一句，保留 `playAudioUrl` 的预生成播放与播放层快照；`hasAudio` 改为 `Boolean(line.audioUrl && getAudioUrl(line.audioUrl))`，无地址的句子不渲染气泡下方音频按钮。测试同步：4 句样例（1 句 `audioUrl: null`）只渲染 3 个音频按钮、无地址句容器内无 `<button>`，并加源码守卫禁止 `ensureSpeechUrl` / `generateSpeech` / `preparing` 回来。验证：`pnpm verify` 96 files / 949 tests 全绿、`check:boundary` 0 FAIL、文档结构 50/50、`check:contract` PASS；Chromium 390×844 实测当前库（`qa_pairs.audio_url` 全为空）：8 句均跳过并推进、无音频按钮、0 次 `/api/open-test/speech` 请求、无报错。对应 `arch-project-structure` v3.63、`docs/README` v2.35 | AI |
| v1.87 | 2026-12-22 | 示范对话页音频轮播去噪（用户反馈：下一句加载时「...」闪现、气泡内「播放中」影响气泡高度）：① `DialogueClient` 删除 `PlayingBadge`（`data-playing-badge`）与三点打字指示（`TYPING_MS` / `typing` / `LineVisual 'typing'`），整段台词直接依次出现，气泡在播放前后尺寸/高度完全一致；② 每句音频入口改挂在 `BubbleShell` 的 `actions` 插槽（气泡外壳之外、同侧对齐），复用 `MessageAction tone="audio"`（Play/Pause 图标、加载中转圈、`active`、三态 `aria-label`），与 AI 对话页重听按钮同款；播放态由 `useSyncExternalStore(subscribePlayback, getPlaybackSnapshot)` 驱动，不靠页面 `phase` 猜测；③ 无预生成录音的句子改为 `ensureSpeechUrl` 按文本现合成、当前句播放时预热下一句 TTS（**此条已被 v1.88 撤销**：不做实时 TTS，只播预生成音频）；`start` / `resume` / `playFrom` 统一先 `stopSpeech` + 清计时器 + 代数加一；④ 新增 `onLineAudio`：点当前句=暂停，点其他句=从该句起播继续往下轮播。`demo-dialogue-render.test.ts` 扩到 6 条（源码守卫禁止回退 + SSR 渲染断言：4 句 4 个按钮、初始全部 `aria-pressed="false"`、无状态条/打字指示；按钮位于气泡容器之外）。验证：`pnpm verify` 96 files / 949 tests 全绿、`check:boundary` 0 FAIL、文档结构 50/50；对应 `arch-project-structure` v3.62 | AI |
| v1.86 | 2026-12-22 | 精学页密度档 + 底部导航收高 + 全站巡检（用户 m09374 真机反馈「正文信息太少、正文字体排版要优化、底部导航高度要优化」→ m09481/m09539 选定 B + ②）：① 精学卡按 B + ② 落地新字号阶梯（`p-3.5`、`SectionHead` 12.5、主句 21、`PrimaryReply` 19、`Utterance` 17、`PhraseRow` 15、中文 12.5–13.5），`LevelTag` 增 `variant="inline"` 句首内联（三种放法实测：独占一行 138px / 句首内联 120px / 并译文行 139px），「对方说」去白卡改紫色竖线；② `PracticeControls` 增 `size` / `iconOnly`，句内行跟读收成 24px 纯图标（主句、对方说、首选回应保留文字按钮——句内塞文字会把英文从 2 行挤到 3 行），**逐句跟读入口一个没少**（`learning-stage-render.test.ts` 计数用例原样通过）；③ `--bottom-nav-h` 5rem→**3.875rem**(62px)，导航项 `py-2`→`py-1`、图标 21px、文字 10.5px，底栏同步收到 `px-3.5 pb-2.5 pt-1.5` / 返回键 40px / 主按钮 15px，`bottom-nav.test.ts` 改为钉新 token 并加上界 4.5rem；④ 全站 11 条路由 360×645 巡检（`.temp/audit-pages.cjs`）：修掉场景总览主按钮长标题溢出按钮（`overflow-hidden px-3.5` + `min-w-0 truncate`）与短语库筛选 chips 在 360 宽被硬切（左右留白移进滚动容器、`px-3.5 py-1.5 text-[13px]`）。验证：`pnpm verify` 96 files / 945 tests 全绿、`check:boundary` 0 FAIL、文档结构 50/50 | AI |
| v1.85 | 2026-12-22 | 主题详情卡头改「整块封面」（用户 m09220 定 B 案，对比稿 `.temp/design-demos/topic-hero-lab.html`）：`TopicDetailClient` 由「168px 封面 + 白底信息块」改为 **单块 `h-[268px]` 封面**，标题 / 场景数 / `topics.description`（DB 实测存的就是英文名）/ 等级标签 / 「继续学习」按钮全部压在图上，卡高 351→268、首屏多露出一条场景；可读性靠三层：① 底部压暗 `linear-gradient(to_top, rgba(6,12,24,0.92) 0%, 0.68 28%, 0.34 50%, 0.08 70%, 0.16 100%)`，② 标题 `drop-shadow` 与副标题 `text-shadow`，③ 按钮改玻璃态 `bg-[rgba(255,255,255,0.94)]` + 蓝字 `#3F63DC`。**注意**：`bg-white/94` 这类不在 Tailwind 透明度刻度上的写法会静默失效（实测按钮背景变透明），必须用任意值语法。15 张主题卡逐张过图 + 320/360/375/390/414/430 六档实测：卡高恒 268、标题恒单行、无横向溢出 | AI |
| v1.81 | 2026-12-21 | 深链 / 新标签直达的返回兜底（用户 m07719）：`useBackGuard` 新增 `fallback?: string`，哨兵 `__studyBackGuard` 增加 `base`（哨兵下方历史条目数，压哨兵后 `history.length - 1`）；`base <= 1` 时页头返回 / 确认离开改走 `window.location.replace(fallback)` 到所属场景子场景列表页 `/scene/[sceneId]/overview`，不再原地不动；5 个调用点（示范对话、精学、练习、AI 对话、复盘）传 `fallback`；`study-back-guard.test.ts` 增 `base` 协议用例（共 5 条）。浏览器实测 `/train` 与 `/dialogue` 深链兜底通过。对应 `arch-project-structure` v3.59 | AI |
| v1.80 | 2026-12-21 | 练习与对话拆页（用户 m07413）：`/train` 只承载 `PracticeStage`（练习题页，`active` 恒 `!isLoading`、去掉 `active` prop），新增 `/dialogue`（AI 对话 + 复盘同页，`view: 'dialogue' \| 'review'`）；复盘不压历史、由同页复盘守卫接管（「退出复盘？/留在复盘/退出」），`AIDialogueStage` 的 `armed` 去掉 `!isComplete` 改为 `userTurnCount > 0`、`active=false` 时 `stopSpeech`；删除 `__studyView` 协议，`study-history.ts` → `study-back-guard.ts`、`study-history.test.ts` → `study-back-guard.test.ts`（4 条）；按架构评审收口：新增 L1 `useHistoryBack()`，`StudyFlowHeader` 恢复必填 `onBack` 由页面/阶段注入（L2 不再触碰 `window.history`），`useBackGuard` 的 `at` 进入依赖，`/dialogue` 以 `key={subSceneId}` 重置会话、练习题页 `PracticeStage key={subSceneId}`；同步 `sub-scene-learn-shell.test.ts`（train 不再含页头/对话/复盘，复盘页头在 dialogue 页）、`study-flow-header.test.ts`；对应 `arch-project-structure` v3.58 | AI |
| v1.79 | 2026-12-21 | 返回键改为浏览器回退、二级导航后退拦截（用户 m04694/m05633）：① `StudyFlowHeader` 删除 `onBack`，返回键始终渲染且固定 `window.history.back()`；② 新增 `lib/scene-learning/study-history.ts`（`__studyView` / `__studyBackGuard` 协议）、`hooks/useBackGuard.ts`（同 URL 哨兵 + popstate 拦截 + 原地恢复）、`components/ui/BackGuardDialog.tsx`；③ 示范对话删掉旧哨兵与 `history.go(-2)` 兜底，精学 / 练习 / AI 对话按「句 / 题 / 轮」拦截，第一页直接放行；④ `train/page.tsx` 改为 `practice → dialogue → review` 三视图各压一条历史条目，面板常驻、只切显隐；⑤ 新增 `study-history.test.ts`（7 条）并更新页头测试。验证：`pnpm verify` 94 files / 935 tests 全绿、`pnpm check:boundary` 0 FAIL、文档结构 50/50；对应 `arch-project-structure` v3.57 | AI |
| v1.78 | 2026-12-20 | 页头面包屑、点阵与返回链修正（用户反馈）：① `StudyFlowHeader` 入参改为 `{ current, subSceneName, qapairTitle, dots?, onBack?, className? }`，面包屑显示真实子场景中文名（`sub_scenes.name` 中文部分）+ 当前 qapair 中文标题（`triggerTextCn`），不再用 `currentIndex / totalSubScenes` 显示「场景 x/y」；② `StageDots` 删除 `label` 与计数副标题，整体 `aria-hidden="true"`，纯只读无可见文本；③ 返回链按流程逆序退一步：逐句精学 → 同子场景 `/demo`，练习 → 同子场景 `/learn`，AI 对话（含复盘）→ 同子场景 `/train`，示范对话保留 `requestExit` 退出确认；④ `DemoDialogueAudioLine` 新增 `qaTitleCn`（所属 qa 的 `triggerTextCn`），`LearningStage` / `PracticeStage` / `AIDialogueStage` / `train/page.tsx` 各自从当前卡/题/目标/最近一条历史回查 qapair 标题传入页头；⑤ 重写 `study-flow-header.test.ts`（10 条）。验证：`pnpm verify` 93 files / 928 tests 全绿、`pnpm check:boundary` 0 FAIL、文档结构测试 50/50；对应 `arch-project-structure` v3.56 | AI |
| v1.77 | 2026-12-20 | 示范对话页去掉二级导航（用户反馈）：`DialogueClient` 不再计算 `dotStates` / `dotsLabel`，也不再向 `StudyFlowHeader` 传 `dots`，二级行保留 22px 高度占位；点阵只保留在逐句精学（句）与练习（题），AI 对话、复盘与示范对话均不画点阵 | AI |
| v1.76 | 2026-12-20 | 目标页去掉二级导航（用户反馈）：`AIDialogueStage` 与复盘页不再向 `StudyFlowHeader` 传 `dots`，二级行只保留右侧「本次目标」触发器并保留 22px 高度；点阵只用于有固定可数单位的示范（轮）/精学（句）/练习（题）。更新 `study-flow-header` 测试注释与文档进度来源表；对应 `arch-project-structure` v3.54 | AI |
| v1.75 | 2026-12-20 | 学习流程导航统一为 D3：新增 L2 `StudyFlowHeader`（中文两级面包屑「场景 x/y / qapair 中文」+ 四阶段轨「示范对话 → 逐句精学 → 练习 → AI 对话」+ 只读点阵），删除旧 `SegmentProgress` / `StageProgressBar` / `SubSceneHeader` 与 `SubSceneLearnShell` 的 `variant` / `showHeader` / `currentStage` 开关；页头由各阶段自画（demo 在 `DialogueClient`、learn 在 `LearningStage`、practice 在 `PracticeStage`、AI 在 `AIDialogueStage` 的 `headerSlot`、复盘在 `train/page.tsx`），点阵单位依次为轮/句/题/目标；`#sub-scene-header-slot` 移到点阵行右侧，避免 AI 目标触发器挤掉中文 qapair；新增 `study-flow-header.test.ts`，重写 shell 测试。验证：12 个单测通过、src `tsc` 无新错误、390×844 四屏真实浏览器无溢出/无 console error，learn 下一句点阵推进、返回落 overview、AI 目标抽屉可开合 | AI |
| v1.74 | 2026-12-20 | 练习答题阶段去掉重复的场景标题页头（用户反馈）：`SubSceneLearnShell` 新增 `showHeader?: boolean`（默认 true），`/train` 传 `showHeader={stage !== 2}`——练习阶段顶部三段步骤条已说明位置、题卡自带题号与题型，不再重复「场景 1/6 + 中英文标题」；AI 对话阶段恢复页头以保留 `#sub-scene-header-slot` 的目标触发器；结果页同属练习阶段也不再重复标题；新增 `sub-scene-learn-shell.test.ts` 钉住默认显示 / 关闭时不含标题和槽位 / 仅练习阶段关闭 | AI |
| v1.73 | 2026-12-20 | 示范对话气泡样式与 AI 对话页完全对齐（用户反馈）：`DialogueClient` 删除自写气泡/头像「对」/「你」/非对称圆角/自定义渐变与发光，改用公共 `BubbleShell`（与 `ChatBubble` 同一实现）渲染每一句——左白底细边 + 标签「对方」、右 `surface="user"` 蓝紫渐变 + 标签「我」、16px 圆角、`shadow-md`、`px-4 py-3`、14px 正文、20px 气泡间距；译文改走与 AI 页译文相同的上边框区块；整段可见但不再按已播/未播淡化或发光，只在当前句气泡内显示「播放中」；打字指示复用同一外壳；新增 `demo-dialogue-render.test.ts` 源码守卫禁止退回自写样式/头像；390×844 浏览器实测无溢出、0 page error | AI |
| v1.72 | 2026-12-20 | 对话流 Slice 0/1 评审加固：`patchMessage` 收窄为 `MessageAnnotationPatch` 白名单且运行时整包拒绝越界键；订阅通知逐 listener 隔离；`useGoalDialogueTurn` 先 `beginTurn` 再写 refs、`onBegin` 纳入 `try` 收尾；`goal-guidance` 的 `total` 支持 getter、`useDialogueFlow` 在插件身份变化时重建 runtime、AI 页插件数组改稳定引用；页面同时校验 flow 对齐与 coverage 账本对齐；同步对应设计文档 v1.2 | AI |
| v1.71 | 2026-12-20 | 落地对话流内核与引导卡贡献（Slice 0/1，AI 对话页已接入）：① 新增 L0 `chat/flow/`（类型、注册表、状态机运行时、`goal-turn-data`）与 `coverage` / `goal-guidance` 插件，消息+轮次+业务切片单次 `commitTurn` 发布、`undoFromTurn` 原子截断、单插件错误隔离与晚到 `turnId+epoch` 拒绝；② 新增 L1 `useDialogueFlow` / `useGoalDialogueTurn`，AI 页不再直接用 `createMessageSessionStore` 或 `useCoverageLedger` 作为真源；③ 新增 L3 `flow-contributions` 与 `ChatSurface` 稳定内容包装/`observeRef`、`MessageList` 透传；④ 新增 L2 引导卡、常驻 live region 与页面贡献常量，卡片只在流尾、生成中保留上一张、完成不出卡；⑤ 补内核/派生/贡献/transport/auto-scroll 单测，`DialogueSummary` 继续走 `footerSlot`、`open-practice` 零改动；⑥ 更新 `ChatSurface` / `MessageList` / `useAutoScroll` 签名与接入事实 | AI |
| v1.70 | 2026-12-20 | 逐句精学页按用户选定的 B 方向落地每句听读工具条与单主按钮底栏：① 新增 `PracticeControls`（无底色喇叭 icon 40×40 + 「麦克风 icon + 跟读」文字按钮，`data-practice-trigger`），主句 / 对方说 / 对方可能这样答 / 换一种说法 / 也可以这样说全部接入；② 撤掉句尾 44px 圆喇叭、v1.68 的 `SpeakingPracticeTrigger` 胶囊、`PassedBanner` 与页面 `passedResults`，跟读结果不保存、不落库，每次点都重挂面板从零开录评分；③ 底栏固定「48px 圆形返回 + 蓝色主按钮（下一句 / 完成本节）」，不再按通过态分叉；④ 进度条改按游标计；⑤ 新增 `learning-stage-render.test.ts` 钉住逐句入口数量、无通过态回显、固定底栏与初始不预挂面板；与全局 80px `BottomNav` 分层共存；同步本节契约表、反例与变更日志 | AI |
| v1.69 | 2026-12-20 | 逐句精学页落句级跟读数据层（三方向共用前置，界面暂未改）：① `learning-stage-model.ts` 新增 `StudySentence` / `StudySentenceRole` / `studySentenceKey(cardId, role, index?)`，`LearningCard` 新增 `sentences`（主句 / 对方说 / 对方可能这样答 / 换一种说法 / 也可以这样说各一条，只带自己的示范音与中文）与 `practiceKey`（主目标句 key，空则空串），保留 `practice` 兼容现有入口；② `LearningStage` 的 `passedResults` 从 `Record<qaId, result>` 改为 `Record<sentenceKey, result>`，`markPassed` 忽略空 key，卡片完成态与 `PassedBanner` 分数取 `passedResults[currentCard.practiceKey]`，主句跟读入口行为不变；③ `learning-stage-model.test.ts` 追加 5 条句级用例；同步「逐句精学页」契约表、逻辑层导出与反例 | AI |
| v1.68 | 2026-12-20 | 逐句精学页按反馈调整跟读入口与卡片圆角：① 取消吸底跟读大按钮，`SpeakingPracticeTrigger` 改为句内轻量描边胶囊（`h-9 rounded-full`），`user_asks` 贴在「我该怎么说」标题行右端、`user_responds` 贴在首选回应 `PrimaryReply` 浅蓝卡顶部左端，文案统一「跟读这句」，不再渲染在底部；② 吸底栏只做翻句导航：未通过时可跟读时右侧为轻量文字「下一句」/「跳过」，通过或无跟读内容时才出现蓝色主按钮「下一句」；③ 卡片 `section` 加 `scrollbar-hide` 与 `overflow-x-hidden`，修复右侧上下圆角被滚动条占位/横向溢出裁掉的问题；④ 通过态 `PassedBanner` 位于卡片顶部（`StudyHead` 之下），文案「跟读通过 · N 分 / 再练一次」；同步「逐句精学页」「公共跟读面板」「`LearningStage` 的 v10 排版」各节与反例 | AI |
| v1.67 | 2026-12-20 | 逐句精学页内容重排（重点突出、词表降噪、跟读收口）：① 新增 L2 公共跟读面板 `src/components/practice/SpeakingPracticeSheet.tsx`：`SpeakingPracticeTrigger`（页面唯一触发入口）+ `SpeakingPracticeSheet`（portal 底部抽屉、打开即自动录音、结束出评分/逐词反馈/下一句，通过回调 `onPassed`、主按钮 `onNext`，卸载归还麦克风与音频）；② 新增 L0 `src/lib/scene-learning/practice-result.ts`：`PRACTICE_PASS_THRESHOLD` / `WEAK_WORD_THRESHOLD` 与 `buildPracticeVerdict(result, threshold)`，面板与单测共用；③ `LearningStage` 删除卡内 `SpeakingPracticeEmpty` 与 `ResultCard`，`passedResults` 作为完成态与分数单一真源，通过后卡片保留 `PassedBanner`、吸底主按钮转「下一句」，底部条件挂载面板；④ 词表两种题型统一为轻量圆角胶囊（点词弹 `WordSheet`、独立喇叭按钮，不在主视图展开释义/档位）；⑤ `user_asks` 以「我该怎么说」为主、「对方可能这样答」只作听觉参考，`user_responds` 先「对方说」再「我可以怎么答」并把首选回应做成跟读目标；⑥ `useSpeechRecognition` 直调点改为 3 处（新增公共面板）。验证：pnpm verify 86 files / 854 tests 全绿、boundary 0 FAIL、契约/评审自检通过、文档结构 100%，Chromium 390×844 实测卡片、词胶囊弹窗、面板自动录音→评分→再试一次/跳过/下一句与通过态 | AI |
| v1.66 | 2026-12-20 | 浏览器实测抓到的三处「内部槽位名泄漏」+ 一处空白页缺陷：① `practice-guidance` 新增 `scaffoldSlotLabel(slot, i)`（未收录显示「第 N 个空」）与 `knownSlotLabels(slots)`（未收录整条丢弃），`slotLabelForLearner` 保持「这一项」；② `PracticeStage.tsx` 句型支架槽位标题改用 `scaffoldSlotLabel`（原显示「count · 还没选」）、结果页 `questionTitle` 改用 `knownSlotLabels`（原显示「句型练习 · count」「自由表达 · seating_preference / position」）；③ 练习页完成态改为**由 index 派生**（`const finished = !current`），删除独立 `finished` state，推进下标走 L0 新增 `nextQuestionIndex(index, queueLength)` 夹紧上限——修复快速连点「下一题」时 index 越界、两个分支都不渲染导致的整屏空白；④ `AudioInputBar` 三个纯图标按钮补 `aria-label`（发送 / 改用语音 / 改用打字）。验证：pnpm verify 85 files / 852 tests 全绿、boundary 0 FAIL、文档结构 100%，Chromium 实测连点 10 次不再空白且正确落到结果页 | AI |
| v1.65 | 2026-12-19 | v10 视觉实现补齐：① 新增 L2 纯呈现件 `learn/components/StudyFlowBar.tsx`（`FlowSteps` 三步骤条：当前步蓝色加粗 + 浅蓝胶囊底；`SegmentProgress` 4px 分段条：已过 `#4F7CF0` / 当前柔光 / 未过 `#E4E9F2`），示范对话页与逐句精学页共用；② `SubSceneLearnShell` 新增 `variant?: 'classic' \| 'v10'`（默认 classic），`/learn` 传 v10、`/train` 仍走旧壳；③ `LearningStage` 按视觉稿重排你问卡（22px/700 主句 + 紫色你问 pill + 浅灰蓝「对方可能这样答」+ 两列浅底词表 + 细线分隔「换一种说法」）、你答卡（19px/600 两条同级回复 + 无 followUps 区块）、完成页（薄荷绿徽章 + 4 句迷你清单 + 40%/60% 主次按钮横排）与吸底栏，卡内只留角色 pill + 第 x/N 句；④ `SpeakingPracticeEmpty` 新增可选 `onResult`（上抛既有评测结果供外层换结果卡；阈值 60 与 1500ms 回调节奏不变，录音面板用 ref 调 `scrollTop` 自动滚入父级滚动区）；⑤ 示范对话整段 8 句进入页面即以未播淡化态可见（旧「只渲染 revealed 句」不再成立），idle 用底部「开始播放这段对话」替代中央播放圆钮；⑥ 呈现层单独把 `polite` 显示为「礼貌」（数据层 `levelLabel('polite') = '得体'` 被单测钉住，不改）。验证：pnpm verify 84 files / 809 tests 全绿、boundary 0 FAIL，Chromium 390×844 实测 /demo 与 /learn 全链路无 console error/overflow | AI |
| v1.64 | 2026-12-19 | 学习页从「整页词表 + 逐句跟读」两屏改为逐句精学并新增逻辑层：① 新增「逐句精学页（v1.64 新增，已接入）」章节，写明每句一卡的字段与交互（`user_asks`：原句 + 对方可能这样答 + 换一种说法 + 这句的词；`user_responds`：对方说 + 你可以这样回（新 `alternatives`，旧数据回退 `followUps`）+ 这句的词，不展示 `followUps`；吸底「跟读这句 / 下一句 → / 跳过」→ 完成态「去练习 →」）；② 登记纯数据层 `learning-stage-model.ts`：`buildLearningCard` / `buildLearningCards` / `collectVocabularyHints` / `advanceSentence` / `buildCompletionView` 与宽松解析器，`train/page.tsx` 词提示改由 `collectVocabularyHints(qaPairs)` 汇总；③ 登记 `SpeakingPracticeEmpty` 新增 `startLabel` / `startSignal` / `hideStartButton` 契约，以及二次失败无声修复（副作用移出 `setState` 更新函数、完成态提交后再播示范音）；④ 同步示范对话页 `user_responds` 台词与音频口径（学习者回应取 `alternatives[0]`、空回退 `followUps[0]`，替代句无预生成音频 `audioUrl=null`）；⑤ §20 已接入清单与四屏视觉语言标题中的学习页改为逐句精学；旧两屏描述由本节取代 | AI |
| v1.63 | 2026-12-19 | 页面交互/展示优化：逐句学习词表改两行网格（词+等级一行、释义另起一行）并把音频按钮与词块热区扩到 44px；子场景标题「中文 / English」分两行，避免 AI 对话头被右侧进度触发器截断；短语库补返回入口、去重「短语库」标题、每批 20 条 + 加载更多，`/phrase-library` 与 `/phrase-detail` 在底部导航归入复习册；话题页 0 子场景行禁用并标「建设中」，继续学习跳过空节点；`BackButton` 接入页补至 5 个 | AI |
| v1.61 | 2026-12-18 | 学习流程改为独立逐句学习页 + 练习/AI 对话双阶段页，复盘并入 AI 对话结果态；`SubSceneHeader` 的说明由「四阶段共用」改为「学习流程共用」 | AI |
| v1.60 | 2026-12-17 | 登记枚举字典层（已接入）：新增「枚举字典层」章节，列明 L0 `lib/dictionary/*`（含 `DictionaryValue` 契约在 `types.ts`、`translate` 回退链、`filter` 白名单解析）与数据层 `lib/db/dictionary`、L1 `useDictionary`、L2 `dictionary-context`、L4 `DictionaryProvider`（零 fetch、失败/重试中全程保留告警条、只暴露稳定错误码），以及 5 条不变量；分层速查表同步补条目 | AI |
| v1.59 | 2026-12-16 | 新增「示范对话页」规格：由 qa_pair 派生带现成音频路径的台词（buildSubSceneAudioDialogue），对话页用无头像左右气泡 + revealed 游标驱动音频逐句渐进展开；暂停/继续/重播、回退弹窗确认、完成态进练习 | AI |
| v1.58 | 2026-12-14 | `getAudioUrl` 按来源分流：外部完整 http(s) URL（有道 CDN）浏览器直连，自有相对路径（COS:）才走 `/api/audio/proxy`；学习页词汇按钮因此直连有道，与词卡/复习册链路一致 | AI |
| v1.57 | 2026-12-14 | 词卡/复习册单词发音改走有道词典 CDN 现成音频：新增 L0 `buildYoudaoAudioUrl` 并收口在 `lib/audioUrl.ts`，`playWord` 改为直连播放（无 TTS 兜底）；有道只认词/词组，例句 `playSentence` 保留服务器 TTS | AI |
| v1.56 | 2026-12-14 | §20.6 答题三视图改为 **A 单卡流**：整题一张白卡 + 1px 分隔线分段（听力播放条行式化 / 选项行式带单选圈 / 判定长在卡内 / 产出六段同构 / 提示入口前移 / 语音输入行式 / 操作栏 `mt-auto` 贴底） |
| v1.55 | 2026-12-14 | §20.6 追加「答题三视图的视觉规格」（听力选项三态圆标 / 反馈卡改白底描边 / 操作栏按钮同高同圆角 / 空槽改虚线「待填」/ 提示改左竖线批注 / 题头分段进度 / 播放占位改大播放键），并记两条附带约束：错误态按题内联、空输入禁用由 `disabled` 与样式同源表达。来源：练习页三视图重设计实测 | AI |
| v1.54 | 2026-12-14 | §20.6 追加「四屏统一视觉语言」表（卡片圆角 / 小标签灰阶 / 主次动作横向 / 结论字号 / 任务页平底色）与「吸底栏与滚动容器的两条硬约束」：底栏必须与滚动容器底边齐平（容器不得带 `pb-*`，否则 `bottom:0` 停在 padding 上沿露缝——`LearningStage` 曾用 `pb-32`+`h-16` 叠出近 200px 空白）、栏前必须有 spacer（sticky 可见区止于自身顶边，否则最后一行说明被压在栏下半截）。来源：四屏重设计实测 | AI |
| v1.53 | 2026-12-14 | §20.6 增「结果页（完成态）的装配」三条约束：两个出口横向并排（补练约 40%、开始对话撑满，未达门槛置灰不隐藏）、底栏置于滚动容器之外、每题的「可以这样说」由 `questionAnswerHint` 返回 `{ label, value }` 结构化对象而非拼好的字符串 | AI |
| v1.52 | 2026-12-14 | 新增 §20.6 练习页装配规范：`useAudioPlayback` + `AudioButton` + L0 `practice-guidance`（`slotLabel`/`legalCandidates`/`roleFacts`/`humanizeJudgeText`）四条不变量（反馈后可改再提交、切题回顶+反馈滚入、操作栏 sticky 吸底、文案分层不泄漏内部字段）；§20.5 补「音频错误按题内联、错误态 aria-label 改重试播放」。来源：练习页两份评审（通用 UI + 英语讲师）整改 | AI |
| v1.51 | 2026-12-14 | 音频层收口为「逻辑层 + UI 层」两层，删除三份页面实现：新增 L1 `useAudioPlayback`（两种来源 `url`/`tts`、全局互斥、`loading`/`playing` 阶段、失败可重试、`useAudioProgress`）与 L2 `AudioButton`（四态 + CSS 均衡器动画）；L0 `speech-player` 发布播放快照（`subscribePlayback`/`getPlaybackSnapshot`/`setPlaybackLoop`）并新增 `onError`/`loop`；**删除 URL→TTS 兜底**——有录音只播录音，没有才合成；删除 `useAudio`/`useSceneAudio`/`useVocabSpeech`，四个页面（练习/学习/详情/测试）不再渲染 `<audio>` 或持有 `audioRef` | AI |
| v1.50 | 2026-12-14 | 新增 L1 `useSceneAudio`（§20.5）：录音 404 时用服务器 TTS 兜底，调用点不再判 URL 是否可用。记六条不变量（身份键不许变 / source 必须是 state / 复位需 activeOnceRef / 兜底 effect 带 source 守卫 / 停走 hook 的 stop 否则 speakingRef 不清导致「停了再点没反应」/ `<audio>` 必须真实挂载），并给 `useVocabSpeech` 补 `stop()`。接入 `PracticeStage` 听力题与 `LearningStage` 跟读屏 | AI |
| v1.49 | 2026-12-14 | 词表发音改走服务器 TTS：删除 `useSpeechSynthesis`（浏览器 `speechSynthesis`，音色随用户系统变），新增 L1 `useVocabSpeech`（`playWord`/`playSentence` + 按文本区分 owner + 代数号守卫 + 卸载 `stopSpeech`）。实测：点 party 高亮 350ms 后点 waiting，前一段 `paused=true`、后一段在播，高亮只剩 waiting | AI |
| v1.48 | 2026-12-14 | 新增 L1 `useSpeechSynthesis`（词表/句型即时朗读；支持检测、单段互斥、卸载 cancel）；学习页拆成「词汇/句型」与「逐句跟读（每组一屏）」两屏，词汇与句型可点读 | AI |
| v1.47 | 2026-12-12 | 修 `VocabHost` 的 context 依赖数组漏 `activeKey` 导致「点开过的词永远蓝着、关词卡也擦不掉」（YG 从截图报出）：改为 `const ctx: VocabContextValue = host` 直接赋值，删掉手写的字段清单与依赖数组——手写镜像与真源之间没有一致性保证，漏项不会报错。同类形态已第三次出现，规矩写进 docs/02 §3.6 | AI |
| v1.46 | 2026-12-12 | 按 HC-005 定稿把统计卡的「今日待复习 / 已掌握」从「显示 `—`」改为**不渲染**：没有值的指标不该占位置，占位符仍需解释等于把「功能未启用」的成本转给用户（`0` 则直接是错误信息）。`VocabBookStats` 保留两个字段，SRS 落地时只改渲染处 | AI |
| v1.45 | 2026-12-12 | 补整句预取（HC-003）：`VocabContextValue` 新增 `prefetch(text, tokens)`（context 项数 9→12 的计数此前本就不齐，现改为实际 12 项）；触发时机是**本句第一次点词**而非挂载，`prefetchedRef` 按句文本去重、整句全失败才放开守卫；`useVocabHost` 用 `lookupRef` 保持 `prefetch` 引用终身不变，避免缓存版本 +1 时全站每个 `ClickableText` 跟着重渲染。实测：点 `trip` 发出 `lookup?words=when,will,you,come,back,from,your,trip`（整句一次），同句改点 `your` 零请求，换句点 `Come` 单独预取 `anytime,youre,are,always,welcome` | AI |
| v1.44 | 2026-12-12 |  按评审（`temp/code-review-vocab.md`）整改 5 项 Blocker + M-1/M-2/M-4/M-6/M-8：① 收藏失败按 `code` 判三态（`readAddOutcome`），`skipped` 回滚并提示；② `WordCardView` 下沉 L0 并新增 ARCH-037 与 `hooks→components` 边界规则；③ `ensureKeys`/`refresh` 分离，取数时机移出 L1 mount effect；④ `openWord` 收 `Token`、`resolveWordView` 走回退链、`activeKey` 由 context 提供；⑤ `VocabBookItem` 补 `sceneId`；⑥ 统计卡「今日待复习/已掌握」改 `—`；⑦ 词卡未就绪态不再渲染假发音按钮 | AI |
| v1.43 | 2026-12-12 | 新增「单词查词与复习册」整节（§38–§45，已接入）：L0 `tokenize`（五条不变量、弯撇号实测 3163 次、`normalizeKey` 与 ECDICT `sw` 三处同构）/ `types` / `speech`（英美落成两个 voice，因为 `SpeechProfile` 无 accent 字段）/ `senses`（ECDICT 义项分隔符「真实换行 + 字面量反斜杠 n」两种并存）/ `book-filter` / `book-guard`；L1 `useWordLookup`（命中不发请求、在途合并、查无负缓存、失败不写缓存；**新增 `version` 版本信号——ref 存储的 Hook 不带版本信号时下游 `useMemo` 会缓存成常量，词卡曾因此永远转圈**）/ `useVocabBook`（keys 与 items 同一次 refresh、键失败退回从 items 推导、remove 回滚用 `itemsRef`、按 key bump 代数）/ `useVocabHost` / `useUndoNotice`；L4 `VocabHost` 唯一挂载 + 跨页共享收藏集合（复习册页不自己再调 `useVocabBook`，否则得到第二个 keys 集合）；L2 `ClickableText`（全站唯一入口 + 已接入 12 个渲染点清单 + `sceneId` 沿组件链透传）/ `WordSheet` / `WordCard`（`view` 判别联合四态）。分层速查表补单词相关代表件 | AI |
| v1.42 | 2026-12-12 | 把 `GlobalAudioController` 从 `src/components/` 迁到 `src/app/_shared/audio/`：它拦截 `HTMLMediaElement.prototype.play`，**持有播放实现**，按 ARCH-006 不能留在 L2 语义组件目录；同时 `boundary-check.sh` 的「语义组件不得持有播放实现」扫描根由 `components/chat` 扩到 `components` 全目录（此前新目录天然免检）。条目路径、§33 朗读条的扫描范围说明一并更正 | AI |
| v1.41 | 2026-12-12 | 分层模型速查表补「L4 装配件」一行（`src/app/_shared/**`：无状态、无请求、无业务判定），并在层间依赖方向补同层例外——装配件可 import 同层 app 展示件，但不得自带状态/请求；对应契约 v2.1 的 P-01 例外与 P-09 机制/策略分界 | AI |
| v1.40 | 2026-12-12 | §33 抽屉动画（合并 v3 线未提交 WIP）：① 面板不再是「挂载即在终位、卸载即消失」，改为 `phase: enter / open / exit` 三态（`translateY(100%)` → `0` → `translateY(100%)` 再卸载，`ENTER_MS = 260` / `EXIT_MS = 200`）；② 入场必须双 `requestAnimationFrame` 后切 `open`；③ 位移用百分比；④ `requestClose` 收敛为唯一关闭入口，`closingRef` 防重入、reduced-motion 走同一路径、卸载清定时器；⑤ 抽屉挂 `data-phase` 作为回归判据 | AI |
| v1.39 | 2026-12-12 | 合并 v3 线的意图面板升级（拖拽关闭 / 角度手风琴 / 朗读与快速发送 / 双语化；该线原记为 v1.33–v1.34）与架构优化 P4–P5（会话内核泛型化、`MessageList`、`MessagePanels`、替代表达 L1、插件契约）：① 面板挂载统一到 `MessagePanels`，朗读/发送改由 `intentVoice` / `intentSend` 透传；② `message-resource` 的 `map` 增加请求体参数，意图 `sourceText` 仍从请求体回填；③ 两条并行线重复使用过 v1.33/v1.34，历史条目保留原文，合并事实以本行为准 | AI |
| v1.34 | 2026-12-12 | `33 双语化：① 面板顶部新增**原句卡**（`sourceText` + `aiTranslation`，`reply-intent-source` / `reply-intent-source-zh`），摘要讲潜台词之前先给事实；② 每句建议由纯字符串改为 `{ text, translation }`（`ReplyExample`），中文在英文下方同一块可复制区域内（`reply-intent-example-zh`），复制与快速发送仍只取英文；③ 确认层补中文，用户确认的是「说这句」而不是「发这串字母」；④ 明确译文必须与英文同源产出、不得事后调 `/api/translate`；⑤ `sourceText` 由 store 从请求体回填、与 `aiTranslation` 配对，防止原句与译文错配 | AI |
| v1.33 | 2026-12-12 | `33 `ReplyIntentSheet` 三处交互升级：① 顶部拖拽条从纯视觉提示变成真关闭通道（`touch-action: none` + `setPointerCapture` + 位移/速度双阈值 88px / 0.6 px·ms⁻¹，不过阈值回弹）；② 四个角度改手风琴（`openKey` 单值 state，默认展开第一个，点自己收起，`hint` 留在标题行，折叠态不在 DOM 里）；③ 每句建议新增朗读（`onSpeak` / `onStopSpeak` / `speakingKey` / `loadingKey`，toggle 语义）与快速发送（`onSend` + `sendBlockedReason`，二次确认 portal `zIndex: 110`，Esc 先退确认层）。签名与取代表同步；E2E 增 [13]–[16]（手风琴、拖拽双阈值、朗读真的发起合成、发送必须确认） | AI |
| v1.38 | 2026-12-12 | 架构优化第五阶段（P5 后半）：新增 app 层装配件 `src/app/_shared/chat/MessagePanels.tsx`，两页 `overlaySlot` 收敛为一份（顺带修回 AI 页缺失的 `AnimatePresence`——该页 sheet 的 `exit` 动画此前静默失效）；删除 `UtteranceAnalysisSheet` 无人使用的 `subSceneId` 参数；明确「面板属页面域，sheet 不下沉」的收敛结论，遗留表移除该项 | AI |
| v1.37 | 2026-12-12 | 架构优化第五阶段（P5 前半）：替代表达请求抽到 L1 `lib/chat/expression-alternatives.ts`（`loadExpressionAlternatives` / `buildExpressionAlternativesBody` / `__clearExpressionAlternativesCacheForTests`，模块级按请求体去重、失败即删、响应形状闸门），`UtteranceAnalysisSheet` 删除自带 cache/fetch 只留调用；插件契约补「缓存位置」一条；「已知遗留」面板 overlay 一行更新为「请求已抽 L1，剩音频注入」；边界门禁把该接口并入「页面不得直接请求消息级接口」 | AI |
| v1.36 | 2026-12-12 | 架构优化第四阶段（P4 治理）：新增「插件契约（消息级能力）」——宿主/四值态/身份守卫/按 id 失效/页面三件职责/新增能力检查单/反例；与 `dev-coding-standards` v1.7 的三条机械规则配套（共享件不得反向 import 页面、chat 内核不得依赖 React 组件、页面不得直接请求消息级接口），三条均已进 `boundary-check.sh`；`AGENTS.md` 的检查清单同步；「已知重复」增补两条有意暂不收敛的遗留（面板 overlay、开场白 id）及各自收敛前提 | AI |
| v1.35 | 2026-12-12 | 架构优化第三阶段（P2 渲染装配统一）：① 新增 L3 `components/chat/stage/MessageList.tsx`，把「一条消息 → 气泡」的装配（角色分派 / 重听状态 / 动作属性包 / 额外动作 / 流式光标）收成一份，两页删除各自的 `renderMessage`；② `ReplayState` 从 `AiMessage` 迁到 `lib/chat/types.ts`（组件保留 re-export），新增纯函数 `resolveReplayState` 钉住 playing > loading > idle 的优先级；③ AI 页用 `streaming={streamTurn.isStreaming}` 与 `isStreaming={generating}` 区分「表面生成态」与「光标态」，行为与改造前一致；④ 新增 `37 契约与反例；⑤ 单测补 `resolveReplayState` 边界例与 `buildMessageRenderers` 装配例（`tests/unit/chat/message-list.test.ts`），全量 64 files / 650 tests（playing>loading 边界、undefined 入参、AI 不消费 userActions、非目标消息无光标均已钉住）；⑥ E2E dialogue 三套 44/44、Mobile Chrome 12/12；同步 `arch-project-structure`（v3.4） | AI |
| v1.34 | 2026-12-12 | 架构优化第二阶段（P1 会话内核统一）：① 新增 L0 `chat/message-session.ts`——消息序列 + 轮次 + `append/patch/removeFromTurn` 的通用内核，消息形状为泛型 `M`，不依赖 React；② `scene-learning/conversation/conversation-store.ts` 改为它的 content 特化，方法与行为不变（40 个既有 store 用例原样通过：src 内联 11 + tests/unit 29，另补 1 例上限归一化回归）；③ AI 对话页改为 `createMessageSessionStore<UiMessage>()` + `useSyncExternalStore`，删除 `useState<UiMessage[]>`、`messagesRef` 与 effect，撤销改用 `session.reset({ messages })`，两条链路共用同一套写入协议但不再需要 content ↔ text 转换；④ 新增 14 个内核单测（`tests/unit/chat/message-session.test.ts`，含快照引用稳定 / 单次通知 / reset 保留上限 / 0.5 上限归一化），全量 63 files / 642 tests；⑤ E2E：dialogue-undo-turn + reply-intent + ui-fixes 44/44；⑥ 新增 `36 契约与不变量；同步 `arch-project-structure` 索引（v3.3） | AI |
| v1.33 | 2026-12-12 | 架构优化第一阶段（P0 + 共享动作控制器）：① 新增 L0 `message-resource.ts`，把消息级异步资源的「按 id 缓存 / 在途去重 / 失败不写缓存 / epoch 作废 / `forget` 摘在途」收成一份，`createReplyIntentStore` 与新的 `translation-store.ts` 都建在它上面；② 新增 L1 `useMessageActions.ts`，两页的翻译 / 💡 意图 / 句子分析 / 听录音与四个面板态收敛为一次接线，删除两页各自的 `activeIntentId` / `activeAnalysisId` / `failedAnalysisIds` / `playingRecordingId`、`intentSeqRef` 与「消息变少就清理」effect；③ `AnalysisState` 迁到 `types.ts`（`UserMessage` 保留 re-export）；④ 页面净减 425 行（6 文件 +115/−540），新增 3 个实现文件 + 19 个 L0 用例，全量 62 files / 627 tests；⑤ 明确本轮不做 `AIDialogueStage` 迁 `conversation-store`（P1），撤销仍是内核原语、控制器只接 `forget(ids)`；⑥ 新增 `35 契约与四条不变量；⑦ 评审返工：分析面板补 `analysisSeqRef`（原先只有 💡 有守卫）、`activeAnalysis` 改为随面板存对象（不再要求调用方写回消息）、`forget` 经 ref 进移除检测 effect（避免每个 store tick 重跑）、作废请求的失败不再上报 `onError`、并发翻译的 `translatingId` 取最后进入在途的那条；同步 `arch-project-structure` 索引（v3.2） | AI |
| v1.32 | 2026-12-12 | 按评审结论收敛 `33/`34：① 复制高亮键由文案改为位置键 `angle.key + '-' + i`（`copiedKey`），同角度两句一字不差时不会同时亮；② 面板改为直接读 `angle.title` / `angle.hint`、不再查 `ANGLE_LABEL`，消除 title/hint 双真源，组件不再 import 该表；③ `useReplyIntent` 的作废机制由 `invalidated: Set<id>` 换成**请求代号 epoch**——Set 版本在 `forget` 后重新 `analyze` 同一 id 时必须清标记才能让新请求写回，而清标记会让旧在途响应也获得写回权、覆盖新结论；④ 明确 `forget` 必须一并摘掉在途条目（否则再次点击走 `'wait'` 拿到注定 `null` 的旧 promise，表现为「点了没反应」） | AI |
| v1.31 | 2026-12-12 | 修正 `33 `ReplyIntentSheet` 的两处真实缺陷并补进条目：① `clipboard.writeText` 的 Promise **rejection** 之前接不到（非安全上下文是 reject 不是 throw），会同时产生 unhandled rejection 与假的「已复制」提示——改为 `.then(onOk, onErr)`，成功才亮反馈；② 芯片 `key` 由文案改为 `angle.key + '-' + i`，避免模型给出一字不差的两句时撞 key、高亮串句。校准两页行号漂移（`useReplyIntent` / `handleAnalyzeIntent` / `overlaySlot` / `forget` / `openingMessageId` / `openingIdRef`），补「最后一次点击」守卫段（`intentSeqRef`，E2E `[11]`）；删除「练习页有 `statusActions`」这条已失效的反例引用（`grep statusActions src` 无命中），改为指向 AI 页 `ActiveChatView.tsx:303-369` 唯一接法 | AI |
| v1.30 | 2026-12-11 | 新增 AI 回复「意图分析」（💡）：`33 `ReplyIntentSheet`（L2 展示件，portal + `z-[100]`、三通道关闭、锁 body 滚动、复制 1.5s 自清、角度标题由 `ANGLE_LABEL` 回填）+ `34 `reply-intent.ts` / `useReplyIntent.ts`（L0 三种 `null` 判定与 `parseReplyIntent` 闸门、`decideReplyIntent` 不看 `invalidated`、失败不写缓存、`forget` 后 fail-closed）；`1 `MessageAction` 补 `testId?: string`（只服务 E2E 锚点）；`3 `AiMessage` 补 `onAnalyzeIntent / intentState` 与「入口有无由回调决定、失败必须可重试、`intentAction` 必须并入渲染条件」，动作顺序改为 `actions → 💡 → 译文 → 重听`；两页接入事实补「意图分析接入事实」段（含两页「开场白不给入口」的不同判定与 `text → content` 的接线转换）；取代关系表补两行；检查清单补一条 | AI |
| v1.29 | 2026-12-11 | 按产品要求简化撤销交互：① 确认层只留「标题 + 一行删除量 + 两按钮」，删掉「你说/AI 回复」预览块与六类被删数据清单，`UndoLastTurnControl` 的 `preview / hasDraft` 两个 props 一并删除；② 下线「直接重新生成」——`useUndoToast` 去掉 `error` 与动作（`notice: string` 单一状态、TTL 4s），两页删除 `handleRegenerate` 与 `SubmitMode: 'regenerate'` 分支（含 runTurn 的 `mode` 参数、practice `suppressErrorBubble`、失败整轮回滚路径），`UndoSnapshot` 再减一个 `userText`；③ 撤销回填只在键盘输入态发生（两页持 `inputMode`），语音态不回填——那里输入框是「按住说话」替身，写进去看不见且会被识别结果覆盖；④ 随之把 store 的 `peekLastTurn / removeLastTurn` 删除，`removeFromTurn` 成为唯一截断入口（末轮 = `removeFromTurn(round)`），预览与执行不再各算一次「最后一轮」 | AI |
| v1.28 | 2026-12-11 | 评审返工：**界面轮次坐标与协议轮次彻底分开**——AI 页新增 `userTurnCount = buildTurnIndex().size`（用户开口次数，含失败/中止轮），修复两处真实缺陷：① 完成摘要卡的 `undoTargetTurn` 曾传 `coverage.turnCount`（只数成功轮），「第 2 轮失败、第 3 轮成功」时点摘要撤销会从第 1 轮开始删；② 气泡入口的 `removingTurns` 同根因，会少报甚至报 0 轮，多轮确认文案整句失效。其余：删除 `findLastTurn/splitLastTurn`（末轮 = `splitAtTurn(messages, countUserTurns(messages))`，两条写路径由此归一）；`SplitLastTurn` 改名 `SplitTurn`；`UndoSnapshot` 从 9 字段缩到 3（其余六个读侧 0 处）；练习页语音缓冲键由识别文本改为消息 id（`captureKey: 'pending'` + `bindPending`），修「同文本两轮撤销时误删在用录音」；练习视图的确认层预览改调 L0 `findTurnAt/previewUndoTurn`，不再本地重写 assistant 定位；`ledgerInconsistent` 的 memo 依赖由 `ledger` 对象改为 `ledger.records`（原依赖每帧变，memo 是假的） | AI |
| v1.27 | 2026-12-11 | 撤销从「只支持最后一轮」扩为**任意轮次**：`29 补 `countUserTurns / findTurnAt / splitAtTurn / buildTurnIndex` 与「从第 k 轮撤回必然连更晚轮次一起消失」的语义；`30 用 `truncateCoverageTo` 取代 `popCoverageTurn`/`restoreCoverageTurn`（保留前 k-1 条后从零重放，末轮只是 k=len 的特例；回滚改为整体放回）；`31 的 `dropLastTurn/restoreLastTurn/matchesLastTurn` 换成 `truncateTo/restoreTruncated/alignmentError`（对齐检查从「只比最后一条」改为全量 `diagnoseCoverageLedger`，中间轮错位也能拦）；`32 补 `targetTurn / removingTurns` props、入口从「只有最后一条」改为「每条用户气泡各一个」、多轮确认文案与 `undo-turn-trigger` 复数取法、`UndoSnapshot.removedTurnCount` 与 Toast 文案 | AI |
| v1.25 | 2026-12-11 | 「撤销上一轮」入口最终落到「我发送的最后一句」气泡的动作行：新增 `variant='action'`（28px 圆形、与 `MessageAction` 同语法、名字走 `aria-label`），两页通过 `UserMessage.actions` 挂载并只在最后一条用户发言上渲染；`ChatSurface.tailSlot` 撤销（v1.24 的中间形态，动作挂在消息容器外侧，与「分析这句话」分成两行）。同时 `UserMessage` 把页面注入的 `actions` 排到分析/录音之后，两条链路顺序一致。E2E [18] 改为断言「同一动作行、含分析类按钮、只有最后一句带入口」 | AI |
| v1.24 | 2026-12-11 | 「撤销上一轮」入口从输入区状态行移到消息区、贴在最后一条气泡下方：`ChatSurface` 新增 `tailSlot`（随对话滚动、与正文同一条左沿、空列表不渲染、进 `useAutoScroll` 依赖），`UndoLastTurnControl` 新增 `variant='tail'`，两页改为 `tailSlot` + `tail`；`InputDock.statusActions` 删除（它原本只放这个动作，留着等于保留一条「把消息级动作塞进输入区」的通道）。理由：撤销属于「刚才这一轮」，放在输入区时用户视线在消息上、动作在屏幕另一端，移动端尤其割裂。E2E 新增 [18] 用真实几何断言入口在消息区内、位于最后一条气泡下方、左沿与正文对齐 | AI |
| v1.23 | 2026-12-11 | 真实浏览器实测发现并修掉一个「看起来是草稿、其实已经发出去」的缺陷：点「直接重新生成」后输入框仍留着被撤销那句原话，用户再按回车会静默多发一轮（实测轮次 2/7→3/7、消息区该句出现两次）。根因在草稿所有权——`AudioInputBar` 的文本由 `prefill` 令牌驱动，重生成只清了 Toast 与快照，没有清草稿；修法是两页 `handleRegenerate` 里用「空文本 + `focus:false`」的 prefill 令牌清空草稿（AI 页抽成 `clearDraft()`），语义即「这句原话已被本次重生成用掉」。E2E 新增 [17-练习]/[17-AI]：重生成后输入框为空、再按回车请求数不变、该句在消息区只出现一次。实测记录见 `.temp/real-browser-verify.md` | AI |
| v1.22 | 2026-12-11 | 修正 `AudioInputBar` 反例里的插槽引用行号漂移：`ActiveChatView.tsx:175-238`→`:220-268`（`leading / voiceEntry / notice`），`AIDialogueStage.tsx:541-554`→`:801-828`（`statusActions`，原行号指向 `applyUndo` 头部）。practice 页撤销的界面态清理三步包 `try/catch`，失败只 `console.warn` | AI |
| v1.21 | 2026-12-11 | 撤销相关三处收敛（评审 R1–R4）：① 新增 L1 `chat/useUndoToast.ts`（`UNDO_TOAST_TTL_MS = 5000`），撤销快照 + 寿命 + 失败文案一份实现、两页共用，正常提交与主动重生成即 `clear()`，到期只收动作不动草稿（落实 PRD `6.4）；② 新增 L0 `swapMessagesWithRollback`，把「回写消息 + 恢复账本」的原子性从页面挪进纯函数，二次抛错仍必执行 restore 并分别记 apply/rollback 两条错误（C4 完整落地）；③ 新增 `EMPTY_ASSISTANT_TEXT` 常量取代四处复制的「（无回复）」；④ 删除两页 `regenerateTokenRef`（await 后校验后无副作用，是空守卫）。E2E 新增 [15] 撤销后改手动发送入口必须失效、[16] 5 秒到期自动收起 | AI |
| v1.20 | 2026-12-11 | 补齐「撤销上一轮」页面级 E2E：新增 `tests/e2e/tests/dialogue-undo-turn.spec.ts`（18 例 × chromium/Mobile Chrome 两工程），覆盖方案 10.4 的撤销回退、0 请求、晚到分析、延迟播放、重生成失败、请求体断言、双击单飞。实现侧两处缺陷由该套用例暴露并修掉：`UndoLastTurnControl` 确认弹层改为 portal 到 body + `zIndex:100`（原来 `z-50` 与全局 tabbar 同层，导航条盖住「撤销」按钮、点击被拦截）；`ActiveChatView` 在轮次到上限时不再同时渲染状态行的 `inline` 入口，只保留收束区 `notice` 入口（同一动作出现两份，读屏读两遍且无法唯一选中） | AI |
| v1.19 | 2026-12-11 | 新增「撤销上一轮并重新生成」能力：L0 `chat/undo-turn.ts`（切最后一轮/预览/可撤销性优先级/TurnRunOutcome）与 `chat/coverage-ledger.ts`（逐轮账本，success 才计 turnCount，failed/aborted 不增；pop 后从零重建）；L1 `useCoverageLedger` 与 `useUndoLastTurn`（单飞 + 二次校验 + prepare/commit/cleanup 三阶段）；L2/L3 `UndoLastTurnControl`（按钮/确认弹层/禁用原因/预览）。`AudioInputBar` 新增 `prefill` 与 `onDraftChange`，`InputDock` 新增 `statusActions` 并改单行 flex 排布。`useTurnAnalysis` 新增 `invalidate(ids)/invalidateAll/isDead/analyzeWithRetry/safePatch/withAssistantText`（首次快照含最终 assistant 文本，仅 null 重试）；`useTranslation.forget`（含 translatingId 置 null）；`useVoiceTurn` 新增 discard/discardPending；`useVoicePractice.stop` 清 loadingId 并提升语音代际；`ConversationStore` 新增 peekLastTurn/removeLastTurn | AI |
| v1.18 | 2026-12-11 | 收尾延迟两档：`sentenceSilenceTimeout`（默认 600ms）用于文本已带句末标点的情况，`silenceTimeout` 默认由 1600 降到 1000ms（无标点时可能只是换气）；用户主动点停止不再等服务端端点检测，`commitNowRef` 留 250ms 宽限就本地定稿。实测停止→出消息 1421ms → 330ms，自动收尾约 1.0s | AI |
| v1.17 | 2026-12-11 | 流式光标改版：`ChatBubble` 新增 `trailing`（与正文同一行盒），光标由 2px 硬闪竖线改为 4px 圆角方块 + `animate-caret` 呼吸（CSS 里显式降级 `prefers-reduced-motion`）；单句分析收敛到唯一判据 `hasUsableAnalysis`，状态映射、弹层入口、报告过滤与 `decideAnalysis` 同源，`evaluated === false` 显示「分析失败，重试」而不是停在 `?`；自动重试只针对请求失败（`null`），定时器可取消、卸载即清 | AI |
| v1.16 | 2026-12-11 | 草稿出字改为「比例式时间预算」：删除 `nextDraftFrame`（按帧固定步长 + 按积压放大），L0 新增 `advanceDraft(shown, target, elapsedMs, { maxLatencyMs, maxStepPerFrame, settled, carry })`，每帧推进 `floor(剩余码点 × dt/τ + carry)`，τ 默认 350ms；`carry` 让「每帧不足一个字」也能连续推进，`settled`（已定稿前缀）直接落屏，`dt<=0` 不推进、单帧上限 6 码点、全程按码点（代理对不切半）；`useDraftReveal` 接收 `confirmedChars` 并在内部换算，时钟状态（shown/carry/last）放 ref，effect 依赖补 `settled`。根因：实测 800ms 上传下 DOM 变化 53 次/12s（median 34ms、p90 634ms、max 2051ms、>700ms 停滞 4 次），说明逐字已在动、冻的是「事件之间」——问题不是帧率，而是出字节奏绑在事件到达上 | AI |
| v1.15 | 2026-12-11 | 静音余量再调到真人换气量级：句首 0.15s + 句尾 0.45s，接缝约 0.60s（上一版 0.10/0.30 只有 0.40s，用户听感仍偏紧凑）。参照系是实测句内停顿 0.32–0.35s，句间必须明显更长 | AI |
| v1.14 | 2026-12-11 | 首尾静音余量由 0.02/0.05 调为 0.10/0.30：原来把每段约 0.95s 空档裁到只剩 0.07s，多段拼接后句子连成一串、听感过于紧凑。保留约 0.40s 换气，与句内实测停顿（0.32–0.35s）同量级；同时删除第 21 节重复的一整段 | AI |
| v1.90 | 2026-12-23 | 补「逐屏迁移状态（16 屏）」：逐屏记录路由、状态与关键手法，并列出三个已知遗留（约 80 处 emoji 图标、`tailwind.config.js` 旧色阶键名待删、`08-dialogue` 挂载即 500 的语音接口属改造前既有缺陷）。同轮补完 9–16 屏：自主练习两页改用 `PageShell/TopBar/EmptyState`（内层重复的 `max-w-[430px]` 删除）、`TestAnalysis` 去 5 段维度 SVG/10 组等级配色/渐变雷达与页内第二套气泡、并修掉「报告比视口长时滚不动」；`RoleSelectionView` 难度选中态统一为墨色实心。同轮修掉两个外壳级缺陷：① 导航的 136px 渐隐带从 `<nav>`（fixed z-50 定位祖先）移出到 `AppShell`（`.nav-fade`，z-40），`ActionDock` 抬到 z-45，并把 `PageShell` 根节点的 `isolate` 换成只包住光晕——此前贴底动作区的墨胶囊会被渐隐带洗成 `rgb(86,84,81)`；② `PageShell` 内层不再重复 `pb-[var(--bottom-reserve)]`（与 `main` 叠成 124px 空白尾巴）。另新增 `tests/unit/styles/palette-sync.test.ts`（16 条断言）钉住 `tailwind.config.js` 旧色阶与 `:root` token 同值 | AI |
| v1.89 | 2026-12-23 | 全站视觉改造落到「原语 + token」：新增 15 个 UI 原语与页面外壳（`src/components/ui/` 的 PageShell/PageHead/TopBar/InkPill/CircleButton/Chip/Paper/PaperList/SectionHead/StatBlock/TimeScale/ActionDock/EmptyState/Icon，`src/app/_shared/shell/AppShell.tsx`），把 44 个文件里 771 处硬编码 hex 一次性收敛到 `:root` token（`tailwind.config.js` 旧色阶降为过渡层），并修正 5 处「引用了未定义 CSS 变量」的静默失效（其中 `--on-ink` 缺失会让墨色按钮上的字不可见）。`ChatBubble` 的用户气泡由品牌渐变改为墨色；`AudioInputBar` 主按钮改为墨胶囊、录音态用余烬；`StudyFlowHeader` 与精学卡改用同一套页头/卡片语法；`vocab-book` 与 `phrase-library` 换成 `PageShell + PageHead` 结构 | AI |
| v1.13 | 2026-12-11 | 第 19 节明确朗读开关：页面从 `?voice` 解析，缺省即开启，只有 `?voice=false` 才关闭。旧写法只认 `=== 'true'`，刷新、收藏、从历史记录重进都会丢参数并静默关掉朗读 | AI |
| v1.12 | 2026-12-11 | 草稿气泡的「已定稿边界」改由服务端事实驱动：`composeDraft` / `splitDraftTail` 下沉到 L0（`src/lib/chat/draft-reveal.ts`），`useSpeechRecognition` 用单个 `{ text, confirmedChars }` 状态同时给出草稿与定稿长度（原生引擎恒 0，`undefined` 才回退标点启发式），`InterimBubble` / `ChatSurface` 增加 `confirmedChars` / `interimConfirmedChars` 透传；有定稿长度时精确切分、不再套 18 字上限与词边界，`0` 视为有效值（一个字符都没定稿），并做代理对（emoji）保护。根因：标点启发式在无标点长句、数字、专有名词上会把未定稿内容标成稳定，而 final/interim 的来源信息在拼接时被丢弃 | AI |
| v1.11 | 2026-12-11 | 定位句间停顿的真正来源并修复：不是传输慢，而是 Azure TTS 每段自带 ~0.17s 头静音 + ~0.78s 尾静音（多段拼接每次累加 ≈0.95s）。新增 `scene-learning/audio-trim.ts`（`detectSilenceBounds` 能量阈值找有声区间 + `decodeMonoSamples` 单例 AudioContext 解码），预取时解码并随 blob 缓存裁切参数；`playAudioUrl` 在 `loadedmetadata` 后跳到 `trim.start`、`currentTime >= trim.end` 时提前 `settle()`（rAF 逐帧 + timeupdate 兜底）。`playSequence` 对首段也预取，最多等 250ms，并用播放代际 token 作废被顶替的一轮 | AI |
| v1.10 | 2026-12-11 | 草稿气泡改为「连续出字 + 稳定前缀/浮动尾词」：新增 L0 纯函数 `src/lib/chat/draft-reveal.ts`（`commonPrefixLen` / `nextDraftFrame`：只有追加才逐字推进，修正型差异一次性落屏）与 L1 `src/lib/chat/useDraftReveal.ts`（rAF + 32ms 帧预算 + 后台 flush + `prefers-reduced-motion` 订阅）；`InterimBubble` 内部改用二者，尾词按词边界/码点切分并以 `text-gray-600` 显示，句末标点收尾即视为整段定稿；`BubbleShell` 新增 `animateIn`，`ChatBubble` 传 `false` 消除定稿交接的 200ms 空白窗；`useAutoScroll` 增补 `ResizeObserver` 内容跟随。根因：实测字幕 12s 内仅变化 11 次（0.92/s，p90 2554ms），上传提速 8 倍只到 1.17/s，且 final 覆盖 interim 造成 3/11 次回改——不是网络/渲染问题，是增量结果成簇到达 + 尾词回写的显示问题 | AI |
| v1.9 | 2026-12-10 | 目标清单从「消息区上方的块级卡片」改为「页头右栏触发器 + 浮层」：新增 `CoverageMenu`（`components/CoverageMenu.tsx`），用 `createPortal` 注入 `SubSceneHeader` 的 `#sub-scene-header-slot` 空位；删除 `ConversationStage` 的 `goalSlot`（唯一调用点随之消失）。根因：这张卡回答的是「还差什么」，答案多数轮次不变，却按块级元素独占约 64px 高度挤消息区——而同一屏的页头右栏本来是空白。展开态是浮层（点外部 / Esc 关闭，**不加遮罩**），因此展开不推挤消息区；`ChatSurface` 新增 `data-testid="chat-surface"` 供几何断言使用 | AI |
| v1.8 | 2026-12-10 | 本轮 UI 反馈的实测修正：`AudioInputBar` 补「弹性约束」（`flex-1 min-w-0` / `shrink-0`，修按钮被挤成椭圆）；新增 `ConversationStage` 使用约定——高度口径统一为 `h-[calc(100dvh-var(--bottom-reserve))]`、消息区左右内边距统一 `px-4`；AI 对话页的「本次目标」卡改为可收放抽屉（收起态保留分数 + 进度条）；`ai-dialogue` 的判定提示词删掉 `evaluation.expression`（判定只判覆盖与目的达成，语法/措辞交给 `/api/utterance-analysis`），两条链路各自只有一个真源 | AI |
| v1.7 | 2026-12-09 | 一致性修正（代码未变，文档追上代码）：`ChatBubbleProps.role` 改为 `'assistant' \| 'user'`（与 `UiMessage` 一致，`'ai'` 只存在于线上协议）；删除「`ChatBubble` 仍导出 `ChatActionButton`」等已失效说明；`CallOverlay` 与 `useVoiceCall` 的行号回填为 `:787` / `:133`；「四条硬性禁止」扩为**五条**（新增「页面不得自定义 `BackButton`」）；`audioByTextRef` 段落改为 `useVoiceTurn` 的 `captureKey` 口径；验证命令改指 `scripts/`（原 `temp/scripts/` 未入库） | AI |
| v1.6 | 2026-12-09 | 收尾清理：`components/ui/BackButton` 由「待落地」改为**已接入**（新建 `src/components/ui/BackButton.tsx`，4 个页面改 import，4 份页面内局部函数删除；`TopicDetailClient` 那份原本少了 `shadow-sm`/`border`/`hover` 的差异随抽取归零）；「待落地」表清空；删除死代码 `normalizeExpressionAnalysis`（连同只测它的 4 个用例）、`ChatBubble` 的 `ChatActionButton`/`ChatActionTone` re-export（调用点 0）、`open-test/types.ts` 的 `OpenTestDialogProps`（组件已删）；`PracticeMessage` 改为 `ConversationMessage` 的别名并去掉 `as never` 强转；`boundary-check.sh` 的消息唯一性检查由「永远 WARN」改成真正的 `[FAIL]`（白名单仅 `chat/types.ts` 与 `conversation-store.ts`，且只认带字段列表的声明，不把 import / 别名算违规），并新增「页面不得自定义 BackButton」硬规则 | AI |
| v1.5 | 2026-12-09 | `useVoiceTurn`（L1）由「待落地」改为**已接入**：新增第 17 条（签名 + 三条不变量 + 两页键语义差异表），迁移节把它移入已接入并补取代关系；修正简介与状态块里未加限定的接入结论（原文同一句既说整层全接入、又把 `useVoiceTurn` 列为待落地，自相矛盾）：现按层逐项限定，只剩 `components/ui/BackButton` 未落地，且它仍是 4 处页面内局部函数、没有共享文件；`MessageAction` 补「实现体 `chat/MessageAction.tsx` / 过渡垫片 `message/MessageAction.tsx:12-14`」两路径分工与零调用点事实；按 t10 改动后重核两个页面的全部行号（AIDialogueStage 512/554/523/272/239/190/462/471/468，page 183/285/322/135，`CallOverlay` 787）；`useSpeechRecognition` 直调点由 6 处改为 4 处 + `useVoiceTurn` 内部 1 处；标题序号 17–27 顺延为 18–28 | AI |
| v1.4 | 2026-12-09 | 状态回填：`ChatSurface` / `InputDock` / `ConversationStage` / `AiMessage` / `UserMessage` / `MessageAction` / `useMessageReplay` / `useTranslation` / `useAutoScroll` 由「已落地未接入」改为**已接入**，新增「两个页面的接入事实」表（含各 Hook 的真实行号）；四条硬性禁止的「现存违规点」按实测重写（`new Audio` 页面侧 0 处、`scrollIntoView` 仅剩 `CallOverlay` 字幕锚点）；`ChatActionButton` 已无调用点；`normalizeExpressionAnalysis` 页面侧已无调用点 | AI |
| v1.3 | 2026-12-09 | 新增 `AiMessage`（L2）与 `UserMessage`（L2）条目：空占位判定、tone 透传、重听门槛、分析四态（含 failed 必须可重试）；迁移节改为「已接入 / 已落地未接入 / 待落地」三档，标注 `practice/chat/page.tsx` 已接入 `useChatStreamTurn`+`useTurnAnalysis`；选型决策树与检查清单同步 | AI |
| v1.2 | 2026-12-09 | 新增 `MessageAction`（L2）条目与三态契约；`ChatSurface` 明确内含 `useAutoScroll(container: true)`；标题序号按文档顺序重排；迁移表补 `MessageAction` 已落地行 | AI |
| v1.1 | 2026-12-09 | 新增「L3 组合容器与 chat 能力层（已落地）」一节：`src/components/chat/stage`（ChatSurface/InputDock/ConversationStage）与 `src/lib/chat`（types/transports/message/useChatStreamTurn/useTurnAnalysis/useMessageReplay/useTranslation/useAutoScroll）的真实签名与约束；「已知重复与迁移中目标」拆为「已落地（待接入）」与「待落地」两表，修正分层速查表与选型决策树 | AI |
| v1.92 | 2026-12-24 | 投影收口为三档（`--shadow-paper` / `--shadow-float` / `--shadow-pill`），明确四个状态描边环是信号而非投影；补「短语库行 = 卡内发丝线」「复习册词条 = 独立纸卡（`.word-card`）」「短语详情学习状态行在主行动之后」三条版式结论；学习流程留白按原型分档（阅读 22 / 练习与对话 20） | AI |
| v1.0 | 2026-12-09 | 初始版本：补齐公共组件与共享能力清单（L2 组件 3 项、L1 Hook 4 项、L0 能力 8 项、全局基础组件 5 项），新增「分层边界」与「已知重复与迁移中目标」 | AI |
