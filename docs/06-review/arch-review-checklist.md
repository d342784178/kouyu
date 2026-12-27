# 已知违规清单（缺陷防回归）

> 版本: v1.4
> 最后更新: 2026-12-27
> 优先级: P1
> 阅读时间: 11分钟

---

## 文档简介

本文件是**历史证据的沉淀**，不是架构定义。每条都对应一次真实发生过的缺陷，或一次已经收敛的实现选择，用于防止同一个坑被踩第二次。

它与 [架构原则](./arch-review-contract.md) 的关系是**实例与生成器**：

- 架构原则回答「什么算好架构」，用来判**没见过的新代码**。
- 本清单回答「本项目踩过哪些具体的坑」，用来做**回归比对**。
- 每条清单项都必须标注它从属于哪条原则；判不出原则的条目，说明它是操作习惯而不是架构约束，应当移出。

评审时：**先用原则判新问题，再用清单查旧问题**。只查清单会退化成"防回归清单"，无法对新问题开口。

---

## 目录

- [使用方式](#使用方式)
- [一、分层与机制归属](#一分层与机制归属)
- [二、组件契约](#二组件契约)
- [三、错误与降级](#三错误与降级)
- [四、真源与文档同步](#四真源与文档同步)
- [五、规则生命周期](#五规则生命周期)
- [六、消息内核与装配唯一性](#六消息内核与装配唯一性)
- [变更日志](#变更日志)

---

## 使用方式

本清单的 37 条规则**不再**独立承担"架构是否合理"的判断，只用于：

1. **机器门禁**：标「脚本」的 17 条（16 条 `BOUNDARY` + 1 条结构测试）由 `boundary-check.sh` / `docs/tests` 强制执行，是硬约束。
2. **回归比对**：评审时把 diff 与本清单逐条比对，命中即记为已知缺陷复现。
3. **原则实例**：每条末尾的「原则」字段指向 [arch-review-contract.md](./arch-review-contract.md) 中的 `P-xx`，用于解释"为什么这条算违规"。

字段含义与维护方式见文末「规则格式约定」。

---

## 一、分层与机制归属

### ARCH-001 页面不得自建音频播放器

- 规则：播放必须走 L0 `speech-player`（或页面注入的播放实现），页面只表达「是否在播」。
- 判据：`src/app/**` 中出现 `new Audio(` 即违反。
- 校验：脚本 → BOUNDARY("页面不得直接 new Audio（应走 speech-player）")
- 原则：P-09
- 失效条件：无。若播放能力整体迁到 Web Audio 单例，改判据而非删除条目。
- 来源：05-components 硬性禁止；故障 Q19「两段声音叠在一起」即此形态。

### ARCH-002 页面不得直接消费 SSE

- 规则：流式回合只能通过 `useChatStreamTurn` 消费。
- 判据：`src/app/**` 出现 `readSSEStream` 或 `runStreamingNarration` 即违反。
- 校验：脚本 → BOUNDARY("页面不得直接消费 SSE 流（应走 useChatStreamTurn）")
- 原则：P-09
- 失效条件：无。
- 来源：05-components 硬性禁止（boundary-check 同名检查）

### ARCH-003 页面不得直接控制滚动

- 规则：滚动归 `useAutoScroll` / `ChatSurface`，页面不碰 DOM 滚动。
- 判据：`src/app/**` 出现 `scrollIntoView` 即违反。
- 校验：脚本 → BOUNDARY("页面不得直接 scrollIntoView（应走 useAutoScroll）")
- 原则：P-09
- 失效条件：无。
- 来源：05-components 硬性禁止；故障 Q21 底部遮挡即滚动失控的邻居形态

### ARCH-004 页面不得直连翻译接口

- 规则：翻译只能通过 `useTranslation`，避免连点重复计费。
- 判据：`src/app/**` 出现 `/api/translate` 即违反。
- 校验：脚本 → BOUNDARY("页面不得直接调翻译接口（应走 useTranslation）")
- 原则：P-09
- 失效条件：无。
- 来源：05-components 硬性禁止；故障 Q23 译文缺失/重复计费

### ARCH-005 语义组件不得发网络请求

- 规则：L2 语义组件（`src/components/**`）只接收已算好的数据与回调，不自己取数。
- 判据：该目录出现**以 `fetch` 为标识符名**的调用（正则 `\<fetch(`）即违反。裸子串匹配会把 `prefetch(...)` 这类「组件调用 L1 交下来的动作」误判成组件自己取数——判据是「这里有没有一个叫 fetch 的东西被调用」，不是「这一行出现过 fetch( 四个字符」。误报一旦发生，下一步就会有人去加白名单，规则随之失效。
- 校验：脚本 → BOUNDARY("语义组件不得发网络请求")
- 原则：P-07
- 失效条件：无。
- 来源：05-components 语义组件反例（AiMessage 内发请求）；扫描根 2026-12-12 由 `components/chat` 扩到 `components`——只扫子目录时新目录天然免检，规则看着在、实际只覆盖一处；同日 `vocab/ClickableText.tsx` 调 `prefetch` 被裸子串误报，改为词边界匹配

### ARCH-006 语义组件不得持有播放实现

- 规则：播放实现属于页面注入、L0 或 app 层装配件，组件只表达状态。
- 判据：`src/components/**` 出现 `new Audio(` 或 `playAudioUrl` 即违反。
- 校验：脚本 → BOUNDARY("语义组件不得持有播放实现")
- 原则：P-07
- 失效条件：无。
- 来源：05-components 语义组件反例（UserMessage 内建 Audio）；`GlobalAudioController` 因此从 `components/` 迁到 `app/_shared/audio/`——它持有播放实现，属装配件不属语义组件

### ARCH-007 BackButton 只能有一份实现

- 规则：返回按钮统一用 `components/ui/BackButton`。
- 判据：`src/app/**` 出现 `function BackButton(` 即违反。
- 校验：脚本 → BOUNDARY("页面不得自定义 BackButton（应走 components/ui/BackButton）")
- 原则：P-15
- 失效条件：无。历史上曾出现 4 份拷贝。
- 来源：05-components v1.6 BackButton 落地记录（此前 4 份页面拷贝）

### ARCH-008 消息模型唯一

- 规则：只允许 `src/lib/chat/types.ts` 的 `UiMessage` 系与 `conversation-store.ts` 的 `ConversationMessage`。别名与交叉收窄不算第二份模型，带字段列表的 `interface/type` 才算。
- 判据：白名单外出现带字段列表的消息结构定义即违反。
- 校验：脚本 → BOUNDARY("消息模型唯一")
- 原则：P-15
- 失效条件：无。
- 来源：boundary-check.sh 消息模型唯一性检查

### ARCH-009 能力层不得反向依赖页面

- 规则：`src/lib/**` 不得 import `src/app/**`。
- 判据：`src/lib/**` 出现 `from '@/app` 或指向 `../app` 的 import 即违反。
- 校验：脚本 → BOUNDARY("能力层不得反向依赖页面（src/lib 不得 import src/app）")
- 原则：P-01
- 失效条件：无。
- 来源：01-architecture 目录职责（lib 不 import app）

### ARCH-010 页面是装配层，不是机制层

- 规则：页面只做「哪个 Hook 接哪个插槽」，机制代码一律下沉 L0/L1/L2。
- 判据：diff 在 `src/app/**` 中新增可复用的状态机、定时器、队列、流解析、音频处理逻辑，而仓库已有同类能力 → 违反（优先引 ARCH-001..009，本条兜底）。
- 校验：人工
- 原则：P-09
- 失效条件：无。页面内联实现的唯一正当理由是一次性装配，且不得跨页复用。
- 来源：AGENTS.md 常见误判「页面里这段实现看着挺好，复制过去」

---

## 二、组件契约

### ARCH-011 插槽优先于布尔开关

- 规则：业务元素通过 `leading / voiceEntry / notice / actions` 等插槽表达，不往子组件 props 塞 `isXxx` 布尔。
- 判据：diff 给共享组件新增布尔 prop 且用途是「显示某块业务内容」→ 违反。
- 校验：人工
- 原则：P-13
- 失效条件：纯展示开关且不携带业务语义（如 `disabled`）不受此条约束。
- 来源：05-components InputDock 插槽反例（往 props 塞布尔开关）

### ARCH-012 三态不得合并为两态

- 规则：`loading`（正在做）与 `active`（已经是）、`failed`（没拿到结论）与 `warn`（拿到了但需改进）必须分开。
- 判据：diff 把两个已有语义合并成单布尔 → 违反。
- 校验：人工
- 原则：P-12
- 失效条件：无。合并后按钮会在播放中变成不可点。
- 来源：05-components MessageAction / UserMessage 反例

### ARCH-013 空占位由容器判定，页面不得再判

- 规则：流式空占位是否渲染由 `ChatSurface` 判定（`ChatSurface.tsx:92` / `:106`），页面不得重复判断。
- 判据：页面新增「占位存在且为空时 return null」类逻辑 → 违反。
- 校验：人工
- 原则：P-07
- 失效条件：无。重复判定会产生「空气泡 + 打字指示」双气泡。
- 来源：05-components ChatBubble 反例；ChatSurface.tsx:92 / :106

### ARCH-014 组件只表达状态，不拥有副作用

- 规则：组件通过 props 接收「是否在播」「是否翻译中」，副作用由 Hook 承担。
- 判据：diff 在组件内新增请求、音频、计时器、订阅 → 违反（并触发 ARCH-005/006）。
- 校验：人工
- 原则：P-07
- 失效条件：无。
- 来源：05-components AiMessage / UserMessage 反例

### ARCH-015 不得复制尺寸与样式档位

- 规则：圆形按钮尺寸、色调档位以既有实现为准，不自写同类 class 组合。
- 判据：diff 新增 `w-7 h-7 rounded-full` 或页面内复制录音按钮样式 → 违反。
- 校验：人工
- 原则：P-15
- 失效条件：设计系统整体替换时一次性更新。
- 来源：05-components MessageAction 反例（自写 w-7 h-7 rounded-full）

### ARCH-016 不得新增「是否显示 X」开关

- 规则：可见性必须由状态推导，多一个开关就多一种互相矛盾的组合。
- 判据：新增 `showXxx` / `hideXxx` prop 且取值可由现有状态推导 → 违反。
- 校验：人工
- 原则：P-13
- 失效条件：配置化产品需求（同一组件在不同页面需展示不同固定区块）时，改为插槽而不是开关。
- 来源：05-components ChatSurface 反例（不要传「是否显示打字指示」）

### ARCH-017 容器骨架不得手写

- 规则：页面不得绕过 `ConversationStage` 自写等效骨架；`min-h-0` 缺失会直接导致滚动失效。
- 判据：diff 在页面新增等价 `flex flex-col` 骨架且未用 `ConversationStage` → 违反。
- 校验：人工
- 原则：P-08
- 失效条件：无。
- 来源：05-components ConversationStage 反例（手写骨架漏 min-h-0）

### ARCH-018 页头/浮层用 portal，不把业务状态提升到框架

- 规则：「内容归我、位置归你」用 portal（如 `CoverageMenu`），框架不需要知道谁在用。
- 判据：为让某块信息出现在页头而把该块状态提升到页面层 → 违反。
- 校验：人工
- 原则：P-08
- 失效条件：无。
- 来源：05-components CoverageMenu 契约（portal 表达位置）

---

## 三、错误与降级

### ARCH-019 失败不得静默

- 规则：catch 之后必须有可见状态、重试入口或撤回落点，禁止空 catch 后直接 return。
- 判据：diff 新增空 catch，或 catch 后仅 console 而无用户可见反馈 → 违反（急停类场景除外，需注释说明）。
- 校验：人工
- 原则：P-18
- 失效条件：轮询类可自愈的瞬时失败可只记录，但须在注释里写明「可自愈」；HC-002 已确认的字典构建期静态快照兜底不算静默失败，但须同时满足「DB 唯一真源 + 可重试告警条 + 只向 UI 传稳定机器码」三条，缺一仍算违反。
- 来源：04-operations 故障 Q12/Q13（音频与语音生成失败无可见反馈）

### ARCH-020 未评估必须显示未知态

- 规则：没有评估结论时显示 `?`，不得隐藏按钮。没有依据的判定比不判定更误导。
- 判据：diff 用 `evaluated === false` 作为隐藏条件 → 违反。
- 校验：人工
- 原则：P-18
- 失效条件：无。
- 来源：05-components UserMessage 反例（evaluated=false 必须显示 ?）

### ARCH-021 破坏性操作必须可撤销或可确认

- 规则：删除轮次、覆盖草稿、提交评测等操作，必须有撤销、确认或原子回滚之一。
- 判据：diff 新增不可逆的批量删除 → 违反。
- 校验：人工
- 原则：P-19
- 失效条件：无。
- 来源：04-operations 故障 Q20 与撤销能力设计（undo-turn / swapMessagesWithRollback）

---

## 四、真源与文档同步

### ARCH-022 来源映射只做一次

- 规则：三类历史消息（`ConversationMessage` / open-test `Message` / `ChatMessage`）只在 `src/lib/chat/types.ts` 映射。
- 判据：页面另写 `{ content | text }` 映射 → 违反。
- 校验：人工
- 原则：P-15
- 失效条件：无。历史缺陷「有文字没译文」「重听只播第一句」皆源于此。
- 来源：05-components chat/types.ts 反例（页面另写映射）

### ARCH-023 代码变更与文档同提交

- 规则：改 API / 表结构 / 目录 / 共享件签名 / 编码约定，必须在同一提交更新对应文档。
- 判据：diff 触及上述面但未改对应 `docs/` 文件 → 违反。
- 校验：人工
- 原则：P-15
- 失效条件：无。
- 来源：AGENTS.md 3.1 同步文档表

### ARCH-024 新增文档三处一致

- 规则：新增/重命名/删除文档时，`docs/README.md` 文档清单与实际文件必须同时成立（清单是唯一索引源）。
- 判据：结构测试报「未索引」或「死链」→ 违反。
- 校验：脚本 → TEST("node docs/tests/scripts/run-structure-tests.js")
- 原则：P-15
- 失效条件：无。
- 来源：docs/README 维护约定；structure-tests TC-STRUCT-003/004

### ARCH-025 文档与代码冲突时先定性

- 规则：冲突不等于「按代码为准」。先判断是文档落后（改文档）还是代码回退（改代码）。
- 判据：评审结论直接以代码现状为新标准而未区分两种情况 → 违反。
- 校验：人工
- 原则：P-15
- 失效条件：无。
- 来源：AGENTS.md 常见误判「文档说的和代码不一致，按代码为准」

---

## 五、规则生命周期

### ARCH-026 可机器判定的规则不得只存在于记忆

- 规则：凡能写成 grep/脚本的规则，必须落到 `scripts/boundary-check.sh`（或标记「待纳管」并给编号），记忆库只存脚本判不了的判断。
- 判据：记忆条目描述了可机械检出的形态却未进脚本 → 违反。
- 校验：人工（contract-lint 统计待纳管数量）
- 原则：P-15
- 失效条件：无。这是记忆库不腐化的前提。
- 来源：本次评审基线设计（脚本优先于记忆）

### ARCH-027 每条记忆必须带失效条件

- 规则：写入 mnemon 的条目必须包含「反证/失效条件」；没有失效条件的条目视为无效记忆，不得作为评审依据。
- 判据：引用无失效条件的记忆条目下结论 → 违反。
- 校验：人工
- 原则：P-15
- 失效条件：无。
- 来源：本次评审基线设计；与 ARCH-026 成对——026 管「该进脚本的没进」，027 管「留在记忆里的也没法被推翻」

---

## 六、消息内核与装配唯一性

本节 7 条都是 v1.1 新增：它们对应的形态在本轮架构优化里已经收敛（消息真源、气泡渲染、面板挂载各只剩一份），但当时没有任何门禁拦得住回退。与 ARCH-001..009 的区别是，那几条拦「页面自己实现机制」，本节拦「机制已经被抽走了，页面又接了一份」。

### ARCH-028 页面不得直接渲染消息气泡

- 规则：消息气泡只能经 `MessageList`（`src/components/chat/stage/MessageList.tsx`）渲染；`src/app/**` 不得 import `AiMessage` / `UserMessage`。
- 判据：diff 在 `src/app/**` 新增 `from '@/components/chat/AiMessage'` 或 `'@/components/chat/UserMessage'` → 违反。
- 校验：脚本 → BOUNDARY("页面不得直接渲染消息气泡（应走 MessageList）")
- 原则：P-15
- 失效条件：若 `MessageList` 被移除或换用其它统一渲染入口，本条改指向新入口；「气泡渲染只有一处」本身不失效。
- 来源：三阶段重构（545e1f8）：两页各写一份 `renderMessage`，AI 页那份漏了光标判定与播放态解算，表现是「流式时没有光标」。

### ARCH-029 页面不得自持消息数组真源

- 规则：消息数组只能来自会话内核（`createMessageSessionStore` / `createConversationStore`）的 `snapshot()`；页面不得用 `useState<UiMessage[]>` 或 `setMessages` 持有第二份。
- 判据：diff 在 `src/app/**` 新增 `useState<UiMessage` 或 `setMessages(` → 违反。
- 校验：脚本 → BOUNDARY("页面不得自持消息数组真源（应走会话内核）")
- 原则：P-15
- 失效条件：内核被替换为其它状态容器时，本条改指向新容器的读取入口；「页面不得持有第二份消息数组」不失效。
- 来源：二阶段重构（d7cbc68）：AI 页 `messagesRef` 与 store 双真源，撤销后分析快照读到已删消息。

### ARCH-030 组件不得自带第二份缓存

- 规则：缓存（模块级 `new Map` / `useRef<Map>`）只能落在 L1 Hook 或 L0 能力模块；`src/components/**` 不得自建。
- 判据：diff 在 `src/components/**` 新增 `new Map<` 或 `useRef<Map<` → 违反。
- 校验：脚本 → BOUNDARY("组件不得自带第二份缓存（模块级缓存应落 L1）")
- 原则：P-06
- 失效条件：纯视觉推导用的短生命周期容器（例如测量用的元素引用表）不属于缓存，可在组件内联，但要在 diff 注明用途——脚本无法区分作用域，命中后由评审判这一条。
- 来源：一阶段重构：翻译/分析结果原本在两个组件里各存一份，同一句换页就重打一次模型。

### ARCH-031 消息面板挂载唯一

- 规则：`ReplyIntentSheet` / `UtteranceAnalysisSheet` 的挂载只能出现在 `src/app/_shared/chat/MessagePanels.tsx`；页面不得自己挂。
- 判据：diff 在 `src/app/**`（`_shared/` 除外）新增上述任一抽屉的 import → 违反。
- 校验：脚本 → BOUNDARY("消息面板挂载唯一（应只在 src/app/_shared/chat/MessagePanels.tsx 挂载）")
- 原则：P-15
- 失效条件：若两个抽屉下沉为共享件、由 `MessageList` 内部挂载，本条改为「组件层不得各自挂载」。
- 来源：一阶段重构：AI 页漏了外层 `AnimatePresence`，exit 动画长期不生效，单测与其它边界检查都不报——只有人眼能看出来。

### ARCH-032 共享件不得反向 import 页面

- 规则：`src/components/**` 不得 import `@/app/**`。
- 判据：diff 在 `src/components/**` 新增 `@/app/` 引用 → 违反。
- 校验：脚本 → BOUNDARY("共享件不得反向 import 页面（components → app）")
- 原则：P-01
- 失效条件：无。反向依赖一旦成立，共享件的契约就绑死了某个页面的路由与状态形状。
- 来源：一阶段重构前的实测：`MessagePanels` 之前住在页面目录，第二个页面要复用时只能连页面一起复制。

### ARCH-033 chat 内核不得依赖 React 组件

- 规则：`src/lib/chat/**` 只能依赖类型与纯函数，不得 import `@/components/**`。
- 判据：diff 在 `src/lib/chat/**` 新增 `@/components/` 引用 → 违反。
- 校验：脚本 → BOUNDARY("chat 内核不得依赖 React 组件（lib/chat → components）")
- 原则：P-01
- 失效条件：无。内核被 React 组件绑住后，任何组件改动都会反向要求改内核。
- 来源：二阶段重构：`ReplayState` 一度同时住在 `components/chat` 与内核里，两处真源。

### ARCH-034 页面不得直接请求句子分析/意图/替代表达接口

- 规则：这三类能力只能经 L1（`useTurnAnalysis` / `useReplyIntent` / `loadExpressionAlternatives`）请求；`src/app/**` 不得直接 `fetch` 这三个端点。
- 判据：diff 在 `src/app/**` 新增 `fetch(...)` 指向 `/api/utterance-analysis`、`/api/reply-intent`、`/api/expression-alternatives` → 违反。
- 校验：脚本 → BOUNDARY("页面不得直接调句子分析/意图/替代表达接口（应走 useTurnAnalysis / useReplyIntent / loadExpressionAlternatives）")
- 原则：P-06
- 失效条件：无。绕过 L1 就同时绕过缓存、去重与作废守卫——三者都只在 Hook 里。
- 来源：一阶段重构：页面直连时同一句被点两次会并发打两次模型，回包顺序还可能反。

### ARCH-035 异步结果必须带身份与时效

- 规则：任何异步写回（缓存写入、状态 patch、面板回填）必须同时携带「属于哪一条」（消息 id / 资源 key）与「是否仍然有效」（请求代号 / 代际）。缓存、在途去重、作废标记是三件不同的事，不得共用一个集合。
- 判据：diff 出现 `await` 之后直接 `setState` / `cache.set` 而没有 id 或代号校验 → 违反；用 `Set<id>` 记作废（新请求要写回就得清标记，一清旧的也复活）→ 违反。
- 校验：人工（对照 `src/lib/chat/message-resource.ts` 的 `epoch` 实现判断；脚本无法区分「校验过」与「没校验」）
- 原则：P-21
- 失效条件：请求发出到写回之间不存在删除/重建可能的纯读取可省略代号，但须在注释写明「此期间该 id 不会失效」；写不出来即视为需要代号。
- 来源：三次同形态故障——撤销后译文贴回新气泡、意图结论挂到已删消息、预取任务在 clear 之后回写缓存。前两次的修法是「加一个 Set 记作废」，第三次又栽在同一处，才把代号（epoch）固定进 `message-resource`。

### ARCH-036 跨页状态必须走显式 Provider + 强类型 Hook

- 规则：需要跨路由共享的状态，只能由一处显式 Provider 持有并写入，经返回类型写死在契约里的 Hook 分发。上下文本身不违规，藏起来的写入点才违规。
- 判据：diff 出现下列任一形态 → 违反：① 同一份跨页状态有第二个 `setXxx`（两个写入点）；② 用 `useContext` 直读未声明返回类型的匿名 context；③ 状态挂在模块级可变对象或 `window` 上；④ Provider 内部取数/发请求（那是 L1 的职责，应拆成 Hook + 装配件）。
- 校验：人工（对照 `useVocab()` / `useChatStreamTurn` 这类既有形态判断；脚本无法区分「写入点唯一」与「看起来唯一」）
- 原则：P-12
- 失效条件：状态不跨路由（单页内 useState 即可）时本条不适用；只读全局配置（主题、i18n）按 P-12 原例外走。
- 来源：HC-001——词卡功能的 `VocabHost` 被判为「context 承载可变业务状态」，P-12 原例外只写了只读配置，按字面口径越界、按「显式 vs 隐式」口径不越界。确认结果 Y（不属隐式通道），回填为 P-12 例外 + 本条判据。

---

### ARCH-037 L1 不得 import 语义组件

- 规则：`src/hooks/**`（L1 能力 Hook）只能依赖 L0；不得 import `@/components/**`。组件可以依赖 Hook，反过来不成立——一旦钩子认识组件，组件的 props/视图类型就变成钩子的契约，换一个展示实现（抽屉 → 弹窗）就得改钩子。
- 判据：diff 在 `src/hooks/**` 出现 `from '@/components/` 或 `from '../../components/`（含 `import type`）→ 违反。类型也算：`import type { WordCardView }` 同样让 L1 依赖 L2 的形状。
- 校验：脚本 → BOUNDARY("L1 不得 import 语义组件（hooks → components）")
- 原则：P-01
- 失效条件：文件位于 `src/components/**` 的 Hook 目录下（如 `components/chat/**` 内部的局部 Hook）时，它本来就属于 L2/L3 的组成部分，不适用本条。
- 来源：2026-12-12 单词功能评审 B-2——`useVocabHost.ts:8` `import type { WordCardView } from '@/components/vocab/WordCard'`；当时脚本的依赖方向规则只覆盖 `components→app`、`lib/chat→components`、`lib→app`，`src/hooks` 完全没人扫，属「规则看不见、原则看得见」。

---
## 附：规则格式约定

```text
### ARCH-NNN 一句话结论（可判定，不写"注意/尽量/建议"）
- 规则：必须怎样
- 判据：什么现象算违反（可对照 diff 直接判定）
- 校验：脚本 → BOUNDARY("...") / 脚本 → TEST("...") / 待纳管 / 人工
- 原则：P-xx（必须指向架构原则中真实存在的编号）
- 失效条件：什么情况下本条不再成立
- 来源：指向已有文档或已发生故障
```

新增条目必须同时满足：有判据、有校验、有原则、有来源，编号连续。`node scripts/contract-lint.mjs` 会强制检查。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.4 | 2026-12-27 | ARCH-019 失效条件回填 HC-002：字典构建期静态快照兜底须同时满足 DB 唯一真源、可重试告警条、稳定机器码三条，与 P-18 例外对齐 | AI |
| v1.0 | 2026-12-12 | 从原 `arch-review-contract.md` 拆出：27 条具体规则改为"原则实例 + 回归清单"，每条新增「原则」字段指向 `P-xx`；架构定义迁至重写后的 `arch-review-contract.md` | AI |
| v1.1 | 2026-12-12 | 新增第六节「消息内核与装配唯一性」7 条（ARCH-028..034）：气泡渲染唯一、消息真源唯一、组件缓存归 L1、面板挂载唯一，以及此前只有脚本没有清单的三条反向依赖/直连接口。全部挂靠既有 P-01 / P-06 / P-15，不新增原则——本轮架构优化收敛的形态原本一条门禁都拦不住 | AI |
| v1.4 | 2026-12-12 | 新增 ARCH-037（L1 不得 import 语义组件，挂靠 P-01），来源单词功能评审 B-2；同时给 `scripts/boundary-check.sh` 补 `hooks → components` 规则。清单计数据实为 36 条（v1.3 加入 ARCH-036 后未改） | AI |
| v1.3 | 2026-12-12 | 新增 ARCH-036（跨页状态必须走显式 Provider + 强类型 Hook，挂靠 P-12），来源 HC-001；ARCH-005/006 的规则范围由 `src/components/chat/**` 改为 `src/components/**`，与脚本扫描根对齐——此前新目录（如 `components/vocab`）天然免检 | AI |
| v1.2 | 2026-12-12 | 新增 ARCH-035（异步结果必须带身份与时效），挂靠新原则 P-21：本项目三次同形态故障（撤销后译文贴回、意图结论挂到已删消息、预取回写已清缓存）都是「晚到的成功」，清单此前无对应实例 | AI |
