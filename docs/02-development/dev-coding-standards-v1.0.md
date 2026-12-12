# 语习集 - 编码规范

> 版本: v1.10
> 最后更新: 2026-12-12
> 优先级: P1
> 阅读时间: 16分钟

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
- [错误处理](#错误处理)
- [注释规范](#注释规范)

---

## 命名规范

| 类型 | 规范 | 示例 |
|------|------|------|
| React组件 | PascalCase | `SceneDetailClient.tsx` |
| Hooks | camelCase + use | `useAudio.ts` |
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

以下两条是**评审约定**（不进脚本，靠 review 把关）：

- **新消息级能力只能落成「宿主 + 插件」**：状态由 `useMessageActions` / `message-resource` 持有；页面只声明 `intentEnabled` / `onRequestAnalysis` / `analysisUsable` 这类「页面才知道的事」。
- **插件不得自带第二份缓存或失败集合**：失效统一按消息 id；晚到结果必须带身份判断。插件契约见 `docs/05-components/ui-shared-components-v1.0.md` 的「插件契约」一节。

**为什么后四条要进脚本（v1.8）**：它们是本轮架构优化的产物——机制已经抽到 L1/L3，页面只剩接线。此时「又接了一份」不会报错、不会有类型差异，只会让两页慢慢长得不一样；评审靠人眼也拦不住，因为 diff 看起来完全正常，只有 grep 能拦。对应清单条目是 `ARCH-028..034`。

**写回守卫三件套（v1.9）**：上面第 4 条的「带身份」经常被实现成 `Set<id>` 记作废，这是错的——`forget('m1')` 之后又 `load('m1')`，为了让新请求能写回必须清标记，一清，**旧的在途请求也重新获得写回权**，晚到的成功就会盖掉新结论。正确形态是三件事各管一段：`cache`（已得结论）、`inflight`（在途去重）、`epoch`（每次 load/forget 自增的请求代号，写回前只认自己那一次）。参考实现 `src/lib/chat/message-resource.ts:59-119`；原则见 `P-21`，清单见 `ARCH-035`。同类形态还有 `src/lib/scene-learning/audio-bytes.ts` 的 `generation`。

---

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

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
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
