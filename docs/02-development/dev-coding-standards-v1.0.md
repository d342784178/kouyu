# 语习集 - 编码规范

> 版本: v1.25
> 最后更新: 2027-01-01
> 优先级: P1
> 阅读时间: 18分钟

---

## 文档简介

本文档定义语习集项目的代码风格、命名规范、文件组织方式及开发最佳实践。

---

## 目录

- [命名规范](#命名规范)
- [文件组织](#文件组织)
- [组件规范](#组件规范)
- [TypeScript规范](#typescript规范)
- [类型定义规范](#类型定义规范)
- [导入顺序](#导入顺序)
- [数据访问](#数据访问)
- [错误处理](#错误处理)
- [注释规范](#注释规范)

---

## 命名规范

| 类型 | 规范 | 示例 |
|------|------|------|
| React组件 | PascalCase | `SceneDetailClient.tsx` |
| Hooks | camelCase + use | `useAudioPlayback.ts` |
| 工具函数 | camelCase | `buildAudioUrl.ts` |
| 类型/接口 | PascalCase | `DialogueContent` |
| 数据库字段 | snake_case | `created_at` |
| API路由 | kebab-case | `open-test/` |
| 常量 | UPPER_SNAKE_CASE | `USE_PROXY_MODE` |
| 枚举值 | PascalCase | `DifficultyLevel` |

---

## 文件组织

### 组件文件

```
ComponentName/
├── ComponentName.tsx  # 组件主体
├── types.ts           # 类型定义
└── styles.module.css  # 样式
```

### 页面文件

```
page-name/
├── page.tsx           # 页面组件
├── layout.tsx         # 布局
├── error.tsx          # 错误页面
├── loading.tsx        # 加载状态
└── components/        # 页面专属组件
```

### API路由文件

```
api/
├── route-name/
│   ├── route.ts       # API端点
│   └── utils.ts       # 辅助函数
```

---

## 组件规范

### Server Component

```typescript
// 默认即为Server Component
// 用于数据获取、SEO、首屏渲染

import { getSceneById } from '@/lib/db/scenes'

export default async function SceneDetailPage({ params }: { params: { id: string } }) {
  const scene = await getSceneById(params.id)
  return <div>{scene.name}</div>
}
```

### Client Component

```typescript
'use client'

// 用于交互逻辑、浏览器 API、状态管理

import { useState } from 'react'

export default function SceneDetailClient({ scene }: { scene: Scene }) {
  const [isPlaying, setIsPlaying] = useState(false)
  return <button onClick={() => setIsPlaying(true)}>播放</button>
}
```

### 选择指南

| 场景 | 推荐类型 |
|------|----------|
| 数据获取 | Server Component |
| 表单交互 | Client Component |
| 音频播放 | Client Component |
| SEO页面 | Server Component |
| 使用浏览器API | Client Component |
| 使用React Hooks | Client Component |

### 有状态回退（撤销 / 重新生成）

本节是**评审约定**，由代码评审把关，未纳入 `scripts/boundary-check.sh`（该脚本只查可机械判定的分层破坏）。三条都来自「撤销上一轮」的实现与缺陷复盘：

1. **回退必须经能力层，页面不得自己拼删除逻辑**。删除一轮 = 消息 + 覆盖账本 + 分析 + 译文 + 音频 + 语音缓冲 + 轮次派生量，任何一处漏删都会留下「屏幕没了、真源还在」的半状态。统一入口：`src/lib/chat/undo-turn.ts`（切分/可撤销性）、`useCoverageLedger.truncateTo/restoreTruncated`、`ConversationStore.removeFromTurn`；页面只写适配器（prepare/commit/cleanup 三阶段），不直接 `slice` 真源数组。

   **一个动作只留一个原语**：撤销最后一轮与撤销第 k 轮是同一件事（k = 末轮），所以 L0/L1 只提供 `splitAtTurn` / `truncateCoverageTo` / `removeFromTurn`。曾经并存 `splitLastTurn`、`findLastTurn`、`popCoverageTurn`、`dropLastTurn`、`removeLastTurn`——一旦两套入口同时存在，末轮路径就会慢慢长出与任意轮路径不同的分支（本轮就因为 `dropLastTurn` 只弹一条，导致多轮回滚需要另写 `restoreTruncated`；`splitLastTurn` 更是在 regenerate 回滚里留下了第二条消息写路径）。**v1.28 已全部删除**，末轮一律写成 `splitAtTurn(messages, countUserTurns(messages))`。写新代码时不要为了「看起来只删一轮」再造单轮版本。

   **多轮截断是「整段」而不是「逐条」**：删 N 轮只提供一组接口（`splitAtTurn` / `truncateCoverageTo` / `removeFromTurn`），页面不得循环调用单轮版本。原因：一次 commit 一次 emit 保证订阅者看不到中间态；如果循环删，第二轮删失败就留下「消息删了 1 轮、账本删了 2 轮」的分叉，且每一步都通知了一次 UI。回滚同理——多轮的回滚形态只有「把 removed 整体放回」（`restoreTruncated`），因为任何部分恢复在任何调用方眼里都是账本比消息多几条。

   **被删轮次的集合必须逐项清理**：分析/译文按消息 id 批量 invalidate；语音缓冲两页都按**消息 id** 逐条 discard（练习页原先按转写文本，v1.28 改为 `captureKey: 'pending'` + `bindPending(userMessage.id)`——按文本归档会让两条同文本轮次共用一个键，撤销其中一轮时把另一轮在用录音一起删掉，且 `take` 只返回 undefined，不报错）。只 `discard(最后一轮)` 会把前面几轮的待评估音频留在缓冲里，下次发音评估可能取到已撤销那句的录音。
2. **「写 A 必须同时恢复 B」要写成原子函数，不要写成两条顺序语句**。撤销就是典型：消息回写失败时必须恢复账本，否则「屏幕 N、账本 N-1」且无界面可自愈。把这类成对约束收进 L0（如 `swapMessagesWithRollback`，恢复动作放在 `finally`），页面只提供写入口与日志；顺序语句一旦中间抛错，后半句就没有任何机制保证执行。
3. **页面不得直接 slice messages**。改消息的唯一通道是 `setMessages`/`patchMessage` 与 store 的原子方法；直接改数组会绕过账本校验，导致下一轮请求的覆盖证据与屏幕不一致。
4. **晚到的异步结果必须带身份守卫**。分析、翻译、TTS 分段、发音评估的写回一律带消息 id，或带代际令牌（`speechEpoch` / `isDead`）；只要「这一轮已经不在真源里」，写回就必须丢弃，而不是盖到新轮次上。

**派生量只能从剩余记录重建，不能做减法**：轮次、覆盖率、完成态都是重放结果，撤销后按剩余记录从零重算（`rebuildCoverageLedger`），不要写 `turnCount -= 1`。任意轮次截断同样走重放（`truncateCoverageTo` 保留前 k-1 条后调 `rebuildCoverageLedger`），这也是「支持任意轮次」几乎零成本的原因。

**轮次坐标只有一份**：`buildTurnIndex(messages)` 是 user 消息 id → 轮次号的唯一来源，两页共用。页面里不要各写一遍计数循环——AI 页数 `messages`、练习页数 `uiMessages`，口径一旦不同源，同一个「撤销」按钮在两页撤掉的就是不同轮。同理，气泡上的入口按轮次号（`targetTurn`）而不是「是不是最后一条」决定行为，否则「最后一条」这个判定会随渲染顺序漂移。

**「协议轮次」不是「界面轮次」（v1.28，一次真实缺陷）**：覆盖账本的 `turnCount` 只数 `outcome === 'success'` 的记录（它是发给服务端的协议字段）；界面上的「第几轮」是「第几条 user 消息」，含 failed/aborted。两者只在「一轮都没失败」时相等。用协议字段当界面坐标的后果是可复现的：「第 2 轮失败、第 3 轮成功」时，摘要卡的撤销会从第 1 轮开始删（多删一轮），气泡的 `removingTurns` 会算成 1（确认层少报删除量）。规则：凡是拼进 `splitAtTurn` 的 `turnIndex`、`UndoLastTurnControl` 的 `targetTurn/removingTurns`、以及任何「共几轮」的文案，一律用 `buildTurnIndex(...).size` / `countUserTurns(...)`；`coverageDerived.turnCount` 只允许出现在请求体里。

### 依赖方向与消息级能力（v1.3 / v1.8）

**机械规则**，已纳入 `scripts/boundary-check.sh`：

1. **共享件不得反向 import 页面**：`src/components/**` 不得出现 `@/app/`。依赖方向只能是「页面 → 共享件」；共享件一旦 import 页面，它的契约里就隐含了某个页面的路由或状态形状，第二个页面无法复用。
2. **chat 内核不得依赖 React 组件**：`src/lib/chat/**` 不得 import `@/components/**`。其中 L0（`message-session` / `message-resource` / `translation-store`）连 React 都不 import——纯函数才能在 node 环境直接单测。
3. **页面不得直接请求消息级能力**：页面里不得 `fetch('/api/utterance-analysis')` / `fetch('/api/reply-intent')` / `fetch('/api/expression-alternatives')`（翻译接口同理）。缓存、在途去重、失败集合与「撤销后晚到作废」全在 L1，绕过它就会各页各写一套守卫。替代表达的宿主是 `lib/chat/expression-alternatives.ts`（暂落 chat，随面板装配收敛再评估归属）。
4. **页面不得自持消息数组真源**：`src/app/**` 不得出现 `useState<UiMessage` / `setMessages(`。消息数组只能来自内核的 `snapshot()`（`createMessageSessionStore` / `createConversationStore`）。写第二份的代价是撤销、流式写回、分析快照各读各的数组——AI 页曾因此让「已撤销的那条」继续被当成活消息参与分析。
5. **页面不得直接渲染消息气泡**：`src/app/**` 不得 import `AiMessage` / `UserMessage`，一律走 `MessageList`。气泡渲染里含装配决策（哪条带流式光标、播放态怎么解、用户侧插不插动作条），两页各写一遍必然漂移。
6. **消息面板挂载唯一**：`ReplyIntentSheet` / `UtteranceAnalysisSheet` 只在 `src/app/_shared/chat/MessagePanels.tsx` 挂载。挂载顺序（外层 `AnimatePresence`、每条一个 key）是退场动画成立的前提，抄到第二处就会漏。
7. **组件不得自带第二份缓存**：`src/components/**` 不得出现 `new Map<` / `useRef<Map<`。缓存与失败集合归 L1/L0；组件持有会随挂载卸载失效，且「同一句不重复打模型」的保证随之消失。
8. **语义组件不得发请求、不得持有播放实现**：`src/components/**` 不得出现 `fetch(`、`new Audio(`、`playAudioUrl`。播放与取数归 L1，组件只表达状态。v1.10 起扫描根由 `components/chat` 扩到 `components` 全目录——此前新目录（如 `components/vocab`）天然免检，规则只在 chat 一个子目录生效。

### 单词查词与复习册（v1.11）

这一块的四条约定不是风格偏好，每条背后都有一次可复现的缺陷：

1. **可点词的句子只有 `ClickableText` 一个入口**。12 个渲染点都走它，不各自 `tokenize` + 拼 `ClickableSentence`。三件套（下划线样式、禁用态、预取时机）收在一处，否则会漂成「对话页能点、场景学习点不了」。它调 `useVocab()` 拿动作引用不违反第 8 条——真正的网络往返在 L1 `useVocabHost`。

2. **`normalizeKey` 必须与 ECDICT 的 `sw` 完全一致**。现在有三处同构：`src/lib/vocab/tokenize.ts` 的 `normalizeKey`、`prepare/vocab/scripts/import_vocab.py` 的 `norm()`、数据库 `vocabulary.id`。三处任一漂移，表现是「这个词明明在库里，点开却说没收录」——而这类错配在界面上完全看不出原因。**不得在任何新位置再写第四遍**：L1 的 `openWord` 曾经手写过同一条正则，后被评审抓出（`ARCH-037` 同批）。凡需要主键就 `import { normalizeKey }`。

2.1 **查词走 Token，不走裸字符串**。`Token` 带着 `lookupKey`（主键）与 `fallbackKeys`（`well-known → well/known`、`don't → do/not`）。只传词面会丢掉回退能力，结果是「词库里有 well 和 known，但 well-known 点开说没收录」。回退解析用 `lib/vocab/view.ts` 的 `resolveWordView`，判定顺序是**命中 > 在途 > 失败 > 全空**：只要有键还没回来就先等，别提前给重试按钮。

3. **以 ref 为存储的 Hook，返回对象必须带可比较的版本信号**。`useWordLookup` 的缓存住在会话状态里（原为 Hook 的 `cacheRef` Map，v1.9 收口到 L0 `lookup-session.ts`），查完只 `forceRender()`；返回对象是 `useMemo` 出来的，引用不变，下游 `useMemo([...lookup])` 就会把「加载中」缓存成常量——词卡曾因此永远转圈，直到点第二个词才显示第一个词的内容。修法是在接口上暴露 `version: number`（缓存状态变化通知时递增）并让消费方写进依赖数组；`useWordLookup` 切 locale 时还会在 render 期同步换代，由返回的新 memo 对象触发下游重算。**带 locale/切换语义的异步缓存还要有代数边界**：切语言或显式 clear 后，旧请求的晚到结果、异常和 finally 清理都只属于旧代，不能写新代缓存、标失败或删除新代在途记录；把同步状态机抽到纯 L0 模块并用延迟 Promise 回归，比只测组件渲染更直接。

3.6 **不要手写「字段清单 + 依赖数组」的双份镜像**。装配件往 context / props 里透传一个 Hook 的返回值时，`const ctx: Ctx = host` 直接赋值，**不要**写成 `useMemo(() => ({ a: host.a, b: host.b }), [host.a, host.b])`。

真源只有一份（Hook 的返回值），镜像却有两处（字段列一遍、依赖再列一遍），二者之间没有任何机制保证一致：少写一个字段，对象依然满足形状，编译通过、单测通过、评审也看不出 diff 有问题。

这个病在本项目已经犯过三次，症状各不相同：
- `useVocabHost` 的 `view` 漏 `lookup.version` → 词卡永远转圈，点第二个词才显示第一个；
- `VocabHost` 的 context 漏 `activeKey` → 点开过一次之后那个词永远蓝着，关词卡、点别的词都擦不掉；
- 缓存住在 ref 里却不返回可比较的版本信号 → 同上第一例。

`const ctx: Ctx = host` 把「漏字段」变成编译错误（`VocabHostValue` 必须是 `VocabContextValue` 的超集），契约新增字段时钩子不实现就报错，静默漂移不可能发生。代价是 context 值每次渲染换引用——但当 Hook 每次渲染都返回新对象时，原来的 memo 几乎从不命中，它在保的是一个不存在的稳定引用。

3.5 **身份只能来自服务端断言的一条记录/会话，不能来自客户端可设置的字符串**。凡是要回答「这是谁的」的读写，一律经 `getCurrentUser()` 取 `userId`（0011 起解析 Better Auth 会话，见 `src/lib/vocab/server/identity.ts`）；未登录一律返回 401 `{ error, code: 'UNAUTHORIZED' }`，**绝不回退 `local-default`**。个人数据、学习、LLM 与语音 API 路由统一用 `withAuth`（`src/lib/auth/api-guard.ts`）做鉴权与 401 归一（除公开目录/查词/翻译/音频与 `/api/auth/*` 外，全目录覆盖由 `auth-contract.test.ts` 静态校验）；学习路由的登录闸门只在 server layout 用 `requireLoginOrRedirect`（`src/lib/auth/require-login.ts`），页面不得各自再写一份会话判断；浏览器端 `authClient` 只在 `src/lib/auth/client.ts` 创建一次；服务端 auth 配置/发信只在 `src/lib/auth/{server,email}.ts`，不得进客户端包（P-04）。`device_id` 这类客户端可设置的字段只能当**归因**，不得进 `WHERE` 的鉴权条件。反例形态是「用 cookie 当主键前缀」——换台设备数据就没了，改个 cookie 就能读别人的。

4. **消费 `translation` 一律走 `splitSenses`**。ECDICT 的义项分隔符**有两种并存**：真实换行，与字面量反斜杠 + n（CSV 导入转义未还原）。各自 `split('\n')` 会在词卡上显示成一整行带反斜杠的乱码。

以下两条是**评审约定**（不进脚本，靠 review 把关）：

- **新消息级能力只能落成「宿主 + 插件」**：状态由 `useMessageActions` / `message-resource` 持有；页面只声明 `intentEnabled` / `onRequestAnalysis` / `analysisUsable` 这类「页面才知道的事」。
- **插件不得自带第二份缓存或失败集合**：失效统一按消息 id；晚到结果必须带身份判断。插件契约见 `docs/05-components/ui-shared-components-v1.0.md` 的「插件契约」一节。

**为什么后四条要进脚本（v1.8）**：它们是本轮架构优化的产物——机制已经抽到 L1/L3，页面只剩接线。此时「又接了一份」不会报错、不会有类型差异，只会让两页慢慢长得不一样；评审靠人眼也拦不住，因为 diff 看起来完全正常，只有 grep 能拦。对应清单条目是 `ARCH-028..034`。

**写回守卫三件套（v1.9）**：上面第 4 条的「带身份」经常被实现成 `Set<id>` 记作废，这是错的——`forget('m1')` 之后又 `load('m1')`，为了让新请求能写回必须清标记，一清，**旧的在途请求也重新获得写回权**，晚到的成功就会盖掉新结论。正确形态是三件事各管一段：`cache`（已得结论）、`inflight`（在途去重）、`epoch`（每次 load/forget 自增的请求代号，写回前只认自己那一次）。参考实现 `src/lib/chat/message-resource.ts:59-119`；原则见 `P-21`，清单见 `ARCH-035`。同类形态还有 `src/lib/scene-learning/audio-bytes.ts` 的 `generation`。

---

### 视觉：颜色、字号与层级（v1.18 新增）

这一节是硬约束，不是风格建议。改造前全站散着 778 处硬编码 hex（`#4F7CF0` 出现 140 次），
而 `tailwind.config.js` 的别名层管不到它们——所以「换肤」变成了逐文件手改，越改越不一致。

| 规则 | 判据 | 为什么 |
|------|------|--------|
| 颜色只能引用 token | 组件与页面里不出现 `#hex`、`rgb(`、`rgba(`（`.temp/` 下的原型与 `globals.css` 本身除外） | `src/styles/globals.css` 的 `:root` 是唯一真源。`tailwind.config.js` 的 `gray-*` / `blue-*` / `purple-*` 只是**过渡映射**（已重映射到语义 token），新代码不要用，旧名只减不增；两边同值由 `tests/unit/styles/palette-sync.test.ts` 守住（改 `:root` 必须同步 config，否则用例红） |
| 写 `var(--x)` 前先确认它真的定义了 | `:root` 里搜得到 `--x:` | 未定义的 CSS 变量不会报错，只会静默失效。v1.18 收敛时一次查出 5 个别名，其中 `--on-ink` 缺失的直接症状是「墨色按钮上的字几乎看不见」 |
| 一屏一个墨胶囊 | 同一视口内 `.ink-pill` ≤ 1 | 主行动有且只有一个；第二个动作改用 `CircleButton` 或文字链。否则「下一步」没有指向性 |
| 余烬橙只标「现在」 | `--ember` 只出现在当前环节、正在播的那一句、今日点上 | 它一做大面积填色，就再也标不动「此刻」，整个界面变成只有强调、没有指示 |
| 层级靠字号 / 字族 / 发丝线 | 中文标题与数字用 `.serif`，界面标签用无衬线；卡片投影只有 `--shadow-paper` 一档 | 用「加粗 + 彩色浅底 + 投影」叠层级，是后台模板的写法；一屏里三套阴影就无法表达谁更重要 |
| 页面装配原语，不内联样式串 | 页面里不出现 `min-h-screen bg-… max-w-[430px] mx-auto`、不自定义返回按钮、不手写贴底 fixed 动作区 | 这些都在 `src/components/ui/`（见 `05-components/ui-shared-components-v1.0.md` 的「视觉原语与页面外壳」）。同一件事写两遍就会漂成两套视觉——返回按钮已经漂过一次（其中一份悄悄少了边框与阴影） |
| 基础色必须带通道三元组 | `:root` 里每个用在透明度修饰上的颜色都有 `--x-rgb: R G B`，并在 `tailwind.config.js` 映射成 `rgb(var(--x-rgb) / <alpha-value>)` | Tailwind v3 对 `var(--x)` 形式的颜色**生成不了** `/NN` 修饰符，也不认 `bg-[var(--x)]/20`：不报错、不出样式。v1.100 前全站 52 处这类写法是零产出——底部导航胶囊底、封面上的白色胶囊、各类遮罩全部透明。新增基础色时 hex、`-rgb`、config 三处一起加 |
| 透明度只用刻度内的值或任意值 | 写 `bg-card/90`、`bg-card/20` 或 `bg-card/[0.92]`，**不要**写 `bg-card/92` | 92 不在 Tailwind 默认 `opacity` 刻度上，同样静默不生成。任意值要加方括号 |
| 改文件不得整份重排 | `git diff` 里不出现「734 insertions / 734 deletions」这类全文改动 | 本仓库**混用行尾**：多数文件 LF，但 `src/app/phrase-detail/ClientComponent.tsx`、`src/app/phrase-library/ClientComponent.tsx`、`src/app/_shared/scene-test/**` 的若干文件在 git 里是 CRLF。用 Python 文本模式（`io.open(p,"w")`）写就会把整份文件改成 LF，diff 变成全文改动，评审时看不出真实修改、也掩盖了回退。改完用 `git diff --stat` 自查，行数应等于实际改动量 |

## TypeScript规范

### 接口定义

```typescript
// 优先使用interface定义对象类型
interface Scene {
  id: string
  name: string
  description: string
}

// 使用泛型
interface ApiResponse<T> {
  data: T
  error?: string
}
```

### 类型别名

```typescript
// 联合类型使用type
type Difficulty = 'easy' | 'medium' | 'hard'
type Category = '日常' | '职场' | '留学' | '旅行' | '社交'

// 函数类型
type Fetcher<T> = (url: string) => Promise<T>
```

### 函数定义

```typescript
// 函数返回值明确标注
async function getSceneById(id: string): Promise<Scene | null> {
  // ...
}

// 使用箭头函数
const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
  // ...
}
```

### 枚举使用

```typescript
// 优先使用联合类型替代枚举
type PracticeType = 'choice' | 'qa' | 'fill_blank'

// 如需使用枚举，使用const enum
const enum HttpStatus {
  OK = 200,
  BadRequest = 400,
  NotFound = 404,
  ServerError = 500
}
```

---

## 类型定义规范

### 全局类型 (src/types.ts)

```typescript
// Scene types
export interface Scene {
  id: string
  name: string
  description: string
  category: string
  difficulty: string
  duration: number
  tags: string[]
  dialogue: DialogueRound[]
  vocabulary: VocabularyItem[]
  createdAt?: string
  updatedAt?: string
}

// 对话内容项
export interface DialogueContent {
  index: number
  speaker: string
  speaker_name: string
  text: string
  translation: string
  audio_url: string
  is_key_qa: boolean
}

// 对话轮次
export interface DialogueRound {
  round_number: number
  content: DialogueContent[]
  analysis?: DialogueAnalysis
}

// 词汇项
export interface VocabularyItem {
  vocab_id: string
  type: string
  content: string
  phonetic: string
  translation: string
  round_number: number
  audio_url: string
  example: string
  example_translation: string
  example_audio_url: string
  difficulty?: string
}

// 测试相关
export interface TestResult {
  isCorrect: boolean
  score: number
  analysis: string
  suggestion: string
  userAnswer?: string
  correctAnswer?: string
}

// 开放式测试
export type Difficulty = 'easy' | 'medium' | 'hard'

export interface Role {
  id: string
  name: string
  description: string
  emoji: string
}

export interface Message {
  id: string
  role: 'assistant' | 'user'
  text: string
  timestamp: number
}

export interface PerformanceAnalysis {
  score: number
  fluency: number
  vocabulary: number
  accuracy: number
  summary: string
  strengths: string[]
  suggestions: string[]
}
```

### 数据库类型 (src/lib/db/schema.ts)

```typescript
// 使用Drizzle ORM的类型推断
export type Phrase = typeof phrases.$inferSelect
export type NewPhrase = typeof phrases.$inferInsert
export type PhraseExample = typeof phraseExamples.$inferSelect
export type NewPhraseExample = typeof phraseExamples.$inferInsert
export type Scene = typeof scenes.$inferSelect
export type NewScene = typeof scenes.$inferInsert
```

### API类型定义

```typescript
// API请求/响应类型应定义在API路由附近
// 或使用共享类型文件

interface ChatRequest {
  sceneId?: string
  conversation: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
  round: number
  maxRounds: number
}

interface ChatResponse {
  message: string
  audioUrl?: string
  isEnd: boolean
  round: number
}
```

---

## 导入顺序

```typescript
// 1. React/Next.js
import { useState, useEffect } from 'react'
import { NextRequest, NextResponse } from 'next/server'

// 2. 第三方库
import { motion } from 'framer-motion'
import { eq } from 'drizzle-orm'

// 3. 项目内部 - 绝对路径
import { db } from '@/lib/db'
import { Scene } from '@/types'
import { Button } from '@/components/Button'

// 4. 相对路径
import { utils } from './utils'
import styles from './styles.module.css'
```

---

## 数据访问

**唯一入口：`src/lib/db`。**

- 页面与路由一律 `import { sql } from '@/lib/db'`（或 `db`），不得自行 `neon(process.env.DATABASE_URL)`。裸写会绕过客户端的缓存策略，也会把连接配置散成十几份。
- `src/lib/db/index.ts` 的客户端必须带 `fetchOptions: { cache: 'no-store' }`。Next.js 14 会把 SQL 请求按 query 文本缓存进 Data Cache 并跨部署保留；缺这个参数时，数据更新后页面仍渲染旧值（真实事故：子场景数显示 0，同一份数据的 API 却是新值）。
- 数据层函数（`src/lib/db/*.ts`）读失败一律上抛；返回空集合只表示「库里确实是 0 条」，不表示查询失败。
- **缓存加在目录读取上，不加在 DB 客户端上。** 主题 / 场景 / 子场景 / 问答 / 练习题这类低频变更的只读数据，用 `src/lib/db/cache.ts` 的 `cachedCatalog` 包装（`unstable_cache`，默认 TTL 60s，可用 `CATALOG_CACHE_TTL_SECONDS` 覆盖，统一 tag `catalog`）：数据更新后最多延迟一个 TTL 自动生效；同一服务端进程内的写路径需要立即生效时调 `revalidateTag('catalog')`。不要靠改 `fetchOptions` 给 SQL 层开缓存——key 是 SQL 文本、不可控，且会把用户进度 / 作答这类易变数据一起缓存；带 `userId` 的查询一律不进 `cachedCatalog`。

---

## 错误处理

### API错误处理

```typescript
export async function GET(request: Request) {
  try {
    const data = await fetchData()
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching data:', error)
    
    // 返回结构化错误信息
    return NextResponse.json(
      { 
        error: 'Failed to fetch data',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    )
  }
}
```

### 客户端错误处理

```typescript
'use client'

import { useState } from 'react'

export function DataFetcher() {
  const [error, setError] = useState<string | null>(null)
  
  const fetchData = async () => {
    try {
      const response = await fetch('/api/data')
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      return await response.json()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    }
  }
  
  // ...
}
```

---

## 注释规范

### 文件头注释

```typescript
/**
 * 大语言模型调用模块
 * 统一封装GLM-4 API调用
 */
```

### 函数注释

```typescript
/**
 * 调用GLM-4模型
 * @param messages 消息列表
 * @param temperature 温度参数
 * @param maxTokens 最大token数
 * @returns 模型响应
 */
export async function callLLM(
  messages: Message[],
  temperature: number = 0.7,
  maxTokens: number = 1000
): Promise<LLMResponse> {
  // ...
}
```

### 行内注释

```typescript
// 验证必要的参数
if (!scene || !aiRole) {
  return NextResponse.json({ error: '缺少必要参数' }, { status: 400 })
}

// 生成语音（异步，失败不影响主流程）
let audioUrl: string | undefined
try {
  audioUrl = await generateSpeech(text)
} catch (error) {
  console.error('语音生成失败:', error)
}
```

---

## 相关文档

- [API接口文档](../03-api/api-endpoints-v1.0.md)
- [项目结构文档](../01-architecture/arch-project-structure-v1.0.md)
- [数据库设计文档](../01-architecture/arch-database-schema-v1.0.md)

---

---

## 多语言编码约定（按注册表扩展，当前 zh / en）

- **先分清三轴**：口语目标语固定英语；`locale` 只表示界面/解释支持语言。新增判定规则、评分或题目事实只能读 canonical 英文与结构字段，不读 overlay；overlay 只用于展示/解释。en 永不读/写英文译文 overlay。
- **显式 locale 贯穿**：服务端路由用 `resolveRequestLocale(request, body?.locale)`，对显式非法值返回 `invalidLocaleResponse`；数据层函数签名显式接收 locale，缓存 key 同时含 locale；客户端请求用 `getClientLocale()` 把 locale 放 query/body/header，不能靠 SSR cookie 时序猜。公共 HTTP 缓存仅在合法 `?locale=` 时允许，其余 `private, no-store`。
- **判定与哈希用整份真源**：校验 overlay 哈希时，传给 `localizationSource`/`loadUsableOverlays` 的必须是数据库原始行形状（保留 `phrase_id → phraseId` 等业务键），不要拿裁剪后的展示 DTO 计算或喂哈希。题目版本哈希覆盖整道 canonical 题目（含 `id/qaId/type/level`），不能只哈希 `content`；展示 DTO 不等于版本标识。做题记录过期时保留已发生事实的原始作答值，不能按新题面重新解释。兼容 `undefined` 与 `false` 时，`invalidExplicit !== undefined` 才表示“显式非法”，不能写 `!invalidExplicit`。
- **AI 回写不得覆盖更可信来源**：运行时词条生成先判断当前支持语言的有效 overlay / canonical definition 来源，不能仅看词是否存在就短路；写 overlay 只允许更新 `source='runtime'`，不覆盖人工/审核/LLM 行。模型生成的译文必须按 canonical 稳定文本/id 对齐并取真实 canonical id，不能信任模型的数组下标或自报 id；不匹配宁可丢弃。破坏性迁移先加只读守卫（记录存在、非空、兼容、稳定 id），并在单个事务内执行；应用脚本不得把 0010 拆成逐条自动提交。
- **反馈语言看来源，不看合并后的显示字段**：`localize*` 的缺译回退是为展示服务的（回退 canonical 英文）；机器生成/确定性反馈若带语言承诺，必须显式传经校验的 overlay 来源（如 attempts 读取层的 `feedbackExplanation`），不能让消费端凭 `questionContent.explanation` 猜语言，也不能把内部来源字段泄漏到 API。解析请求体之前的错误（限流 429、非法 JSON 400）拿不到 `body.locale`，客户端须同时在 query/header 带 locale；本仓库默认词卡客户端已照此实现。
- **视图而非原地改真源**：DB 读取 canonical 后经 `src/lib/i18n/merge.ts` 返回本地化副本；不要把 overlay 文本写回 canonical 行，不要把中文旧字段 `_cn` 加回 API/types。新增可本地化字段同时更新 canonical 投影 `content-hash.ts`、覆盖生成校验、merge 与哈希版本；改投影必须评估已有 overlay 失效策略。`en` 缺失回退英文 canonical，绝不回退 zh。
- **只加数据，不加语言分支（v1.22）**：`src/i18n/locales.ts` 的 `LOCALES` 是唯一语言配置源；行为差异用 `promptName` / `translatesTarget` / `dir` 表达，业务代码不写 `locale === 'zh'` / `=== 'en'` 或两套模板分支。英文是布局与通用回退目录：非英文 locale 可提供部分译文，缺键逐叶回退英文；但 `practice / runtime / replyIntent` 等命名空间目录必须是 nested JSON（`a.b.c` 对应对象层级，不是带点号的平铺 key）。新增独立功能目录在 `src/i18n/messages.ts` 的 `FEATURE_GROUPS`/`DEDICATED_NAMESPACES` 登记并补 key/命名空间绑定测试。
- **纯函数不读全局 locale**：教学判定、练习指导/复盘解释、回复意图角度等接受注入的 `TextTranslator`（`src/i18n/translator.ts`），标签/说明从当前 locale 的 `practice` / `replyIntent` 等目录读取；默认参数只允许英文 canonical translator 作为无 Provider/SSR/单测兜底，不按调用环境猜测语言。浏览器/网络错误在边界经 `runtime-messages.ts` 转稳定语义 key，已登记短语才进目录；原始诊断未知原样透传、不伪翻译。UI 文案在服务端组装进响应时（如 `angles[].title/hint`），面板只读数据，不复制服务端目录查表。
- **数据缓存不枚举语言**：`cachedCatalog(['topics'], loadTopics)` 返回的缓存函数以 locale 作为显式实参；Next 缓存 key 与库内 in-flight key 都包含实参，因此不要写 `{zh: cached[...], en: cached[...]}` 或 `Record<AppLocale,...>` 的读取映射，否则新增第三个 locale 会漏或为 undefined。目录 loader 保持纯参数，不在内部读 cookie/headers。
- **文案与 AI**：用户可见新文案进 `messages`（含 key 对齐、ICU 占位），不得在组件/路由硬编码中文；课堂反馈类 prompt 必用 `feedbackLanguageInstruction(locale)`，结构化输出（practice 判定说明、reply intent、逐句分析等）用稳定英文指令框架并只参数化注册表语言名/是否产译文；删除旧中文或英文硬约束，目标英文/例句/答案常量保持原样。`en`（`translatesTarget:false`）不生成目标句译文，但仍产出学习者解释；其他支持语言由目录/注册表扩展。确定性反馈优先结构化事实 + 消息模板，不把 LLM 自由文本当作跨语言可翻译真源。语音/评测的 lang 参数由 `TARGET_SPEECH` 校验，不能直接信任请求。
- **验证底线**：改动 overlay/缓存/判定边界要跑对应单测、`pnpm verify`、`pnpm check:boundary`、`pnpm test:docs` 与 `pnpm build`，涉及页面/切换做 zh/en 浏览器实测；日志/脚本/备份放 `.temp`，不写生产库。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.25 | 2027-01-01 | 身份规则 3.5 更新为登录一期口径：`getCurrentUser()` 解析 Better Auth 会话、未登录 401 `UNAUTHORIZED` 且不回退 `local-default`；个人数据 API 统一 `withAuth`，学习路由闸门统一 `requireLoginOrRedirect`，`authClient` / 服务端 auth 配置各只一处且服务端不进客户端包 | AI |
| v1.23 | 2026-12-29 | 补充异步缓存的 locale 代次边界约定：切语言/clear 后旧请求的结果、异常、清理不得污染新代；同步 `useWordLookup` 已迁至纯 L0 `lookup-session.ts` 的示例与回归位置 | AI |
| v1.24 | 2026-12-29 | 校正词表缓存 `version` / locale 换代语义表述：通知计数用于缓存状态变化，locale 切换由同步换代后的新 memo 对象触发重算 | AI |
| v1.22 | 2026-12-29 | 多语言可扩展性编码约定：注册表驱动不写语言分支、英文回退/独立 nested 命名空间、纯函数注入 TextTranslator、运行时语义映射、目录缓存实参携带 locale 避免枚举 | AI |
| v1.21 | 2026-12-29 | 第二轮评审收尾：非英语反馈只信显式 overlay 来源而非展示合并回退，内部来源字段不出 API；请求体解析前错误需 query/header 带 locale 的客户端约定 | AI（复核第二轮独立评审） |
| v1.20 | 2026-12-29 | 多语言编码约定增补：原始行整行哈希与 `!== undefined`、过期作答保留原始事实、AI 回写 provenance 与稳定文本对齐、不覆盖人工/LLM overlay、破坏性迁移只读守卫与单事务边界 | AI（复核独立评审修复） |
| v1.19 | 2026-12-28 | 新增多语言编码约定：三轴分离、显式 locale 贯穿与缓存私有边界、canonical/overlay 视图与哈希联动、文案进消息目录、AI 反馈语言指令与英语目标固定、验证硬底线 | AI |
| v1.18 | 2026-12-23 | 新增「视觉：颜色、字号与层级」六条硬约束：颜色只能引用 `:root` token（`tailwind.config.js` 旧色阶降为过渡层）、`var(--x)` 必须先确认定义过、一屏一个墨胶囊、余烬橙只标「现在」、层级靠字号/字族/发丝线、页面装配 `src/components/ui/` 原语而非内联样式串；并补一条「改文件不得整份重排」（本仓库混用 LF/CRLF，整份重写会让 diff 变成全文改动）；`阅读时间` 16→18 分钟 | AI |
| v1.17 | 2026-12-18 | 「数据访问」补缓存分层：DB 客户端保持 no-store，目录只读数据走 `src/lib/db/cache.ts` 的 `cachedCatalog`（TTL 默认 60s、tag `catalog`、`CATALOG_CACHE_TTL_SECONDS` 可覆盖）；用户进度/作答查询不得缓存 | AI |
| v1.16 | 2026-12-18 | 新增「数据访问」：DB 唯一入口 `src/lib/db`，客户端必须 `fetchOptions.cache='no-store'`；页面/路由不得裸写 `neon()`。根因是 Next 14 把 SQL 的 fetch 请求也按 query 文本缓存进 Data Cache 且跨部署保留（子场景数显示 0 的事故） | AI |
| v1.15 | 2026-12-14 | 音频层约定：播放实现只能有一份（L0 `speech-player`），播放状态机只能有一份（L1 `useAudioPlayback`），按钮只能有一个形态（L2 `AudioButton`）；页面不得持有 `audioRef`/`playingUrl`，也不得用两个布尔表达四态。示例文件名随 `useAudio` 删除改为 `useAudioPlayback.ts` | AI |
| v1.14 | 2026-12-12 | 新增 §3.6「不要手写字段清单 + 依赖数组的双份镜像」：装配件直接 `const ctx: Ctx = host` 赋值，漏字段才能变成编译错误。来源是 `VocabHost` 漏 `activeKey` 导致「点开过的词永远蓝着」——同一形态在本项目已第三次出现 | AI |
| v1.13 | 2026-12-12 | 新增 3.5「身份只能来自库里的一条记录」：cookie/请求参数只能当归因，不得进鉴权条件；复习册归属改 `user_id` | AI |
| v1.12 | 2026-12-12 | 补 2.1「查词走 Token 不走裸字符串」；第 2 条补「不得再写第四遍 normalizeKey」的历史（L1 曾手写同一条正则） | AI |
| v1.11 | 2026-12-12 | 新增「单词查词与复习册」四条约定：① 可点词的句子只有 `ClickableText` 一个入口（12 个渲染点，三件套收在一处）；② `normalizeKey` 必须与 ECDICT `sw` 及 `import_vocab.py` 的 `norm()` 三处同构，否则「库里有的词点开说没收录」；③ 以 ref 为存储的 Hook 返回对象必须带 `version` 版本信号（`useWordLookup` 缺它导致词卡永远转圈）；④ 消费 `translation` 一律走 `splitSenses`（ECDICT 义项分隔符「真实换行 + 字面量反斜杠 n」两种并存） | AI |
| v1.10 | 2026-12-12 | 「依赖方向与消息级能力」新增第 8 条机械规则：语义组件不得发请求、不得持有播放实现（`src/components/**` 禁 `fetch(` / `new Audio(` / `playAudioUrl`）。`boundary-check.sh` 扫描根同步由 `components/chat` 扩到 `components`——只扫子目录时新目录天然免检，规则看着在、实际只覆盖一处 | AI |
| v1.9 | 2026-12-12 | 「依赖方向与消息级能力」节末补「写回守卫三件套」：`cache` / `inflight` / `epoch` 各管一段，说明 `Set<id>` 记作废为何会在「撤销后重新加载」时复活旧请求；挂 `P-21` 与 `ARCH-035` | AI |
| v1.8 | 2026-12-12 | 「依赖方向与消息级能力」补齐本轮架构优化收敛后的四条机械规则：页面不得自持消息数组真源（`useState<UiMessage` / `setMessages(`）、页面不得直接渲染气泡（走 `MessageList`）、消息面板挂载唯一（只 `MessagePanels.tsx`）、组件不得自带第二份缓存（`new Map<` / `useRef<Map<`）；四条已进 `boundary-check.sh`，清单对应 `ARCH-028..034`。理由：机制抽到 L1/L3 之后，「页面又接一份」不报错、无类型差异，只有 grep 能拦 | AI |
| v1.7 | 2026-12-12 | 新增「依赖方向与消息级能力」：共享件不得反向 import 页面、chat 内核不得依赖 React 组件、页面不得直接请求句子分析/意图接口（三条已进 boundary-check）；评审约定补「新能力只能落成宿主 + 插件」「插件不得自带第二份缓存/失败集合」 | AI |
| v1.6 | 2026-12-11 | 补一条：「撤销后不做重生成」——用户要重说就在输入框直接发一次，不额外造一个会发请求的按钮（它还要带寿命、单飞、失败回滚三条约束）。连带约定：撤销回填只在键盘输入态发生，语音态不回填（那里输入框是按住说话替身，写进去看不见且会被识别覆盖）；store 侧只有 `removeFromTurn` 一个截断入口，预览不再单独读「最后一轮」 | AI |
| v1.5 | 2026-12-11 | 补一条独立约定：「协议轮次」不是「界面轮次」。账本 `turnCount` 只数 success（发给服务端的字段），界面「第几轮」是 user 消息条数（含 failed/aborted），两者只在无失败轮时相等；混用会让撤销从错误轮次开始删。规则：进 `splitAtTurn` 的 `turnIndex`、`UndoLastTurnControl` 的 `targetTurn/removingTurns`、任何「共几轮」文案一律用 `buildTurnIndex(...).size` / `countUserTurns(...)`。同时更新两处既有约定：单轮原语清单删掉 `splitLastTurn`（已删除，末轮 = `splitAtTurn(messages, countUserTurns(messages))`）| AI |
| v1.4 | 2026-12-11 | 「有状态回退」补任意轮次约定：多轮截断必须一次整段完成（不得循环调单轮版本，否则订阅者看到中间态、失败即分叉）、回滚形态只有「removed 整体放回」、被删轮次要逐项清理（AI 页按消息 id / 练习页按转写文本 discard 语音缓冲）；新增「轮次坐标只有一份」（`buildTurnIndex` 两页共用，入口按轮次号而非「是不是最后一条」）| AI |
| v1.3 | 2026-12-11 | 修正回退约定的代际令牌示例：删掉已废弃的 `regenerateToken`（两页 ref 已随 R1 修复删除），只保留 `speechEpoch` / `isDead` | AI |
| v1.2 | 2026-12-11 | 新增「有状态回退（撤销 / 重新生成）」约定：回退必须经能力层（`chat/undo-turn.ts` / `useCoverageLedger` / `ConversationStore`）、页面不得直接 slice messages、晚到异步必须带消息 id 或代际令牌；派生量只能从剩余记录重放重建、禁止减法。标注为评审约定，不进 boundary-check | AI |
| v1.1 | 2026-02-24 | 补充类型定义规范、错误处理规范、注释规范 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
