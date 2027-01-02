# 语习集 - API接口文档

> 版本: v2.40
> 最后更新: 2027-01-02
> 优先级: P1
> 阅读时间: 30分钟

---

## 文档简介

本文档详细定义语习集项目的所有API接口，包括请求/响应格式、错误码说明及使用示例。

---

## 目录

- [接口概览](#接口概览)
- [通用规范](#通用规范)
- [主题API](#主题api)
- [场景API](#场景api)
- [短语API](#短语api)
- [开放式测试API](#开放式测试api)
- [音频API](#音频api)
- [语音识别API](#语音识别api)
- [发音评估API](#发音评估api)
- [单句分析API](#单句分析api)
- [地道表达API](#地道表达api)
- [翻译API](#翻译api)
- [跟读评测API](#跟读评测api)
- [填空测试API](#填空测试api)
- [情景再现评测API](#情景再现评测api)
- [子场景API](#子场景api)
- [练习作答API](#练习作答api)
- [单词API](#单词api)
- [错误码](#错误码)

---

## 接口概览

| 模块 | 基础路径 | 说明 |
|------|----------|------|
| 主题 | `/api/topics` | 主题列表、主题详情（L2 主题层） |
| 字典 | `/api/dictionaries` | 枚举字典（场景分类 / 场景难度）：key → 展示文案映射，前端统一经 `useDict()` 消费 |
| 场景 | `/api/scenes` | 场景列表、详情、场景级练习配置派生（`practice-content`） |
| 短语 | `/api/phrases` | 短语列表、详情 |
| 开放式测试 | `/api/open-test` | 对话初始化、流式对话（SSE）、分析、语音生成 |
| 音频 | `/api/audio` | 音频代理、语音生成 |
| 语音识别 | `/api/speech` | 流式识别（会话分片 / duplex 双形态）、整段识别、发音评估（Azure Speech SDK，含音素级反馈） |
| 单句分析 | `/api/utterance-analysis` | 自由练习单句语义/表达纠错分析 |
| 地道表达 | `/api/expression-alternatives` | 按需生成"学习更多地道表达"的替代表达 |
| 回复意图 | `/api/reply-intent` | 分析 AI 回复的提问意图，给多角度回复建议 |
| 翻译 | `/api/translate` | 英文对话气泡翻译成中文 |
| 跟读评测 | `/api/shadowing` | 发音评测（Microsoft Speech SDK） |
| 填空测试 | `/api/fill-blank` | 填空题评估 |
| 情景再现评测 | `/api/guided-roleplay` | 情景再现题评测（GLM-4-Flash） |
| 子场景 | `/api/sub-scenes` | 子场景详情（每条 qa 自带 `vocabulary` / `alternatives`）、练习题（读取）、AI对话、复盘后处理 |
| 练习作答 | `/api/practice`、`/api/sub-scenes/[subSceneId]/practice/attempts` | 作答判定（含跳过落库）、复盘作答明细（需登录） |
| 登录认证 | `/api/auth` | Better Auth 端点（邮箱 OTP、Google OAuth 回调、会话查询/登出） |
| 单词 | `/api/vocab` | 批量查词、AI 释义、复习册增删查（个人数据需登录；身份来自会话解析出的 `userId`，不接受客户端传入用户标识） |

---

## 通用规范

### 请求格式

- 所有请求和响应均使用 JSON 格式
- 字符编码：UTF-8
- 时间格式：ISO 8601

### 响应结构

```typescript
interface ApiResponse<T> {
  data?: T           // 响应数据
  error?: string     // 错误信息
  details?: string   // 详细错误说明
}
```

### 分页参数

列表接口支持以下分页参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| page | number | 否 | 1 | 页码，从1开始 |
| pageSize | number | 否 | 10 | 每页数量，最大100 |

分页响应结构：

```typescript
interface Pagination {
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
  hasMore: boolean
}
```

### 缓存与共享取数（L0）

- 纯目录接口 `GET /api/scenes`、`GET /api/topics`、`GET /api/topics/[id]` 的成功响应统一带 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`，与服务端 `cachedCatalog`（`CATALOG_CACHE_TTL_SECONDS=60`，tag `catalog`，同 key 在途去重）同口径；含用户进度的 `GET /api/scenes/[id]/sub-scenes` 仍 `no-store`，不跨用户共享。
- 多条路径复用同一 L0 取数，消除双份 SQL：`/api/topics` 与 `/api/topics/[id]` 分别共用 `getTopicsPage` / `getTopicData`（与 `app/topic/[topicId]/page.tsx`），`/api/scenes` 共用 `getScenesPage`，`/api/sub-scenes/[subSceneId]` 与 `/api/sub-scenes/[subSceneId]/practice` 共用 `getSubSceneDetail` / `getSubScenePractice`（与 `/train` Server Component 首屏注入）。

### 鉴权（0011 接入登录后）

身份来自 Better Auth 会话（签名 cookie + `auth_sessions` 表），由 `src/lib/vocab/server/identity.ts` 的 `getCurrentUser()` 解析；**未登录不回退 `local-default`**。不接收客户端传入的用户标识，`deviceId` 仍只是归因。

| 类别 | 端点 | 要求 |
|---|---|---|
| 公开 | `/api/topics*`、`/api/scenes`、`/api/scenes/[id]`、`/api/dictionaries`、`/api/phrases*`、`/api/vocab/lookup`、`/api/audio*` | 无需登录（目录/浏览内容、公开查词、内容音频） |
| 认证 | `/api/auth/*`（`/api/auth/[...all]`） | Better Auth 自行校验/限流（OTP 发信 60s/5 次落库计数，登录尝试 3 次）；0012 起外部 `/api/auth/admin/*` 一律 403 `ADMIN_FORBIDDEN`，禁用动作只允许服务端调用 `auth.api.banUser/unbanUser` |
| 需管理员 | `GET /api/admin/overview`、`GET /api/admin/users`、`PATCH /api/admin/users/[id]/status` | 在 `withAuth` 之上 `requireAdmin`，非 admin 返回 `403 { error, code: 'ADMIN_FORBIDDEN' }` + `private, no-store`；管理后台为纯中文 PC 页面，错误文案不接多语言 |
| 需登录（个人数据） | `GET/POST /api/vocab/book`、`GET /api/vocab/book/keys`、`DELETE /api/vocab/book/[sw]`、`POST /api/vocab/explain`、`POST /api/practice/attempt`、`GET /api/scenes/[id]/sub-scenes`、`GET /api/sub-scenes/[subSceneId]/practice/attempts` | 无会话返回 `401 { error, code: 'UNAUTHORIZED' }`，`Cache-Control: private, no-store`；`error` 按请求 locale 本地化（`server.api.auth.unauthorized`），`code` 稳定 |
| 需登录（学习 / LLM / 语音） | `GET /api/scenes/[id]/practice-content`、`GET /api/sub-scenes/[subSceneId]`、`GET /api/sub-scenes/[subSceneId]/practice`、`POST /api/sub-scenes/[subSceneId]/{ai-dialogue,review,speaking-practice}`、`POST /api/sub-scenes/evaluate-speaking`、`POST /api/open-test/{initiate,chat,continue,analyze,conversation-analysis,speech,speech/warmup}`、`GET /api/open-test/audio/[id]`、`POST /api/translate`、`POST /api/expression-alternatives`、`POST /api/reply-intent`、`POST /api/utterance-analysis`、`POST /api/fill-blank/{evaluate,evaluate-pattern}`、`POST /api/guided-roleplay/evaluate`、`POST /api/shadowing/evaluate`、`POST /api/speech/{recognize,pronunciation-assessment}`、`GET /api/speech/recognize`、`GET/POST /api/test/role-play` | 同上：路由入口统一 `withAuth`，无会话 401 `UNAUTHORIZED` + `private, no-store`；各小节错误表不再重复列 401 行 |

> **API 层拦截边界**：除上表「公开」与「认证」外，`src/app/api/**` 下的路由全部由 `src/lib/auth/api-guard.ts` 的 `withAuth` 包装（单测 `auth-contract.test.ts` 静态校验全目录，防新增路由漏加）。页面闸门只是 UX 引导，真正的登录校验在 API 与 server layout 两层分别兜底；游客可浏览目录/大纲/示范对话（服务端直接读库），任何学习/LLM/语音/个人数据接口都必须带有效会话。

**页面侧**：未登录可浏览 `/`、`/scene`、`/scene/[id]/overview`、`/vocab-book`、`/profile` 与示范对话 `/demo`；进入学习路由（`/learn`、`/train`、`/dialogue`、`/open-practice/*`）时由 server layout 闸门 307 到 `/[locale]/login?next=...`，登录后回跳原目标。登录页为独立页面 `/[locale]/login`（邮箱 OTP + Google，Google 未配置对应环境变量时不展示按钮）。

---

## 登录认证API（`/api/auth/[...all]`，Better Auth 1.3.34）

由 `src/app/api/auth/[...all]/route.ts` 用 `toNextJsHandler(auth)` 挂载，请求/响应形状遵循 Better Auth 协议（`{ data, error }` / 重定向），不在本文件逐条复刻。实际使用的前端入口：

| 动作 | 客户端调用 | 对应端点 |
|---|---|---|
| 发送登录验证码 | `authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' })` | `POST /api/auth/email-otp/send-verification-otp` |
| 验证码登录/注册 | `authClient.signIn.emailOtp({ email, otp })` | `POST /api/auth/sign-in/email-otp` |
| Google 登录 | `authClient.signIn.social({ provider: 'google', callbackURL, errorCallbackURL })` | `POST /api/auth/sign-in/social` → 回调 `GET /api/auth/callback/google` |
| 读取会话 | `authClient.useSession()` | `GET /api/auth/get-session` |
| 登出 | `authClient.signOut()` | `POST /api/auth/sign-out` |

服务端约束（`src/lib/auth/server.ts`）：

- 仅启用 `emailOTP`（`otpLength: 6`、`expiresIn: 300`、`allowedAttempts: 3`、`storeOTP: 'hashed'`，仅接受 `type: 'sign-in'`）与 Google OAuth（`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` 同时存在时注册）；`emailAndPassword.enabled = false`；一期不接微信。
- 验证码发送由 `sendVerificationOTP` 调用 `src/lib/auth/email.ts`（Resend 免费额度，失败显式抛错返回登录页）；发信 await 完成，不 fire-and-forget。
- `rateLimit`：`storage: 'database'`（落 `auth_rate_limits` 表，跨 Vercel 实例共享，避免内存限流各算各的），默认 10s/100 次，`/email-otp/send-verification-otp` 60s/5 次；`callbackURL` / `errorCallbackURL` 等相对路径由 Better Auth 校验，仅允许站内路径。
- 环境变量：`BETTER_AUTH_SECRET`、`BETTER_AUTH_URL`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`RESEND_API_KEY`、`AUTH_EMAIL_FROM`（可选 `AUTH_TRUSTED_ORIGINS`）；`WECHAT_*` 二期预留，本期不读。

---

## 主题API

主题（topics）是信息架构的第二层：`分类 → 主题 → 场景`。主题页用下面的接口组织场景列表。

### GET /api/topics

获取主题列表，支持按分类筛选和分页。

#### Query参数

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `category` | string | 否 | - | 按分类 **key** 筛选（`travel`/`food`/`shop`/`service`/`transit`/`social`，值域见 `GET /api/dictionaries?type=scene-category`）；传 `all`、空串或不传则返回所有；其余值（含旧中文「全部」）返回 400 `INVALID_CATEGORY` |
| `page` | number | 否 | 1 | 页码，从1开始 |
| `pageSize` | number | 否 | 20 | 每页数量，最大100 |

#### 响应示例

```json
{
  "data": [
    {
      "id": "travel.airport",
      "name": "机场与航班",
      "category": "travel",
      "level": "L2",
      "coverImage": null,
      "order": 1,
      "sceneCount": 2
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "totalCount": 4, "hasMore": false }
}
```

> `category` 是字典 key，不是展示文案；前端用 `useDict().t('scene-category', category)` 翻译。`pagination` 实际返回 `page`/`pageSize`/`totalCount`/`hasMore`。
>
> 错误码：`category` 非字典 key 且不是 `all`/省略时返回 400 `{ error, code: 'INVALID_CATEGORY', details: { category } }`（不静默返回空数组）；数据库/查询失败返回 500 `{ error, code: 'TOPICS_LOAD_FAILED' }`。
>
> 成功响应带 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`；取数走 L0 `getTopicsPage`（count 与 rows 并行，统一 `cachedCatalog` 60s TTL）。

### GET /api/topics/[id]

获取主题详情，包含该主题下的场景列表（按 `order` 排序）。

#### 路径参数

| 参数 | 说明 |
|------|------|
| `id` | 主题ID |

#### 响应示例

```json
{
  "topic": { "id": "travel.airport", "name": "机场与航班", "category": "travel", "level": "L2", "description": "..." },
  "scenes": [
    {
      "id": "travel.airport.1",
      "name": "机场值机与行李托运",
      "description": "...",
      "difficulty": "beginner",
      "order": 1,
      "subSceneCount": 0
    }
  ],
  "nextSceneId": "travel.airport.1"
}
```

> **字段值域**：`topic.category` 为字典 `scene-category` 的 key，`scenes[].difficulty` 为字典 `scene-difficulty` 的 key，接口只返回 key、不返回中文。
> **响应不再包含 `breadcrumb`**：面包屑是展示层结构，原实现把已翻译中文直接写进 `name`，前端无法区分 key 与文案；现由前端用 `t('scene-category', topic.category)` + `topic.name` 自行拼装。
> **共享取数与缓存**：与 `app/topic/[topicId]/page.tsx` 共用 L0 `getTopicData`（topic / scenes / subCounts 三条 SQL 并行，统一 `cachedCatalog`）；成功响应带 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`。

#### 错误码

| 状态码 | 说明 | `code` |
|--------|------|--------|
| `404` | 主题不存在 | `TOPIC_NOT_FOUND` |
| `500` | 服务端错误 | `TOPIC_LOAD_FAILED` |

---
## 场景API

### GET /api/scenes

获取场景列表。

#### 请求参数

**Query参数:**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| page | number | 否 | 页码，默认1 |
| pageSize | number | 否 | 每页数量，默认10 |
| category | string | 否 | 分类筛选：字典 `scene-category` 的 key（`travel`/`food`/`shop`/`service`/`transit`/`social`）；`all`、空串或不传为全部；其余值返回 400 `INVALID_CATEGORY` |
| search | string | 否 | 搜索关键词，匹配名称、描述、标签 |

#### 响应示例

```json
{
  "data": [
    {
      "id": "travel.airport.1",
      "name": "机场值机与行李托运",
      "category": "travel",
      "description": "在机场完成值机、选座与行李托运，顺利拿到登机牌",
      "difficulty": "beginner",
      "duration": 10,
      "tags": ["出国旅行", "机场与航班", "混合型"],
      "dialogue": [...],
      "vocabulary": [...],
      "createdAt": "2026-01-15T08:30:00Z",
      "updatedAt": "2026-01-15T08:30:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 10,
    "totalCount": 111,
    "totalPages": 12,
    "hasMore": true
  }
}
```

> 字段值域：`scene.category` 为字典 `scene-category` 的 key，`scene.difficulty` 为字典 `scene-difficulty` 的 key，前端用 `useDict().t()` 解析展示文案。
>
> 错误码：`category` 非法（非字典 key 且不是 `all`/空串/省略）返回 400 `INVALID_CATEGORY` + `details.category`；查询失败返回 500 `SCENES_LOAD_FAILED`。
>
> 取数走 L0 `getScenesPage`（count 与 rows 并行 + `cachedCatalog`），成功响应带 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`。

---

### GET /api/dictionaries

通用字典查询：返回枚举的 `key → 展示文案` 映射。分类与场景难度的展示文案**只在数据库 `dictionaries` 表维护**，前端所有枚举展示统一经字典 + `useDict().t(type, key, lang?)` 解析，不得在页面里再写一份中文映射表。

> 原 `GET /api/scenes/categories` 已删除（它聚合 `scenes.category` 却被当作主题 tab 用，且只返回中文）。场景列表页按字典快照的 key 顺序（`sort_order`）分区展示全部主题，当前不设顶部分类 tab；不要另建「分类列表」接口。

#### Query参数

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `type` | string | 否 | - | 字典类型白名单：`scene-category`（场景分类）/ `scene-difficulty`（场景难度，初/中/高三档）。省略返回全部条目；非法值返回 400，不静默给空数组 |
| `fresh` | string | 否 | - | 传 `1` 时响应头改为 `no-store`，绕开 CDN 缓存；供字典告警条的「重试」使用，避免 DB 仍故障时命中旧缓存假装恢复 |

#### 响应示例

```json
{
  "data": [
    { "type": "scene-category", "key": "travel", "zh": "出国旅行", "en": "Travel Abroad", "sortOrder": 1, "extra": {} },
    { "type": "scene-difficulty", "key": "beginner", "zh": "初级", "en": "Beginner", "sortOrder": 1, "extra": {} }
  ]
}
```

响应形状与 `ApiResponse<T>` 一致：成功只有 `data`，失败只有 `error` + `code`（不再多包一层 `grouped`，按 type 分组由前端 `groupEntries` 完成）。

#### 缓存

`Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=86400`；带 `?fresh=1` 时改为 `no-store, no-cache, must-revalidate`。布局层（`layout.tsx`）每次 SSR 预取一次快照（数据层另有 60 秒进程内缓存 + 4000ms 超时上界：只缓存成功结果、并发请求共享同一个在途 Promise 去重，`?type=` 也复用全量缓存），首帧即拿到全部文案；预取超时/失败时降级为构建期静态中文快照（`staticFallbackSnapshot()`，HC-002，DB 仍是唯一真源）+ 顶部告警条可重试（重试请求带 `fresh=1`，重试中横幅保留并显示「正在重新加载」）。

#### 错误码

| 状态码 | 说明 | `code` |
|--------|------|--------|
| `400` | `type` 不在白名单 | `INVALID_DICTIONARY_TYPE` |
| `500` | 字典加载失败（数据库错误，不返回空表） | `DICTIONARY_LOAD_FAILED` |

> `scene-difficulty` 只用于场景难度（`scenes.difficulty`）。语音练习的 `easy/medium/hard`（`open-test/speech` 的 `difficultyLevel`）与短语难度（`beginner/intermediate/advanced`）是不同语义，**不纳入本字典**。

---

### GET /api/scenes/[id]

获取场景详情。

#### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | 是 | 场景ID，如 `travel.airport.1` |

> `category` / `difficulty` 为字典 key（`scene-category` / `scene-difficulty`）；下方 `dialogue` / `vocabulary` 为已废弃的旧版字段形状，仅作历史参考。

#### 响应示例

```json
{
  "id": "travel.airport.1",
  "name": "机场值机与行李托运",
  "category": "travel",
  "description": "在机场完成值机、选座与行李托运，顺利拿到登机牌",
  "difficulty": "beginner",
  "duration": 10,
  "tags": ["出国旅行", "机场与航班", "混合型"],
  "dialogue": [
    {
      "index": 1,
      "round_number": 1,
      "speaker": "waiter",
      "speaker_name": "服务员",
      "text": "Welcome to our restaurant! Do you have a reservation?",
      "translation": "欢迎光临！您有预约吗？",
      "audio_url": "https://xxx.cos.ap-beijing.myqcloud.com/scene/daily_001/dialogues/daily_001_round1_waiter.mp3",
      "is_key_qa": true
    }
  ],
  "vocabulary": [
    {
      "vocab_id": "vocab_001",
      "type": "phrase",
      "content": "make a reservation",
      "phonetic": "/meɪk ə ˌrezərˈveɪʃn/",
      "translation": "预约",
      "audio_url": "https://xxx.cos.ap-beijing.myqcloud.com/scene/daily_001/vocabulary/daily_001_vocab1_phrase.mp3",
      "example": "I'd like to make a reservation for two.",
      "example_translation": "我想预约两个人的位置。",
      "example_audio_url": "https://xxx.cos.ap-beijing.myqcloud.com/scene/daily_001/vocabulary/daily_001_vocab1_example.mp3",
      "round_number": 1,
      "difficulty": "easy"
    }
  ],
  "createdAt": "2026-01-15T08:30:00Z",
  "updatedAt": "2026-01-15T08:30:00Z"
}
```

---


### GET /api/scenes/[id]/practice-content

获取场景级自主练习配置。配置完全由已有的 `scenes` / `sub_scenes` / `qa_pairs` 派生（纯函数 `src/lib/scene-learning/practice-content.ts` 的 `buildPracticeContent`），运行时不再让 LLM 现编配置回写 `scenes`，也不读已删除的 `scenes.practice_content_cache`；响应头 `Cache-Control: no-store`。

#### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | 是 | 场景ID |

#### 核心表达口径（2026-12-19 起）

核心词汇的唯一真源是每条 `qa_pairs.vocabulary`（`VocabularyItem[]`），不再读取已删除的 `sub_scenes.vocabulary`。路由按 `getQAPairsBySceneId(id)` 的顺序（`sub_scenes.order` → `qa_pairs.order`）处理：

1. 展平所有 qa 的 `vocabulary` 数组，只保留 `word.trim()` 非空的项；
2. 以 `word.trim().toLowerCase()` 为键去重，保留第一次出现的项；
3. 取去重后的前 **8** 条传给 `buildPracticeContent(scene, subScenes, qaPairs, vocabulary)`，拼进 `testContent.analysis` 的「核心表达：…。」；没有任何可用词汇时省略这一行。

其余派生规则：`roles` 取 `triggerSpeakerRole` 出现次数最多的对方角色扮演 AI，第二个角色给学习者；`suggested_opening` 取第一个 `dialogueMode === 'user_asks'` 且 `triggerText` 非空的 qa 的 `triggerText`，没有则留空不编造。

#### 响应示例

```json
{
  "scene": {
    "id": "daily_001",
    "name": "餐厅点餐",
    "category": "food",
    "categoryName": "餐饮美食",
    "difficulty": "beginner",
    "difficultyName": "初级",
    "description": "在餐厅完成点餐的英语表达"
  },
  "testContent": {
    "roles": [
      { "name": "服务员", "suggest": false, "description": "餐厅点餐场景里的服务员" },
      { "name": "顾客", "suggest": true, "description": "在餐厅点餐场景里办事的你" }
    ],
    "topic": "餐厅点餐",
    "analysis": "本场景包含 2 个环节：入座问候、点餐。核心表达：menu / order / recommend。对话中把每个环节都走一遍即可，不需要逐句背课文。",
    "description": "在餐厅完成点餐的英语表达",
    "scenario_context": "在餐厅完成点餐的英语表达 需要依次处理：入座问候、点餐。",
    "suggested_opening": "What do you recommend?"
  }
}
```

#### 响应字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `scene` | object | `id` / `name` / `category` / `difficulty` / `description` 来自 `scenes`；`category` / `difficulty` 是字典 key，`categoryName` / `difficultyName` 为服务端另解析的中文名（缺失回退 key）供角色选择页与 LLM 提示词直接使用 |
| `testContent.roles` | array | 两个角色：AI（`suggest:false`，出现最多的对方角色，默认 `对方`）与学习者（`suggest:true`，下一个角色，默认 `你`），`description` 由场景名与角色名拼出 |
| `testContent.topic` / `description` | string | 取 `scene.name` / `scene.description` |
| `testContent.analysis` | string | 环节列表 + 核心表达（来自上述 `qa_pairs.vocabulary` 去重汇总，最多 8 条）+ 走完每个环节的提示；无词汇时省略核心表达行 |
| `testContent.scenario_context` | string | 场景描述 + 需要依次处理的环节名 |
| `testContent.suggested_opening` | string | 第一个 `user_asks` 的 `triggerText`；没有则空字符串 |

#### 错误码

| 状态码 | 响应体 | 说明 |
|--------|--------|------|
| 404 | `{ "error": "场景不存在", "code": "SCENE_NOT_FOUND" }` | 场景不存在 |
| 404 | `{ "error": "场景暂无练习内容", "code": "NO_PRACTICE_CONTENT" }` | 场景下没有子场景 |
| 503 | `{ "error": "练习配置加载失败，请重试", "code": "PRACTICE_CONTENT_LOAD_FAILED" }` | 读取或派生失败 |

---

## 短语API

### GET /api/phrases

获取所有短语列表。

#### 响应示例

```json
[
  {
    "id": "phrase_001",
    "english": "make a reservation",
    "chinese": "预约",
    "partOfSpeech": "phrase",
    "scene": "餐厅",
    "difficulty": "初级",
    "pronunciationTips": "注意 reservation 的重音在第三音节",
    "audioUrl": "https://xxx.cos.ap-beijing.myqcloud.com/phrases/phrase_001.mp3",
    "createdAt": "2026-01-15T08:30:00Z",
    "updatedAt": "2026-01-15T08:30:00Z"
  }
]
```

---

### GET /api/phrases/[id]

获取短语详情（包含示例）。

#### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | 是 | 短语ID |

#### 响应示例

```json
{
  "phrase": {
    "id": "phrase_001",
    "english": "make a reservation",
    "chinese": "预约",
    "partOfSpeech": "phrase",
    "scene": "餐厅",
    "difficulty": "初级",
    "pronunciationTips": "注意 reservation 的重音在第三音节",
    "audioUrl": "https://xxx.cos.ap-beijing.myqcloud.com/phrases/phrase_001.mp3",
    "createdAt": "2026-01-15T08:30:00Z",
    "updatedAt": "2026-01-15T08:30:00Z"
  },
  "examples": [
    {
      "id": 1,
      "phraseId": "phrase_001",
      "title": "餐厅预约",
      "desc": "在餐厅预约座位的常用表达",
      "english": "I'd like to make a reservation for two at 7 PM.",
      "chinese": "我想预约晚上7点两个人的位置。",
      "usage": "用于电话或现场预约餐厅",
      "audioUrl": "https://xxx.cos.ap-beijing.myqcloud.com/phrases/examples/ex_001.mp3",
      "createdAt": "2026-01-15T08:30:00Z",
      "updatedAt": "2026-01-15T08:30:00Z"
    }
  ]
}
```

---

## 开放式测试API

### POST /api/open-test/initiate

初始化开放式对话测试。

#### 请求体

```typescript
interface InitiateRequest {
  sceneId?: string        // 场景ID（可选）
  testId?: string         // 测试ID（可选）
  scene: string          // 场景名称，如"餐厅"
  aiRole: string         // AI角色，如"服务员"
  userRole: string       // 用户角色，如"顾客"
  dialogueGoal: string   // 对话目标，如"点餐"
  difficultyLevel: 'Beginner' | 'Intermediate' | 'Advanced'
}
```

#### 响应示例

```json
{
  "message": "Welcome to our restaurant! What can I get for you today?",
  "audioUrl": "https://xxx.vercel.blob/audio_xxx.mp3",
  "isEnd": false,
  "round": 1
}
```

---

### POST /api/open-test/chat

继续对话交互。

#### 请求体

```typescript
interface ChatRequest {
  sceneId?: string
  testId?: string
  scene: string
  aiRole: string
  userRole: string
  dialogueGoal: string
  difficultyLevel: 'Beginner' | 'Intermediate' | 'Advanced'
  conversation: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
  round: number        // 当前轮数
  maxRounds: number    // 最大轮数
}
```

#### 响应示例

```json
{
  "message": "Sure! Would you like any drinks with that?",
  "audioUrl": "https://xxx.vercel.blob/audio_xxx.mp3",
  "isEnd": false,
  "round": 2
}
```

---

### POST /api/open-test/continue

流式角色扮演对话（SSE）。LLM 逐 token 生成，服务端实时推送；按句切分、逐句 TTS 与按序播放由客户端流水线负责。

#### 请求体

```typescript
interface ContinueRequest {
  conversation: Array<{ role: 'user' | 'assistant'; content: string }>
  difficultyLevel: string
  scene?: string
  aiRole?: string
  userRole?: string
  dialogueGoal?: string
  round: number
  maxRounds: number
}
```

#### 响应（text/event-stream）

```text
event: delta
data: Sure

event: delta
data: ! Would you like any drinks?

event: done
data: {"message":"Sure! Would you like any drinks?","isEnd":false,"isComplete":false,"round":3}
```

> `delta` 的 data 是原始文本（非 JSON 字符串）；`done`/`error` 的 data 是 JSON。每 15s 发送心跳注释行保持连接。

| 事件 | data 格式 | 说明 |
|------|-----------|------|
| delta | 原始文本 | AI 回复文本增量，逐字上屏并喂给切句器 |
| done | JSON | `{ message, isEnd, isComplete, round }`，round 为下一轮轮次 |
| error | JSON | `{ message }`，生成失败时发送 |

---

### POST /api/open-test/analyze

分析测试题目，提取场景、角色和对话目标。

#### 请求体

```typescript
interface AnalyzeRequest {
  topic: string         // 测试题目内容
  testId?: string       // 测试ID（用于缓存）
  sceneId?: string      // 场景ID
  sceneName?: string    // 场景名称
}
```

#### 响应示例

```json
{
  "scene": "餐厅",
  "roles": ["顾客", "服务员"],
  "dialogueGoal": "顾客向服务员点餐"
}
```

---

### POST /api/open-test/conversation-analysis

分析对话表现。

#### 请求体

```typescript
interface ConversationAnalysisRequest {
  conversation: Array<{
    role: 'user' | 'assistant'
    content: string
  }>
  scene: string
  aiRole: string
  userRole: string
  dialogueGoal: string
}
```

#### 响应示例

```json
{
  "score": 85,
  "fluency": 80,
  "vocabulary": 85,
  "accuracy": 90,
  "summary": "整体表现良好，能够完成点餐对话",
  "strengths": ["用词准确", "表达清晰"],
  "suggestions": ["可以尝试使用更多礼貌用语", "注意语速控制"]
}
```

---

### GET /api/open-test/audio/[id]

下载对话音频（TTS 合成结果）。

#### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| id | string | 是 | 音频 ID，形态 `<时间戳>_<序号>`；不符合 `^[0-9]+_[0-9]+$` 直接 404（同时挡住路径穿越） |

#### 成功响应头

| 头 | 值 | 作用 |
|----|----|------|
| Content-Type | `audio/mpeg` | 浏览器可直接喂给 `<audio>` |
| Accept-Ranges | `bytes` | 声明支持分段读取 |
| Cache-Control | `private, max-age=86400, immutable` | 同一 URL 只传一次；ID 可枚举，故不进共享缓存 |
| Content-Disposition | `inline; filename="speech_<id>.mp3"` | 直接播放，不按附件下载 |

#### Range 语义

- 单区间 `bytes=start-end` / `bytes=start-` / `bytes=-suffix` → **206**，带 `Content-Range` 与截断后的 `Content-Length`。
- `end` 越界钳位到 `total-1`；`start >= total`、`bytes=-0` → **416**（`Content-Range: bytes */<total>`）。
- 多段区间（含逗号）、语法非法、`start > end`、单位不是 `bytes` → **忽略 Range，按 200 全量返回**（RFC 9110 §14.2 要求不可解析的 Range 必须忽略）。

解析逻辑在 `src/lib/audio-range.ts`（纯函数 `parseByteRange(header, total)`），与路由解耦以便穷举单测。

#### 错误响应

| 状态 | 场景 | 缓存头 |
|------|------|--------|
| 404 | ID 非法 / 文件不存在 | `no-store` |
| 416 | 区间语法合法但不可满足 | `no-store` |

> 音频文件落在实例本地 `tmpdir()`。多实例 / Serverless 部署下实例之间不共享文件，换实例会 404——那是持久化问题，不是本路由的缓存问题。

---

### POST /api/open-test/speech

语音合成（TTS）。

#### 请求体

```typescript
interface SpeechRequest {
  text: string
  voice?: string              // 默认: "en-US-AriaNeural"
  difficultyLevel?: 'easy' | 'medium' | 'hard'  // 默认 'medium'；决定语速档位
}
```

> **`difficultyLevel` 的取值必须落在三档之内**。省略或空串按 `medium` 处理；给了三档以外的值（例如把界面上的 `beginner` 直接传进来）会返回 **400 `INVALID_DIFFICULTY`**，而不是静默回落到 `medium`——静默回落的代价是「难度选了没生效」这类问题永远没人发现。客户端侧用 `normalizeDifficultyLevel`（`src/lib/conversation/difficulty-classifier.ts`）先归一，不要用 `as` 强转：`as` 只骗编译器，运行时字符串不变。

#### 响应示例

```json
{
  "audioUrl": "https://xxx.vercel.blob/audio_xxx.mp3",
  "duration": 3.5
}
```

#### 错误响应

```json
{ "error": "Text is required", "code": "EMPTY_TEXT" }                              // 400 - text 为空
{ "error": "Invalid difficultyLevel: beginner", "code": "INVALID_DIFFICULTY" }     // 400 - 难度不在三档内
```

`code` 是给机器看的：客户端把失败原因记进朗读诊断账本（`tts-client` 的 `getSpeechFailure`），只有稳定标识才能检索——否则「非法难度导致的整段静音」会被记成一句不可检索的自然语言。

---

## 音频API

### GET /api/audio/proxy

音频代理服务，用于解决跨域问题。

#### Query参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| url | string | 是 | 原始音频URL |

---

### GET /api/audio

获取音频配置信息。

#### 响应示例

```json
{
  "cosBaseUrl": "https://your-bucket.cos.ap-beijing.myqcloud.com",
  "useProxy": true
}
```

---

## 单句分析API

### POST /api/utterance-analysis

自由 AI 练习中的单句即时分析：判断用户这一轮发言是否语义通过，并给出语法/地道度评价与更地道的表达建议。场景学习页的 AI 对话复用同一套分析规则。

#### 请求体

```typescript
interface UtteranceAnalysisRequest {
  userText: string                    // 用户本轮发言，必填
  sceneContext?: string               // 场景上下文
  aiMessage?: string                  // AI 上一轮发言
  conversationHistory?: { role: string; content: string }[]  // 最近对话历史
  pronunciation?: object              // 发音评估结果（可选，来自 /api/speech/pronunciation-assessment）
  pronunciationBasis?: 'self' | 'target'  // 发音对齐基准
  recordingUrl?: string               // 用户录音 URL
}
```

#### 响应示例

```json
{
  "id": "utt_xxx",
  "userText": "I want a taxi to the airport please.",
  "semanticPass": true,
  "expression": {
    "correct": true,
    "natural": false,
    "issue": "I want 显得直接",
    "betterExpression": "I'd like a taxi to the airport, please.",
    "explanation": "I'd like 更礼貌地道",
    "alternatives": []
  }
}
```

#### 错误响应

```json
{ "error": "userText is required" }   // 400 - 缺少 userText
```

> **关于 `expression.alternatives`**：本接口恒返回空数组。历史上这里曾要求模型同时生成"更地道的替代说法"，但那部分只在用户打开分析抽屉时才用得到，放在每轮必调的分析链路里既拖慢对话（多等 3-5 秒）又造成两份数据源打架。"学习更多地道表达"改由下面的 `/api/expression-alternatives` 按需生成，它是唯一的真源。

---

## 地道表达API

### POST /api/expression-alternatives

"学习更多地道表达"卡片的数据源。只在用户打开单句分析抽屉、且当前没有可用替代表达时按需调用一次。生成只依赖学生说了什么和交际目的，不依赖子场景 id，因此接口不挂在 `/api/sub-scenes` 下。

#### 请求体

```typescript
interface ExpressionAlternativesRequest {
  text: string    // 学生本轮发言，必填
  goal?: string   // 交际目的 / 场景目标，来自场景描述
}
```

#### 响应示例

```json
{
  "alternatives": [
    { "expression": "Do you have any rooms available tonight?", "scenario": "刚到前台、还没确定有没有空房时" },
    { "expression": "I was wondering if you have a room for tonight.", "scenario": "语气更委婉、想先探一下口风时" }
  ]
}
```

返回 2-3 条；若原句已经最自然，`alternatives` 为空数组。
`scenario` 是给学生看的中文旁白：服务端会校验，模型若返回英文场景说明（如 `Formal hotel check-in`），该字段直接置空，避免界面中英混杂。

#### 三态说明

前端卡片必须区分三种结果，不能合并成一个 loading：

| 状态 | 响应 | 界面 |
|------|------|------|
| 生成中 | 请求未返回 | "正在生成更地道的说法…" |
| 生成失败 | 5xx（502 无法解析 / 500 服务异常） | "没能生成，网络或模型暂时没响应" + 重试按钮 |
| 确实没有 | 200 + `alternatives: []` | "这句已经很自然了，没有更地道的替代说法" |

#### 错误响应

```json
{ "error": "text is required" }                  // 400 - 缺少 text
{ "error": "model returned unparsable content" }  // 502 - 模型返回无法解析
{ "error": "Failed to generate alternatives" }    // 500 - 服务异常
```

---

## 回复意图API

### POST /api/reply-intent

AI 回复气泡上「💡 分析」按钮的数据源。只在用户点开时按需调用一次，结果按消息 id 缓存在客户端。

**分工不是按页面划的，是按问题划的**：`/api/utterance-analysis` 分析**学习者说的一句**（语用/语法/表达），本接口分析 **AI 说的一条**（他在等什么、我可以怎么接）。翻译回答"对方说了什么"，本接口回答"对方想要什么"。

#### 请求体

```typescript
interface ReplyIntentRequest {
  aiText: string                     // 被分析的 AI 回复全文，必填
  history: { role: string; content: string }[]  // 该回复之前的历史（不含它自己）
  sceneContext?: string              // 场景语境（场景名 / 场景描述）
  userRole?: string                  // 学习者扮演的角色名
  aiRole?: string                    // AI 扮演的角色名
  dialogueGoal?: string              // 本轮交际目的
  difficultyLevel?: string           // 难度等级
  locale?: 'zh' | 'en'               // 可选：显式界面/解释支持语言；客户端默认应显式传
}
```

`locale` 只决定**解释语言**，不决定练习目标语。服务端用 `resolveRequestLocale(request, body?.locale)`：显式 query/body/header → cookie → `Accept-Language` → 默认 `en`；显式非法值（含空串）返回 400 `UNSUPPORTED_LOCALE`，错误文案按可解析语言取 `server` 目录，私有 `no-store`。客户端 `useReplyIntent` 的默认请求在 JSON body 显式带 `locale: getClientLocale()`（活动 locale 来自 `<html lang>`），不依赖旧 cookie 时序。

**历史窗口由客户端截好后送来**（L0 `buildReplyIntentRequest` → `selectHistoryWindow`，两端保留：开场白交代身份、末尾交代聊到哪）。服务端**不再截一次**——两边各截一次会让模型看到的上下文与页面看到的悄悄不一致。

服务端只做**长度兜底**，不做窗口语义：`MAX_HISTORY = 20` 条（超了保留首条 + 末尾 19 条，首条通常是开场白）、`MAX_CONTENT = 2000` 字符/条。这两条是防超长 prompt 打爆上下文，不是第二个截断策略——客户端的窗口决定"看到什么"，这里的上限只决定"最多能塞多少"。

#### 响应示例（`locale=zh`）

```json
{
  "aiTranslation": "您要热的还是冰的？",
  "summary": { "tag": "是非问句", "line": "他在等你确认温度。潜台词是「我马上就能做」。" },
  "angles": [
    {
      "key": "direct", "title": "直接回答", "hint": "直接回答问题",
      "examples": [{ "text": "Hot, please.", "translation": "热的，谢谢。" }]
    },
    {
      "key": "confirm", "title": "确认澄清", "hint": "先确认再回答",
      "examples": [
        { "text": "Sorry, hot or iced?", "translation": "抱歉，热的还是冰的？" },
        { "text": "Do you mean for here?", "translation": "你是指在这儿喝吗？" }
      ]
    },
    {
      "key": "expand", "title": "补充展开", "hint": "在回答上多补充一点",
      "examples": [{ "text": "Hot, with oat milk if you have it.", "translation": "热的，有燕麦奶的话加燕麦奶。" }]
    }
  ]
}
```

- `summary.tag` / `summary.line`：模型按当前支持语言生成的展示标签与解释（标签服务端截到 40 字符，解释截到 200 字符；截断是防长输出撑开面板的止损线）。`zh` 如以上示例；`en` 用清晰、学习者友好的英文解释交际意图，**不泄露固定机器键**。
- `aiTranslation`：仅在支持语言翻译英文目标内容时（注册表 `translatesTarget: true`，当前为 `zh`）是被分析 AI 英文原句的自然译文，截到 300 字符。`en` 界面时提示词明确要求**空串，不生成英文译英文**；解析层仍容错缺失→`''`（缺失不算失败，只有 `summary` 缺失/无效才算核心结论失败）。原句由客户端 store 从请求体回填为 `ReplyIntent.sourceText`，与 `aiTranslation` 配对：译文对应**这段文字**。
- `angles[].key` 只取四个固定枚举 `direct | confirm | expand | followup`；模型只产 `key` 与 `examples`，未知 key 在解析时丢弃；服务端保留至少 2 个有效角度。`angles[].title` / `angles[].hint` **不是模型自由生成，也不在面板查表**：路由用 `getServerT(locale, 'replyIntent')` 取得当前 locale 目录 translator，`parseReplyIntent(result.content, rt)` 按固定 key 填 `angles.<key>.title/hint`。目录是唯一文案真源，改用新语言只加翻译数据；面板仍只读响应里的 `title/hint`。
- `angles[].examples[]` 的 `text` 是可直接说出口的英文目标建议；`translation` 是当前支持语言的学习者解释（说明这句在此情境下传达什么，服务端截到 120 字符），**与英文建议同一次模型调用产出**，不事后调 `/api/translate`，避免多一次往返与缓存、或把策略意图翻成死板字面意思。`zh` 给中文解释；`en` 给英文解释性 note，不生成「英文译英文」；输出为空时客户端不渲染该辅助行。
- `examples[]` 元素兼容旧纯字符串：解析归一为 `{ text, translation: '' }`，句子仍可复制/朗读/发送，只是不显示额外解释行。UI 的 `data-testid`（`reply-intent-source-zh`、`reply-intent-example-zh`）是遗留稳定选择器名，不代表非中文界面还会显示中文。
- 响应不带 `id` 与原文：消息 `id` 与 `sourceText` 由客户端 store 回填（`RawReplyIntent → ReplyIntent`），`sourceText` 取自同一请求的 `aiText`。客户端共享 locale 的旧缓存由布局按 locale 重挂清理，不能拿切语言前的翻译结果给当前界面复用。

#### 闸门与错误响应

解析后必须满足「summary 非空 + 至少 2 个有效角度」，否则一律 502——**绝不 200 空壳**：那会让面板显示"他什么都没等"，把失败伪装成结论。错误的人类可读 `error` 取当前支持的 `server` 目录（随 `locale` 变化），调用方分支只认稳定 `code`：

```json
{ "error": "aiText is required", "code": "EMPTY_AI_TEXT" }                 // 400 - 缺少 aiText（英文默认目录）
{ "error": "model returned unparsable content", "code": "UNPARSABLE_MODEL_OUTPUT" } // 502 - 解析不出结构 / 角度不足 2 个
{ "error": "internal error", "code": "INTERNAL_ERROR" }                 // 500 - 服务异常
```

`code` 是给调用方分支用的稳定标识（`error` 是给人看的话术，措辞会改、`code` 不会）；上述英文默认文案取自 `messages/en/server.json` 的 `server.api.*`；`zh` 对应中文目录，未翻译键逐叶回退英文。服务端异常路径统一走 `console.error('[POST /api/reply-intent] 分析失败:', error)` 留痕——静默 500 会让"模型超时"和"代码抛错"在日志里长得一样。非法 JSON 在 try 捕获，语言只能从请求 URL/header/cookie 解析；客户端显式 body locale 不足以决定这种早期错误，默认实现同时在可解析的常规调用里由 cookie/正文保证一致。

#### 生成参数

`callLLMForScene('dialogue-generation', messages, 0.4, 1400)`。温度 **0.4**：这是"从固定策略里选"的收敛任务，0.7 会让四个角度互相串味；`maxTokens` **1400**（GLM 非推理模型，全为 content 预算）。v2.11 起由 900 提到 1400：双语后每句多一个解释字段，实测 600–900 token，900 会中段截断——表现是「最后一组缺 examples」而非报错，不容易看出是预算不够。系统提示是稳定英文指令框架，支持语言名取注册表 `promptName`（如 `Simplified Chinese` / `English`），是否要求译文取 `translatesTarget`；`english` 目标例句与 JSON 结构始终不变。

## 翻译API

### POST /api/translate

把 AI 对话气泡中的英文目标内容翻译成当前界面/解释支持语言，供学习者对照理解。请求体可带 `locale`（解析规则与 `/api/reply-intent` 相同）；`zh` 返回简体中文，`en`（目标语本身，不翻译英文到英文）直接返回 `{ "translation": "", "skipped": true }` 不调用模型。其他支持语言由注册表 `promptName` 驱动提示词并只返回译文。

#### 请求体

```typescript
interface TranslateRequest {
  text: string    // 待翻译英文，必填
}
```

#### 响应示例

```json
{
  "translation": "下午好，感谢您致电城市出租车服务中心。"
}
```

`locale=en` 或注册表 `translatesTarget=false` 的支持语言：
```json
{ "translation": "", "skipped": true }
```

#### 错误响应

```json
{ "error": "text is required" }                         // 400 - 缺少 text（英文默认目录）
{ "error": "Empty translation" }                        // 502 - 模型返回空（英文默认目录）
{ "error": "..." }                                      // 500 - 翻译服务异常（原始上游 message 直出，勿用作 UI 文案）
```

---

## 跟读评测API

### POST /api/shadowing/evaluate

对用户跟读录音进行发音评测，调用 Microsoft Cognitive Services Speech SDK 返回逐词评分。

#### 请求体

`Content-Type: multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| audio | File (Blob) | 是 | 用户录音文件，格式为原始 PCM（16kHz 单声道 16bit） |
| text | string | 是 | 目标文本（用于发音对比评测） |
| sampleRate | string | 否 | 采样率，默认 `16000` |
| channels | string | 否 | 声道数，默认 `1` |

#### 响应示例（成功）

```json
{
  "score": 82,
  "accuracyScore": 85,
  "intonationScore": 78,
  "wordFeedback": [
    { "word": "Welcome", "isCorrect": true, "score": 90 },
    { "word": "to", "isCorrect": true, "score": 95 },
    { "word": "our", "isCorrect": false, "score": 45 },
    { "word": "restaurant", "isCorrect": true, "score": 88 }
  ]
}
```

#### 响应字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| score | number | 综合得分（0-100） |
| accuracyScore | number | 发音准确度（0-100） |
| intonationScore | number | 语调评分（0-100） |
| wordFeedback | array | 逐词反馈列表 |
| wordFeedback[].word | string | 单词文本 |
| wordFeedback[].isCorrect | boolean | 是否发音正确（准确度 ≥ 60 为正确） |
| wordFeedback[].score | number | 该词得分（0-100） |

#### 错误响应

```json
{ "error": "缺少音频文件" }           // 400 - 缺少 audio 字段
{ "error": "缺少目标文本" }           // 400 - 缺少 text 字段
{ "error": "语音识别失败: ..." }      // 422 - SDK 识别失败
{ "error": "Azure Speech SDK 配置缺失..." } // 500 - 环境变量未配置
```

#### 依赖环境变量

| 变量名 | 说明 |
|--------|------|
| `AZURE_SPEECH_KEY` | Microsoft Azure 语音服务订阅密钥 |
| `AZURE_SPEECH_REGION` | Azure 服务区域，如 `eastasia` |

---

## 语音识别API

### 传输形态：为什么有两条路径

浏览器只在 HTTP/2+ 上允许 `fetch` 发送 `ReadableStream` 请求体；本地 dev（HTTP/1.1）直接 `TypeError: Failed to fetch`，一个字节都到不了服务端。所以识别接口同时提供两条路径，服务端共用同一套 Azure 识别器：

| 路径 | 触发条件 | 上行 | 下行 | 适用 |
|------|----------|------|------|------|
| duplex | `?stream=1` | 请求体即 PCM 流 | 同一响应 SSE | HTTP/2+（生产/CDN） |
| session | `?action=start/chunk/end` + `GET ?action=events` | 多次短 POST 分片 | 独立 SSE GET | HTTP/1.1 也能真流式（本地 dev） |

客户端（`src/lib/scene-learning/streaming-asr.ts`）默认使用 session 形态；`useSpeechRecognition` 在需要 PCM 或原生 API 不可用时切到它。

---

### 收尾策略：谁决定「这一轮说完了」

**结论：Azure 的 `final` 只代表「一个分段结束」，不代表「用户这一轮说完」；一轮的收尾由采集端的人声/静音判定决定。**

实测（同一条 8.1s 真语音，插入不同长度的句中停顿，比较是否在用户还没说完时就被定稿；满分 13 词）：

| 策略 | 400ms 停顿 | 700ms 停顿 | 1000ms 停顿 | 文本完整度 | 定稿延迟 |
|------|-----------|-----------|------------|-----------|---------|
| Azure 分段 400ms + final 后 800ms | ❌ 提前 5.5s | ❌ 提前 5.9s | ❌ 提前 6.3s | 2/13 | — |
| Azure 分段 800ms + final 后 800ms | ❌ 提前 4.8s | ❌ 提前 3.3s | ❌ 提前 5.4s | 2~8/13 | — |
| Azure 分段 1200ms + final 后 800ms | ❌ 提前 2.1s | ❌ 提前 3.0s | ❌ 提前 3.1s | 8/13 | — |
| Azure 分段 2000ms + final 后 800ms | ✅ | ✅ | ✅ | 13/13 | 1.2s |
| Azure 分段 3000ms + final 后 800ms | ✅ | ✅ | ✅ | 13/13 | 2.3s |
| Azure 900ms 出字 + 静音 1600ms 收尾（旧） | ✅ | ✅ | ✅ | **13/13** | **1.0s** |
| **Azure 900ms 出字 + 静音 1000ms / 句末标点 600ms（当前）** | ✅ | ✅ | ✅ | **13/13** | **0.6~1.0s** |

参数与职责（当前采用，见 `src/hooks/useSpeechRecognition.ts`）：

| 参数 | 当前值 | 职责 |
|------|--------|------|
| `asrEndpointMs` | 900 | 透传为 `segmentationMs`，只决定 Azure 多快给定分段 `final`（出字节奏） |
| `silenceTimeout` | 1000 | 采集端判定麦克风静音后，等多久把这一轮交给业务层（无句末标点，可能只是换气） |
| `sentenceSilenceTimeout` | 600 | 文本已以 `.!?。！？…` 收尾时的收尾窗口：标点就是"说完了"的信号 |
| 主动停止宽限 | 250 | 用户点停止后不等服务端端点检测（实测约 1.4s），本地用已有 final+半句定稿 |

为什么不能用 Azure 单独收尾：句中的自然停顿（0.4~0.7s）与「说完了」在 Azure 的端点检测里是同一个信号，阈值开到 1200ms 仍会在句中切段；要避免误切必须开到 2000ms 以上，代价是用户停下后要等 2s 才出 `final`、再 +800ms 才定稿。

---

### POST /api/speech/recognize?action=start

创建一个识别会话，返回会话 id。会话把「一条长连接」拆成「一个会话 + 多次短 POST + 一条 SSE GET」。

#### Query 参数

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `action` | string | 是 | - | 固定 `start` |
| `lang` | string | 否 | `en-US` | 识别语言 |
| `segmentationMs` | number | 否 | `800` | 断句静音阈值，服务端合法区间 100~5000；非法值回落默认 |
| `rate` | number | 否 | `16000` | 采集实际采样率，合法区间 8000~48000；非法值回落默认 |

#### 响应示例

```json
{ "id": "3f2a9c11-..." }
```

采样率必须由采集端上报真实值：`new AudioContext({ sampleRate: 16000 })` 只是请求，浏览器可以忽略（实测 48kHz）。按 16k 解释 48k 字节 = 时长变 1/3、音高变 3 倍，识别与发音评估结果都会错，而接口仍然 200。

---

### POST /api/speech/recognize?action=chunk&id={id}

追加一段 PCM。`Content-Type: application/octet-stream`，请求体是裸 PCM 字节（Int16 小端单声道）。

| 参数 | 位置 | 说明 |
|------|------|------|
| `id` | query | `start` 返回的会话 id |

```json
{ "ok": true, "bytes": 32768 }
```

错误：`404 { "error": "会话不存在或已过期" }`。会话空闲 30s（`SESSION_IDLE_TTL_MS`）由 sweeper 回收，每 10s 扫描一次；客户端收到 404 应视为整轮失败并停止继续上传，否则会雪崩式重试。

---

### POST /api/speech/recognize?action=end&id={id}

封口：关闭 pushStream，触发服务端收尾（`final` + `done` 仍会通过 SSE 回来）。

```json
{ "ok": true }
```

会话已被回收时返回 `{ "ok": true, "note": "会话已回收" }`（幂等，不报错）。收尾等待时长取决于本轮是否已出 `final`：已出则立即收尾，否则等 `segmentationMs + 400ms` 让 Azure 完成端点检测。

---

### GET /api/speech/recognize?action=events&id={id}

订阅会话事件（SSE）。必须先订阅再推音频，否则前几帧会丢。

| 事件 | data | 说明 |
|------|------|------|
| `started` | 无 | 识别器已启动 |
| `interim` | `{ transcript }` | 中间结果，仅用于实时字幕，**不能进正文** |
| `final` | `{ transcript }` | 一句已定稿 |
| `error` | `{ error }` | 识别失败，事件流随之关闭 |
| `done` | 无 | 本轮结束，事件流随之关闭 |

`done` / `error` 是终态，必须关流：不关的话客户端 `reader.read()` 永久挂起，每录一次泄漏一条连接（HTTP/1.1 同域上限 6 条，第 7 次全站卡住）。

---

### POST /api/speech/recognize（整段识别，兼容原有调用）

一次性上传整段 PCM，`recognizeOnceAsync` 返回最终文本。发音评估的降级路径会用它。

#### 请求体

`Content-Type: multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `audio` | File (Blob) | 是 | 裸 PCM（Int16 小端单声道），上限 10MB |
| `sampleRate` | string | 否 | 采集实际采样率，默认 `16000` |
| `lang` | string | 否 | 识别语言，优先于 query 的 `lang` |

#### 响应示例

```json
{ "success": true, "transcript": "Good morning." }
```

| 情况 | 响应 |
|------|------|
| 识别成功 | `200 { success: true, transcript }` |
| 未识别到语音 | `200 { success: false, transcript: "", error: "未识别到语音" }` |
| SDK 识别失败 | `422 { success: false, transcript: "", error }` |
| 缺少音频 / 超过 10MB | `400` |
| 密钥未配置 / 服务异常 | `500` |

---

## 发音评估API

### POST /api/speech/pronunciation-assessment

使用 Azure Speech SDK 的 Pronunciation Assessment 功能评估用户发音，返回准确度、流畅度、完整度评分及逐词反馈。

#### 请求体

`Content-Type: multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| audio | File (Blob) | 是 | 用户录音文件，格式为原始 PCM（16kHz 单声道 16bit） |
| referenceText | string | 是 | 目标文本（用于发音对比评测） |
| sampleRate | string | 否 | 采样率，默认 `16000` |

#### 响应示例（成功）

```json
{
  "success": true,
  "accuracyScore": 85,
  "fluencyScore": 78,
  "completenessScore": 90,
  "pronunciationScore": 84,
  "recognizedText": "Welcome to our restaurant",
  "wordFeedback": [
    { "word": "Welcome", "accuracyScore": 90, "errorType": "None", "offset": 0, "duration": 520, "phonemes": [{ "phoneme": "w", "accuracyScore": 92, "duration": 80 }] },
    { "word": "to", "accuracyScore": 95, "errorType": "None", "offset": 520, "duration": 180, "phonemes": [] },
    { "word": "our", "accuracyScore": 45, "errorType": "Mispronunciation", "offset": 700, "duration": 300, "phonemes": [] },
    { "word": "restaurant", "accuracyScore": 88, "errorType": "None", "offset": 1000, "duration": 700, "phonemes": [] }
  ]
}
```

#### 响应字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| success | boolean | 是否成功 |
| accuracyScore | number | 发音准确度（0-100） |
| fluencyScore | number | 流畅度（0-100） |
| completenessScore | number | 完整度（0-100） |
| pronunciationScore | number | 综合发音评分（0-100） |
| recognizedText | string | 识别的文本 |
| wordFeedback | array | 逐词反馈列表 |
| wordFeedback[].word | string | 单词文本 |
| wordFeedback[].accuracyScore | number | 该词得分（0-100） |
| wordFeedback[].errorType | string | 错误类型：`None` | `Omission` | `Insertion` | `Mispronunciation` |
| wordFeedback[].offset | number | 词在音频中的起始位置（毫秒，Azure 100ns tick ÷ 10000） |
| wordFeedback[].duration | number | 词的时长（毫秒） |
| wordFeedback[].phonemes | array | 音素级反馈列表（IPA 音素 + 准确度 + 时长），用于教练卡 |

#### 错误响应

```json
{ "error": "音频数据不能为空" }           // 400 - 缺少 audio 字段
{ "error": "目标文本不能为空" }           // 400 - 缺少 referenceText 字段
{ "error": "音频数据过大，请录制更短的内容" } // 400 - 音频超过 10MB
{ "error": "未识别到语音，请确保麦克风正常工作并大声说话" } // 422 - 未识别到语音
{ "error": "发音评估失败: ..." }      // 422 - SDK 评估失败
{ "error": "Azure Speech 密钥未配置" } // 500 - 环境变量未配置
{ "error": "发音评估服务不可用" } // 500 - 服务异常
```

#### 依赖环境变量

| 变量名 | 说明 |
|--------|------|
| `AZURE_SPEECH_KEY` | Microsoft Azure 语音服务订阅密钥 |
| `AZURE_SPEECH_REGION` | Azure 服务区域，如 `eastasia` |

---

## 填空测试API

### POST /api/fill-blank/evaluate

评估问答题答案（语义匹配）。

#### 请求体

```typescript
interface FillBlankEvaluateRequest {
  question: string              // 题目文本
  userAnswer: string            // 用户答案
  referenceAnswers?: Array<{    // 参考答案列表（可选）
    text: string
    description?: string
  }>
}
```

#### 响应示例

```json
{
  "isCorrect": true,
  "analysis": "回答准确，表达自然。",
  "suggestions": ["继续保持良好的学习习惯"]
}
```

---

### POST /api/fill-blank/evaluate-pattern

填空题（Pattern Drill）语义评测，调用 GLM-4-Flash 判断用户填写内容是否符合场景语境。

#### 请求体

```typescript
interface EvaluatePatternRequest {
  template: string        // 句型模板，含 ___ 占位符，必填
  userAnswers: string[]   // 用户填写的答案数组，每个占位符对应一项，必填
  referenceAnswer?: string  // 参考答案（可选）
  keywords?: string[]     // 关键词列表（可选）
  scenarioHint?: string   // 场景提示（可选）
}
```

#### 响应示例

```json
{
  "isCorrect": true,
  "referenceAnswer": "make a reservation",
  "semanticAnalysis": "用户填写的 'book a table' 与场景语境完全吻合，表达地道自然。",
  "feedback": "非常好！'book a table' 是餐厅预订场景中最常用的表达之一。"
}
```

#### 错误响应

```json
{
  "error": "缺少必要的参数",
  "details": "请提供句型模板(template)和用户答案(userAnswers)"
}
```

| 状态码 | 说明 |
|--------|------|
| 200 | 评测成功 |
| 400 | 缺少 template 或 userAnswers |
| 500 | LLM 调用失败 |

---

## 情景再现评测API

### POST /api/guided-roleplay/evaluate

情景再现题（Guided Role-play）评测，调用 GLM-4-Flash 从意图达成度、语言自然度、词汇使用等维度评估用户回答。

#### 请求体

```typescript
interface GuidedRoleplayEvaluateRequest {
  dialogueGoal: string          // 对话目标，必填
  userAnswer: string            // 用户回答，必填
  keywords?: string[]           // 关键词提示列表（可选）
  evaluationDimensions?: string[] // 评测维度列表（可选，默认：意图达成度、语言自然度、词汇使用）
}
```

#### 响应示例

```json
{
  "intentScore": 85,
  "naturalness": "表达自然流畅，符合日常口语习惯。",
  "vocabularyFeedback": "词汇使用准确，场景相关词汇运用得当。",
  "suggestions": [
    "可以尝试使用更多礼貌用语",
    "注意语速控制",
    "可以补充更多细节信息"
  ],
  "referenceExpression": "I'd like to check in two bags, please."
}
```

#### 响应字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| intentScore | number | 意图达成度评分（0-100） |
| naturalness | string | 语言自然度评价（中文） |
| vocabularyFeedback | string | 词汇使用评价（中文） |
| suggestions | string[] | 改进建议列表（中文） |
| referenceExpression | string | 参考英文表达 |

#### 错误响应

```json
{
  "error": "缺少必要的参数",
  "details": "请提供对话目标(dialogueGoal)和用户答案(userAnswer)"
}
```

| 状态码 | 说明 |
|--------|------|
| 200 | 评测成功 |
| 400 | 缺少 dialogueGoal 或 userAnswer |
| 500 | LLM 调用失败 |

---

## 练习作答API

练习阶段的两个端点：**判定**（写入）与**作答明细**（读取复盘）。

> **每次作答（含跳过）都写入 `practice_attempts`。** 复盘按真实作答序列重建，不是只看最后一次结果——只存最后一次会把「试了三次才说对」抹成「一次就对」，也会让「这题没做完」凭空消失。这条口径对判定端点与明细端点是同一件事的两面：写入端每次必落一条，读取端按 `created_at` 升序返回全部。

### POST /api/practice/attempt

练习作答判定。**每次作答（含跳过）都会写入一条 `practice_attempts` 记录。**

#### 请求体

```json
{
  "questionId": "daily_001_sub_1_CONTROLLED_OUTPUT_1",
  "rawAnswer": "Just one, and a window seat if possible.",
  "hintLevel": 0,
  "attemptNo": 1,
  "skip": false
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `questionId` | string | 是 | 练习题 id（`practice_questions.id`） |
| `rawAnswer` | string | 是（`skip=true` 时可省） | 学习者原始作答。**LISTENING 传选项 id（如 `opt_1`），不是选项文案** |
| `hintLevel` | number | 否 | 提示级别，默认 0；服务端钳位到 `[0, 2]` |
| `attemptNo` | number | 否 | 同一题第几次尝试，从 1 开始；缺省或非法时按 1 处理 |
| `skip` | boolean | 否 | 主动跳过。为 `true` 时不判定，直接落一条 `verdict: 'skipped'` |

#### 判定归属

| 题型 | 判定方式 | `reasoning` |
|------|----------|-------------|
| `LISTENING` | 程序按 `intentOptions[].isCorrect` **硬判**，不调 LLM | 命中的解释文案（`content.explanation`） |
| `CONTROLLED_OUTPUT` / `FREE_OUTPUT` | LLM judge（`src/lib/scene-learning/practice-judge.ts`），`temperature=0` | **程序按证据拼装**，不是模型写的自由文本 |

**先判动作，再判信息**：`completed = 交际动作完成 且 全部必答槽位都传达到`。只丢一个名词、数字或从题面抄来的片段（`London.` / `CA839` / `two`）不算完成动作；但简短而本身能独立成立的回应可以算（问姓名答 `Chen.`、问偏好答 `Window, please.`）。**不做字符串比对**：口语的多样性是表达的多样性，不是信息的多样性。「two / a couple of nights / 两晚」都算对；语法错误与用词不地道不影响是否完成动作、槽位是否传达到。

**`reasoning` 为什么不是模型写的**：判定器的职责只有「信息有没有传到」，它手上没有发音、流利度、语调数据。早期让模型写「依据 + 下一步怎么改」，它为了凑出「怎么改」只能虚构一个对比项，实测产出「虽然回答中使用了 near 而不是 ready」——`ready` 在输入里根本不存在；换一次又写成「near 而不是 window」，而 window 学习者明明说了。词存在性过滤治不了这种假对比（两个词都真实存在），所以改成：

- 模型只输出 `{completed, missingSlots, evidence}`，`evidence` 是「槽位 → 从 `rawAnswer` 里原样截取的一段」；
- 理由由 `composeReasoning()` 拼装，证据必须通过 `isVerbatimEvidence()`（逐字子串校验，忽略大小写与空白），否则丢弃；
- 槽位名不直接输出：题库的 `requiredSlots` 由生成模型自由命名（实测 37 种，含 `place` / `cashQuery` / `dish_attribute`），词表收录的用中文名，未收录的只报条数（「还缺两项信息」）。

结构上不可能再编造：理由里出现的每个英文片段都必然是学习者自己说过的。

#### 响应示例（判定成功）

```json
{
  "evaluated": true,
  "verdict": "correct",
  "completed": true,
  "missingSlots": [],
  "reasoning": "这一题要说的信息都传达到位了。",
  "correctOptionId": "opt_1"
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `evaluated` | boolean | **是否真的拿到了判定结论**。见下方「关键契约」 |
| `verdict` | string | `correct` / `incorrect` / `skipped` |
| `completed` | boolean | 任务是否完成（等价于 `verdict === 'correct'`） |
| `missingSlots` | string[] | 开放题缺失的槽位名；LISTENING 恒为 `[]` |
| `reasoning` | string | 判定理由（中文）；跳过时为 `""` |
| `correctOptionId` | string | **仅 LISTENING 返回**：正确选项的 id，供前端标出正确答案 |

#### 响应示例（跳过）

```json
{ "evaluated": true, "verdict": "skipped", "completed": false, "missingSlots": [], "reasoning": "" }
```

#### 关键契约：`evaluated: false` 不是判错

```json
{ "evaluated": false, "message": "这次没有拿到判定结果，请重试一次" }
```

- HTTP 状态码仍是 **200**，但 **`evaluated: false` 表示「没有判出来」**，不等于 `verdict: 'incorrect'`。
- **此时不落库**：既没有 `practice_attempts` 记录，也不产生 `verdict`。
- 调用方**不得**把它当成判错（不能扣分、不能计入失败次数、不能推进 `attemptNo`），正确做法是提示「请重试一次」并保持当前题目的作答态。
- 为什么单列这一条：LLM 偶发返回不可解析的输出是真实存在的失败形态。把它折叠成 `incorrect`，会让学习者看到一句自己明明说对了却被判错的反馈——这正是判定系统最不该有的表现。

#### 错误响应

| 状态码 | 说明 | 场景 |
|--------|------|------|
| 401 | `{ error: '请先登录', code: 'UNAUTHORIZED' }` | 无有效登录会话（`withAuth`，`Cache-Control: private, no-store`） |
| 400 | `{ error: '缺少 questionId 或 rawAnswer' }` | 缺 `questionId`，或既没有 `rawAnswer` 也没有 `skip` |
| 404 | `{ error: '题目不存在' }` | `questionId` 查不到对应题目 |
| 500 | `{ error: '判定服务暂时不可用' }` | 判定过程抛异常 |

---

### GET /api/sub-scenes/[subSceneId]/practice/attempts

复盘页的「练习表现」数据源：本子场景的**每次作答**（带题型与顺序）+ 题量与通过情况。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| subSceneId | string | 子场景ID |

#### 响应示例

```json
{
  "total": 4,
  "attempted": 3,
  "passed": 2,
  "onePassCount": 1,
  "hintedCount": 1,
  "attempts": [
    {
      "id": "3f2b1c8e-...",
      "questionId": "daily_001_sub_1_LISTENING_1",
      "rawAnswer": "opt_1",
      "displayAnswer": "服务员想请你看菜单",
      "verdict": "correct",
      "hintLevel": 0,
      "attemptNo": 1,
      "reasoning": "你听出了对方这句话的目的。",
      "createdAt": "2026-12-14T07:21:33.000Z",
      "questionType": "LISTENING",
      "questionOrder": 1,
      "questionContent": { "...": "题目 content 原样返回" }
    },
    {
      "id": "9a4e77d0-...",
      "questionId": "daily_001_sub_1_CONTROLLED_OUTPUT_1",
      "rawAnswer": "one",
      "displayAnswer": "one",
      "verdict": "incorrect",
      "hintLevel": 1,
      "attemptNo": 1,
      "reasoning": "数量说到了，但没提座位偏好。",
      "createdAt": "2026-12-14T07:22:10.000Z",
      "questionType": "CONTROLLED_OUTPUT",
      "questionOrder": 2,
      "questionContent": { "...": "题目 content 原样返回" }
    }
  ]
}
```

#### 顶层字段口径

统计**按「题」而不是按「次」**——同一题重试多次不能把一次答对刷成多次：

| 字段 | 口径 |
|------|------|
| `total` | 本子场景的题目总数（`practice_questions` where `sub_scene_id`） |
| `attempted` | **有作答记录的不同题目数**（去重） |
| `passed` | **通过的不同题目数**：该题只要有一次 `verdict = 'correct'` 即算通过 |
| `onePassCount` | **一次答对**：该题按时间升序的第一次作答就 `correct` 且 `hintLevel = 0` |
| `hintedCount` | **用过提示的不同题目数**：该题任意一次作答出现过 `hintLevel > 0` |

#### attempts 每项字段

| 字段 | 说明 |
|------|------|
| `id` / `questionId` / `rawAnswer` / `verdict` / `hintLevel` / `attemptNo` / `reasoning` / `createdAt` | `practice_attempts` 行原样 |
| `questionType` | 题型：`LISTENING` / `CONTROLLED_OUTPUT` / `FREE_OUTPUT` |
| `questionOrder` | 题目在该子场景内的顺序，复盘按它对齐题号 |
| `questionContent` | 题目的 `content`（jsonb）原样返回，供前端渲染题干 |
| `displayAnswer` | **降级后的可读作答**。LISTENING 落库的是选项 id（`opt_1`），这里用 `content.intentOptions` 把 id 还原成选项文案（`intentCn`）；找不到或非听力题时等于 `rawAnswer` |

> 排序为 `created_at` 升序——复盘要按**真实作答序列**重建，不是只看最后一次。缓存头为 `no-store`。

#### 错误响应

| 状态码 | 说明 |
|--------|------|
| 401 | `{ error: '请先登录', code: 'UNAUTHORIZED' }`（无有效登录会话，`withAuth`） |
| 500 | `{ error: 'Internal server error' }` |

---

## 单词API

> 一期范围：句子点词查词 + 用户复习册。词条主库是 ECDICT 导入的 `vocabulary` 表（8201 条，按 `sw` 归一化），查不到时走 AI 现场释义并回写。
> **身份**：所有 `/api/vocab/*` 的归属由服务端从登录会话解析出当前用户（`getCurrentUser()` → Better Auth 会话 → `userId`），不接受任何客户端传入的用户标识。0011 接入登录后固定走会话；未登录返回 `401 { error, code: 'UNAUTHORIZED' }`，**绝不回退 `local-default`**；路由与仓储只认 `userId`。
>
> **为什么不用 cookie 里的 deviceId 当身份**：httpOnly 只挡页面脚本读取、挡不住设备所有者自己设置同名 cookie，也没有任何一条记录证明那个 id 存在过。读写权限一律只看 `user_id`；`device_id` 降级为「首次收藏发生在哪台设备」的归因字段，可空、不参与鉴权。
>
> **可观察结果**：同一登录账号换设备、清 cookie 后再登录仍读到同一份复习册；登录态由会话 cookie 决定，伪造另一个 `deviceId` 不影响归属。未登录访问 `/api/vocab/book*` 与 `/api/vocab/explain` 返回 401 `UNAUTHORIZED`。

### GET /api/vocab/lookup

批量查词。一句话 12–18 词，一次预取整句——逐个查会产生十几条往返，点第一个词时后面的还没到，界面表现为「有的词能点、有的点了转圈」。

#### 查询参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| words | string | 是 | 逗号分隔的归一化键（`sw`：去非字母数字后转小写）。每项须匹配 `^[a-z0-9]{1,40}$`，非法项直接丢弃；最多取前 40 项，超出截断 |

#### 响应示例

```json
{
  "data": {
    "reservation": {
      "id": "reservation",
      "word": "reservation",
      "type": "word",
      "phonetic": ".rezә'veiʃәn",
      "phoneticUs": null,
      "meaning": "n. 保留, 预定, 保留品, 保留地\n[经] 预定, 预约, 权益保留",
      "definition": "n. a district that is reserved for particular purpose",
      "examples": [],
      "frequency": 0,
      "bnc": 4139,
      "tags": ["ielts", "cet6"],
      "isIelts": true,
      "collins": 2,
      "oxford": false,
      "exchange": "s:reservations",
      "source": "ecdict"
    },
    "smudgeproof": null
  }
}
```

#### 语义约定

- **不存在的词显式给 `null`**，不是省略该键：调用方据此区分「查过但没有」（负缓存）与「还没查」（`undefined`），这两种状态在词卡上是两个完全不同的界面（「没有释义 + AI 释义按钮」vs「转圈」）。
- `meaning` 是当前支持语言的展示释义（无可用 overlay 时可为英文 canonical 回退）；`definition` 与例句 `en` 始终是 canonical 英语，不被本地化覆盖。旧 ECDICT 义项的义项分隔符可能是真实换行，也可能是**字面量反斜杠 n**（CSV 导入转义未还原）；消费方统一用 `splitSenses(meaning)` 处理，见 `src/lib/vocab/senses.ts`。
- v1.8 起新响应写 `meaning` 与例句 `translation`；旧义项键 `translation` 与旧例句键 `zh` 不再输出。

#### 错误响应

| 状态码 | code | 场景 |
|--------|------|------|
| 400 | `INVALID_WORDS` | `words` 缺失或全部非法 |
| 500 | `LOOKUP_FAILED` | 数据库查询失败 |

---

### POST /api/vocab/explain

词库未收录时的 AI 现场释义（降级路径）。先查库复用（别的设备可能刚触发过同一个词），命中即返回 `source: 'ecdict'`。

#### 请求体

```json
{ "word": "smudge-proof", "context": "I need a smudge-proof mascara." }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| word | string | 是 | 原词（大小写/连字符不限，服务端自行归一） |
| context | string | 否 | 它出现的句子，截 300 字符。给句子是为了让释义贴合此处用法，而不是只给词典义 |

#### 响应示例

```json
{
  "data": {
    "id": "smudgeproof",
    "word": "smudge-proof",
    "type": "word",
    "phonetic": "smʌdʒ pruːf",
    "meaning": "adj. 防晕染的, 不易蹭花的",
    "definition": "not easily smeared or blurred",
    "examples": [{ "en": "This mascara is smudge-proof.", "translation": "这款睫毛膏防晕染。", "from": "ai" }],
    "frequency": 0, "bnc": 0, "tags": [], "isIelts": false,
    "collins": null, "oxford": false, "exchange": null,
    "source": "ai"
  }
}
```

#### 契约要点

- **回写必须在响应返回前 `await` 完成**：响应一发出，路由函数即被冻结，之后发起的异步回写会静默丢失——看起来「写了」，下次再查还是没有。回写失败只记日志，不影响本次响应（用户已经拿到释义，写库只是让下次更快）。
- **模型 wire 与本地化边界（v1.8）**：结构化模型输出以 `meaning` 为首选、例句用 `{ en, translation, from }`；`translation`（旧义项）与 `zh`（旧例句解释）仅作为历史响应兼容读取，不写入新提示词。支持的界面语言下 `meaning` 为该语言解释，缺失时为英文 canonical；英文目标语界面的例句 `translation: ''` 表示无需英文译文。写回分两层：canonical 只更新英文 `definition` 与带稳定 `id` 的 `examples`；`source='runtime'` overlay payload 为 `{ meaning, examples: [{ id, translation }] }`，仅对 `translatesTarget=true` 的语言写入。
- 限流 **20 次/分钟/用户**（键为 `user_id`），超限 `429 RATE_LIMITED`。计数表是模块级 Map，容量上限 5000 条（超出先清过期的、再按插入序丢最早的）。
- **限流键是 `user_id`**，不是设备。曾经的失效形态值得记住：当键取 `deviceId` 且无 cookie 时每次生成新 id，`count` 恒为 1，任何不保存 cookie 的调用方都能无限调用——`Set-Cookie` 漏签一个出口就足以让限流彻底失效。绑定到用户后这条路径不存在。
- 多实例部署时每个实例各算各的，需要换共享存储——这条限制是已知失效条件，不是实现缺陷。

#### 错误响应

| 状态码 | code | 场景 |
|--------|------|------|
| 401 | `UNAUTHORIZED` | 无有效登录会话（AI 释义需登录；`withAuth` 统一返回 `private, no-store`） |
| 400 | `INVALID_BODY` | 请求体不是 JSON |
| 400 | `INVALID_WORDS` | `word` 为空或归一后为空 |
| 429 | `RATE_LIMITED` | 单用户超频（`user_id` 键，20 次/分钟） |
| 502 | `EXPLAIN_FAILED` | 模型输出无法解析，或既无释义也无英文解释 |
| 500 | `EXPLAIN_FAILED` | 模型调用异常 |

---

### GET /api/vocab/book

复习册列表 + 统计。

#### 查询参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| filter | string | 否 | `all`（默认） / `ielts`。`recent`（最近 7 天）**只在客户端**由 `filterBookItems` 完成——服务端再实现一份就是第二个真源，同一筛选在两个入口会给出不同结果；服务端收到 `recent` 按 `all` 处理 |
| q | string | 否 | 关键词，同时匹配词形、英文 canonical 与当前 locale 的显示释义 |
| sceneId | string | 否 | 只取来自该场景的词 |
| limit | number | 否 | 默认 30 |
| offset | number | 否 | 默认 0 |

#### 响应示例

```json
{
  "data": [
    {
      "sw": "reservation",
      "word": "reservation",
      "phonetic": ".rezә'veiʃәn",
      "meaning": "n. 保留, 预定, 保留品, 保留地",
      "isIelts": true,
      "sceneName": "餐厅预订",
      "sentence": "I made a reservation for two.",
      "createdAt": "2026-12-12T07:21:33.000Z"
    }
  ],
  "stats": { "total": 2, "dueToday": 0, "mastered": 0, "scenes": 1 }
}
```

- `createdAt` 是 ISO 8601 字符串（服务端把 `timestamptz` 转成 ISO；直接 `String(Date)` 会得到本地时区串，前端 `Date.parse` 之后会错位）。
- `stats.scenes` 是「有来源场景的词涉及几个场景」，不是全部场景数。
- `stats.dueToday` / `stats.mastered` 一期**恒为 0**（SRS 未启用调度），接口保留这两个字段是为了二次开发不动契约，但**前端不渲染**它们：没有值的指标不该在界面上占位置（见 docs/05 §45）。

#### 错误响应

| 状态码 | code | 场景 |
|--------|------|------|
| 401 | `UNAUTHORIZED` | 无有效登录会话（`withAuth`） |
| 500 | `BOOK_FAILED` | 查询失败 |

---

### POST /api/vocab/book

加入复习册。**幂等**：已在册返回 200 而不是报错——用户连点两次是常态，把「已经在了」当失败会让他以为没点上。

#### 请求体

```json
{ "sw": "reservation", "sceneId": "daily_001", "sentence": "I made a reservation for two." }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| sw | string | 是 | 归一化键，服务端会再归一一次 |
| sceneId | string | 否 | 来源场景，复习册按场景筛选用 |
| sentence | string | 否 | 收藏时的原句，截 500 字符 |

#### 响应示例

```json
{ "data": { "sw": "reservation", "created": true } }
```

新建回 **201**，已在册回 **200**（`created: false`）。

#### 错误响应

| 状态码 | code | 场景 |
|--------|------|------|
| 401 | `UNAUTHORIZED` | 无有效登录会话（`withAuth`） |
| 400 | `INVALID_BODY` | 请求体不是 JSON |
| 400 | `INVALID_WORDS` | `sw` 为空 |
| 400 | `UNKNOWN_WORD` | `sw` 不在 `vocabulary` 表中（先查词再加，不建孤儿收藏） |
| 500 | `BOOK_FAILED` | 写入失败 |

---

### GET /api/vocab/book/keys

复习册里全部词的归一化键。

#### 响应示例

```json
{ "data": ["is", "reservation", "swim"] }
```

**为什么单独开一个接口而不是复用列表接口**：句子下划线需要「所有已收藏的词」，而列表接口是分页的，拿第一页当全集会让第 101 个之后收藏的词在句子里没有下划线——用户点了收藏、下划线却没出现，会以为没存上。这里只返回键、不带 JOIN，一条几十字节。

#### 错误响应

| 状态码 | code | 场景 |
|--------|------|------|
| 401 | `UNAUTHORIZED` | 无有效登录会话（`withAuth`） |
| 500 | `BOOK_KEYS_FAILED` | 查询失败 |

---

### DELETE /api/vocab/book/[sw]

移出复习册。

#### 路径参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| sw | string | 是 | 归一化键 |

#### 响应

- **204**：删除成功，无响应体
- **401 `UNAUTHORIZED`**：无有效登录会话（`withAuth`，`private, no-store`）
- **404 `NOT_IN_BOOK`**：不在册——调用方据此区分「删掉了」与「本来就没有」
- **400 `INVALID_WORDS`**：`sw` 为空
- **500 `BOOK_FAILED`**：删除失败

---

## 管理后台接口（0012 新增）

三个端点全部位于 `/api/admin/`，统一 `withAuth` + `requireAdmin`（`role === 'admin'`），响应 `Cache-Control: private, no-store`，纯中文错误文案 + 稳定 `code`。

| 端点 | 参数 | 响应 |
|---|---|---|
| `GET /api/admin/overview` | `?days=30`（1–365 整数，默认 30） | `{ data: { days, calls, llmTokens, ttsChars, audioSeconds, activeUsers, usageWriteFailures } }`；`days` 非法 400 `INVALID_DAYS` |
| `GET /api/admin/users` | `?q=&status=all\|active\|banned&sort=calls\|tokens\|recent&page=1&days=30` | `{ data: { users: [{ id, name, email, role, banned, banReason, createdAt, lastUsageAt, calls, llmTokens, ttsChars, audioSeconds }], total, page, pageSize } }`；参数非法 400 `INVALID_QUERY` |
| `PATCH /api/admin/users/[id]/status` | body `{ banned: boolean, banReason?: string }` | `{ data: { id, banned, banReason } }`；服务端调 `auth.api.banUser` / `unbanUser` 复用插件的清会话 + 阻止再登录。错误码：`INVALID_BODY` / `INVALID_USER_ID` / `USER_NOT_FOUND` / `CANNOT_BAN_SELF` / `LAST_ADMIN`（均 400/404） |
| `PATCH /api/admin/users/[id]/quota`（0014 三维） | body `{ llmTokens?, ttsChars?, asrSeconds? }`（各 0–1000000 或 null，只更新传入键） | `{ data: { id, quotaLlmTokens, quotaTtsChars, quotaAsrSeconds } }`。错误码：`INVALID_BODY` / `INVALID_QUOTA` / `INVALID_USER_ID` / `USER_NOT_FOUND` |
| `POST /api/admin/users/[id]/grants`（0014 P1） | body `{ capability, amount, expiresAtDays?, reason? }`，capability 为 llm/tts/asr，amount 1–1000000，expiresAtDays 1–365 或 null | `201 { data: { grantId } }`；错误码 `INVALID_CAPABILITY` / `INVALID_AMOUNT` / `INVALID_EXPIRY` |
| `POST /api/admin/grants/[grantId]/void`（0014 P1） | — | `{ data: { grantId, voidedRemaining } }`；不存在/已作废 404 `GRANT_NOT_VOIDABLE` |

**额度拦截口径（0014 三维）**：`src/lib/usage/quota.ts` 的 `dimensionsOf` 把 24 个付费路由映射到三维（`llmTokens` / `ttsChars` / `asrSeconds`，混合路由如 `open-test/chat`、`ai-dialogue` 返回多维）；`withAuth` 对每个维度：`limit === null` 直接放行跳过查询，否则判 `used >= limit + grantsCapacity`（`grantsCapacity` = 未过期 active grants 的**发放总量 Σamount**，不是 Σremaining；自然月 `sum(quantity)`，只计 `tokens`/`chars`/`seconds`，`tokens_est` 与 `calls` 不计）→ `403 { error: '本月LLM/TTS/语音额度已用完，请联系管理员', code: 'QUOTA_EXCEEDED', details: { dimension, used, limit, grants } }` + `private, no-store`；额度状态无法核实返回 `503 QUOTA_CHECK_UNAVAILABLE`（fail-closed）。`/api/open-test/speech/warmup` 按 `ttsChars` 维度拦截但不落账不计额度。目录/查词/个人数据/后台接口不受影响；管理员不受额度限制。

> 临时额度（0014 P1）：`user_quota_grants` 的 `remaining` 按「先过期先用」扣减，用于展示与作废；判定容量用 Σamount（`used` 已含被 grant 抵扣的用量，若用 remaining 会双重计算）。扣减失败 fail-open（少拦，remaining 虚高，可对账）。

---

## 错误码

### HTTP状态码

| 状态码 | 说明 | 场景 |
|--------|------|------|
| 200 | 成功 | 请求处理成功 |
| 201 | 已创建 | 加入复习册首次成功 |
| 204 | 无内容 | 移出复习册成功 |
| 400 | 参数错误 | 缺少必要参数或参数格式错误 |
| 401 | 未登录 | 个人数据接口无有效会话，返回 `{ error, code: 'UNAUTHORIZED' }` 且 `Cache-Control: private, no-store` |
| 403 | 禁用 / 非管理员 / 额度用尽 | 禁用用户 `USER_DISABLED`、额度用尽 `QUOTA_EXCEEDED`（`withAuth` 统一拦截）；非管理员访问 `/api/admin/*` 或外部访问 `/api/auth/admin/*` 返回 `ADMIN_FORBIDDEN`，均 `private, no-store` |
| 404 | 资源不存在 | 请求的场景/短语/测试不存在；单词不在复习册 |
| 429 | 请求过频 | AI 释义单用户超 20 次/分钟（`user_id` 限流） |
| 502 | 上游输出不可用 | 模型输出无法解析（单词释义、意图分析等） |
| 503 | 下游加载/分析失败 / 额度校验不可用 | 练习题加载失败（`PRACTICE_LOAD_FAILED`）、复盘分析全量失败（`REVIEW_LOAD_FAILED`）、额度状态无法核实（`QUOTA_CHECK_UNAVAILABLE`，fail-closed） |
| 500 | 服务器错误 | 数据库连接失败、AI服务异常等 |

### 错误响应格式

```json
{
  "error": "错误简要说明",
  "code": "MACHINE_READABLE_CODE",
  "details": "详细错误信息（可选）"
}
```

> `code` 是给调用方分支用的稳定标识；`error` 按请求 locale 本地化（`messages/<locale>/server.json` 的 `server.api.*`）。401 统一为 `code: 'UNAUTHORIZED'`。

### 常见错误

| 错误信息 | 说明 | 解决方案 |
|----------|------|----------|
| `Scene not found` | 场景不存在 | 检查场景ID是否正确 |
| `缺少必要的参数` | 请求参数不完整 | 检查请求体是否包含所有必填字段 |
| `GLM API调用失败` | AI服务异常 | 检查API密钥和网络连接 |
| `Failed to fetch scenes` | 数据库查询失败 | 检查数据库连接配置 |

---

## 相关文档

- [项目概述](../00-core/core-project-overview-v1.0.md)
- [技术栈详解](../01-architecture/arch-tech-stack-v1.0.md)
- [编码规范](../02-development/dev-coding-standards-v1.0.md)

---

---

## 多语言请求与响应契约（zh / en 首批）

- **locale 解析（`resolveRequestLocale`）**：`?locale=` query → 请求体 `body.locale` → `x-app-locale` → `NEXT_LOCALE` cookie → `Accept-Language` → 默认 `en`（`DEFAULT_LOCALE`）。显式来源值不在白名单时（包含 `?locale=`、`body.locale:""`、空的显式 `x-app-locale` 等空值，不再静默落回默认 locale），带校验的路由返回 400 `{code:"UNSUPPORTED_LOCALE", error}`，`error` 按最终 locale 输出；未知隐式值才回退默认。客户端通常从 `<html lang>` 经 `getClientLocale()` 显式带到 query/body/header。本轮已补内容类读取、短语/词库 explain、作答/复盘及若干口语校验入口的错误本地化；并非全站所有边界路由均已迁移，残余见架构文档 12.2。
- **缓存**：合法 query locale 的公共目录/字典/短语读取可沿用路由 `public` 缓存头（locale 进入缓存 key）；从 body/header/cookie/Accept-Language/默认解析的响应一律 `private, no-store`；校验失败的错误响应（包括 400 `UNSUPPORTED_LOCALE`）也不共享缓存；用户进度、作答记录与词书私有数据始终不共享缓存。
- **内容形状**：zh 返回由 published + 哈希匹配 overlay 合并后的展示文本（`triggerTranslation/translation/meaning` 等），en 不返回译文层与 zh 专用字段；音频、目标英文句、选项 id/对错、`requiredSlots/slotTruth/isCorrect/level` 等判定事实不随语言改变。缺少 zh overlay 或过期逐字段回退英文 canonical。
- **POST `/api/practice/attempt`**：判定输入取 canonical 题目/槽位事实；展示理由按当前 locale 生成。新作答（含 skipped）写 `questionHash/completed/missingSlots/evidence/feedbackLocale` 并保留 `reasoning`；`questionHash` 与读取时的 `currentQuestionHash` 均为整道 canonical 题目投影（含 id、qaId、type、level 及判定/题面字段），不是只哈希 `content`；`evaluated:false` 不落库。`GET /api/sub-scenes/[subSceneId]/practice/attempts` 接受 locale，返回 `displayAnswer`（当前版本题目的听力选项 id 按当前语言文案还原；版本已不匹配时保留记录的原始作答 id/值，不用新选项重解释）、按当前结构化事实重渲染的 `reasoning`、`reasoningStale`（题面版本已变化时为 true；同语言旧记录保留历史自由文本供阅读并标 stale，异语旧 reasoning 为 null，调用方须尊重 stale 标记）。当前题面版本的 zh LISTENING 答错反馈在 POST 与 GET 重放都只取校验通过的中文 overlay `explanation`，缺失/失效时用确定性中文兜底，不把展示层回退的英文 canonical explanation 当作中文反馈；GET 用于传递来源的内部 `feedbackExplanation` 不出现在响应中。主要错误响应含稳定 `code` 与当前语言 `error`。
- **POST `/api/vocab/explain`、GET `/api/vocab/lookup`**：en 已有 canonical `definition` 直接展示且不写 overlay；非 en 有有效 overlay 时直接复用；zh 仅有英文 canonical 回退时，AI 基于 canonical definition/examples 生成中文支持释义与译文，写 `source="runtime"` 已发布哈希绑定 overlay，不覆盖 canonical，也不覆盖人工/LLM overlay；生成例句译文按 canonical 英文文本对齐并使用真实 canonical id（旧 canonical 缺/空 id 的例句在读取、对齐、写回全链统一用只读合成 id `legacy_<原数组位置>`，不写回库），模型改写/遗漏/多返回的对应项被丢弃。模型 wire 字段保持语言中性：`meaning` 是当前支持语言释义，例句 `translation` 是当前支持语言译文；旧顶层 `translation`（作义项）与例句 `zh` 只在 `locale=zh` 兼容读取，其他 locale（含未来第三语言）一并不采用，避免把中文写入错误语言的 overlay。`saveAiWord` 返回布尔值：只有真正插入/更新 runtime overlay 才为 `true`，被 `source='runtime'` 守卫拦下或其他不写入情形返回 `false`。canonical fallback 在调用 LLM 前记 `vocab.explain.overlay_attempt`；独立失败指标 `vocab.explain.overlay_failed` 区分 `llm_error` / `invalid_output` / `save_failed` / `save_skipped`；仅确认持久化成功才记 `vocab.explain.overlay_build`，不得用尝试次数冒充构建数。查不到的词由 AI 生成。生成条目要求英文 `definition`（落 `vocabulary`，examples 带稳定 id，不写中文列）与当前支持语言释义（落 overlay）均非空。429、400、502、500 等错误含稳定 `code` 与当前 locale 的 `error`，响应保留原有 cookie/状态语义。其中 429 与非法 JSON 在只能解析请求体之前返回，locale 取 query/header/cookie/Accept-Language/默认而无法取 `body.locale`；默认词卡客户端已把 locale 同时放 query，自接调用方也应显式带 `?locale=` 或 header。`GET /api/dict` 等其它路由按 locale 合并规则同理。
- **短语详情与目录/词书搜索**：`GET /api/phrases/[id]` 对示例行的 `phrase_id` 一并参与 canonical 哈希与按 `phraseId` 的 overlay 合并，返回当前 locale 的示例译文；不能因展示模型丢了 `phrase_id` 而把仍有效的 zh overlay 误判过期。`GET /api/scenes` 的搜索命中取 canonical 英文场景字段与当前 locale overlay 的并集，`GET /api/vocab/book` 的 `q` 取 canonical 英文词义/场景字段与当前 locale overlay 的并集；返回展示与分页仍按当前 locale，en 不读取 zh overlay。
- **反馈类 AI 与语音**：`feedbackLanguageInstruction(locale)` 约束解释/提示/建议的输出语言；目标英语句、acceptedResponses、JSON key 保持英语。`/api/translate` 英译英返回 skipped；所有 ASR/TTS/评估的语言参数由 `TARGET_SPEECH` 兜底为英语白名单，interface locale 只影响说明文案。个别低层错误/兜底仍可能硬编码中文，调用方应以 `code` 做机器判断；完整偏差见架构文档第十二节。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v2.40 | 2027-01-02 | 三维额度 P0+P1（0014）：`PATCH quota` 改三维 body；新增 `POST users/[id]/grants` 与 `POST grants/[grantId]/void`；拦截口径改按维度（混合路由多维），403 带 `details.dimension`，warmup 拦但不计账 | AI |
| v2.39 | 2027-01-02 | 额度拦截收口：动态付费路由改精确正则（不误伤免费子场景读接口），新增 503 `QUOTA_CHECK_UNAVAILABLE` fail-closed 口径 | AI |
| v2.38 | 2027-01-02 | 用户额度控制（0013）：新增 `PATCH /api/admin/users/[id]/quota`、403 `QUOTA_EXCEEDED` 与付费路由统一拦截口径 | AI |
| v2.37 | 2027-01-02 | 0012 管理后台与付费用量统计：新增 `/api/admin/{overview,users,users/[id]/status}` 与管理后台章节；`POST /api/translate` 补 `withAuth` 从公开表移入需登录；新增 403 `USER_DISABLED` / `ADMIN_FORBIDDEN` 与外部 `/api/auth/admin/*` 阻断说明 | AI |
| v2.36 | 2027-01-01 | API 层登录拦截补全：除公开目录/浏览内容/查词/翻译/音频与 `/api/auth/*` 外，全部学习/LLM/语音/个人数据路由接入 `withAuth`（25 个新路由，含 `practice-content`、子场景详情/练习、open-test、ai-dialogue、review、speaking-practice、evaluate-*、speech、reply-intent、expression-alternatives、utterance-analysis、test/role-play）；鉴权表拆分公开/认证/个人数据/学习 LLM 语音四类，并说明静态回归校验覆盖整个 `src/app/api/**` | AI |
| v2.35 | 2027-01-01 | 独立评审修复：7 个个人数据端点分端点错误表补 401 `UNAUTHORIZED`；修正 `429` 文案为按 `user_id` 限流（原「单设备」）；补充 auth 限流改为数据库存储（`auth_rate_limits`，跨实例共享）与 `/email-otp/send-verification-otp` 60s/5 次口径 | AI |
| v2.34 | 2027-01-01 | 登录认证一期落地：新增 `/api/auth/[...all]` 端点说明（Better Auth 1.3.34：邮箱 OTP + Google、限流、环境变量、微信二期预留）；新增「鉴权」章节，列出 7 个个人数据接口需登录并统一返回 401 `UNAUTHORIZED` + `private, no-store`，目录/内容接口保持公开；补充 401 状态码与错误响应 `code` 说明；修正概览表过期表述（身份不再来自 deviceId cookie）与单词 API 身份段落（会话解析、未登录不回退 `local-default`） | AI |
| v2.33 | 2026-12-29 | 词表 runtime overlay 评审修补：旧 `zh`/旧 `translation` 仅 zh 兼容、缺 id 例句全链复用只读 `legacy_N`、保存返回布尔值；补充 attempt/failed/build 指标口径（仅真正持久化算 build），并纠正 locale 默认值为 `en` | AI |
| v2.32 | 2026-12-29 | 词表 API 中性化：`lookup/explain/book` 响应示例改为 `meaning`、例句 `translation`；明确 canonical 英语、当前 locale 显示释义、模型旧字段只读兼容与 runtime overlay 写回形状；词书 `q` 匹配 canonical∪当前 locale 释义 | AI |
| v2.31 | 2026-12-29 | 多语言可扩展性收尾同步：`reply-intent` 支持显式 locale、按注册表提示语言与是否译文、四角度标题/提示改 `replyIntent` 目录回填（移除 ANGLE_LABEL）、响应错误取 server 目录并区分稳定 code、说明 en 无英文译文/说明字段及客户端显式 locale；`translate` 补 en `skipped` 与按支持语言生成说明 | AI |
| v2.30 | 2026-12-29 | 第二轮复审修订：GET 重放 zh LISTENING 错题只接受可信本地解释、缺失中文兜底；内部来源字段不出 API；细化 reasoningStale（同语旧文本保留、异语 null）；说明 vocab/explain 的 429/非法 JSON 无法读 body.locale 及默认客户端改带 query locale | AI（复核第二轮独立评审） |
| v2.29 | 2026-12-29 | 独立评审后修订多语言契约：显式空 locale 400 与错误响应私有缓存；attempts 整题 canonical 哈希、过期题面保留原作答、听力中文解释语言边界；vocab explain 有效 overlay/仅英文回退时的生成策略、例句文本对齐、人工/LLM overlay 不被覆盖、全部错误分支本地化；短语详情含 phrase_id 的示例 overlay 合并、场景/词书 canonical∪overlay 搜索；说明只修了核心与列举路径、残余见架构文档 12.2 | AI（复核独立评审修复） |
| v2.28 | 2026-12-28 | 新增多语言 API 契约：locale 解析优先级、400 UNSUPPORTED_LOCALE、public/private 缓存边界、字段与判定边界、practice attempts 结构化与按当前 locale 重渲染、vocab runtime overlay、反馈类 AI/语音目标语固定与残余中文错误说明 | AI |
| v2.27 | 2026-12-27 | 评审修补：`/api/dictionaries` 增 `?fresh=1` 绕开 CDN 旧条目（告警条重试通道），刷新缓存口径与静态中文兜底说明；`/api/sub-scenes/[subSceneId]` 恢复 `Scene not found` 与 `Sub-scene not found` 两种 404 归因；`/api/sub-scenes/[subSceneId]/review` 对齐 200（含全部 qaId 不匹配）与 503 口径、明确建议按对话原序返回 | AI |
| v2.26 | 2026-12-26 | 同步纯目录缓存与共享 L0 取数：`/api/scenes`、`/api/topics`、`/api/topics/[id]` 增 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`（与 `cachedCatalog` 60s 同口径；用户进度接口仍 `no-store`）；`/api/sub-scenes/[subSceneId]`、`/practice` 改为复用 L0 取数；`GET /practice` 失败改 503 `PRACTICE_LOAD_FAILED`；`POST /ai-dialogue` 接入 `request.signal` 取消与流式行缓冲/超时；`POST /review` 改并发 3 + `request.signal`，全量失败返 503 `REVIEW_LOAD_FAILED`、子场景不存在返 404 `REVIEW_SUBSCENE_NOT_FOUND` | AI |
| v2.25 | 2026-12-26 | `GET /api/sub-scenes/[subSceneId]` 响应新增 `scene: { name, category, topicName }`（取自与大纲页同源的 `getSceneOverviewScene`），供所有学习阶段页头与场景大纲页保持一致；所属场景不存在时返回 404 `Scene not found` | AI |
| v2.23 | 2026-12-21 | 练习题 GET 契约补充（不改表结构）：① 响应顶层新增 `dialogueMode`（由 `qa_pairs.dialogue_mode` 带出）；② `speakerText` / `speakerTextCn` 仅对 `user_responds` 下发，`user_asks` 的产出题不再把学习者台词当「对方说」返回；③ 同步数据库设计 v2.16 的练习题按交际动作出题与呈现规则 | AI |
| v2.24 | 2026-12-22 | 练习判定口径补充（响应形状不变）：`completed` 从「所有必答槽位传达到」改为「交际动作完成 且 槽位齐全」；只丢一个事实词（`London.` / `CA839` / `two`）不算完成动作，简短但能独立成立的回应仍可算。同步数据库设计 v2.17 的 T1–T5 题型设计与 T2 呈现规则 | AI |
| v2.22 | 2026-12-20 | 目标驱动对话 `done` 增量终态字段：① 新增 `goalAchieved` / `exhausted`（始终下发）与 `finishReason`（仅 `isComplete === true`，`achieved` 优先于 `exhausted`）；② `nextFocus` 明确无下一目标时下发 `null`，旧服务端可缺省，客户端不得回退旧目标；③ 说明客户端不再用 rubric / 轮次数自行重算终态，`isComplete` 仅供旧客户端兼容；done 字段表与终态语义同步 | AI |
| v2.21 | 2026-12-20 | 练习判定理由改为程序拼装：① `POST /api/practice/attempt` 的 `reasoning` 不再取模型自由文本，改由 `composeReasoning()` 用 `evidence`（学习者原话的逐字子串）拼装，响应形状不变；② 判定器输出契约由 `{completed, missingSlots, reasoning}` 改为 `{completed, missingSlots, evidence}`，模型不再写理由；③ 补「为什么不让模型写理由」的实测证据（「near 而不是 ready」/「near 而不是 window」两例）与三道防线（逐字子串校验、槽位名不进文案、词表未收录只报条数）；④ 响应示例的 `reasoning` 同步为实际产出文案 | AI |
| v2.20 | 2026-12-19 | 同步语言资源下沉到 `qa_pairs`（迁移 0007 / 0008）：① `GET /api/scenes/[id]/sub-scenes` 的子场景计数由 `vocabularyCount` / `patternCount` 改为 `vocabularyCount` / `alternativeCount`（SQL 聚合各 qa 的 jsonb 数组长度，无 qa 为 0），补全 `practice` 字段示例；② `GET /api/sub-scenes/[subSceneId]` 的 `subScene` 不再返回 `vocabulary` / `patterns`，每条 `qaPairs[i]` 新增 `vocabulary`（`VocabularyItem[]`）与 `alternatives`（`QAAlternative[]`），写明 `user_asks` / `user_responds` 的字段语义与旧数据回退；③ 新增 `GET /api/scenes/[id]/practice-content` 文档：核心表达改为汇总各 `qa.vocabulary` 按词去重、最多 8 条；④ `POST /api/sub-scenes/[subSceneId]/review` 按现行实现校正：全量条目给 `issue` / `polish` 建议，LLM 失败逐条跳过；学习者参考句 `user_responds` 取全部 `alternatives`（空回退 `followUps`），`user_asks` 取 `triggerText`（空回退 `alternatives` → `followUps`） | AI |
| v2.19 | 2026-12-18 | 同步 `/scene` 移除顶部分类 tab：页面按字典 `sort_order` 分区展示全部主题，不再传 `category` 参数；`GET /api/topics` 的 `category` 参数与校验保持可用，供其他调用方使用 | AI |
| v2.18 | 2026-12-17 | 评审修复同步：① `GET /api/topics` 与 `GET /api/scenes` 的 `category` 增加白名单校验——非法值（含旧哨兵「全部」）返回 400 `INVALID_CATEGORY` + `details.category`，不再静默返回空数组；`/api/scenes` 的「全部」哨兵改为 `all`；② `/api/scenes` 失败统一返回 500 `SCENES_LOAD_FAILED`；③ `GET /api/dictionaries` 的 `en` 示例改为 `Travel Abroad`；缓存说明补「并发请求共享在途 Promise 去重、`?type=` 复用全量缓存、重试中横幅保留并显示正在重新加载」 | AI |
| v2.17 | 2026-12-17 | 枚举字典化：① 新增 `GET /api/dictionaries`（`?type=scene-category`/`scene-difficulty` 白名单，非法 `type` 400 `INVALID_DICTIONARY_TYPE`，加载失败 500 `DICTIONARY_LOAD_FAILED`，`Cache-Control` 5 分钟 CDN + 1 天 SWR；文案唯一真源为 `dictionaries` 表，前端统一 `useDict().t()`）；② 删除 `GET /api/scenes/categories`（只返回中文且被当作主题 tab 用），分类 tab 改取字典顺序；③ `GET /api/topics` 的 `category` 参数与响应，以及 `GET /api/topics/[id]`、`GET /api/scenes`、`GET /api/scenes/[id]` 的 `category`/`difficulty` 全部改为字典 key（`travel`/`food`/`shop`/`service`/`transit`/`social`；`beginner`/`intermediate`/`advanced`），并明确语音练习 `easy/medium/hard` 与短语难度不纳入字典；④ `GET /api/topics/[id]` 删除 `breadcrumb` 字段（面包屑由前端拼装），补 `TOPIC_NOT_FOUND` / `TOPIC_LOAD_FAILED` / `TOPICS_LOAD_FAILED` 机器码与 `pagination` 实际形状；⑤ `practice-content` 新增服务端解析的 `categoryName` / `difficultyName` 供 LLM 提示词与角色页沿用中文 | AI |
| v2.16 | 2026-12-14 | 补练习作答链路（评审 B-4）：① 新增 `POST /api/practice/attempt`——请求 `{questionId, rawAnswer, hintLevel?, attemptNo?, skip?}`，响应 `{evaluated, verdict, completed, missingSlots, reasoning, correctOptionId?}`；单列**关键契约**：`evaluated:false` 表示「没有判出来」，HTTP 仍为 200 且**不落库**，调用方不得当成判错；缺参数 400、题目不存在 404；② 新增 `GET /api/sub-scenes/[subSceneId]/practice/attempts`——`{total, attempted, passed, onePassCount, hintedCount, attempts[]}`，统计按「题」不按「次」，`displayAnswer` 把听力题的选项 id 还原成选项文案；③ `GET /api/sub-scenes/[subSceneId]/practice` 改为「读取库里的题目」，响应改三新题型（LISTENING / CONTROLLED_OUTPUT / FREE_OUTPUT）并删掉 `fill_blank`/`speaking` 旧形状；④ 子场景详情示例删 `learnRequirement`（字段已 DROP，判定口径改为 `dialogueMode`）；⑤ 补一句「每次作答（含跳过）都写入 `practice_attempts`，复盘按真实作答序列重建」 | AI |
| v2.15 | 2026-12-12 | 复习册 `stats` 口径补充：`dueToday` / `mastered` 一期恒为 0（SRS 未启用），字段保留但前端不渲染（HC-005 定稿） | AI |
| v2.14 | 2026-12-12 | 身份口径变更：单词API 归属改为 `users` 表的当前用户（`is_default = true`），不再用 cookie `deviceId` 当身份；`device_id` 降为来源归因、不参与鉴权。`explain` 限流键同步改为 `user_id`，并记录「键取设备时无 cookie 即绕过」的失效形态。补「换设备/清 cookie/伪造 deviceId 都读到同一份复习册」的可观察结论 | AI |
| v2.13 | 2026-12-12 | 单词API 契约校正（评审 M-5/B-4/B-5/D-6）：① `filter=recent` 明确为**仅客户端**筛选，服务端收到按 `all` 处理；② 身份段落改写能力边界——httpOnly 挡读取不挡设置，保证是「不可猜」而非「不可伪造」，补 `Secure` 与 UUID 形状校验；③ 限流补「所有出口必须签 `Set-Cookie`」的因果（否则无 cookie 客户端每次都是新设备，限流恒不触发）与计数表 5000 上限；④ `explain` 示例的 `type` 由 `phrase` 改 `word`（该词无空格，实现按 `includes(' ')` 判定） | AI |
| v2.12 | 2026-12-12 | 新增单词API：`GET /api/vocab/lookup`（批量查词，40 词上限、不存在显式给 null 以支持负缓存）、`POST /api/vocab/explain`（AI 现场释义 + 回写，20 次/分钟/设备，回写必须在响应前 await）、`GET/POST /api/vocab/book`（列表+统计 / 幂等收藏 201-200）、`GET /api/vocab/book/keys`（全量收藏键，供句子下划线，避免分页取第一页当全集）、`DELETE /api/vocab/book/[sw]`（204/404）。明确身份口径：设备 ID 只从 httpOnly cookie `deviceId` 读，不接受 body/query；补 201/204/429/502 状态码与 `INVALID_WORDS` / `LOOKUP_FAILED` / `EXPLAIN_FAILED` / `RATE_LIMITED` / `UNKNOWN_WORD` / `NOT_IN_BOOK` / `BOOK_FAILED` / `BOOK_KEYS_FAILED` 错误码 | AI |
| v2.11 | 2026-12-12 | `POST /api/reply-intent` 双语化：① 响应新增 `aiTranslation`（被分析原句的中文意思，缺失不算失败、截 300 字符）；② `angles[].examples[]` 由 `string[]` 改为 `{ text, translation }[]`（译文与英文同源产出，不事后调 `/api/translate`，截 120 字符），同时保留对纯字符串旧形状的兼容归一；③ 明确 `sourceText` 由客户端 store 从请求体 `aiText` 回填、与 `aiTranslation` 配对，避免原句与译文错配；④ `maxTokens` 900 → 1400（双语后实测 600–900 token，900 会在中段截断成「最后一组缺 examples」而不是报错） | AI |
| v2.10 | 2026-12-12 | `POST /api/reply-intent` 契约细化：① 补服务端长度兜底（`MAX_HISTORY = 20` 条、`MAX_CONTENT = 2000` 字符，保留首条 + 末尾 19 条），并说明它是防打爆上下文、不是第二个截断策略；② 响应示例补 `angles[].title` / `angles[].hint`——由服务端解析层按 key 用 `ANGLE_LABEL` 回填，面板只读数据、不再现查表（消除 title/hint 双真源）；③ 三个错误响应补机器可读 `code`（`EMPTY_AI_TEXT` / `UNPARSABLE_MODEL_OUTPUT` / `INTERNAL_ERROR`）；④ 补 `summary.tag` 40 字符、`summary.line` 200 字符上限与异常日志留痕要求 | AI |
| v2.9 | 2026-12-11 | 新增 `POST /api/reply-intent`：分析 AI 回复的提问意图并给多角度回复建议（`summary.tag/line` + `angles[].key/examples`，四个固定角度键由客户端回填中文标题）。明确三条契约：① 历史窗口由客户端 L0 截好后送来、服务端不重截；② 响应不带 id，消息 id 由客户端回填；③ summary 为空或有效角度不足 2 个一律 502，不得 200 空壳 | AI |
| v2.8 | 2026-12-11 | 记「撤销上一轮并重新生成」的协议结论：**纯客户端能力，不新增任何接口**；`open-test/continue` 与 `sub-scenes/.../ai-dialogue` 的请求/响应字段、错误码一律不变，撤销后重发只是用新的消息 id 与撤销后的历史重新组一次同样的请求（`round`/`turnCount` 由剩余轮次重算）。客户端失败语义同样不变：`regenerate` 不发错误气泡，仅回填原话 | AI |
| v2.7 | 2026-12-11 | 收尾延迟下调：`silenceTimeout` 1600→1000，新增 `sentenceSilenceTimeout` 600（句末标点即视为说完），主动停止改为 250ms 宽限后本地定稿；实测停止→出消息 1421ms→330ms | AI |
| v2.6 | 2026-12-11 | `open-test/audio/[id]` 补 Range 语义（单区间 206 / 不可满足 416 / 语法非法与多段忽略回 200）、`Accept-Ranges`、`Cache-Control: private, max-age=86400, immutable`、`Content-Disposition: inline`、id 白名单 `^[0-9]+_[0-9]+$`；解析收敛到 `src/lib/audio-range.ts`（`parseByteRange`），404/416 一律 `no-store`；注明本地 `tmpdir()` 在多实例部署下的 404 边界 | AI |
| v2.5 | 2026-12-09 | `open-test/speech` 补 `difficultyLevel` 参数（三档、默认 medium）、`INVALID_DIFFICULTY` / `EMPTY_TEXT` 错误码与「不得用 `as` 强转绕归一」的说明；`ai-dialogue` 的 `conversationHistory` 明确线上协议用 `role: 'ai'`、界面用 `'assistant'`，转换只在 `goalDialogueTransport` | AI |
| v2.4 | 2026-12-09 | 新增「收尾策略」章：Azure 分段只负责出字，一轮收尾改由采集端静音判定（900ms + 1600ms），附 A/B 实测数据 | AI |
| v2.3 | 2026-12-08 | 新增语音识别API：`speech/recognize` 的 `action=start/chunk/end` 会话式分片上传与 `action=events` SSE 事件流、`stream=1` duplex 形态；补充采样率必须由采集端上报的原因、会话 30s 空闲回收与 done/error 必须关流 | AI |
| v2.2 | 2026-12-07 | `open-test/continue` 与 `sub-scenes/.../ai-dialogue` 改为 SSE 流式响应，新增 delta/done/error 事件契约说明；更新 ai-dialogue 目标驱动请求/响应结构 | AI |
| v2.1 | 2026-12-07 | 删除 /api/scenes/[id]/tests 接口（scene_tests 表已移除），接口清单同步更新 | AI |
| v2.0 | 2026-12-07 | 新增主题API：GET /api/topics 与 GET /api/topics/[id] | AI |
| v1.9 | 2026-12-07 | 新增 /api/expression-alternatives（含失败/空结果三态）；/api/utterance-analysis 不再生成 alternatives，恒返回空数组 | AI |
| v1.8 | 2026-12-06 | 新增单句分析(/api/utterance-analysis)与翻译(/api/translate)接口；发音评估补充音素级反馈；ai-dialogue 补充单句分析输出 | AI |
| v1.7 | 2026-03-08 | 更新 QA_Pair 字段名：speakerText→triggerText, responses→followUps, qaType→learnRequirement；新增 dialogueMode, triggerSpeakerRole, scenarioHintCn 字段 | AI |
| v1.6 | 2026-03-01 | 新增 /api/guided-roleplay/evaluate 接口；修正 /api/shadowing/evaluate 请求格式（PCM 原始数据）；补充场景测试新题型说明；更新接口概览表 | AI |
| v1.5 | 2026-07-11 | 更新 /api/scenes/[id]/sub-scenes 响应格式，新增 scene 字段（含 name/description/category/difficulty），场景不存在时返回 404 | AI |
| v1.4 | 2026-07-10 | 新增子场景API文档（/api/scenes/[id]/sub-scenes、/api/sub-scenes/[subSceneId] 及其子路由） | AI |
| v1.3 | 2026-07-01 | 新增 /api/fill-blank/evaluate-pattern 接口文档；修正 /api/fill-blank/evaluate 请求体格式 | AI |
| v1.2 | 2026-06-20 | 新增跟读评测API（/api/shadowing/evaluate）文档 | AI |
| v1.1 | 2026-02-24 | 补充完整的API接口定义、请求/响应格式、错误码说明 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |

---

## 子场景API

### GET /api/scenes/[id]/sub-scenes

获取指定场景下的所有子场景列表，同时返回场景基本信息（供 SceneOverviewPage 等页面使用）。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| id | string | 场景ID |

#### 响应示例

```json
{
  "scene": {
    "id": "daily_001",
    "name": "机场值机",
    "description": "在机场办理值机手续的常用英语表达",
    "category": "travel",
    "difficulty": "beginner"
  },
  "subScenes": [
    {
      "id": "daily_001_sub_1",
      "sceneId": "daily_001",
      "name": "托运行李",
      "description": "在机场办理行李托运",
      "order": 1,
      "estimatedMinutes": 5,
      "vocabularyCount": 5,
      "alternativeCount": 3,
      "practice": {
        "total": 4,
        "attempted": 2,
        "passed": 1
      }
    }
  ]
}
```

#### 字段口径

- `scene.category` / `scene.difficulty` 是字典 key（见 `GET /api/dictionaries` 与 `GET /api/scenes/[id]`）。
- 每个子场景直接展开 `sub_scenes` 行字段（`id` / `sceneId` / `name` / `description` / `order` / `estimatedMinutes` / 时间列），**不再包含**已删除的 `vocabulary` / `patterns`。
- `vocabularyCount` 与 `alternativeCount` 是只读聚合值：按 `sub_scene_id` 分组，对该子场景下所有 `qa_pairs` 的 `vocabulary` / `alternatives` JSONB 数组长度求和（SQL `coalesce(sum(jsonb_array_length(...)), 0)::int`）。没有 qa 的子场景按 0 返回；旧文档中的 `patternCount` 已随 `sub_scenes.patterns` 删除，现口径名为 `alternativeCount`。
- `practice` 是当前用户的作答进度（`total` 题数 / `attempted` 已作答 / `passed` 已通过）；尚无作答记录时为 `null`。

#### 错误码

| 状态码 | 响应体 | 说明 |
|--------|--------|------|
| 401 | `{ "error": "请先登录", "code": "UNAUTHORIZED" }` | 无有效登录会话（`withAuth`，响应含进度属个人数据） |
| 404 | `{ "error": "Scene not found" }` | 场景不存在；场景无子场景时 `subScenes` 为空数组 |
| 503 | `{ "error": "子场景列表加载失败，请重试", "code": "SUB_SCENES_LOAD_FAILED" }` | 读取失败 |

---

### GET /api/sub-scenes/[subSceneId]

获取子场景详情，包含 `qaPairs` 列表（逐句资源已内联在每条 qa 上）、位置信息和所属场景页头信息。

> 取数与 `/learn`、`/train` 共用 L0 `getSubSceneDetail`（P-15）；`/train` 的 Server Component 并行取齐详情与题目随首屏下发，本接口仍保留 `no-store` 响应头供客户端重试通道使用。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| subSceneId | string | 子场景ID |

#### 响应示例

```json
{
  "subScene": {
    "id": "daily_001_sub_1",
    "sceneId": "daily_001",
    "name": "托运行李",
    "description": "在机场办理行李托运",
    "order": 1,
    "estimatedMinutes": 5
  },
  "qaPairs": [
    {
      "id": "daily_001_sub_1_qa_1",
      "subSceneId": "daily_001_sub_1",
      "dialogueMode": "user_responds",
      "triggerText": "How many bags are you checking?",
      "triggerTextCn": "您要托运几件行李？",
      "triggerSpeakerRole": "staff",
      "scenarioHint": "You are at the check-in counter with your suitcases.",
      "scenarioHintCn": "在机场办理登机手续时",
      "followUps": [
        { "text": "All right. Could you put it on the scale, please?", "text_cn": "好的，请把它放到秤上好吗？", "audio_url": null },
        { "text": "That's fine. Here is your receipt.", "text_cn": "好的，这是您的凭条。", "audio_url": null },
        { "text": "No problem. Do you have any fragile items?", "text_cn": "没问题，您有易碎品吗？", "audio_url": null }
      ],
      "vocabulary": [
        { "word": "bags", "meaning": "行李", "level": "basic" },
        { "word": "check", "meaning": "托运", "level": "basic" }
      ],
      "alternatives": [
        { "text": "Just one, thanks.", "text_cn": "只有一件，谢谢。", "level": "basic" },
        { "text": "I have two bags to check.", "text_cn": "我有两件行李要托运。", "level": "natural" }
      ],
      "usageNote": "值机时工作人员常问托运行李的件数。",
      "audioUrl": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
      "order": 1
    }
  ],
  "totalSubScenes": 3,
  "currentIndex": 1,
  "scene": {
    "name": "机场值机与行李托运",
    "category": "travel",
    "topicName": "机场与航班"
  }
}
```

#### 字段口径

- `subScene` 是 `sub_scenes` 当前行：只有 `id` / `sceneId` / `name` / `description` / `order` / `estimatedMinutes` / `createdAt` / `updatedAt` 等结构字段，**不再返回** `vocabulary` / `patterns`（两列已由迁移 0008 删除，`SubSceneVocabulary` / `SubScenePattern*` 类型已删除）。
- `qaPairs` 是 `qa_pairs` 整行按 `order` 升序；每条在原有字段之外多出 `vocabulary`（`VocabularyItem[]`：`{ word, meaning, level }`，`level ∈ basic | natural | polite`）与 `alternatives`（`QAAlternative[]`：`{ text, text_cn, level }`）。没有 `answer` 字段；旧数据两列可能为空数组。
- **`user_responds`**：`triggerText` 是对方台词；`alternatives` 是学习者 1–2 条可回应的完整说法（旧数据 `alternatives` 为空时消费方回退 `followUps`）；新数据的 `followUps` 是对方听到回答后的反应。
- **`user_asks`**：`triggerText` 是学习者主句；`alternatives` 是 1–2 条换一种说法的完整句（不允许只把原句挖槽换地名）；`followUps` 是对方可能的回答。
- `totalSubScenes` / `currentIndex`（1-based）由同场景全部子场景计算，用于学习流程进度。
- `scene`（`SceneHeaderInfo`：`{ name, category, topicName }`）与 `GET /api/scenes/[id]/overview` 的场景大纲页同源，由 `getSceneOverviewScene(subScene.sceneId)` 派生；学习阶段页头据此渲染「分类 / 主题 + 场景名」，与大纲页 `TopBar` 完全一致。`category` 是字典 key，`topicName` 可为空。

#### 错误码

| 状态码 | 说明 |
|--------|------|
| 404 | 子场景不存在（`{ "error": "Sub-scene not found" }`） |
| 404 | 所属场景不存在（`{ "error": "Scene not found" }`） |
| 500 | 服务器内部错误（`{ "error": "Internal server error" }`） |

---

### GET /api/sub-scenes/[subSceneId]/practice

读取子场景的练习题，**直接返回库里的题目**，不再运行时拼题。

> 取数与 `/train` 首屏共用 L0 `getSubScenePractice`（台词以 `qa_pairs` 为准，join 取值覆盖 `content` 快照）；响应头 `no-store`，失败返回 503 `PRACTICE_LOAD_FAILED` 且不带 `questions` 字段，避免客户端把「查不到题」误判成「没有题」。

> **口径变化（V5）**：题目离线生成后存 `practice_questions`，本接口只做读取。V5 之前这里有一层「改名垫片」（把 `fill_blank` 的 `responseTemplate` 改成 `template`、`speakerText` 改成 `triggerText`），那是旧数据字段名不统一的历史产物，垫片已整段删除——新表的字段名就是最终名。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| subSceneId | string | 子场景ID |

#### 响应示例

```json
{
  "questions": [
    {
      "id": "daily_001_sub_1_LISTENING_1",
      "subSceneId": "daily_001_sub_1",
      "qaId": "daily_001_sub_1_qa_1",
      "dialogueMode": "user_responds",
      "type": "LISTENING",
      "order": 1,
      "level": "basic",
      "speakerText": "Would you like to see the menu?",
      "speakerTextCn": "您想看菜单吗？",
      "audioUrl": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
      "intentOptions": [
        { "id": "opt_1", "intentCn": "服务员想请你看菜单", "isCorrect": true },
        { "id": "opt_2", "intentCn": "服务员在确认人数", "isCorrect": false }
      ],
      "explanation": "关键词是 menu，对方在给你提供菜单。"
    },
    {
      "id": "daily_001_sub_1_CONTROLLED_OUTPUT_1",
      "subSceneId": "daily_001_sub_1",
      "qaId": "daily_001_sub_1_qa_2",
      "dialogueMode": "user_responds",
      "type": "CONTROLLED_OUTPUT",
      "order": 2,
      "level": "natural",
      "speakerText": "How many bags are you checking?",
      "speakerTextCn": "您要托运几件行李？",
      "situation": "在值机柜台，工作人员问你托运几件行李。",
      "scaffold": {
        "template": "Just {count}, and a {seat} if possible.",
        "slots": [
          { "name": "count", "candidates": ["one", "two"] },
          { "name": "seat", "candidates": ["window seat", "aisle seat"] }
        ]
      },
      "hint": "先说数量，再提座位偏好。",
      "intent": "告知行李数量并提出座位偏好",
      "requiredSlots": ["count"],
      "slotTruth": { "count": "one", "seat": "window seat" },
      "acceptedResponses": ["Just one, and a window seat if possible."]
    }
  ]
}
```

#### 字段契约

- 每道题的 `content`（jsonb）被**展开到顶层**，再补上 `id` / `subSceneId` / `qaId` / `dialogueMode` / `type` / `order` / `level` 七个字段——所以响应里既能看到 `type`，也能直接看到 `intentOptions` / `scaffold` 等题型专属载荷。
- `dialogueMode` 由服务端从 `qa_pairs.dialogue_mode` 带出（`user_asks`=学习者先开口；`user_responds`=对方先开口）。`speakerText` / `speakerTextCn` **仅 `user_responds` 下发**（来自 qa_pair 的 triggerText）；`user_asks` 不下发这两个字段——其 triggerText 是学习者自己的台词，不是「对方说」。前端据此决定是否渲染「对方说」与播放对方音频。
- `user_asks` 的产出题（CO/FO）题面只有中文情境、事实、句型支架（CO）；答案句、参考说法不在题面展示。
- 题型只有三值：`LISTENING` / `CONTROLLED_OUTPUT` / `FREE_OUTPUT`（库级 CHECK 约束）。载荷形状由 `type` 唯一决定，见 [数据库设计](../01-architecture/arch-database-schema-v1.0.md#practice_questions-表v5新增)。
- 排序即 `order`，同一子场景内唯一。

#### 错误码

| 状态码 | 说明 |
|--------|------|
| 503 | 读取练习题失败（`{ error: '练习题加载失败，请重试', code: 'PRACTICE_LOAD_FAILED' }`；不再返回 200 空列表） |

---

### POST /api/sub-scenes/[subSceneId]/ai-dialogue

目标驱动多回合对话（SSE 流式）。判定与生成并行：一次性判定覆盖点与「本轮是否达成交际目的」，AI 台词逐 token 流式推送；客户端把文本增量同时喂给打字机与按句 TTS 流水线。

> **本接口不点评语法与措辞。** `evaluation` 只承载 `pass` / `reason`；语言形式（语法、用词、更地道说法）由 `POST /api/utterance-analysis` 单独产出。一条发言被两处各判一次，界面就会出现两套互相矛盾的结论，而且两处提示词迟早漂移。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| subSceneId | string | 子场景ID |

#### 请求体

```json
{
  "userMessage": "I have a reservation under Smith.",
  "conversationHistory": [
    { "role": "ai", "text": "Can I confirm your reservation?" },
    { "role": "user", "text": "I have a reservation under Smith." }
  ],
  "sceneGoal": "向前台确认预订信息",
  "rubric": [],
  "coveredQaIds": [],
  "turnCount": 0,
  "maxTurns": 6
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| userMessage | string | 是 | 学习者本轮输入文字 |
| conversationHistory | array | 是 | 本轮对话历史，`{ role: 'ai' | 'user', text }`。**线上协议用 `'ai'`**，服务端按 `role === 'ai'` 判断谁说的一句；界面与 store 用 `'assistant'`，两者的转换只发生在 `goalDialogueTransport`（`src/lib/chat/transports.ts:148`） |
| sceneGoal | string | 是 | 场景总目标（中文） |
| rubric | array | 是 | 评分量规（需覆盖的功能点） |
| coveredQaIds | string[] | 是 | 已覆盖的功能点 id |
| turnCount | number | 是 | 当前轮次（从 0 开始） |
| maxTurns | number | 是 | 最大轮次；服务端钳到上限，不接受客户端自行放宽 |

#### 响应（text/event-stream）

```text
event: delta
data: Can

event: delta
data:  I confirm your reservation under Smith?

event: done
data: {"coveredQaIds":["qa_1","qa_2"],"newCoverage":[{"qaId":"qa_1","evidence":"reservation under Smith","turn":1}],"nextFocus":{"id":"qa_3","hint":"我三点到，航班准时。"},"aiMessage":"Can I confirm your reservation under Smith?","isComplete":false,"evaluation":{...}}
```

> `delta` 的 data 是原始文本；`done` 的 data 是 JSON。覆盖判定只采信证据能在学习者原话中逐字找到的项；`isComplete = 目标达成 || 轮次用尽`，由服务端判定，不接受 LLM 自报。
>
> `evaluation` 的结构见「统一评估结果」一节：本接口只会填出 `passed` / `feedback` 中的「是否达成目的」部分，`detail.grammarCorrect` / `natural` 与 `feedback.betterExpression` 恒为空——它们属于单句分析。
>
> **终态字段（v2.22 增量）**：`goalAchieved` / `exhausted` 始终下发，分别表示「目标达成」与「轮次用尽」；`finishReason` 只在 `isComplete === true` 时出现，取值 `achieved` / `exhausted`，两者同时为真时 `achieved` 优先。`nextFocus` 在成功回合中：有下一目标为 `{id,hint}`，没有下一目标为 `null`，旧服务端可能缺省；客户端不把缺省解释成「沿用上一张卡」。`isComplete` 保留给旧客户端兼容，新客户端不得用 rubric / 轮次数自行重算终态。
>
> **取消与流式可靠性（v2.26）**：`createSSEResponse` 透传 `{ signal: request.signal }`，客户端断开时判定与生成两路上游 LLM 都收到取消信号；`callLLMStream` 用 `decoder.decode(value, { stream: true })` + 跨 chunk 行缓冲 + 尾部 flush，解析失败留日志，首字节 15s / 读取空闲 30s 超时并入 fetch signal，不再静默丢 token。

| 事件 | data 格式 | 说明 |
|------|-----------|------|
| delta | 原始文本 | AI 下一句台词增量 |
| done | JSON | `{ coveredQaIds, newCoverage?, nextFocus: {id,hint} \| null, aiMessage, isComplete, evaluation, goalAchieved, exhausted, finishReason? }` |
| error | JSON | `{ message }` |

#### 错误码

| 状态码 | 说明 |
|--------|------|
| 400/500 | 请求参数错误 / 服务器内部错误（返回 JSON） |
| 404 | 子场景不存在或无 QA_Pairs |

---

### POST /api/sub-scenes/[subSceneId]/review

对话复盘后处理：对**全部**对话条目生成建议，而不是只处理未通过条目。`passed=false` → `kind: "issue"`（指出最主要的问题并给更地道的说法）；`passed=true` → `kind: "polish"`（正向提示，给在此场景下更自然、更得体的说法）。每条 LLM 调用相互独立，单条失败只跳过该条（不写入 `highlights`），不影响其他条目；LLM 调用并发上限 3 且接入 `request.signal`（客户端断开即停止）。**全量失败不再 200 空 `highlights`**，返回 503 `REVIEW_LOAD_FAILED` 让复盘页显式提示重试（P-18）。

#### 学习者参考句口径（服务端提示词）

路由按 `entry.qaId` 找到对应 qa，`roleHint` 与「学生（学习者）该说的话参考」都使用同一条 `referenceText`：

| 模式 | 学习者参考句 `referenceText` | 说明 |
|------|------------------------------|------|
| `user_asks` | `qa.triggerText`；为空时取 `alternatives[].text` 以 ` / ` 拼接；仍为空回退 `followUps[].text` 拼接 | 学习者主句是 `triggerText`；`roleHint` 把 `followUps` 列作对方可能的回应 |
| `user_responds` | 全部 `alternatives[].text`（过滤空串）以 ` / ` 拼接；`alternatives` 为空时回退全部 `followUps[].text` 拼接 | 新数据的 `followUps` 是对方听到回答后的反应，不能再当学习者参考句；只有旧数据（`alternatives` 为空）走回退 |

与此同口径的纯函数（供对话量规与示范对话消费）：

- `src/lib/scene-learning/dialogue.ts` 的 `buildRubric`：`user_responds` 的 `expectedExpressions` 与兼容字段 `referenceExpressions` 取 `alternatives[].text`（空回退 `followUps[].text`）；`user_asks` 取 `[triggerText]`（`triggerText` 为空回退 `followUps[].text`）；`aiResponseHints` 两种模式下都取 `followUps[].text`（`user_asks`=对方回答，`user_responds`=对方听到回答后的反应）；`expectedCn` 在 `user_responds` 下取第一条 `alternatives[].text_cn`，空回退第一条 `followUps[].text_cn`。
- `src/lib/scene-learning/demo-dialogue.ts` 的 `buildSceneDemoDialogue`：`user_responds` 的学习者第二句取 `alternatives[0].text`（空回退 `followUps[0].text`），中文同步取 `alternatives[0].text_cn`（空回退 `followUps[0].text_cn`）；`buildSubSceneAudioDialogue` 中该句的 `audioUrl` 为 `null`（`alternatives` 没有预生成音频），只有回退到旧 `followUps[0]` 时才沿用它的 `audio_url`。

#### 路径参数

| 参数 | 类型 | 说明 |
|------|------|------|
| subSceneId | string | 子场景ID |

#### 请求体

```json
{
  "sceneGoal": "在餐厅完成点餐",
  "dialogueHistory": [
    { "qaId": "daily_001_sub_1_qa_1", "userText": "Yes, please.", "passed": true },
    { "qaId": "daily_001_sub_1_qa_2", "userText": "No fragile.", "passed": false }
  ]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| sceneGoal | string | 否 | 场景总目标（中文），用于生成建议；缺省时回退子场景名称 |
| dialogueHistory | array | 是 | 本次对话历史，元素 `{ qaId, userText, passed }`；为空数组时直接返回 `{ "highlights": [] }` |

#### 响应示例

```json
{
  "highlights": [
    {
      "qaId": "daily_001_sub_1_qa_1",
      "userText": "Yes, please.",
      "issue": "表达自然，可以更完整",
      "betterExpression": "Yes, please. I'd like to see the menu.",
      "kind": "polish",
      "passed": true
    },
    {
      "qaId": "daily_001_sub_1_qa_2",
      "userText": "No fragile.",
      "issue": "表达不完整，缺少主语",
      "betterExpression": "No, I don't have any fragile items.",
      "kind": "issue",
      "passed": false
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| highlights[].qaId | string | 对应的问答对ID |
| highlights[].userText | string | 学习者本轮原始表达 |
| highlights[].issue | string | 问题描述（`issue`）或正向优化提示（`polish`）；模型未给出时默认「表达需要改进」/「可以更地道」 |
| highlights[].betterExpression | string | 更地道/更得体的英文表达；模型未返回该字段时该条不输出 |
| highlights[].kind | `issue` \| `polish` | `passed=false` → `issue`；`passed=true` → `polish` |
| highlights[].passed | boolean | 该条目本轮是否通过（透传请求值） |

#### 错误码与降级

| 状态码 | 响应体 | 说明 |
|--------|--------|------|
| 404 | `{ "error": "Sub-scene not found", "code": "REVIEW_SUBSCENE_NOT_FOUND" }` | 子场景不存在 |
| 503 | `{ "error": "复盘分析失败，请重试", "code": "REVIEW_LOAD_FAILED" }` | 存在有效条目但 LLM 全部失败（含单条失败逐条跳过后的全量空结果）或外层处理异常；复盘页据此展示失败态与重试，不伪装成「没有建议」 |
| 200 | `{ "highlights": [] }` | `dialogueHistory` 为空、全部 `qaId` 不匹配（没有有效条目）或客户端取消（`request.signal.aborted`）；HTTP 仍为 200，不影响复盘页展示 |
