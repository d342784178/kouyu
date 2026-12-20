# 语习集 - 对话流内核与插件架构设计（引导卡试点）

> 版本: v1.3
> 最后更新: 2026-12-20
> 优先级: P0
> 阅读时间: 18分钟

> **状态：Slice 0（内核运行时与协议）与 Slice 1（引导卡端到端试点）已实施并接入 `AIDialogueStage`；Slice 2/3 待评估。** 第 4–11 节描述当前已落地的契约与实现口径（v1.2 已按实施结果与独立评审修正偏差），第 12 节记录切片状态与验收；`useCoverageLedger` 文件暂留但 AI 页不再引用，`DialogueSummary` 仍走 `footerSlot`，`open-practice` 未接入；浏览器 E2E 已补跑文本主路径 7/7，390×844 布局已实测，语音全链路仍待真机补验。

---

## 文档简介

本文把 AI 对话从“页面编排 + 若干能力 Hook”收敛为“对话流内核 + 插件”，并以“下一个目标”引导卡作为第一个试点插件。重点不是再抽一层抽象，而是把一轮对话中**不能变的规则**（消息真源、轮次、事务、身份与时效、插件顺序与隔离）和**会变的能力**（覆盖、提示、评分、总结、尾部界面）分开。

本文给出的结论可以直接进入实现评审：内核放哪一层、插件协议长什么样、界面贡献如何避免重挂、引导卡如何端到端接入、现有能力分别归谁、分几步迁移以及每步怎么验收。所有路径以 `v4` 分支 `e782e6a` 为基线。

---

## 目录

- [1. 结论](#1-结论)
- [2. 现状与目标差距](#2-现状与目标差距)
- [3. 第一性原理与不变量](#3-第一性原理与不变量)
- [4. 分层与文件归属](#4-分层与文件归属)
- [5. 一轮事务的生命周期](#5-一轮事务的生命周期)
- [6. 内核状态与命令契约](#6-内核状态与命令契约)
- [7. 插件协议](#7-插件协议)
- [8. 界面贡献协议](#8-界面贡献协议)
- [9. 引导卡端到端设计](#9-引导卡端到端设计)
- [10. 现有能力归属表](#10-现有能力归属表)
- [11. 服务端与 API 契约变更](#11-服务端与-api-契约变更)
- [12. 迁移切片与验收](#12-迁移切片与验收)
- [13. 明确不做的设计](#13-明确不做的设计)
- [14. 待拍板的开放问题](#14-待拍板的开放问题)
- [15. 参考资料](#15-参考资料)
- [变更日志](#变更日志)

---

## 1. 结论

**采用“同步纯 TS 内核 + 事件驱动 reducer 插件 + L3 显式界面贡献”的方案；不采用动态热加载、不采用洋葱 middleware、不允许插件互相读写状态。**

六条已收敛的决策：

1. **内核只做不变量。** 消息真源与写入协议、轮次与回合日志、活跃回合状态机、单次原子提交、撤销截断、异步身份（turnId + epoch）、插件顺序/错误隔离/生命周期，全部在内核。
2. **插件只做变化点。** 插件是“收到已提交事件后，用自己的旧切片算出一个新切片”的纯函数；不读消息数组、不读别的插件切片、不产生副作用。覆盖与引导卡都是插件。
3. **内核是 L0 纯 TS。** 放在 `src/lib/chat/flow/`，不 import React、不 import `@/components/**`；React 绑定与异步流编排放 L1；界面贡献的类型与渲染放 L3；页面只装配与定策略。
4. **一轮只在“提交”时通知插件。** 流式 delta 只改消息草稿，不触发任何插件；done 校验通过后，消息定稿、回合日志、所有插件切片在**一次 snapshot 发布**中一起生效。失败/中止是已提交的结局，不是回滚；撤销才是回滚。
5. **引导卡是插件的切片 + L3 尾部贡献。** 它不是 `UiMessage`，不进历史、不触发朗读/单句分析/动作条。生成中保留上一张已核验卡，done 后原位更新；live region 常驻；L3 用稳定内容包装加 ResizeObserver 跟随高度。
6. **不搞大爆炸。** Slice 0 只做契约、运行时与单测；Slice 1 才接引导卡试点；Slice 2 才收敛旧能力；Slice 3 才评估其他对话页。每一步都可独立回退。

---

## 2. 现状与目标差距

### 2.1 当前代码的真实状态

| 事实 | 证据 | 影响 |
|---|---|---|
| 页面自己编排一轮：`runTurn` 里创建 transport、append 占位、跑流、判 done、组装 coverageDraft | `AIDialogueStage.tsx` 的 `runTurn` | 回合状态机与业务判定混在 L4，其他对话页只能复制或绕开 |
| 消息与会话账本是两个 store；撤销靠 `swapMessagesWithRollback` 二次恢复 | `message-session.ts`、`useCoverageLedger.ts`、`applyUndo` | 提交/撤销不是单次原子快照；账本错位只能靠 `alignmentError` 事后发现 |
| 覆盖账本由 React Hook 持有，派生量 `once/afterHint/turnCount/isComplete` 向外暴露 | `useCoverageLedger.ts` | 页面与插件式消费都只能拿整块状态，无法作为“已提交回合事件”的纯投影 |
| 流式 hook 只返回最终 `TurnResult`，不携带服务端终态原因 | `useChatStreamTurn.ts`、`transports.ts` | 客户端需要另算终态，违反“服务端说什么是终点”的单一真源 |
| `footerSlot` 是条件挂载，自动滚动只看消息依赖与首个子元素 | `ChatSurface.tsx`、`useAutoScroll.ts` | 尾部内容增高不跟随；生成中切换 footer 会重挂常驻卡 |
| 没有对话流插件注册表、插件状态切片、界面贡献协议 | `src/lib/chat/`、`src/components/chat/stage/` | 引导卡若硬塞进消息级插件会造假消息、假缓存、第二份账本 |

### 2.2 目标状态

- `AIDialogueStage` 不再手写 `runTurn` / `applyUndo`，改为调用 L1 的 `useGoalDialogueTurn.submit()` 与 `flow.undoFromTurn()`，并保留页面策略（开场白、报告锁、语音、分析时机、总结与跳转）。
- 一次成功的用户轮次形成一条 `CommittedTurn`，消息定稿、覆盖切片、引导切片在同一次发布中更新。
- 引导卡由 `goal-guidance` 插件产出 `GoalGuidance` 切片，由页面注册为一条 L3 贡献，渲染在消息流尾部；live region 在页面常驻。
- 服务端 done 增加 `goalAchieved`、`exhausted`、`finishReason`，`nextFocus` 支持显式 `null`；账本记录保存 `terminal` 与 `nextFocus`。
- `useCoverageLedger` 从 AI 对话页退出；其纯函数仍由覆盖插件复用。`useChatStreamTurn`、`useVoiceTurn`、`useMessageActions`、`useTurnAnalysis` 继续作为 I/O/消息级能力，不硬塞进对话流插件。

### 2.3 本文不承诺的事情

本文不承诺“所有对话页一次性统一”。`open-practice/chat` 继续使用 `createConversationStore` + 现有 `useChatStreamTurn`，直到 Slice 3 出现明确收益；不为了架构整齐去重写通话、评测、语音与消息动作链路。

---

## 3. 第一性原理与不变量

### 3.1 什么必须由内核拥有

1. **消息真源**：一份 `UiMessage[]`，append user/assistant、patch 草稿、按用户轮次截断都在内核完成。页面不再 `useState<UiMessage>`、不再自己 `setMessages`。
2. **轮次与回合日志**：用户每发一次言就是一轮（含失败/中止）；回合日志按 `seq` 单调递增，记录 `userMessageId` / `assistantMessageId` / `outcome`。它是插件事件的坐标系。
3. **一轮状态机**：`idle → requesting → streaming → idle`；中止走 `aborting → idle`。同一时刻最多一个活跃回合；非法转移返回 `null` 且不发布。
4. **事务提交**：一次 `commitTurn` 只发布一次快照；消息定稿、回合日志追加、所有插件切片更新要么一起进入新快照，要么全部不发布。
5. **撤销原子性**：`undoFromTurn(turnIndex)` 一次发布同时截断消息、回合日志与所有插件切片；不再有“先改消息、失败再恢复账本”的两阶段补丁。
6. **异步身份与时效**：所有流式回调、最终提交、撤销后的清理都带 `turnId + epoch`；不匹配的晚到结果直接丢弃，不 patch 任何状态。
7. **插件顺序、错误隔离、生命周期**：注册表在运行时可预测；单个插件抛错不阻断核心提交；插件没有 mount/unmount 副作用，随运行时创建/销毁。

### 3.2 什么不属于内核

- React、DOM、滚动、动画、布局：L3。
- `fetch` / SSE / AbortController / TTS / ASR / 播放：L1 适配器或现有能力。
- 请求体字段映射、服务端 done 字段归一化：L0 协议适配器（`transports.ts` + goal 归一化），不是内核状态机。
- rubric 构造、最大轮次、报告锁、轮次到顶后的输入收束、总结文案、跳转：页面策略或服务端事实。
- 单句分析、发音评估、翻译、意图、录音、重听：消息级能力，继续走 `useMessageActions` / `message-resource` / `useTurnAnalysis` / `useVoiceTurn`。

### 3.3 设计原则落点

| 原则 | 本方案怎么满足 |
|---|---|
| P-01 依赖向内 | `flow/` 只依赖 L0；L1 依赖 L0；L3 依赖 L2/L1/L0；`flow/` 不 import `@/components/**` |
| P-02 状态所有权 | 内核拥有真源与事务；插件拥有自己的切片；页面拥有策略 |
| P-03 显式契约 | 注册表是显式数组，界面贡献是显式 props；没有全局单例或隐式 Context |
| P-05 L0 可单测 | 内核与插件 reducer 不依赖 React/DOM/fetch，node 环境直接测 |
| P-06 订阅稳定 | 内核 `subscribe` + `getSnapshot` 稳定引用；React 只经 `useSyncExternalStore` 订阅一次 |
| P-08 L3 不管业务 | `ChatSurface` 只渲染消息、草稿、贡献与滚动，不判断“是否达成目标” |
| P-09 L4 只装配 | 页面选插件、接回调、定策略；不实现回合事务 |
| P-13 插槽优于开关 | 尾部用贡献列表/插槽，不给 `ChatSurface` 加 `showGoalGuidance` 布尔 |
| P-15 单一真源 | 消息与回合只在内核；引导只从已提交事件派生，不另建账本 |
| P-18 失败显式 | 非法的回合转移、协议失败、插件失败都有明确返回值/健康状态，不静默成功 |
| P-20 最小抽象 | v1 只做当前需要的命令与贡献协议；不做动态注册、异步插件、通用 effect 系统 |
| P-21 异步身份 | 流式草稿与最终提交都校验 `turnId + epoch`；撤销后旧回调不能写回 |

---

## 4. 分层与文件归属

### 4.1 分层图

```mermaid
flowchart TD
  L4[L4 页面/装配<br/>AIDialogueStage] --> L3[L3 界面贡献<br/>ChatSurface / flow-contributions]
  L4 --> L1[L1 React 绑定与流编排<br/>useDialogueFlow / useGoalDialogueTurn]
  L3 --> L2[L2 纯展示<br/>GoalGuidanceCard / LiveRegion]
  L2 --> L1
  L1 --> L0[L0 对话流内核<br/>flow/runtime + plugins]
  L0 --> L0B[L0 纯函数<br/>message-session / coverage-ledger / transports]
  L1 --> L0B
```

依赖只能向上图中的箭头方向走；`flow/` 与 `src/lib/chat/**` 都不能 import `@/components/**`，`src/components/**` 不能反向 import `@/app/**`。

### 4.2 目录与职责

```text
src/lib/chat/
├── flow/                              # L0：对话流内核，纯 TS，无 React
│   ├── types.ts                       # 状态、事件、插件、命令、健康状态的类型
│   ├── registry.ts                    # 显式插件数组 → 校验/排序/冻结的注册表
│   ├── runtime.ts                     # createDialogueFlowRuntime：状态机 + 原子提交 + 撤销
│   ├── goal-turn-data.ts              # goal done 的归一化事实（finishReason/nextFocus）
│   └── plugins/
│       ├── coverage.ts                # 内置覆盖插件，复用 coverage-ledger 纯函数
│       └── goal-guidance.ts           # 引导卡状态派生插件 + 公开 selector
├── useDialogueFlow.ts                 # L1：React 绑定（useSyncExternalStore + 稳定命令）
├── useGoalDialogueTurn.ts             # L1：把 useChatStreamTurn 适配成一轮异步驱动
├── useChatStreamTurn.ts               # 现有 L1：继续负责 SSE/打字机/中止，不改成插件
├── message-session.ts                 # L0：抽出纯写入原语，原 store 继续服务其他链路
├── coverage-ledger.ts                 # L0：纯账本函数，被 coverage 插件复用
├── transports.ts                      # L0：协议适配器，补 goal 终态字段归一化
└── types.ts                           # L0：UiMessage / TurnResult 唯一消息模型

src/components/chat/stage/
├── flow-contributions.ts              # L3：贡献类型、排序/过滤（无业务知识）
├── ChatSurface.tsx                    # L3：稳定内容包装 + 贡献渲染 + 滚动观察
└── MessageList.tsx                    # L3：把 flow props 透传给 ChatSurface

src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/
├── AIDialogueStage.tsx                # L4：只装配与策略
├── GoalGuidanceCard.tsx               # L2：纯展示，只服务 AI 页
├── GoalGuidanceLiveRegion.tsx         # L2：常驻读屏播报
└── GoalGuidanceContribution.tsx       # L4/L2：把引导切片接到卡片
```

### 4.3 两个注册表，不能混为一谈

| 注册表 | 层 | 内容 | 是否有 React | 是否全局 |
|---|---|---|---|---|
| 流程插件注册表 | L0 | `DialogueFlowPlugin`：状态切片 reducer | 否 | 否，运行时实例内 |
| 界面贡献注册表 | L3 | `DialogueFlowContribution`：`when/render` | 是（只允许 ReactNode） | 否，页面显式传入 |

流程插件注册表在运行时创建时接收一个**显式数组**，校验 id 唯一、order 有限后按 order 排序并冻结；不提供运行期 `register` / `unregister`，也不存在模块级可变注册表。界面贡献同理：页面传数组，`ChatSurface` 负责按 order 渲染；不把 React 组件塞进 L0 插件。

---

## 5. 一轮事务的生命周期

### 5.1 状态机

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> requesting: beginTurn
  requesting --> streaming: firstDelta
  requesting --> idle: commit(success/failed)
  requesting --> aborting: abortTurn
  streaming --> idle: commit(success/failed)
  streaming --> aborting: abortTurn
  aborting --> idle: commit(aborted)
  idle --> idle: undoFromTurn
  idle --> idle: appendAssistantMessage
```

约束：

- `beginTurn` 只在 `idle` 且无活跃回合时成功；同一时刻只有一条流。
- `patchAssistantDraft` 只接受匹配的 `turnId + epoch`，且阶段为 `requesting` / `streaming`；`aborting` 之后一律忽略。
- `commitTurn` 只接受匹配的活跃回合；`success` / `failed` 可从 `requesting` / `streaming` 提交，`aborted` 只能从活跃阶段提交。
- `undoFromTurn` 只在 `idle` 成功；生成中、录音中、报告已锁由页面先判定，内核再做“无活跃回合”的硬校验。
- `appendAssistantMessage`（开场白等）只写消息，不产生回合、不通知插件；因此它不能改变引导切片。

### 5.2 一次成功轮次的精确顺序

1. **页面触发提交**：`handleUserSubmit(text)` 调 L1 `turn.submit(text)`；页面先做空文本、完成态、单飞等策略校验。
2. **读取请求上下文**：L1 从内核**当前快照**同步读 `selectCoverage(snapshot)`，得到 `coveredQaIds`、`turnCount`（成功轮数）与 `wasHinted`（仅本地覆盖插件用）。这里读的是同一份内核真源，不存在“账本 reader / 消息闭包”两份。
3. **开始回合**：内核 `beginTurn({ userText })` 生成 `userMessageId`、`assistantMessageId`、`turnId`，追加用户消息与空 assistant 占位，设置 `activeTurn`，`epoch += 1`；返回 `{ turnId, epoch, userMessageId }`。页面拿到 `userMessageId` 后同步 `voice.captured.bindPending(userMessageId)`。
4. **发请求**：L1 用 `goalDialogueTransport` 组装请求；`history` 必须在 `beginTurn` 前取快照（避免把当前句重复发进历史）。
5. **流式文本**：`useChatStreamTurn` 的 `onText` / `onSegments` 只调内核 `patchAssistantDraft(handle, { text })` / `patchAssistantDraft(handle, { audioUrls })`；内核校验 handle 后改消息草稿，**不发插件事件**。首个 delta 把阶段置为 `streaming`。
6. **done 校验**：`useChatStreamTurn.run()` 返回 `done` 与 `TurnResult`；L0 `normalizeGoalDone` 校验必需字段并归一化 `finishReason` / `nextFocus` / `coveredQaIds` / `newCoverage` / `evaluation`。没有 done 或必需字段非法 → 本轮失败（`failure: 'no_result'`，覆盖账本按失败记录），不是成功。
7. **提交**：L1 调内核 `commitTurn({ handle, outcome:'success', assistantText, data: goalTurnData })`。内核在局部变量里计算：定稿 assistant 消息、追加 `CommittedTurn`、依次调用所有插件 reducer、得到新 `slices` 与 `health`；然后**一次发布**新快照并清空 `activeTurn`。
8. **提交后副作用**：L1 返回 outcome；页面按现有策略触发单句分析、发音 patch、重听/播放、总结等。这些是消息级/页面策略，不在事务内。

### 5.3 失败、中止与撤销

| 情形 | 内核行为 | 插件行为 | 页面行为 |
|---|---|---|---|
| 流失败/无 done | 消息定稿为兜底台词；提交 `outcome:'failed'`；结束活跃回合 | 收到 `turn/committed`，`data=null`；覆盖/引导只记一条 tombstone，不推进 | 报错/兜底分析同现状 |
| 用户主动中止 | 消息保持空草稿（或按页面要求清空）；提交 `outcome:'aborted'` | 只记 tombstone，不推进；引导保持上一张 | 不弹错、不分析 |
| 撤销到第 k 轮 | 同一快照截断消息、回合日志、所有插件切片；`epoch += 1` | 收到 `turns/truncated`，按 `keepThroughSeq` 截断自己的记录并重放派生 | 清理分析/翻译/动作/音频/语音缓冲；回填输入；显示 undo toast |
| 晚到回调 | `turnId` / `epoch` 不匹配，返回 `false` / `null`，不发布 | 不产生事件 | 丢弃，不 patch |

**失败/中止不是回滚。** 它们是一轮的真实结局，必须进入回合日志，才能让撤销坐标、覆盖失败与后续轮次对齐。**只有撤销是回滚**，并且回滚必须由内核一次发布完成。

**提交失败的处理**：内核先在局部变量中计算全部 next state，再发布。若消息定稿或插件归并之前的代码抛错，旧快照保持不变并返回 `null`，L1 把它当作“本轮未提交”处理；不会出现半截消息或半截账本。单个插件 reducer 抛错不使整次提交失败：该插件保留旧切片并标记 `health=failed`，核心消息与回合照常提交；界面不消费失败插件的贡献。

**撤销时插件抛错**：覆盖/引导这类“旧切片可能比真源多”的插件不能保留旧值。内核把该插件重置为 `initialState` 并标记 `health=failed`，随后仍发布核心截断结果；页面隐藏对应贡献。这样宁可少显示一张卡，也不显示与剩余回合不一致的进度。

### 5.4 与现有 `runTurn` / `applyUndo` 的替代关系

| 现有实现 | 目标实现 | 是否保留 |
|---|---|---|
| `runTurn` 手工 append + `streamTurn.run` + `ledger.commitTurn` | `useGoalDialogueTurn.submit`：`beginTurn → stream → normalize → commitTurn` | 删除 AI 页上的 `runTurn` |
| `applyUndo` + `swapMessagesWithRollback` | `flow.undoFromTurn(turnIndex)` 单快照截断；失败清理仍由页面 callback 做 | AI 页不再用 `swapMessagesWithRollback`；其他链路暂留 |
| `useCoverageLedger` + `reader` | 覆盖插件切片 + `selectCoverage(snapshot)` | AI 页退出；文件在 Slice 2 清理 |
| `message-session` store | 抽取纯写入原语，内核组合为单一快照；原 store 继续服务 `conversation-store` | 保留并复用，不复制协议 |
| `DialogueSummary` footer | Slice 1 仍走 `footerSlot`；与引导卡通过互斥条件共存 | 暂留，Slice 2 再评估是否变成贡献 |
| 开场白 append + speak | `flow.appendAssistantMessage` + 页面 speak | 机制部分换，策略保留 |

---

## 6. 内核状态与命令契约

### 6.1 状态形状（L0）

```ts
// src/lib/chat/flow/types.ts（类型草案，不是最终逐字实现）
import type { UiMessage } from '../types'

export type FlowTurnOutcome = 'success' | 'failed' | 'aborted'
export type FlowPhase = 'idle' | 'requesting' | 'streaming' | 'aborting'

export interface CommittedTurn {
  readonly turnId: string
  readonly seq: number                 // 1 起，含 failed/aborted；插件回滚坐标
  readonly userMessageId: string
  readonly assistantMessageId?: string
  readonly outcome: FlowTurnOutcome
  readonly failure?: 'transport' | 'no_result' | 'aborted' // 失败/中止原因
  readonly committedAt: number         // 仅诊断，不参与派生
}

export interface ActiveTurn {
  readonly turnId: string
  readonly epoch: number
  readonly userMessageId: string
  readonly assistantMessageId: string
  readonly phase: Extract<FlowPhase, 'requesting' | 'streaming' | 'aborting'>
}

export type PluginHealth =
  | { readonly status: 'ok' }
  | { readonly status: 'failed'; readonly message: string }

export interface DialogueFlowSnapshot<TSlices> {
  readonly phase: FlowPhase
  readonly epoch: number
  readonly messages: readonly UiMessage[]
  readonly turns: readonly CommittedTurn[]
  readonly activeTurn: ActiveTurn | null
  readonly slices: Readonly<TSlices>
  readonly health: Readonly<Record<string, PluginHealth>>
}

export interface DialogueFlowState<TSlices> extends DialogueFlowSnapshot<TSlices> {}
```

`epoch` 是“流代际”，每次 `beginTurn` 与 `undoFromTurn` 自增；它不是 React 渲染计数，也不由 delta 自增。`seq` 是“已提交回合坐标”，失败/中止也占一个 seq；插件只能用 `seq` 做截断，不能用消息数组下标猜。

### 6.2 命令

```ts
export interface ActiveTurnHandle {
  readonly turnId: string
  readonly epoch: number
}

export interface BeginTurnInput {
  readonly userText: string
}

export interface CommitTurnInput<TData> {
  readonly handle: ActiveTurnHandle
  readonly outcome: FlowTurnOutcome
  /** success 才允许非空；failed/aborted 传 null */
  readonly data: TData | null
  readonly failure?: 'transport' | 'no_result' | 'aborted'
  readonly assistantText: string
  readonly assistantPatch?: {
    readonly tone?: UiMessage['tone']
    readonly audioUrls?: readonly string[]
  }
}

export interface UndoFlowResult {
  readonly turnIndex: number
  readonly removedTurnCount: number
  readonly removedMessageIds: readonly string[]
  readonly removedTurnIds: readonly string[]
}

export interface DialogueFlowRuntime<TSlices, TData> {
  getSnapshot(): DialogueFlowSnapshot<TSlices>
  subscribe(listener: () => void): () => void
  appendAssistantMessage(input: {
    text: string
    tone?: UiMessage['tone']
    timestamp?: number
  }): UiMessage
  beginTurn(input: BeginTurnInput):
    | (ActiveTurnHandle & { userMessageId: string; assistantMessageId: string })
    | null
  patchAssistantDraft(
    handle: ActiveTurnHandle,
    patch: Partial<Pick<UiMessage, 'text' | 'tone' | 'audioUrls' | 'streaming'>>,
  ): boolean
  /** 只改消息级注解白名单（分析/发音/录音地址）：不触发插件，越界键整包拒绝，无变化不发布 */
  patchMessage(id: string, patch: MessageAnnotationPatch): boolean
  abortTurn(handle?: ActiveTurnHandle): boolean
  commitTurn(input: CommitTurnInput<TData>): CommittedTurn | null
  undoFromTurn(turnIndex: number): UndoFlowResult | null
  dispose(): void
}
```

所有命令同步执行、同步发布。`commitTurn` 的 `data` 是“服务端已归一化事实”，不是原始 `Response`；协议适配器要在调用内核前完成字段校验。`assistantText` 只用于定稿消息；插件不重复存 AI 文本。

> **实施偏差（v1.1）**：`beginTurn` 在非 `idle` 或已有活跃回合时返回 `null`（不抛错、不写消息）；`abortTurn` 省略 handle 时作用于当前活跃回合。`patchMessage` 是 Slice 1 落地时补上的必要原语：页面现有单句分析/发音/录音回写仍要按消息 id 写注解，若让页面直接改消息数组会重新制造第二真源，因此下沉到内核并明确它不产生插件事件。`dispose` 只释放订阅、不永久禁用内核，保证 React StrictMode 的 cleanup→setup 后仍可继续工作。

> **评审加固（v1.2）**：① `patchMessage` 的类型与运行时共同只接受 `MessageAnnotationPatch` 白名单（`utteranceAnalysis` / `isAnalyzing` / `recordingUrl` / `pronunciationAssessment`）；正文、角色、`tone`、`audioUrls`、`streaming` 等事务字段整包拒绝且不发布，必须走 `beginTurn` / `patchAssistantDraft` / `commitTurn`。② 订阅通知逐个 `try/catch`，单个 listener 抛错只记日志，不阻断后续订阅者也不回滚已提交快照。③ `useGoalDialogueTurn` 先 `beginTurn` 成功后才写本轮 transport / 原始 done / handle refs，`onBegin` 纳入 `try`：被拒绝的提交不干扰在途回合，`onBegin` 抛错按 `failed` 收尾，不遗留永久 `requesting`。④ `createGoalGuidancePlugin({ total })` 的 `total` 可为 getter，每次派生读取最新值；`AIDialogueStage` 用 `useMemo(..., [])` 创建一次插件并以 `() => rubricLengthRef.current` 传入，rubric 变化不重建内核。

### 6.3 原子提交伪代码

```ts
function commitTurn(input: CommitTurnInput<TData>): CommittedTurn | null {
  const state = current
  if (!state.activeTurn || !sameHandle(state.activeTurn, input.handle)) return null
  if (!isLegalCommit(state.activeTurn.phase, input.outcome)) return null

  const messages = finalizeAssistantMessage(state.messages, state.activeTurn, input)
  const turn: CommittedTurn = {
    turnId: state.activeTurn.turnId,
    seq: state.turns.length + 1,
    userMessageId: state.activeTurn.userMessageId,
    assistantMessageId: state.activeTurn.assistantMessageId,
    outcome: input.outcome,
    failure: input.outcome === 'success' ? undefined : input.failure,
    committedAt: now(),
  }
  const event: DialogueFlowEvent<TData> = {
    type: 'turn/committed',
    turn,
    data: input.outcome === 'success' ? input.data : null,
  }
  const reduced = reducePlugins(state, event) // 逐个 try/catch，绝不改 state
  publish({
    ...state,
    phase: 'idle',
    activeTurn: null,
    messages,
    turns: [...state.turns, turn],
    slices: reduced.slices,
    health: reduced.health,
  })
  return turn
}
```

`reducePlugins` 先读旧切片、旧健康状态，再构造新的 `slices` 对象；插件的 reducer 拿不到 `messages`、拿不到其他插件的新切片，也拿不到“写状态”的函数。它只能返回自己的下一个值。

### 6.4 撤销伪代码

```ts
function undoFromTurn(turnIndex: number): UndoFlowResult | null {
  const state = current
  if (state.activeTurn) return null
  if (!Number.isInteger(turnIndex) || turnIndex < 1 || turnIndex > state.turns.length) return null

  const split = splitAtTurn(state.messages, turnIndex)
  const target = state.turns[turnIndex - 1]
  if (!split || target.userMessageId !== split.turn.user.id) return null // 对不上 = 拒绝，不猜

  const keepThroughSeq = turnIndex - 1
  const removedTurns = state.turns.slice(keepThroughSeq)
  const event: DialogueFlowEvent<TData> = {
    type: 'turns/truncated',
    keepThroughSeq,
    removedTurnIds: removedTurns.map((turn) => turn.turnId),
  }
  const reduced = reducePlugins(state, event, { resetOnError: true })
  publish({
    ...state,
    epoch: state.epoch + 1,
    phase: 'idle',
    activeTurn: null,
    messages: split.remaining,
    turns: state.turns.slice(0, keepThroughSeq),
    slices: reduced.slices,
    health: reduced.health,
  })
  return {
    turnIndex,
    removedTurnCount: removedTurns.length,
    removedMessageIds: split.removed.map((message) => message.id),
    removedTurnIds: removedTurns.map((turn) => turn.turnId),
  }
}
```

撤销不再需要“先改消息、失败再恢复账本”的 `swapMessagesWithRollback`：消息、回合、插件切片都在同一次 `publish` 里。页面在 `undoFromTurn` 返回后清理自己的消息级缓存；清理失败只记录日志，不回滚核心截断，因为核心状态已经一致。

### 6.5 对齐检查

内核在初始化与每次提交/撤销后都应满足：

- `turns.length` 等于用户消息数（开场白不计）；
- 每个 `turns[i].userMessageId` 等于第 i 条用户消息 id；
- `turns[i].seq === i + 1`。

提供只读选择器 `diagnoseFlowAlignment(snapshot)` 供页面在 undo 按钮上做 fail-closed。正常情况下它永远返回 `null`；返回非空说明有代码绕过了内核写入协议，应当按缺陷处理，不允许页面自行修补。

---

## 7. 插件协议

### 7.1 事件与切片（强类型草案）

```ts
// src/lib/chat/flow/types.ts
export type DialogueFlowEvent<TData> =
  | {
      readonly type: 'turn/committed'
      readonly turn: CommittedTurn
      readonly userMessageText: string
      /** success 为归一化服务端事实；failed/aborted 为 null */
      readonly data: TData | null
    }
  | {
      readonly type: 'turns/truncated'
      readonly keepThroughSeq: number
      readonly removedTurnIds: readonly string[]
    }

export interface FlowPluginContext {
  readonly turnId: string | null
  readonly turnSeq: number | null
  readonly flowEpoch: number
}

export interface DialogueFlowPlugin<TSlice, TData> {
  readonly id: string
  readonly order: number
  readonly createInitialState: () => TSlice
  readonly reduce: (
    state: TSlice,
    event: DialogueFlowEvent<TData>,
    context: FlowPluginContext,
  ) => TSlice
}
```

`TSlice` 由插件自己定义；运行时把所有切片收在 `slices[id]`。`TData` 是本条对话协议的服务端事实类型，当前是 `GoalTurnData`。插件**不**拿到整个 `DialogueFlowSnapshot`，因此无法读消息或其他插件切片；需要“别的插件结论”时，只能由内核事件携带该事实，或由页面在装配层显式传只读投影，不允许直接互相读取。

### 7.2 注册表与顺序

```ts
// src/lib/chat/flow/registry.ts
export interface DialogueFlowRegistry<TSlices, TData> {
  readonly plugins: readonly DialogueFlowPlugin<any, TData>[]
  readonly byId: Readonly<Record<string, number>>
}

export function createDialogueFlowRegistry<TSlices, TData>(
  plugins: readonly DialogueFlowPlugin<any, TData>[],
): DialogueFlowRegistry<TSlices, TData> {
  const seen = new Set<string>()
  for (const plugin of plugins) {
    if (!plugin.id || seen.has(plugin.id)) {
      throw new Error(`duplicate or empty dialogue flow plugin id: ${plugin.id}`)
    }
    if (!Number.isFinite(plugin.order)) {
      throw new Error(`invalid plugin order: ${plugin.id}`)
    }
    seen.add(plugin.id)
  }
  const sorted = plugins
    .map((plugin, index) => ({ plugin, index }))
    .sort((a, b) => a.plugin.order - b.plugin.order || a.index - b.index)
    .map((entry) => entry.plugin)
  return { plugins: Object.freeze(sorted), byId: ... }
}
```

规则：

- **顺序显式**：按 `order` 升序；相同 `order` 按传入数组顺序，保证可复现。
- **不动态注册**：运行时创建后注册表冻结；热加载、运行时插拔不在 v1。
- **顺序不等于依赖**：当前覆盖 (order 10) 与引导 (order 20) 没有读取关系；引导只消费事件。若未来出现真实依赖，用事件携带事实或在 L4 显式编排，不用“先跑谁所以能读谁”的隐式约定。
- **初始状态 fail fast**：运行时创建时逐个调用 `createInitialState()`；抛错直接让组合失败，而不是带病运行。

### 7.3 错误隔离与健康状态

- 每个插件 reducer 独立 `try/catch`；错误只影响该插件。
- `turn/committed` 失败：保留旧切片，`health[id] = failed`；核心消息/回合照常提交。
- `turns/truncated` 失败：重置为该插件初始切片，`health[id] = failed`；防止旧进度比真源多。
- 插件失败是该运行时实例内的**隔离态**：`health[id]` 保持 `failed`，后续事件不再交给它，避免“漏了一条记录后继续算”的隐性错位；页面隐藏其 UI，重建运行时才重新开始。
- 错误日志带 `plugin id`、`event.type`、`turnId/seq`，不带用户原话或服务端原文；开发环境可打印堆栈，生产只记结构化摘要。
- 贡献的 `when` 必须检查 `health[pluginId].status === 'ok'`；插件失败时隐藏其 UI，不显示过期卡片。

### 7.4 为什么不是 middleware

| 维度 | 事件 reducer | 洋葱 middleware |
|---|---|---|
| 数据流 | 每个插件只看到自己的旧切片 + 一个已提交事件 | 每层可读写共享上下文/可改后续输入 |
| 顺序 | 显式 order，互不阻断 | 层层包裹，实际行为取决于嵌套顺序 |
| 回滚 | 一个截断事件，插件各自重建切片 | 每层都要写补偿逻辑，容易漏 |
| 错误 | 单插件隔离，核心提交不受影响 | 一层抛错可能中断整条链，或吞掉错误 |
| 测试 | 纯函数输入/输出，直接单测 | 需要构造整条链与上下文 |

middleware 适合“请求/响应拦截”，不适合“有真源、有事务、有回滚”的对话流。v1 不引入“phase hook”也是同理：`beforeRequest/afterDone/onAbort` 会把一次事务拆到多个回调，补偿与清理散落，无法保证单次发布。

### 7.5 插件能否有异步 effect

**v1 明确不支持。** 插件 reducer 必须是同步纯函数：不 `fetch`、不 `setTimeout`、不读写 DOM、不读 Date/随机数、不持有可变外部状态。所有异步能力（SSE、TTS、发音评估、单句分析）留在 L1/L0 适配器，完成后再通过内核命令提交事实。

未来若真出现“插件必须发异步请求”的需求（例如评分插件要单独请求评分服务），再引入独立的 effect 能力：带 `AbortSignal`、`turnId + epoch`，结果作为新事件提交，不允许 reducer 内部直接写状态。这个能力不在本期预留空接口，避免为假想需求增加抽象。

### 7.6 生命周期

- 创建：`createDialogueFlowRuntime` 时初始化插件切片；无副作用。
- 运行：只有内核命令会触发 reducer；页面/React 不直接调用插件。
- 销毁：L1 `useDialogueFlow` 卸载时 `dispose()`，清空订阅；`plugins` 身份变化时按新插件集重建 runtime（旧 runtime 在 effect cleanup 中释放），对话状态从空开始——调用方必须 memo 插件数组，动态数值用 getter 而不是重建插件对象；插件没有单独的 unmount hook。
- 重置：本期内不提供“同一运行时重置并保留插件” API；新会话创建新运行时（或页面 remount）。这比半重置更不容易留下旧切片。

---

## 8. 界面贡献协议

### 8.1 类型

```ts
// src/components/chat/stage/flow-contributions.ts（L3）
import type { ReactNode } from 'react'

export interface DialogueFlowContribution<TSnapshot> {
  readonly id: string
  readonly order: number
  /** 只读公开 flow snapshot；不得读插件内部可变对象 */
  readonly when?: (snapshot: TSnapshot) => boolean
  /** 语义身份，仅用于 data 属性/入场动画；禁止时间戳/随机数 */
  readonly contentKey?: (snapshot: TSnapshot) => string
  /**
   * 返回 ReactNode。render 本身不调用 Hook；
   * 需要 Hook 时返回一个独立组件（如 <GoalGuidanceCard ... />）。
   */
  readonly render: (snapshot: TSnapshot) => ReactNode
}

export function resolveFlowContributions<TSnapshot>(
  contributions: readonly DialogueFlowContribution<TSnapshot>[] | undefined,
  snapshot: TSnapshot,
): readonly DialogueFlowContribution<TSnapshot>[] {
  if (!contributions || contributions.length === 0) return EMPTY
  return contributions
    .map((item, index) => ({ item, index }))
    .filter((entry) => entry.item.when?.(snapshot) ?? true)
    .sort((a, b) => a.item.order - b.item.order || a.index - b.index)
    .map((entry) => entry.item)
}
```

`EMPTY` 是模块级冻结空数组，避免每次 render 新引用。`id` 稳定、`order` 显式；`contentKey` 只表达“这团内容是什么”（引导卡用 `nextFocus.id`），不参与 React key，也不作为滚动依赖。

### 8.2 在 `ChatSurface` 中的稳定包装

当前 `ChatSurface` 根节点直接是滚动容器，`useAutoScroll` 在容器模式下观察 `el.firstElementChild`，而 `footerSlot` 是条件挂载；所以尾部增高时不跟随（B4）。目标结构：

```tsx
<div ref={scrollRef} className="flex-1 overflow-y-auto py-6 min-h-0">
  <div ref={contentRef} className="min-h-full space-y-5" data-flow-content>
    {messages.length === 0 ? (
      <EmptyHint />
    ) : (
      <>
        {messages.map(...)}
        {isCapturing && interimTranscript && <InterimBubble ... />}
        {visibleContributions.map((item) => (
          <div key={item.id} data-flow-contribution={item.id}
               data-flow-content-key={item.contentKey?.(flowSnapshot) ?? item.id}>
            {item.render(flowSnapshot)}
          </div>
        ))}
        {footerSlot}
      </>
    )}
    {isStreaming && hasEmptyAssistant && <TypingBubble />}
  </div>
</div>
```

`contentRef` 是**唯一且始终存在**的内容包装：空态、消息、草稿、贡献、footer、打字指示都在它里面。`useAutoScroll` 增加 `observeRef`（或 `contentRef`）选项，容器模式观察这个包装；不再依赖 `firstElementChild` 是否恰好是消息列表。`ResizeObserver` 在贡献出现/更新/撤销收缩时触发，是否滚到底仍由 `shouldFollowBottom` 决定（用户上翻时不动）。

### 8.3 如何避免重挂与滚动抖动

1. **贡献对象稳定**：引导贡献用模块级常量或 `useMemo`，`when/render/contentKey` 不内联新函数；`render` 返回的组件类型稳定。
2. **React key 用 `contribution.id`**，不用 `contentKey`、不用数组下标；内容变化只更新 props，不换 key。
3. **卡片内部动画 key 用 `nextFocus.id`**：下一目标变化时才播放入场；覆盖数变化不重播。
4. **滚动不依赖贡献数组引用**：`useAutoScroll` 的 deps 仍是消息/流式/草稿；贡献高度由 ResizeObserver 捕获，避免每次 render 新数组导致滚一下。
5. **生成中不卸载**：贡献的 `when` 只看已提交切片，不看 `phase/isStreaming`；生成中保留上一张。done 提交后 `nextFocus` 改变，同一贡献 id 原位更新。
6. **live region 常驻**：不放在贡献/条件 `footerSlot` 内，避免“卡片出现时 live region 才挂载，读屏不播报”。

### 8.4 是否使用 React Context / 第二个 store

**不使用。** 页面通过 `useDialogueFlow` 只订阅一次内核快照；`ChatSurface` / `MessageList` / 贡献拿显式 props（`flowSnapshot`、`flowContributions`）。理由：

- 依赖可见：谁知道什么，从 props 一眼看出；不会出现“深层组件偷偷订阅了某个 store”。
- 不产生第二份缓存：L3 不复制切片、不 `useState` 派生值。
- 不引入全局 Provider：本仓库 P-03/P-12 对隐式上下文保持警惕；显式 props 足够，未来真需要再引入强类型 Provider 并过评审。

贡献 `render(snapshot)` 里只读自己需要的字段（通过插件导出的 selector），不把整个 `slices` 往下传，避免 L2 依赖其他插件形状。

---

## 9. 引导卡端到端设计

### 9.1 插件定义

| 项 | 值 |
|---|---|
| 插件 id | `goal-guidance` |
| 层 | L0 `src/lib/chat/flow/plugins/goal-guidance.ts` |
| order | 20 |
| 输入 | `turn/committed`（success 的 `GoalTurnData`；failed/aborted 的 tombstone）、`turns/truncated` |
| 输出切片 | `GoalGuidanceState` |
| 读取其他插件 | 不读取 |
| 异步 effect | 无 |
| 配置 | `total` 为 `rubric.length`（支持 `() => number` getter，每次派生读取最新值；插件对象保持稳定） |

### 9.2 状态与派生

```ts
export type GoalFocus = { readonly id: string; readonly hint: string }
export type CoverageTerminalReason = 'achieved' | 'exhausted'

export interface GoalTurnData {
  readonly coveredQaIds: readonly string[]       // 服务端累计覆盖，已去重/校验
  readonly newCoverage: readonly { qaId: string; evidence: string; turn: number }[]
  readonly complete: boolean
  readonly finishReason?: CoverageTerminalReason
  readonly nextFocus?: GoalFocus | null
  readonly evaluation?: EvaluationResult
}

export type GoalGuidanceRecord =
  | {
      readonly seq: number
      readonly outcome: 'success'
      readonly coveredIds: readonly string[]       // 服务端累计数组
      readonly complete: boolean
      readonly terminal?: CoverageTerminalReason
      readonly nextFocus?: GoalFocus | null
    }
  | { readonly seq: number; readonly outcome: 'failed' | 'aborted' }

export type GoalGuidance =
  | { kind: 'idle'; coveredCount: number; total: number }
  | { kind: 'next'; nextFocus: GoalFocus; coveredCount: number; total: number; sourceTurnSeq: number }
  | { kind: 'complete'; finishReason: CoverageTerminalReason | 'unknown'; coveredCount: number; total: number; sourceTurnSeq: number }
  | { kind: 'unavailable'; reason: 'missing_next_focus'; coveredCount: number; total: number; sourceTurnSeq: number | null }

export interface GoalGuidanceState {
  readonly records: readonly GoalGuidanceRecord[]
  readonly current: GoalGuidance
}

export type GoalFlowSlices = {
  coverage: CoverageLedger
  'goal-guidance': GoalGuidanceState
}
export type GoalFlowSnapshot = DialogueFlowSnapshot<GoalFlowSlices>
```

派生规则（`deriveGoalGuidance(records, total)`，纯函数，直接单测）：

1. `total <= 0` → `idle`（空 rubric 不显示引导）。
2. 取 `records` 中最后一条 `outcome === 'success'` 的记录（**只认最新 success**；其后的 failed/aborted 不改变它）。
3. 没有 success → `idle`（还没有可引导的目标）；若历史有 success 但记录被撤销掉，同样回到 `idle`。
4. `coveredCount = 所有保留 success 记录的 coveredIds 的并集大小`；这样撤销后自然回退，不依赖减法。
5. 最新 success `complete === true` → `complete`，`finishReason = terminal ?? 'unknown'`；**不显示引导卡**，由总结卡接管。
6. 最新 success `nextFocus` 是合法 `{id,hint}` → `next`。
7. `nextFocus === null` 或 `undefined` → `unavailable`，不向前找旧 success，也不猜测目标。
8. 生成中 `phase !== 'idle'` 不参与派生；切片仍是上一次提交的结果，因此卡片保留。

`nextFocus` 归一化：

```ts
function normalizeNextFocus(raw: unknown): GoalFocus | null | undefined {
  if (raw === null) return null
  if (!raw || typeof raw !== 'object') return undefined
  const { id, hint } = raw as { id?: unknown; hint?: unknown }
  if (typeof id !== 'string' || id.trim() === '') return undefined
  if (typeof hint !== 'string' || hint.trim() === '') return undefined
  return { id, hint }
}
```

`null` 表示服务端明确“没有下一个目标”；`undefined` 表示旧服务端/字段缺失/畸形。两者都不回退旧记录；前者可给出“已完成/无下一目标”的不可用态，后者同样不显示卡片。引导卡只在 `next` 时出现。

### 9.3 服务端 done 与账本 terminal

服务端 `src/app/api/sub-scenes/[subSceneId]/ai-dialogue/route.ts` 在现有 `isComplete` 基础上新增：

```ts
const finishReason = goalAchieved ? 'achieved' : exhausted ? 'exhausted' : undefined
// done 事件中增加：
goalAchieved,
exhausted,
finishReason,
nextFocus: next ? { id: next.id, hint: next.goal } : null,
```

`transports.ts` 的 `GoalDialogueDone` 同步补 `goalAchieved?: boolean`、`exhausted?: boolean`、`finishReason?: 'achieved' | 'exhausted'`、`nextFocus?: GoalFocus | null`。`parseGoalDone` 做校验：

- `aiMessage` 必须是字符串；`isComplete` 必须是 boolean；`coveredQaIds` 必须是字符串数组，否则本轮按协议失败处理。
- `goalAchieved/exhausted` 非 boolean 当作缺失；`finishReason` 只接受两个枚举值，否则忽略。
- 终态归一化（v1.1 按“achieved 优先”拍板修正）：仅 `complete === true` 时计算；`goalAchieved === true` → `achieved`（即使原 `finishReason` 为 `exhausted` 或 `exhausted === true` 也不覆盖）；否则接受服务端合法 `finishReason`（`achieved`/`exhausted`）；否则 `exhausted === true` → `exhausted`；都没有 → `undefined`（不猜）。非完成态即使带 `finishReason` 也一律丢弃。
- `nextFocus` 走 `normalizeNextFocus`；`newCoverage` 只保留 `{qaId:string, evidence:string, turn:number}` 完整的项；`evaluation` 只接受对象。
- 客户端**不**用 `rubric.every` / `successTurnCount >= maxTurns` 重算终态。

账本（覆盖插件记录）在 success 记录上新增可选 `nextFocus?: GoalFocus | null` 与 `terminal?: CoverageTerminalReason`，旧记录/fixture 不带这两个字段仍然合法；`rebuildCoverageLedger` 的 `CoverageLedgerState` 可补 `terminal?: CoverageTerminalReason`，从最后一条 success 记录读取。账本 terminal 供总结/报告使用，**不是引导卡的第二真源**。

### 9.4 覆盖插件与引导插件的关系

- `coverage`（order 10）保存逐轮证据、`marks`、`wasHinted`、`completeAfter`、`terminal`；它复用 `coverage-ledger.ts` 的纯函数，不新增账本实现。`userTextByQa` 取事件里的 `userMessageText`，不把用户原话放进服务端 `GoalTurnData`。撤销时调用 `truncateCoverageTo(ledger, keepThroughSeq + 1)`（原函数语义是保留前 `turnIndex-1` 条），并保留 `failure` 供账本记录失败类型。
- `goal-guidance`（order 20）只从提交事件里取 `coveredQaIds`、`complete`、`finishReason`、`nextFocus`，自己维护 `records` 与 `current`；**不读取** `coverage` 切片。
- 两者都从同一批提交事件派生，因此不会出现“账本说完成、引导卡还说下一目标”的分叉；如果事件本身缺失，两者都按不可用处理，而不是互相猜测。
- 为什么不让引导读覆盖：插件之间直接读状态会让顺序变成隐式依赖，回滚时也难以判断谁先恢复。用事件事实 + 各自切片，边界更硬。

### 9.5 L3 贡献与页面职责

页面 `AIDialogueStage` 的装配：

```tsx
const rubricLengthRef = useRef(rubric.length)
rubricLengthRef.current = rubric.length
const plugins = useMemo(() => [
  coverageFlowPlugin,
  createGoalGuidancePlugin({ total: () => rubricLengthRef.current }),
], [])

const flow = useDialogueFlow<GoalFlowSlices, GoalTurnData>(plugins)
const turn = useGoalDialogueTurn({ flow, /* 注入 transport、narration、回调 */ })
const snapshot = flow.snapshot
const guidance = selectGoalGuidance(snapshot)

const contributions = useMemo<readonly DialogueFlowContribution<GoalFlowSnapshot>[]>(() => [
  goalGuidanceContribution, // 模块级常量，when/render/contentKey 稳定
], [])

return (
  <ConversationStage ...>
    <GoalGuidanceLiveRegion message={guidance.kind === 'next' ? buildAnnouncement(guidance) : ''} />
    <MessageList
      ...
      flowSnapshot={snapshot}
      flowContributions={contributions}
      footerSlot={isComplete ? <DialogueSummary ... /> : undefined}
    />
  </ConversationStage>
)
```

`goalGuidanceContribution`（页面侧文件，L4/L2 装配）：

```tsx
const goalGuidanceContribution: DialogueFlowContribution<GoalFlowSnapshot> = {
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
```

`GoalGuidanceCard` 是 L2 纯展示：只接收 `nextFocus/coveredCount/total`，不订阅、不发请求、不看 `phase`。视觉按当前原型：16px 圆角、`#DDE7FB` 描边、中性阴影、`#3563E9` 小字、无 chip/进度点；辅助文案“下一句试着用英语说出来，说法和顺序都不限”。卡片不是 `role=status`；读屏由常驻 live region 负责，避免重复播报。

`GoalGuidanceLiveRegion` 在页面常驻（不能随贡献条件挂载），使用 `aria-live="polite"`、`aria-atomic="true"`、`sr-only`；只有 `guidance.kind === 'next'` 时给出简短文本，其它状态空字符串。文案变化只发生在提交后，不会每个 delta 播报。

`coverage` 是 AI 页的必需插件：它的切片提供请求所需的 `turnCount/coveredQaIds/wasHinted` 与输入收束所需的 `isComplete`。若 `health.coverage` 失败，页面进入只读降级并提示刷新/重试，不继续提交，避免在账本失联时无界续轮。

**页面剩余职责**：选插件、注入 transport/narration、绑定语音 pending、提交后触发单句分析、撤销后清理消息级缓存/语音/音频、开场白、总结与 `onProceed`、报告锁、输入收束。页面不再手动 append/commit/回滚，也不自建覆盖账本。

### 9.6 文件级改动清单（Slice 1）

| 文件 | 动作 | 说明 |
|---|---|---|
| `src/app/api/sub-scenes/[subSceneId]/ai-dialogue/route.ts` | 改 | done 增 `goalAchieved/exhausted/finishReason`；`nextFocus` 无目标时为 `null` |
| `src/types.ts` | 改 | `AIDialogueResponse` 同步可选/必选字段（按服务端实际响应收紧） |
| `src/lib/chat/types.ts` | 改 | `TurnResult` 增 `finishReason`；`nextFocus` 允许 `null` |
| `src/lib/chat/transports.ts` | 改 | `GoalDialogueDone` 补字段；`parseGoalDone` 校验/归一化；旧字段兼容 |
| `src/lib/chat/flow/types.ts` | 新增 | 状态、事件、插件、命令、健康类型 |
| `src/lib/chat/flow/registry.ts` | 新增 | 显式注册表、唯一 id/order 校验、稳定排序 |
| `src/lib/chat/flow/runtime.ts` | 新增 | 状态机、原子提交、撤销、插件归并/隔离 |
| `src/lib/chat/flow/goal-turn-data.ts` | 新增 | `GoalTurnData`、`GoalFlowSlices`、`normalizeGoalDone`、`normalizeNextFocus` |
| `src/lib/chat/flow/plugins/coverage.ts` | 新增 | 复用 `coverage-ledger` 的覆盖插件 |
| `src/lib/chat/flow/plugins/goal-guidance.ts` | 新增 | 引导切片、`deriveGoalGuidance`、`selectGoalGuidance` |
| `src/lib/chat/message-session.ts` | 改 | 抽出纯 append/patch/truncate 原语供内核复用；原 store 行为与测试不变 |
| `src/lib/chat/coverage-ledger.ts` | 改 | success 记录/状态补可选 `nextFocus`、`terminal`；旧记录兼容 |
| `src/lib/chat/useDialogueFlow.ts` | 新增 | L1 React 绑定：`useSyncExternalStore` + 稳定命令 |
| `src/lib/chat/useGoalDialogueTurn.ts` | 新增 | L1 一轮异步驱动：transport + `useChatStreamTurn` + 内核提交 |
| `src/lib/chat/useCoverageLedger.ts` | 暂留/停用 | AI 页不再引用；Slice 2 确认无消费者后删除 |
| `src/components/chat/stage/flow-contributions.ts` | 新增 | 贡献类型、`resolveFlowContributions`、空数组常量 |
| `src/components/chat/stage/ChatSurface.tsx` | 改 | 稳定内容包装、贡献渲染、`observeRef` 滚动观察 |
| `src/components/chat/stage/MessageList.tsx` | 改 | 透传 `flowSnapshot/flowContributions`，不持状态 |
| `src/lib/chat/useAutoScroll.ts` | 改 | 支持显式 `observeRef`；保留原行为给其他调用方 |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/GoalGuidanceCard.tsx` | 新增 | L2 纯展示；只服务 AI 页，Slice 3 再评估上移 |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/GoalGuidanceLiveRegion.tsx` | 新增 | 常驻 `aria-live` 播报，不随贡献挂载 |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx` | 改 | 改用 `useDialogueFlow/useGoalDialogueTurn`、贡献、live region；保留策略 |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/GoalGuidanceContribution.tsx` | 新增 | 页面侧贡献常量与卡片接线 |
| `tests/unit/chat/dialogue-flow-runtime.test.ts` | 新增 | 状态机、原子提交、撤销、隔离、晚到 |
| `tests/unit/chat/goal-guidance.test.ts` | 新增 | 派生表驱动、nextFocus/terminal/撤销 |
| `tests/unit/chat/flow-contributions.test.ts` | 新增 | 排序、when、contentKey、稳定空数组 |
| `tests/unit/chat/auto-scroll.test.ts` | 改 | 覆盖 `observeRef` 与内容高度变化 |
| `tests/unit/chat/transports.test.ts` | 改 | done 归一化、旧字段兼容、非法形状 |
| `tests/e2e/tests/dialogue-goal-guidance.spec.ts` | 新增 | 引导卡出现/更新/保留/撤销/完成不出卡/无历史副作用 |

---

## 10. 现有能力归属表

| 能力 | 归属 | 本期迁移 | 理由 |
|---|---|---|---|
| 消息数组、append/patch/按轮截断 | 内核 L0（复用 `message-session` 纯原语） | Slice 1 | 唯一真源与写入协议，不能被页面或插件持有 |
| 回合状态机、单飞、turnId/epoch | 内核 L0 + L1 驱动 | Slice 1 | 事务与身份时效是内核不变量 |
| 流式请求、SSE、打字机、中止 | `useChatStreamTurn`（L1） | 保持，接入驱动 | I/O 适配器，不是插件 |
| 协议字段映射、done 校验 | `transports` + `goal-turn-data`（L0） | Slice 1 增量 | 纯适配器，可单测 |
| 覆盖账本/证据/marks/turnCount | `coverage` 插件（L0） | Slice 1 | 跨轮状态，需随事务/撤销重建 |
| 引导状态派生 | `goal-guidance` 插件（L0） | Slice 1 | 跨轮状态，但只依赖已提交事件 |
| 引导卡视觉 | L2 `GoalGuidanceCard` | Slice 1 | 纯展示 |
| 引导卡位置/滚动/live region | L3 贡献 + `ChatSurface`；页面挂 live region | Slice 1 | 布局与可访问性 |
| 轮次上限/服务端终态/输入收束 | 服务端事实 + 页面策略 | 保持 | 当前由 done 与服务端 `effectiveMaxTurns` 决定，不下沉成插件 |
| 目标提示（nextFocus 文案） | 引导插件输出 + 服务端字段 | Slice 1 | 属于引导切片 |
| 开场白 | 页面策略 + `flow.appendAssistantMessage` + TTS | 轻改 | 需要 rubric/语音，且不属于逐轮事务 |
| 撤销可用性（报告锁/录音/通话/生成中） | 页面策略 | 保持 | 页面才知道这些互斥态 |
| 撤销的原子截断 | 内核 `undoFromTurn` | Slice 1 | 必须与消息/账本一起 |
| 撤销后的分析/翻译/音频/语音清理 | 页面 cleanup + 现有能力 | 保持 | 消息级缓存按 id 清理，不属于内核 |
| 单句分析/发音评估 | `useTurnAnalysis` / `useVoiceTurn` | 保持 | 异步消息能力，有独立身份/缓存 |
| 翻译/意图/重听/录音动作 | `useMessageActions` / `message-resource` | 保持 | 消息级，不是对话流 |
| 总结、分数、`onProceed` | 页面 `DialogueSummary` + 覆盖切片公开投影 | Slice 1 保持，Slice 2 评估 | 当前只是展示/导航策略；没有跨轮新状态就不做成插件 |
| `CoverageMenu` | L2 展示，读覆盖公开投影 | 保持 | 纯展示 |
| 语音通话/ASR/播放 | 现有 Hook/适配器 | 保持 | I/O 边界，不塞进 flow |
| `open-practice/chat` 的轮次/通话/评测 | 页面策略 + `conversation-store` | Slice 3 再评估 | 没有覆盖账本，接入收益需另证 |

**归属判断标准**：它是否拥有跨轮状态、是否需要参与事务/撤销、是否是可替换的策略。三者都是“是”才优先做成 flow 插件；只是 I/O、纯 UI 或单一页面的展示策略，保持原层。

---

## 11. 服务端与 API 契约变更

本次 API 改动全部是**增量字段**，旧客户端可忽略；但新引导逻辑必须依赖它们。

### 11.1 done 事件

```json
{
  "aiMessage": "…",
  "isComplete": true,
  "goalAchieved": true,
  "exhausted": false,
  "finishReason": "achieved",
  "coveredQaIds": ["qa_1", "qa_2"],
  "newCoverage": [{ "qaId": "qa_2", "evidence": "…", "turn": 3 }],
  "nextFocus": null,
  "evaluation": { "passed": true, "reason": "…" }
}
```

约束：

- `goalAchieved` / `exhausted` 由服务端用服务端 rubric 与 `effectiveMaxTurns` 计算，客户端不得重算。
- `finishReason` 只在 `isComplete === true` 时有值，且 `achieved` 优先于 `exhausted`；两者同时为真时服务端应下发 `achieved`。
- `nextFocus` 在成功回合中：有下一目标为 `{id,hint}`；没有下一目标为 `null`；旧服务端可能缺省。客户端不把缺省解释成“沿用上一张”。
- `coveredQaIds` 为服务端累计覆盖（只含通过证据核实的 id）；`newCoverage` 只含本轮新增。
- `isComplete` 继续保留，避免旧客户端断链；新客户端以 `finishReason`/终态字段为准，缺失时才用 `isComplete` 做展示收束。

### 11.2 类型与文档同步

- `src/types.ts` 的 `AIDialogueResponse` 增加上述字段；若服务端实际总是返回，则标为必填，避免客户端再猜。
- `src/lib/chat/types.ts` 的 `TurnResult` 增加 `finishReason?: CoverageTerminalReason`，`nextFocus?: GoalFocus | null`。
- `src/lib/chat/coverage-ledger.ts` 的 success 记录增加可选 `nextFocus/terminal`；`CoverageTurnDraft` 同步可选字段，旧 fixture 不受影响。
- API 文档（`docs/03-api/api-endpoints-v1.0.md`）在实现切片合入时同步；本文只定义设计契约，不代替 API 文档更新。

### 11.3 兼容策略

1. 先发服务端增量字段；旧客户端忽略，不受影响。
2. 客户端归一化对旧响应保持兼容：缺 `finishReason` 时按 `goalAchieved/exhausted` 推；缺 `nextFocus` 时引导不可用，不回退。
3. 若服务端只返回 `isComplete` 而没有 `goalAchieved/exhausted/finishReason`，新客户端显示总结（`isComplete`）但不显示引导卡；这比客户端重算安全。

---

## 12. 迁移切片与验收

### Slice 0：契约与运行时（已实施）

**范围**

- 新增 `flow/types.ts`、`registry.ts`、`runtime.ts`、`goal-turn-data.ts`。
- 从 `message-session.ts` 抽出纯写入原语；原 store 与新内核共用，原测试不改语义。
- 新增 runtime / registry / goal-turn-data 单测；不接 UI、不改页面、不改 API。

**验收**

- `pnpm verify`：tsc + 全部 vitest 通过；原 `message-session`、`undo-turn`、`coverage-ledger` 测试不回归。
- `bash scripts/boundary-check.sh` 0 FAIL：`flow/` 不含 `@/components`、React、`@/app`。
- 单测覆盖：begin/commit/abort/undo 合法与非法转移；同一时刻单活跃回合；delta 不触发插件；commit 单次发布；插件顺序；单插件抛错隔离；撤销单次截断；晚到 handle 拒绝；对齐诊断。
- 回退：纯新增文件 + 等价原语抽取；删除新增文件即可回到现状。

**关键测试点**

| 用例 | 期望 |
|---|---|
| 连续两次 `beginTurn` | 第二次返回 `null`，消息/快照不变 |
| 成功 commit | 消息定稿、turns +1、所有插件各调用一次、一次 subscribe 通知 |
| 失败 commit | turns +1、data=null、成功切片不推进 |
| `abortTurn` 后 delta | `patchAssistantDraft` 返回 false，不发布 |
| commit 后旧 handle | 返回 null，不改变状态 |
| undo 到第 k 轮 | 消息/turns/切片同时截断，一次通知 |
| 插件 throw | 其他插件与核心提交成功，health=failed |
| undo 时插件 throw | 插件重置 initial，核心截断成功 |

### Slice 1：引导卡试点（首个端到端闭环，已实施）

**范围**

- 服务端 done 增量字段 + 类型/transport 归一化。
- `coverage` 与 `goal-guidance` 插件；L1 `useDialogueFlow` / `useGoalDialogueTurn`。
- L3 贡献、稳定包装/滚动、L2 卡片、常驻 live region。
- `AIDialogueStage` 改为内核装配；`useCoverageLedger` 停用但暂留；`DialogueSummary` 继续 footer。
- 单测 + E2E + 390×844 实测。

**验收**

- 现有对话主路径：发文本/语音、流式输出、失败兜底、中止、撤销、重听、分析、意图、翻译、总结、跳转全部保持；`pnpm verify`、boundary 0 FAIL、E2E 既有用例通过。
- 引导卡：首次成功覆盖后出现在流尾；生成中保留上一张；done 后原位更新；最新 success 没有 `nextFocus` 时不显示、不回退；`isComplete` 后不出卡只出总结；撤销后回到上一张或消失。
- 卡片不是消息：不进入 `MessageList` 历史、不触发朗读/单句分析/动作条；刷新/重进会话不残留（本页未持久化）。
- 视觉/可访问性：390×844 下卡片宽度、圆角、描边、阴影、小字符合原型；live region 常驻且只播报已提交内容；卡片无 `role=status` 重复播报。
- 滚动：尾部贡献增高时，用户贴底则跟随；用户上翻历史时不被拽回；撤销收缩不抖动。
- 性能：流式 delta 不触发插件 reducer；贡献对象稳定；无每帧新数组/新 store。
- 回退：Slice 1 的页面接线单独一个提交；回退该提交即可恢复旧 `AIDialogueStage`，服务端增量字段保留无害；`useCoverageLedger` 未删，确保旧路径可回退。

**Slice 0/1 实施验收记录（v1.3）**

- 已落地：`flow/` 内核与两插件、`useDialogueFlow` / `useGoalDialogueTurn`、L3 贡献与稳定包装/`observeRef`、引导卡/常驻 live region、`AIDialogueStage` 迁移、服务端 done 增量字段与 transport 归一化、账本 `terminal/nextFocus`。
- 已按拍板口径执行：`coverage` 与 `goal-guidance` 一起迁入 flow；`DialogueSummary` 继续 `footerSlot`；`open-practice` / `open-test` 零改动；`nextFocus` null/缺失/畸形不出卡且不回退；卡片不进入消息模型/历史/朗读/分析/动作条。
- 额外偏差：除第 6 节的 `beginTurn` 可空、`abortTurn` 可省 handle、`patchMessage` 外，`useGoalDialogueTurn` 在 `onBegin` 回调里把已采集音频绑定到用户消息 id（`useVoiceTurn.bindPending`），语音 I/O 仍由页面持有；`coverage` 插件 `health.failed` 时页面 fail-closed 禁用输入并提示刷新；`deriveGoalGuidance` 对非正/非有限 `total` 归零；`normalizeNextFocus` 对畸形输入降级为 `undefined`（与 `null` 一样不显示卡片，但保留“明确没有”与“无法解析”的区别）。
- 验证（实现环境）：`pnpm verify` 90 个测试文件 / 909 条测试全绿；`bash scripts/boundary-check.sh` 0 FAIL；文档结构测试 100%。
- 浏览器验收（v1.3）：新增 `tests/e2e/tests/goal-guidance.spec.ts`，按当前逐句精学入口进入 AI 对话，`TEST_BASE_URL=http://localhost:3001 pnpm exec playwright test ... --project=chromium` 共 7 条全过（33.7s）。覆盖：开场无卡；成功后唯一卡片位于消息流尾、结构与 16px/`#DDE7FB` 视觉契约、live region 文案；第二轮流式未结束时保留上一张、完成后原位更新目标/计数；服务端失败保留旧卡；`nextFocus: null` 与畸形 `nextFocus` 均不出卡且不回退；完成态忽略旧 `nextFocus` 只出总结；撤销上一轮恢复旧卡与计数、再撤到开场白清空且零新请求；刷新后不残留；390×844 长文案换行、无横向溢出、卡片自动滚入消息可视区且不被输入栏遮挡。产物：`temp/e2e-goal.log`、`temp/e2e-goal-desktop.png`、`temp/e2e-goal-mobile-390x844.png`。
- 已知未覆盖/未完成：语音全链路（录音→ASR→本轮绑定→TTS 播放）未在 E2E 中执行，需真机/语音环境补验；既有 `tests/e2e/tests/dialogue-undo-turn.spec.ts` 仍使用旧「进入练习/开始AI对话」入口，相对当前 LearningStage 已过时（本轮实测 12/26 通过，失败均停在旧入口或旧轮次文案），其基线更新另行处理，不作为本次改动回归结论。

### Slice 2：收敛旧能力（待评估）

**范围**

- 确认 AI 页不再使用 `useCoverageLedger` / `swapMessagesWithRollback`，删除死代码或降为内部测试工具（按实际引用决定）。
- 评估 `DialogueSummary` 是否值得变成 `DialogueFlowContribution`：只有出现第二个尾部贡献并存、需要统一排序时才做；否则保留 footerSlot。
- 评估评分/总结/阶段提示插件：只有当它们拥有跨轮状态、需要随撤销回滚、或有两个以上真实消费者时才新增；纯派生文案不做插件。
- 仍不迁移消息级能力（翻译/意图/分析/录音/重听）和语音/播放 I/O。

**验收**

- 全量 `pnpm verify`、boundary、结构测试；E2E 回归；覆盖率/undo 行为与 Slice 1 一致。
- 删除旧 Hook 后 `rg` 无调用点；文档同步；没有“第二份账本”。

### Slice 3：其他对话页（待评估）

**触发条件**：出现至少一个需要共享的 flow 插件（例如跨页的阶段总结/评分），或 open-practice 也需要原子回合事务。没有触发条件就不做。

**候选路径**

- `open-practice/chat`：保留 `conversation-store` 的消息形状，在 L4 边界映射为 `UiMessage` 后接入内核；或让内核泛型化为 `M extends ChatMessageLike`，但这会扩大类型面，优先选映射。
- `open-test`：与 open-practice 共用 `ActiveChatView`，若接入则先抽适配器，不改 L2/L3。
- 两页的轮次上限、通话、评测、总结仍归页面策略；不强行插件化。

**验收**：单独页面单测 + E2E + 真机；未接入页面零改动；回退按页面独立提交。

---

## 13. 明确不做的设计

1. **不做动态热加载插件**：没有 `register/unregister`、没有运行时从远端加载插件代码。插件是编译期显式数组。
2. **不做洋葱 middleware**：不允许插件包裹请求/流、改写后续输入或短路事务。
3. **不允许插件互相直接改状态**：没有 `getPluginSlice`、没有共享可变 context；只通过已提交事件与各自切片。
4. **不把引导卡做成 `UiMessage`**：不加 `role:'system'`，不进历史、不进 `message-resource`、不触发动作条。
5. **不把 React 组件放进 L0**：`flow/` 只导出类型与纯函数；界面贡献只在 L3。
6. **不在 L3 建第二个缓存/store**：`ChatSurface` 不 `useState` 复制切片，不订阅插件内部 store。
7. **不把 I/O 适配器硬塞成插件**：SSE、TTS、ASR、发音评估、单句分析、翻译、意图继续留在现有能力层。
8. **不做“为未来预留”的异步插件接口**：v1 不需要，等真实需求再设计。
9. **不做大爆炸重构**：不一次性改 open-practice/open-test；不在本期删除仍被其他链路使用的 `message-session` / `undo-turn` 纯函数。

---

## 14. 待拍板的开放问题

以下不阻断 Slice 0/1 的契约设计，但需要 lead/用户确认优先级或产品口径：

1. **覆盖插件是否在 Slice 1 一起迁移**：本文建议一起迁移，否则引导切片与覆盖切片来自两个真源，无法做到“消息 + 账本”单快照提交。若希望 Slice 1 更小，可改为 Slice 0.5 先迁覆盖；但会暂时保留两 store 的过渡态，不建议。
2. **`DialogueSummary` 是否在 Slice 2 变成界面贡献**：只有出现第二个尾部贡献并存时才需要；若产品近期还会加“阶段总结/提示卡”，建议 Slice 2 一起做统一排序。
3. **open-practice/open-test 的接入时机**：这是产品优先级，不是架构阻塞；本文建议等共享插件或原子事务的真实需求出现再做。
4. **`nextFocus` 缺失时的空态文案**：当前设计是“不显示卡片”，与原型“轮次用尽不出引导卡”一致；若产品希望在 `unavailable` 时显示“暂无下一目标”的提示，需要另定文案与位置，不改变架构。

---

## 15. 参考资料

- `docs/06-review/arch-review-contract.md`（v2.2，P-01…P-21）
- `docs/02-development/dev-coding-standards-v1.0.md`（v1.17，回退/异步/边界约定）
- `docs/01-architecture/arch-project-structure-v1.0.md`（v3.48，目录与文件索引）
- `scripts/boundary-check.sh`
- `design-demos/ai-dialogue-goal-guidance/architect-review.md`
- `design-demos/ai-dialogue-goal-guidance/architect-plugin-review.md`
- `design-demos/ai-dialogue-goal-guidance/prototype.html`
- `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx`
- `src/lib/chat/{message-session,coverage-ledger,useCoverageLedger,useChatStreamTurn,transports,undo-turn,useUndoLastTurn}.ts`
- `src/components/chat/stage/{ChatSurface,MessageList,ConversationStage,InputDock}.tsx`
- `src/lib/chat/useAutoScroll.ts`

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.3 | 2026-12-20 | 补记浏览器验收：新增 `tests/e2e/tests/goal-guidance.spec.ts` 并按当前逐句精学入口执行，7/7 通过（文本主路径、失败/null/畸形/完成不出卡、撤销恢复与零请求、刷新不残留、390×844 布局与读屏播报）；补记语音全链路与既有 `dialogue-undo-turn` E2E 基线过时的未覆盖边界 | AI |
| v1.2 | 2026-12-20 | 独立评审后同步加固契约：`patchMessage` 收窄为 `MessageAnnotationPatch` 四项白名单且运行时整包拒绝越界键；订阅通知逐 listener 隔离；`useGoalDialogueTurn` 先 `beginTurn` 再写本轮 refs 并把 `onBegin` 纳入 `try` 收尾；`goal-guidance` 的 `total` 支持 getter、AI 页插件数组改为稳定引用，`useDialogueFlow` 在插件身份变化时重建并释放旧 runtime；`AIDialogueStage` 同时用 `diagnoseFlowAlignment` 与 `diagnoseCoverageLedger` 校验对齐；补白名单拒绝、订阅隔离、动态 total 单测，`pnpm verify` 909/909、边界 0 FAIL、文档结构 50/50 | AI |
| v1.1 | 2026-12-20 | Slice 0/1 实施后同步：状态改为「Slice 0/1 已实施、Slice 2/3 待评估」；修正运行时契约（`beginTurn` 可返回 `null`、`abortTurn` 可省 handle、补 `patchMessage` 注解原语、`dispose` 仅释放订阅）；终态归一化明确 `achieved` 绝对优先且仅完成态有效；`GoalFlowSlices` 改为 type alias；记录覆盖插件失败降级、`onBegin` 音频绑定、`normalizeNextFocus` 降级口径与单测/边界/文档验证结果；注明 E2E 与 390×844 实测尚未执行 | AI |
| v1.0 | 2026-12-20 | 首版设计草案：对话流内核/插件分层、回合事务与撤销、强类型插件协议、L3 界面贡献与稳定滚动、引导卡端到端、服务端 done/terminal/nextFocus 契约、现有能力归属表、Slice 0–3 迁移与验收；状态明确为“已定方向，待实施” | AI |
