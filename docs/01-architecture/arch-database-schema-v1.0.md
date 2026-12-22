# 语习集 - 数据库设计

> 版本: v2.18
> 最后更新: 2026-12-22
> 优先级: P1
> 阅读时间: 20分钟

---

## 文档简介

本文档详细说明语习集项目的数据库表结构、字段定义、数据格式规范及使用示例。

> **阅读指引**：先看[表关系图](#表关系图)建立整体印象，再按需查阅各表的字段定义；想快速了解数据分布可跳到[场景分类](#场景分类)。文中图表使用 Mermaid 语法，支持 Mermaid 的阅读器（GitHub、Typora、VS Code 插件等）可直接渲染。

---

## 目录

- [表结构概览](#表结构概览)
- [表关系图](#表关系图)
- [topics 表](#topics-表l2-主题层)
- [scenes 表](#scenes-表)
- [phrases 表](#phrases-表)
- [phrase_examples 表](#phrase_examples-表)
- [sub_scenes 表](#sub_scenes-表v2新增)
- [qa_pairs 表](#qa_pairs-表v2新增)
- [practice_questions 表](#practice_questions-表v5新增)
- [practice_attempts 表](#practice_attempts-表v5新增)
- [user_scene_progress 表](#user_scene_progress-表v2新增)
- [vocabulary 表](#vocabulary-表单词功能新增)
- [users 表](#users-表单词功能新增)
- [user_vocab 表](#user_vocab-表单词功能新增)
- [场景分类](#场景分类)
- [数据查询示例](#数据查询示例)
- [数据格式规范](#数据格式规范)
- [索引设计](#索引设计)

---

## 表结构概览

当前 `src/lib/db/schema.ts` 共定义 **13 张表**（下方逐表列出）。

| 表名 | 说明 | 主要字段 | 数据量 |
|------|------|----------|--------|
| `dictionaries` | 枚举字典表（迁移 0006 新增） | 类型、枚举 key、中英文文案、排序、元数据 | 9条 |
| `topics` | 主题表（L2 主题层，v2新增） | 主题名称、分类 key、封面、排序 | 15条 |
| `scenes` | 场景表（L3） | 所属主题、分类 key、难度 key、时长、标签 | 39条 |
| `sub_scenes` | 子场景表（L4，v2新增） | 子场景名称、排序、预计时长（语言资源已迁出） | 16条 |
| `qa_pairs` | 问答对表（v2新增） | 对话模式、触发文本、后续表达、逐句语言资源（`vocabulary` / `alternatives`）、音频URL | 53条（52条含 `vocabulary`、53条含 `alternatives`） |
| `practice_questions` | 练习题表（V5新增） | 题型、所属问答对、子场景内唯一顺序、三档 `level`、题型载荷 | 64条 |
| `practice_attempts` | 练习作答记录表（V5新增） | 用户、题目、子场景、原始作答、判定、提示级别、尝试序号 | 按用户/次 |
| `phrases` | 短语表 | 英文短语、中文翻译、音频URL | 约200条 |
| `phrase_examples` | 短语示例表 | 示例句子、用法说明 | 约400条 |
| `user_scene_progress` | 用户场景进度表（v2新增） | 已完成子场景、解锁状态 | 按用户 |
| `vocabulary` | 系统词库（单词功能） | 词形、音标、释义、词频、标签 | 8201 条 |
| `users` | 用户表（单词功能） | 名称、是否默认用户 | 一期 1 条默认用户 |
| `user_vocab` | 用户复习册（单词功能） | 用户、来源设备、词条、来源场景/句子、SRS 字段 | 按用户 |

### 场景内容的三层职责

| 层 | 表 | 回答的问题 | 粒度 |
|---|---|---|---|
| scene | `scenes` | 我要办成什么事？ | 一个完整任务（如酒店入住） |
| sub_scene | `sub_scenes` | 任务拆成哪几个环节？ | 一个服务环节（如确认预订） |
| qa_pair | `qa_pairs` | 这个环节里对方会说什么、我怎么答？ | 一个话轮 |

**能派生就不存储**：scene 级示范对话（`qa_pairs` 按 order 串联）、大纲（`sub_scenes` 排序 + 学习者视角转换）、scene 级语言资源汇总（各 `qa_pairs.vocabulary` 按出现顺序去重合并，练习配置最多取 8 条）、子场景语言资源计数（`qa_pairs.vocabulary` / `alternatives` 的 jsonb 数组长度按子场景求和）都是派生视图；`scenes.practice_content_cache` 已删除，禁止再引入第二份内容真源。语言资源的唯一真源是每条 `qa_pairs` 自带的两列，`sub_scenes` 上不再保存词表或句型。

**离线生成、运行时只读**：语言资源和练习题由 `prepare/scene-v4/` 离线生成、校验后导入；应用只读 `practice_questions` / `sub_scenes`，不在运行时拼题。当前线上数据状态见 [prepare/scene-v4/README.md](../../prepare/scene-v4/README.md)。

---

## 表关系图

下面的 ER 图展示 13 张表的关联关系，帮助读者快速理解数据如何串联。实线为明确的外键关系；信息架构层级为 `分类 → topics（主题）→ scenes（场景）→ sub_scenes（子场景）→ qa_pairs（问答对）→ practice_questions（练习题）`；语言资源（`vocabulary` / `alternatives`）作为 `qa_pairs` 的 JSONB 列挂在每条问答对上：

```mermaid
erDiagram
    topics        ||--o{ scenes             : "包含"
    scenes        ||--o{ sub_scenes         : "包含"
    scenes        ||--o{ user_scene_progress: "学习进度"
    sub_scenes    ||--o{ qa_pairs           : "问答对"
    sub_scenes    ||--o{ practice_questions : "练习题"
    qa_pairs      ||--o{ practice_questions : "出题依据"
    practice_questions ||--o{ practice_attempts : "作答记录"
    sub_scenes    ||--o{ practice_attempts  : "按子场景聚合"
    users         ||--o{ practice_attempts  : "归属"
    phrases       ||--o{ phrase_examples    : "示例"
    vocabulary    ||--o{ user_vocab         : "被收藏"
    users         ||--o{ user_vocab         : "拥有"

    dictionaries {
        text type PK "字典类型"
        text key PK "枚举key"
        text zh "中文文案"
        text en "英文文案"
        int sort_order "排序"
        jsonb extra "元数据"
    }
    topics {
        text id PK "主题ID"
        text category "分类key"
        text name "主题名称"
        text description "描述"
        text level "层级"
        text cover_image "封面图"
        int order "排序"
    }
    scenes {
        text id PK "场景ID"
        text name "场景名称"
        text category "分类key"
        text topic_id FK "主题ID"
        int order "主题内排序"
    }
    sub_scenes {
        text id PK "子场景ID"
        text scene_id FK "场景ID"
        int order "排序"
        int estimated_minutes "预计时长"
    }
    qa_pairs {
        text id PK "问答对ID"
        text sub_scene_id FK "子场景ID"
        text dialogue_mode "对话模式"
        jsonb follow_ups "后续表达（对方回答/反应；user_responds 旧数据存学习者应答）"
        jsonb vocabulary "逐句核心词汇 [{word,meaning,level}]"
        jsonb alternatives "换一种说法的完整句 [{text,text_cn,level}]"
    }
    practice_questions {
        text id PK "{subSceneId}_{TYPE}_{n}"
        text sub_scene_id FK "子场景ID"
        text qa_id FK "考题所属问答对"
        text type "LISTENING/CONTROLLED_OUTPUT/FREE_OUTPUT"
        int order "子场景内唯一顺序"
        text level "basic/natural/polite"
        jsonb content "题型专属载荷"
    }
    practice_attempts {
        text id PK "作答ID"
        text user_id FK "用户ID（归属 users）"
        text question_id FK "练习题ID"
        text sub_scene_id FK "子场景ID（冗余，免 join）"
        text raw_answer "学习者原始作答"
        text verdict "correct/incorrect/skipped"
        int hint_level "提示级别 0-2"
        int attempt_no "同一题第几次尝试"
        text reasoning "LLM 判定理由"
        timestamptz created_at "作答时间"
    }

    user_scene_progress {
        text user_id PK "用户ID"
        text scene_id FK "场景ID"
        jsonb completed_sub_scene_ids "已完成子场景"
        boolean is_unlocked "是否解锁"
    }
    phrases {
        text id PK "短语ID"
        text english "英文"
        text chinese "中文"
        text scene "适用场景"
    }
    phrase_examples {
        serial id PK "示例ID"
        text phrase_id FK "短语ID"
        text english "英文例句"
        text chinese "中文翻译"
    }
    vocabulary {
        text id PK "sw（归一化键）"
        text word "词形"
        text type "word/phrase"
        text phonetic "英式音标"
        text translation "中文释义"
        int bnc "BNC 词频排名"
        boolean is_ielts "是否雅思"
        text source "ecdict/ai/manual"
    }
    users {
        text id PK "用户ID"
        text name "显示名"
        boolean is_default "是否当前用户"
    }
    user_vocab {
        text id PK "{userId}_{sw}"
        text user_id FK "用户ID（归属真源）"
        text device_id "来源设备（仅归因）"
        text vocab_id FK "词条ID"
        text scene_id "来源场景"
        timestamptz due_at "SRS 到期"
        text status "new/learning/mastered"
    }
```

**关系要点**：

- 信息架构层级：`topics（主题）→ scenes（场景）→ sub_scenes（子场景）→ qa_pairs（问答对）`，逐层一对多。
- `user_scene_progress` 通过 `scene_id` 记录用户对场景的学习进度与解锁状态。
- `phrases` 与 `phrase_examples` 是独立的一对多关系，与场景体系没有外键连接（短语通过 `scene` 文本字段做逻辑关联）。
- `qa_pairs.vocabulary` / `qa_pairs.alternatives`、`follow_ups`、`content`、`completed_sub_scene_ids` 都是 JSONB 字段，内部结构见各表章节；`sub_scenes` 的原 `vocabulary` / `patterns` 两列已由迁移 0008 删除。
- 子场景列表接口与大纲页的 `vocabularyCount` / `alternativeCount` 不是存储列，而是各自子场景下所有 `qa_pairs.vocabulary` / `alternatives` 的 jsonb 数组长度之和（SQL 聚合，无 qa 的子场景按 0 返回）。
- `practice_questions` 挂在子场景之下，并通过必填外键 `qa_id` 指向它考的那个 `qa_pairs` 记录；`practice_attempts` 同时冗余 `sub_scene_id`，为的是按子场景聚合复盘时不必回 join 题目表。
- `practice_attempts.user_id` 归属 `users`：一期取 `is_default = true` 的那条记录，与 `user_vocab` 同一条身份口径。
- `users` 与 `user_vocab` 是一对多：一个词条可被多个用户收藏，同一用户同一词条只有一条（唯一约束 `user_id + vocab_id`）。
- `user_vocab.device_id` 只是来源归因，**不参与鉴权**：判断「这是谁的复习册」只看 `user_id`。
- `vocabulary` 与 `phrases` **不是同一件事**：`phrases` 是「要教的表达」（人工挑选、带场景与难度），`vocabulary` 是「要查的词条」（ECDICT 导入、按 `sw` 归一化）。

---

## dictionaries 表（迁移 0006 新增）

枚举字典表：保存「枚举 key → 展示文案」的唯一真源。场景分类、场景难度的展示文案只存在这里，代码只认 key；前端统一经 `GET /api/dictionaries` + `useDict().t(type, key)` 解析，不在页面里另写中文映射。

### 表定义

```typescript
// src/lib/db/schema.ts
export const dictionaries = pgTable('dictionaries', {
  type: text('type').notNull(),
  key: text('key').notNull(),
  zh: text('zh').notNull(),
  en: text('en'),
  sortOrder: integer('sort_order').notNull().default(0),
  extra: jsonb('extra').$type<Record<string, unknown>>().notNull().default({}),
}, (table) => ({
  pk: primaryKey({ columns: [table.type, table.key] }),
}))
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `type` | text | ✅ | 字典类型（复合主键之一）：`scene-category` / `scene-difficulty`，白名单与 `src/lib/dictionary/types.ts` 的 `DICTIONARY_TYPES` 一致 |
| `key` | text | ✅ | 枚举 key（复合主键之一），存入 `topics.category` / `scenes.category` / `scenes.difficulty` 的就是它 |
| `zh` | text | ✅ | 中文展示文案 |
| `en` | text | - | 英文展示文案（可空，`translate` 回退到 `zh`） |
| `sort_order` | integer | ✅ | 同 type 内展示顺序（默认 0）；场景列表分区顺序即来自此列 |
| `extra` | jsonb | ✅ | 与渲染框架无关的元数据（默认 `{}`）；Tailwind class 等样式串不得入库 |

### 种子数据（9 行）

| type | key | zh | en | sort_order |
|------|-----|----|----|------------|
| `scene-category` | `travel` | 出国旅行 | Travel Abroad | 1 |
| `scene-category` | `food` | 日常餐饮 | Food & Dining | 2 |
| `scene-category` | `shop` | 购物消费 | Shopping | 3 |
| `scene-category` | `service` | 城市服务 | Everyday Services | 4 |
| `scene-category` | `transit` | 交通出行 | Getting Around | 5 |
| `scene-category` | `social` | 社交人际 | Social & Relationships | 6 |
| `scene-difficulty` | `beginner` | 初级 | Beginner | 1 |
| `scene-difficulty` | `intermediate` | 中级 | Intermediate | 2 |
| `scene-difficulty` | `advanced` | 高级 | Advanced | 3 |

### 约束与边界

- **复合主键 `(type, key)`**：同一 key 在不同 type 下允许重名（`travel` 只属于 category，`beginner` 只属于 difficulty）；主键名 `dictionaries_type_key_pk`。
- **不加外键**：`topics.category` 与 `scenes.category` 同指 `scene-category`、`scenes.difficulty` 指 `scene-difficulty`，是「一列指向同一张多态字典表不同 type」的引用，Postgres 外键无法表达按 type 过滤；迁移本身不对现有数据做断言，一致性由 `scripts/check-dictionary-consistency.mjs` 独立校验（无 `DATABASE_URL` 时 SKIP）。
- **只存 key，不抄中文**：中文值只出现在 `dictionaries` 表；代码里 `CATEGORY_KEYS` / `SCENE_DIFFICULTY_KEYS` 仅是防手滑的类型白名单，不承载文案。
- **语义隔离**：`scene-difficulty` 只服务场景难度；语音练习的 `easy/medium/hard` 与短语难度（`phrases.difficulty`）是另一套值域，不放进本表。
- **缓存**：`listDictionaryEntries()` 60 秒进程内缓存（只缓存成功、失败下次重试），并发请求共享同一个在途 Promise（inflight 去重）；`listDictionaryEntriesByType(type)` 复用全量缓存再按 type 过滤，不单独查库；`/api/dictionaries` 响应头 `s-maxage=300, stale-while-revalidate=86400`。服务端 `resolveDictionaryText()` 遇到缺失 key 或空文案会 `console.warn` 并回退 null（生产每 key 一次）。

### 迁移与回滚（`drizzle/0006_dictionaries.sql`）

- 迁移先建 `_bak_0006_scene_category` / `_bak_0006_topic_category` 两张备份表并写入字典种子，再按显式 VALUES 表只把命中的旧中文值改为 key；未命中的值原样保留，不读取现有数据做前置/后置断言（迁移不依赖库内数据，可在任意数据状态上执行）。数据是否全部符合字典由 `scripts/check-dictionary-consistency.mjs` 单独校验。
- 回滚脚本 `drizzle/0006_dictionaries.down.sql` 按字典 key→zh 还原三列，并 DROP `dictionaries` 与两张备份表；已在 Neon 分支实测 up → down（中文完整恢复）→ 再 up。
- 从 `drizzle/0006` 起，任何写 `topics.category` / `scenes.category` / `scenes.difficulty` 的脚本必须写 key；导入脚本（`.temp/scene-taxonomy-v5/import-final-taxonomy.cjs`）已内置中文→key 映射与未知值报错。

---

## topics 表（L2 主题层）

主题是信息架构的第二层：`分类 → 主题 → 场景 → 子场景`。主题把同一分类下的场景再做一次聚合，前端主题页通过它组织场景列表。

### 表定义

```typescript
// src/lib/db/schema.ts
export const topics = pgTable('topics', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  level: text('level'),
  coverImage: text('cover_image'),
  order: integer('order').notNull().default(1),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，主题ID |
| `category` | text | ✅ | 所属分类 key（`dictionaries` 中 `type='scene-category'`）：`travel`/`food`/`shop`/`service`/`transit`/`social`；展示文案查字典，不存中文 |
| `name` | text | ✅ | 主题名称 |
| `description` | text | - | 主题描述 |
| `level` | text | - | 层级标识 |
| `cover_image` | text | - | 主题封面图URL |
| `order` | integer | ✅ | 同分类内的排序，默认1 |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

### 关联关系

- 一个主题（`topics`）包含多个场景（`scenes`），通过 `scenes.topic_id` 建立一对多关系。
- 相关接口见 [GET /api/topics](../03-api/api-endpoints-v1.0.md) 与 `GET /api/topics/[id]`。

---
## scenes 表

### 表定义

```typescript
// src/lib/db/schema.ts
export const scenes = pgTable('scenes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  topicId: text('topic_id').references(() => topics.id), // L2 主题层
  order: integer('order'),                               // 主题内排序
  description: text('description').notNull(),
  difficulty: text('difficulty').notNull(),
  duration: integer('duration').default(10),
  tags: jsonb('tags'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式：`{category_prefix}_{number}`，如 `daily_001` |
| `name` | text | ✅ | 场景名称，如"餐厅点餐" |
| `category` | text | ✅ | 分类 key（`dictionaries` 中 `type='scene-category'` 对应条目）：`travel`/`food`/`shop`/`service`/`transit`/`social`（详见[场景分类](#场景分类)） |
| `topic_id` | text | - | 所属主题ID，外键关联 `topics.id`（L2 主题层） |
| `order` | integer | - | 在所属主题内的排序 |
| `description` | text | ✅ | 场景描述，简要说明场景内容 |
| `difficulty` | text | ✅ | 难度 key（`dictionaries` 中 `type='scene-difficulty'`）：`beginner`/`intermediate`/`advanced`；展示文案查字典 |
| `duration` | integer | - | 学习时长（分钟），默认10分钟 |
| `tags` | jsonb | - | 关键词标签数组，如 `["餐厅", "点餐", "食物"]` |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

> ⚠️ **废弃字段说明**：下面三节（`dialogue`、`dialogue analysis`、`vocabulary`）描述的是**旧版场景数据格式，现已废弃**。
> 当前 `schema.ts` 的 `scenes` 表已移除 `dialogue` / `vocabulary` 字段，业务代码也不再读取；它们只残留在早期数据库迁移（`drizzle/0000_daffy_magneto.sql`）中，保留在此仅为历史数据参考。
> 现在的对话内容存放在 `sub_scenes → qa_pairs`；练习题存放在 `practice_questions`，作答记录存放在 `practice_attempts`。
> **`scenes.practice_content_cache` 已于迁移 `drizzle/0004_scene_content_model.sql` 中 `DROP COLUMN`**：它是同一份内容的第二个真源（LLM 现编的练习配置）与 `sub_scenes` / `qa_pairs` 必然漂移，练习配置改为从 `sub_scenes` / `qa_pairs` 派生。
### dialogue 字段格式（已废弃）

```typescript
interface DialogueContent {
  index: number;           // 对话项索引，从1开始
  round_number: number;    // 轮次编号
  speaker: string;         // 说话人标识，如 "waiter", "customer"
  speaker_name: string;    // 说话人名称，如 "服务员", "顾客"
  text: string;           // 英文内容
  translation: string;    // 中文翻译
  audio_url: string;      // 音频URL
  is_key_qa: boolean;     // 是否是关键问答（学习重点）
}
```

**示例:**

```json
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
```

### dialogue analysis 字段格式（对话分析，已废弃）

对于关键问答（`is_key_qa: true`）的对话项，包含对话分析数据：

```typescript
interface DialogueAnalysis {
  analysis_detail: string;        // 对话分析说明
  standard_answer: Answer;        // 标准回答
  alternative_answers: Answer[];  // 备选回答列表
  usage_notes: string;           // 用法说明
}

interface Answer {
  text: string;          // 英文回答内容
  translation: string;   // 中文翻译
  scenario: string;      // 使用场景说明
  formality: 'casual' | 'neutral' | 'formal';  // 语气正式程度
}
```

**formality 字段可选值说明：**

| 值 | 说明 | 使用场景 |
|----|------|----------|
| `casual` | 随意/非正式 | 朋友、熟人之间的对话 |
| `neutral` | 中性 | 一般服务场合，不特别正式也不随意 |
| `formal` | 正式 | 商务场合、正式宴会、重要场合 |

**示例:**

```json
{
  "analysis_detail": "这是进店时的初次接触。服务员询问是否有预订，顾客提出入座要求。",
  "standard_answer": {
    "text": "A table for two, please.",
    "translation": "请安排一张两人桌。",
    "scenario": "当你进入餐厅没有预订，需要告诉服务员人数时使用。",
    "formality": "neutral"
  },
  "alternative_answers": [
    {
      "text": "We'd like a table for two, please.",
      "translation": "我们想要一张两人桌。",
      "scenario": "更礼貌地表达需求，适合正式场合。",
      "formality": "formal"
    },
    {
      "text": "Just two of us.",
      "translation": "就我们两个人。",
      "scenario": "比较随意的回答，通常配合手势。",
      "formality": "casual"
    }
  ],
  "usage_notes": "表达人数时常用 'A table for + 数字'。"
}
```

### vocabulary 字段格式（已废弃）

```typescript
interface VocabularyItem {
  vocab_id: string;              // 词汇唯一标识
  type: 'word' | 'phrase';       // 类型：单词或短语
  content: string;              // 英文内容
  phonetic: string;             // 音标
  translation: string;          // 中文翻译
  round_number: number;         // 所属对话轮次
  audio_url: string;            // 词汇音频URL
  example: string;              // 例句
  example_translation: string;  // 例句翻译
  example_audio_url: string;    // 例句音频URL
  difficulty: 'easy' | 'medium' | 'hard';  // 难度
}
```

**示例:**

```json
{
  "vocab_id": "vocab_001",
  "type": "phrase",
  "content": "make a reservation",
  "phonetic": "/meɪk ə ˌrezərˈveɪʃn/",
  "translation": "预约",
  "round_number": 1,
  "audio_url": "https://xxx.cos.ap-beijing.myqcloud.com/scene/daily_001/vocabulary/daily_001_vocab1_phrase.mp3",
  "example": "I'd like to make a reservation for two.",
  "example_translation": "我想预约两个人的位置。",
  "example_audio_url": "https://xxx.cos.ap-beijing.myqcloud.com/scene/daily_001/vocabulary/daily_001_vocab1_example.mp3",
  "difficulty": "easy"
}
```

---

## phrases 表

### 表定义

```typescript
export const phrases = pgTable('phrases', {
  id: text('id').primaryKey(),
  english: text('english').notNull(),
  chinese: text('chinese').notNull(),
  partOfSpeech: text('part_of_speech').notNull(),
  scene: text('scene').notNull(),
  difficulty: text('difficulty').notNull(),
  pronunciationTips: text('pronunciation_tips').notNull(),
  audioUrl: text('audio_url'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式：`phrase_{number}` |
| `english` | text | ✅ | 英文短语 |
| `chinese` | text | ✅ | 中文翻译 |
| `part_of_speech` | text | ✅ | 词性，如 `phrase`, `verb`, `noun` |
| `scene` | text | ✅ | 适用场景名称，如"餐厅" |
| `difficulty` | text | ✅ | 难度：`初级`/`中级`/`高级` |
| `pronunciation_tips` | text | ✅ | 发音提示和技巧 |
| `audio_url` | text | - | 音频文件URL |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

---

## phrase_examples 表

### 表定义

```typescript
export const phraseExamples = pgTable('phrase_examples', {
  id: serial('id').primaryKey(),
  phraseId: text('phrase_id').notNull().references(() => phrases.id),
  title: text('title').notNull(),
  desc: text('desc').notNull(),
  english: text('english').notNull(),
  chinese: text('chinese').notNull(),
  usage: text('usage').notNull(),
  audioUrl: text('audio_url'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | serial | ✅ | 自增主键 |
| `phrase_id` | text | ✅ | 关联的短语ID，外键 |
| `title` | text | ✅ | 示例标题，如"餐厅预约" |
| `desc` | text | ✅ | 示例描述，说明使用场景 |
| `english` | text | ✅ | 英文例句 |
| `chinese` | text | ✅ | 中文翻译 |
| `usage` | text | ✅ | 用法说明 |
| `audio_url` | text | - | 例句音频URL |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

### 关联关系

- 一个短语（`phrases`）可以有多个示例（`phrase_examples`）
- 通过 `phrase_id` 建立一对多关系

---

## sub_scenes 表（v2新增）

### 表定义

```typescript
export const subScenes = pgTable('sub_scenes', {
  id: text('id').primaryKey(),                                    // 格式: {scene_id}_sub_{n}
  sceneId: text('scene_id').notNull().references(() => scenes.id),
  name: text('name').notNull(),
  description: text('description').notNull(),
  order: integer('order').notNull(),
  estimatedMinutes: integer('estimated_minutes').default(5),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式：`{scene_id}_sub_{n}`，如 `daily_001_sub_1` |
| `scene_id` | text | ✅ | 关联的场景ID，外键 |
| `name` | text | ✅ | 子场景名称，如"托运行李" |
| `description` | text | ✅ | 子场景描述 |
| `order` | integer | ✅ | 在场景中的排序，从1开始 |
| `estimated_minutes` | integer | - | 预计学习时长（分钟），默认5分钟 |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

> **语言资源列已删除**：`sub_scenes.vocabulary`（原 `SubSceneVocabulary[]`）与 `sub_scenes.patterns`（原 `SubScenePattern[]`，槽位类型 `SubScenePatternSlot`）在迁移 `0004` 中加入，现由 [0008_drop_subscene_language_resources.sql](../../drizzle/0008_drop_subscene_language_resources.sql) 删除；对应的 `SubSceneVocabulary` / `SubScenePattern*` 类型已从 `src/lib/db/schema.ts` 移除。语言资源的唯一真源下沉到每条 `qa_pairs`（见下方 [qa_pairs 逐句语言资源](#逐句语言资源迁移-0007-新增)），子场景不再保存词表或句型模板，`GET /api/sub-scenes/[subSceneId]` 返回的 `subScene` 也不再包含这两列。

### 语言资源迁移与回填（迁移 0007 / 0008）

语言资源主真源从 `sub_scenes` 迁到 `qa_pairs`；**回填已内置在 0007 的 SQL 里**，按顺序执行两条迁移即可，不依赖任何不入库的手工脚本：

1. **`drizzle/0007_qa_language_resources.sql`（journal `idx: 7`）**：先给 `qa_pairs` 加 `vocabulary`、`alternatives` 两列，均为 `jsonb NOT NULL DEFAULT '[]'::jsonb`（带默认值保证既有行得到空数组，后续插入未显式提供时仍是 `[]` 而不是 `NULL`）；**同一迁移内随即用 SQL 回填**：词汇从所属 `sub_scenes` 旧 `vocabulary` 中按本 qa 台词文本命中优先取前 3 条；`alternatives` 对 `user_asks` 用旧 `patterns` 模板填首个槽位候选、`user_responds` 用旧 `follow_ups` 文本，排除与 `trigger_text` 相同的句子后去重取前 2 条。只填 `jsonb_array_length(...) = 0` 的 qa，已有资源不覆盖（幂等）。旧列通过 `to_jsonb(s) -> 'key'` 读取，列已被手工删除的环境读不到键，回填自动 no-op。
2. **`drizzle/0008_drop_subscene_language_resources.sql`（journal `idx: 8`）**：`ALTER TABLE sub_scenes DROP COLUMN IF EXISTS vocabulary / patterns`，可重复执行，且兼容已手工删过列的环境。

`.temp/backfill-qa-resources.cjs`（不入库）现在是 0007 SQL 的离线等价版，只用于质量复核：`--dry-run` / `--stats` 只读，无参数写入仅作历史补救；部署顺序不再包含它。

**回填现状（2026-12-19）**：53 条 qa 中 52 条有 `vocabulary`、53 条有 `alternatives`。其中旧数据的 `alternatives` 来自旧 `sub_scenes.patterns` 模板填占位，`text_cn` 为空；它们只是兼容旧数据结构的占位，不等同于新生成脚本产出的「换一种说法」。0007 / 0008 没有配套的 `.down.sql`。

### 关联关系

- 一个场景（`scenes`）可以有多个子场景（`sub_scenes`）
- 通过 `scene_id` 建立一对多关系

---

## qa_pairs 表（v2新增）

### 表定义

```typescript
export const qaPairs = pgTable('qa_pairs', {
  id: text('id').primaryKey(),                                    // 格式: {sub_scene_id}_qa_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  dialogueMode: text('dialogue_mode').notNull(),                  // 'user_responds' | 'user_asks'
  triggerText: text('trigger_text').notNull(),                    // 触发文本（英文）
  triggerTextCn: text('trigger_text_cn').notNull(),               // 触发文本（中文）
  triggerSpeakerRole: text('trigger_speaker_role').notNull(),     // 触发说话者角色
  scenarioHint: text('scenario_hint'),                            // 场景提示（英文）
  scenarioHintCn: text('scenario_hint_cn'),                       // 场景提示（中文）
  followUps: jsonb('follow_ups').notNull(),                       // FollowUp[]；user_asks=对方回答，user_responds 新数据=对方听到回答后的反应
  /** 本 qa 的核心词汇 VocabularyItem[]，最多 3 条 */
  vocabulary: jsonb('vocabulary').$type<VocabularyItem[]>().notNull().default([]),
  /** 换一种说法的完整句 QAAlternative[]，最多 2 条；旧数据为空数组 */
  alternatives: jsonb('alternatives').$type<QAAlternative[]>().notNull().default([]),
  usageNote: text('usage_note'),                                  // 使用说明
  audioUrl: text('audio_url'),                                    // trigger_text 的真人音频（COS:/...）
  order: integer('order').notNull(),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式：`{sub_scene_id}_qa_{n}`，如 `daily_001_sub_1_qa_1` |
| `sub_scene_id` | text | ✅ | 关联的子场景ID，外键 |
| `dialogue_mode` | text | ✅ | 对话模式：`user_responds`（用户回应）或 `user_asks`（用户提问） |
| `trigger_text` | text | ✅ | 触发文本（英文），根据模式不同含义不同（见下方逐句语言资源） |
| `trigger_text_cn` | text | ✅ | 触发文本（中文翻译） |
| `trigger_speaker_role` | text | ✅ | 触发说话人的角色，如 "服务员"、"店员"；无明确说话人时可填空字符串 |
| `scenario_hint` | text | - | 场景提示（英文），帮助用户理解语境 |
| `scenario_hint_cn` | text | - | 场景提示（中文翻译） |
| `follow_ups` | jsonb | ✅ | 后续表达数组 `FollowUp[]`，语义随模式不同：`user_asks` 是对方可能的回答；`user_responds` 新数据是对方听到学习者回答后的反应，旧数据仍是学习者应答（回退用），见下方逐句语言资源与格式说明 |
| `vocabulary` | jsonb | ✅ | 逐句核心词汇 `VocabularyItem[]`，**NOT NULL DEFAULT `'[]'::jsonb`**（迁移 0007 新增）。新生成数据每条 qa 2–3 条，schema 注释上限 3 条；旧数据可能是空数组 |
| `alternatives` | jsonb | ✅ | 换一种说法的完整句 `QAAlternative[]`，**NOT NULL DEFAULT `'[]'::jsonb`**（迁移 0007 新增）。新生成数据每条 qa 1–2 条，schema 注释上限 2 条；旧数据可能是空数组，消费方回退 `follow_ups` |
| `usage_note` | text | - | 使用说明 |
| `audio_url` | text | - | trigger_text 的真人音频（`COS:/...` 格式） |
| `order` | integer | ✅ | 在子场景中的排序，从1开始 |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

> **没有 `answer` 字段**：学习者的表达由 `trigger_text`（`user_asks`）或 `alternatives`（`user_responds`）承载；新增资源列时不要按旧「一问一答」直觉再造一个单一标准答案列。

### 对话模式说明

`dialogue_mode` 字段定义了问答对的交互模式：

| 模式 | 值 | 说明 | 触发文本含义 |
|------|-----|------|-------------|
| 用户回应 | `user_responds` | 服务方先说话，用户需要回应 | 服务方说的话（如服务员的问题） |
| 用户提问 | `user_asks` | 用户先提问，服务方回答 | 用户应该问的问题 |

> **判定口径只看 `dialogue_mode`。** `qa_pairs.learn_requirement` 已于迁移 `drizzle/0004_scene_content_model.sql` 中 `DROP COLUMN`——它是「这条 qa 怎么练」的第二份真源，与 `dialogue_mode` 重复且实测存在 22 处矛盾标注。原先由它派生的两件事，改由 `dialogue_mode` 承担：
>
> | 原 `learn_requirement` | 原含义 | 现口径 |
> |---|---|---|
> | `speak_trigger` | 需要会说触发句 | `dialogue_mode === 'user_asks'` |
> | `speak_followup` | 需要会说后续表达 | `dialogue_mode === 'user_responds'` |
> | `listen_only` | 听懂即可 | 直接删除：750 条数据中 0 命中，是从未有真实数据进入的死分支 |

**user_responds 模式示例：**
- 场景：餐厅点餐
- 服务员说："Would you like to see the menu?"
- 用户需要回应：`alternatives` 给出完整句回应（如 "Yes, please."），新数据的 `follow_ups` 是服务员听到回答后的反应

**user_asks 模式示例：**
- 场景：酒店入住
- 用户应该问："What time is breakfast served?"（`trigger_text` 是学习者主句）
- `alternatives` 是换一种说法的完整句；`follow_ups` 是前台可能给出的回答

### 逐句语言资源（迁移 0007 新增）

语言资源的主真源已从 `sub_scenes` 下沉到 `qa_pairs`：每条 qa 自带 `vocabulary` 与 `alternatives`。两列共用三档表达档位 `LanguageLevel`；类型定义在 `src/lib/db/schema.ts`，并由 `src/lib/db/schema.ts` 的 `qaPairs` 列 `$type` 约束：

```typescript
/** 表达档位：basic 敢开口 / natural 像本地人 / polite 更得体 */
export type LanguageLevel = 'basic' | 'natural' | 'polite'

/** 问答对携带的核心词汇（由该 qa 的台词与语境决定，不再挂在子场景上） */
export interface VocabularyItem {
  word: string
  meaning: string
  level: LanguageLevel
}

/** 同义/换一种说法的完整句替代，不是原句挖槽换地名 */
export interface QAAlternative {
  text: string
  text_cn: string
  level: LanguageLevel
}
```

两种模式下的语义（对照上表与下方完整示例）：

| 模式 | `trigger_text` 是谁说的 | `alternatives` 是什么 | `follow_ups` 是什么 |
|------|------------------------|------------------------|----------------------|
| `user_asks` | 学习者主句（学习者先开口） | 1–2 条换一种说法的**完整句**，意思不变、句式/说法不同 | 对方可能的回答（学习页最多展示 3 条「对方可能这样答」） |
| `user_responds` | 对方台词（对方先开口） | 学习者 1–2 条可回应的**完整句** | 新数据：对方听到学习者回答后的反应（生成脚本产出 2–3 条，条数由真实走向决定）；旧数据：仍存学习者应答，`alternatives` 为空时消费方回退 `follow_ups` |

约束与兼容口径：

- **alternatives 不允许是原句挖槽换地名、也不许换目的地、更不许是互斥意图**：把 `Where is the train station?` 改成 `Where is the bus station?` 只是同骨架换词，不算换一种说法。生成脚本用全 token LCS / 较长句长 ≥ 0.80 或（去停用词后的）内容词 Jaccard ≥ 0.85 判为同句并拒绝；再抽原句里有区分度的实体词（如 `train` / `city`，刻意不含 station/office 这类通用后缀）作语义锚，要求同一 qa 的 alternatives 保留至少一个锚——「换说法不换目的地」，既拦 `train station`→`bus station`，也拦同一 qa 内一条说 `city museum`、另一条说 `post office`。此外同一 qa 的 alternatives 必须是「同一意图的不同说法」：若两条各自有明确目标实体（地点/活动/物品，如一条找餐厅 `restaurant/eat`、一条买东西 `phone card/buy`）却毫无交集，判为互斥意图并拒绝。`user_asks` 的 alternatives 还须是学习者提问，不能是对方的回答口吻（Sure/Go straight 开头）。
- **vocabulary 的词必须属于该 qa 的「学习者台词」**：`user_asks` 看 `trigger_text` + `alternatives`（都是学习者会开口说的话），`user_responds` 看 `alternatives`（不是 `trigger_text`）。匹配用词形还原后的内容词交集（至少命中一个内容词），不规则动词/单复数/时态归一、冠词归一，`looking for` 可对上台词里的 `look for`、`on the right side` 可对上 `on your right`；纯礼貌用语（Excuse me 等）回退到词形还原后的连续匹配。新生成数据每条 qa 2–3 条、同 qa 内不重复、每条最多 4 词，禁止把半句话当词条（含情态动词+主语的 `Could you show me`），同一 qa 的词条之间不得共享单词（避免 `very much` / `help` / `for your help` 这种同句碎片）。
- **练习题 slotTruth 必须是场景可替换实参**：地点/时间/数量/人名等，不能是形容词/副词（`kind` / `helpful` 填回原词等于没练）或出题术语（`interruption` / `action` / `request`）。槽位名必须是具体语义角色（place/time/direction/name），不能是泛化占位（`thing` / `landmark` 填回上下文词＝复述）；地点类槽位（place/destination/location/landmark）的真值必须是地点词，禁止 `place=phone card` 这类语义类别错配。此约束对 CONTROLLED_OUTPUT 与 FREE_OUTPUT 都生效。
- **旧数据兼容**：`user_responds` 的 `alternatives` 为空时，学习卡、示范对话、复盘参考句与对话量规都回退到 `follow_ups`（取其中作为学习者应答的旧语义）；`user_asks` 没有 `alternatives` 时不编造。新数据的 `user_responds` 学习卡不展示 `follow_ups` 反应区。
- **回填占位不是新资源**：预览库现有 53 条 qa 中 52 条有 `vocabulary`、53 条有 `alternatives`；旧数据的 `alternatives` 由旧 `sub_scenes.patterns` 模板填占位，`text_cn` 为空，需要重新生成才能得到真实换一种说法。

### follow_ups 字段格式

```typescript
interface FollowUp {
  text: string;       // 英文表达（对方台词/反应，或旧 user_responds 数据中的学习者应答）
  text_cn: string;    // 中文翻译
  audio_url?: string; // 该表达的音频（COS:/... 格式）
}
```

`follow_ups` 在不同模式/新旧数据中的含义见上节；元素的字段形状始终是 `FollowUp`。示例（`user_asks` 的对方可能回答 / `user_responds` 新数据的对方反应）：

```json
[
  {
    "text": "Of course. Here is our menu.",
    "text_cn": "当然，这是我们的菜单。",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp1.mp3"
  },
  {
    "text": "No problem. Take your time.",
    "text_cn": "没关系，您慢慢看。",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp2.mp3"
  }
]
```

### 完整示例数据

**user_responds 模式示例（新语义：学习者回应在 alternatives，follow_ups 是对方反应）：**

```json
{
  "id": "daily_001_sub_1_qa_1",
  "sub_scene_id": "daily_001_sub_1",
  "dialogue_mode": "user_responds",
  "trigger_text": "Would you like to see the menu?",
  "trigger_text_cn": "您想看菜单吗？",
  "trigger_speaker_role": "服务员",
  "scenario_hint": "The waiter is offering you a menu at a restaurant.",
  "scenario_hint_cn": "服务员在餐厅给你提供菜单。",
  "follow_ups": [
    { "text": "Of course. Here is our menu.", "text_cn": "当然，这是我们的菜单。", "audio_url": null },
    { "text": "No problem. Take your time.", "text_cn": "没关系，您慢慢看。", "audio_url": null },
    { "text": "Sure. I will give you a few minutes.", "text_cn": "好的，我给您几分钟时间。", "audio_url": null }
  ],
  "vocabulary": [
    { "word": "please", "meaning": "请；好的", "level": "basic" },
    { "word": "know", "meaning": "知道", "level": "basic" },
    { "word": "want", "meaning": "想要", "level": "natural" }
  ],
  "alternatives": [
    { "text": "Yes, please.", "text_cn": "好的，谢谢。", "level": "basic" },
    { "text": "No thanks, I already know what I want.", "text_cn": "不用了，我已经知道想要什么了。", "level": "natural" }
  ],
  "usage_note": "这是餐厅进店后的常见对话，可以根据是否需要看菜单来选择回应。",
  "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
  "order": 1
}
```

**user_asks 模式示例（trigger 是学习者主句，alternatives 是换一种说法的完整句，follow_ups 是对方可能回答）：**

```json
{
  "id": "travel_001_sub_2_qa_3",
  "sub_scene_id": "travel_001_sub_2",
  "dialogue_mode": "user_asks",
  "trigger_text": "What time is breakfast served?",
  "trigger_text_cn": "早餐几点供应？",
  "trigger_speaker_role": "",
  "scenario_hint": "You want to know the breakfast hours at your hotel.",
  "scenario_hint_cn": "你想知道酒店的早餐时间。",
  "follow_ups": [
    { "text": "Breakfast is served from 7 to 10 am.", "text_cn": "早餐供应时间是早上7点到10点。", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp1.mp3" },
    { "text": "It's served from 7 to 10 every morning.", "text_cn": "每天早上7点到10点供应。", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp2.mp3" },
    { "text": "From 7 to 10 am. Would you like a table by the window?", "text_cn": "早上7点到10点。您想要靠窗的位置吗？", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp3.mp3" }
  ],
  "vocabulary": [
    { "word": "breakfast", "meaning": "早餐", "level": "basic" },
    { "word": "served", "meaning": "供应", "level": "basic" }
  ],
  "alternatives": [
    { "text": "Could you tell me when breakfast is served?", "text_cn": "您能告诉我早餐几点供应吗？", "level": "natural" },
    { "text": "What are the breakfast hours?", "text_cn": "早餐是几点到几点？", "level": "basic" }
  ],
  "usage_note": "在酒店入住时询问早餐时间是常见需求。",
  "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_trigger.mp3",
  "order": 3
}
```

### 关联关系

- 一个子场景（`sub_scenes`）可以有多个问答对（`qa_pairs`）
- 通过 `sub_scene_id` 建立一对多关系
- 每条 qa 自带 `vocabulary` / `alternatives`；练习配置与子场景计数从这些列派生，不另存第二份

---

## practice_questions 表（V5新增）

练习题挂在子场景之下，并通过**必填外键** `qa_id` 指向它考的那条 `qa_pairs`——「这题和哪个问答对同源」是库级约束，不是出题脚本的自觉。旧表 `sub_scene_practice_questions` 已在迁移 `drizzle/0004_scene_content_model.sql` 中 `DROP TABLE`：它的 `type` 只有 `choice / fill_blank / speaking` 三值，混用了「支架形式」与「输出媒介」两个维度，且 `qaId` 允许为空（线上历史数据 57% 为 null）。

### 表定义

```typescript
// src/lib/db/schema.ts
export const practiceQuestions = pgTable('practice_questions', {
  id: text('id').primaryKey(),                                    // 格式: {subSceneId}_{TYPE}_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  type: text('type').notNull(),                                   // LISTENING | CONTROLLED_OUTPUT | FREE_OUTPUT
  qaId: text('qa_id').notNull().references(() => qaPairs.id),     // 必填外键：这题考的是哪个 qa_pair
  order: integer('order').notNull(),                              // 子场景内全局顺序，唯一
  level: text('level').notNull(),                                 // basic | natural | polite
  content: jsonb('content').notNull(),                            // 题型专属载荷
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式 `{subSceneId}_{TYPE}_{n}`，如 `daily_001_sub_1_LISTENING_1` |
| `sub_scene_id` | text | ✅ | 关联的子场景ID，外键 → `sub_scenes.id`（`ON DELETE CASCADE`） |
| `type` | text | ✅ | 题型，**仅三值**：`LISTENING`（听理解，封闭答案空间）/ `CONTROLLED_OUTPUT`（受控产出，有 scaffold + hint）/ `FREE_OUTPUT`（自由产出，无支架）。CHECK 约束 `practice_questions_type_check` 兜底 |
| `qa_id` | text | ✅ | **必填**外键 → `qa_pairs.id`（`ON DELETE CASCADE`）。题目必须能追溯到它考的那条问答对，否则「题干与答案同源」无法校验 |
| `order` | integer | ✅ | 子场景内的全局顺序，从 1 开始，**同一子场景内唯一**（唯一索引 `practice_questions_sub_scene_order_idx`）。顺序是学习推进的依据，冲突即不可用 |
| `level` | text | ✅ | 表达档位：`basic` / `natural` / `polite`，CHECK 约束 `practice_questions_level_check` 兜底——三档筛选若漏值会静默丢数据 |
| `content` | jsonb | ✅ | 题型专属载荷，形状由 `type` 唯一决定，见下方格式说明 |
| `created_at` / `updated_at` | timestamptz | - | 创建 / 更新时间 |

### 练习题型设计（T1–T5）

练习的目的不是让学习者把题面读一遍，而是**定位他会不会在这个场景里完成交际动作**。掌握一个子场景的定义是：在信息差下能听懂对方这句话，并且能自己把该场景的每个交际动作说出来。练习负责「定位哪一句不会说」，整合检验交给 AI 对话。

四种能力对应五类题：

| 编号 | 题型 | 考什么 | 题面给什么 | 学习者要做什么 | 判定锚点 | 当前落地 |
|------|------|--------|------------|----------------|----------|----------|
| T1 | 听懂（`LISTENING`） | 听懂对方这句话的意图或关键细节 | 只播对方音频；4 个同构、等长的中文选项；作答前不显示原文 | 选一个与自己听到的意思一致的选项 | 选项索引硬判，不调 LLM | ✅ 已落地 |
| T2 | 有支架产出（`CONTROLLED_OUTPUT`） | 用给定语言形式完成交际动作 | 中文情境 + 中文要点；对方先开口时播对方台词；句型支架与候选默认收起，点「要一点提示」才展开 | 自己组织一句完整的话，把情境里的事实说清楚 | 信息槽 + 交际动作是否完成 | ✅ 已落地 |
| T3 | 无支架产出（`FREE_OUTPUT`） | 不给句型，自己组织话说 | 只有中文情境 + 中文要点；对方先开口时播对方台词 | 自己说一句完整的话完成动作 | 信息槽 + 交际动作是否完成 | ✅ 已落地 |
| T4 | 换说法 / 得体 | 同一件事换一种说法，并对不同对象调整语气 | 情境 + 事实 + 说话对象 | 换一种得体说法完成同一个动作 | 信息槽 + 得体（得体只提示，不阻断） | ⏳ 未落地（数据模型尚无独立 type） |
| T5 | 修复 | 没听懂时请对方重复 / 换说法 / 放慢 | 情境 = 没听清 | 说出一个修复请求 | 是否构成修复请求 | ⏳ 未落地（当前按普通 CO/FO 判信息槽） |

出题骨架由子场景的 qa 数推导，保证「每个交际动作各一道产出题，空位补听力」：

- `N ≥ 4`：4 道产出题，不出独立听力；题型按每个动作的学习目标选，但**至少 1 道 T2 + 1 道 T3**，其余自选。
- `N = 3`：1 道 T1 + 3 道产出题（至少 1 道 T2 + 1 道 T3）；T1 必须与同一 qa 的 T2 配对——先听懂对方，再用自己的话回应。
- 题型不是配额：这个动作的词表或替代表达里有值得练的词块/句式，才出 T2；没有就出 T3，**不为凑 T2 数量硬挖一个空**。
- 题目按对话时间线排序；T3 的事实至少有一个不在本环节任何 T2 的真值里（换新事实，避免把同一句话撤掉支架再考一遍）。
- T2 的支架必须取自该 qa 的某条 alternative；真值填回后与该 alternative 逐字一致。空位就是这道题的学习目标，优先来自该 qa 的 vocabulary 或 alternative 里值得练的**语言形式**（`check in` / `flight number` / `more slowly`）；地点、号码、时间、纯数字这类没有语言点的实参直接写死在句子里，只作为必须说到的事实。找不到值得挖的词块就不要出 T2。
- 候选词是「选项」：2–3 个同一句法槽的候选，恰好一个能完成该情境的动作，其余是同句法槽但动作/意思对不上的干扰项。选错要在判定结果里明确指出选错，而不是只说「信息没传达到」。
- `dialogueMode`：`user_asks` 不显示「对方说」、不播音频；`user_responds` 先播对方台词，文字默认隐藏，作答后再显示。

判分口径：语法、口音、用词不地道都不阻断；先判**是否用一句站得住的话完成了交际动作**，再判信息槽是否齐。只丢一个名词、数字或从题面抄来的片段（`London.` / `CA839` / `two`）不算完成动作。理由由代码用 evidence 拼装，不让模型自由发挥。

### 数据库 type 与学习题型的映射

数据库的 `type` 只描述**答案空间与判定归属**，不是教学题型本身；教学题型是上层设计（T1–T5）：

| type | 答案空间 | 判定归属 | 对应学习题型 |
|------|----------|----------|--------------|
| `LISTENING` | 封闭（选项索引） | 程序硬判，不调 LLM | T1 |
| `CONTROLLED_OUTPUT` | 开放 | LLM judge（`src/lib/scene-learning/practice-judge.ts`） | T2；T4/T5 落地后复用 |
| `FREE_OUTPUT` | 开放 | LLM judge（同上） | T3；T4/T5 落地后复用 |

刻意不设 `fill_blank`：它只是 `CONTROLLED_OUTPUT` 的支架强度，不是另一种答案空间。

T2 的界面呈现有一条硬规则：**题面默认不出现学习者的英文目标句、不出现英文真值、不展开句型支架**。「你要说清楚」只显示中文要点（目的地 / 证件 / 航班信息），事实本身写在中文情境里；句型与候选放在「要一点提示」后面。否则学习者只要把 chip 里的 `London` / `CA839` 填进空位、照着读一遍就能过，题就退化成认字。

### content 字段格式

```typescript
// 三类共有的基座字段
interface PracticeQuestionBase {
  dialogueMode: 'user_asks' | 'user_responds'  // 该题对应 qa 的说话顺序；由服务端从 qa_pair 带出，不下发旧数据不存在的值
  speakerText?: string       // 仅 user_responds（对方先开口）有：对方的话，服务端从 qa_pair 抄写，与 triggerText 逐字一致
  speakerTextCn?: string
}
// 说明：user_asks 的 triggerText 是学习者自己的台词，不能作为 speakerText 下发/展示（否则卡片会把学习者台词标成「对方说」）。
// 物化产物另带 dialogueMode；level 由脚本按来源 alternative 的 level 派生（LISTENING 恒为 basic），不再由模型自由填。

// LISTENING：封闭答案空间
interface ListeningContent extends PracticeQuestionBase {
  audioUrl: string | null            // 复用 qa_pairs.audioUrl
  intentOptions: { id: string; intentCn: string; isCorrect: boolean }[]  // 恰好一个 isCorrect
  explanation: string
}

// CONTROLLED_OUTPUT：开放答案空间 + 支架
interface ControlledOutputContent extends PracticeQuestionBase {
  audioUrl?: string | null
  situation: string
  // template 的占位只挖语言形式；requiredSlots 是全部必答事实（含写死在句子里的事实）
  // 例：template="Here is my {document}. My {info_type} is CA839."
  //     requiredSlots=["document","info_type","flight_code"]
  //     slotTruth={document:"passport", info_type:"flight number", flight_code:"CA839"}
  //     scaffold.slots 只列 document / info_type
  scaffold: { template: string; slots: { name: string; candidates: string[] }[] }
  hint: string
  intent: string                     // 这一题的交际意图（中文），判定的锚点
  requiredSlots: string[]            // 必答事实全集，是 scaffold 占位名的超集
  slotTruth: Record<string, string>  // 每个必答事实的真值；写死的事实只作上下文，不作标准答案
  acceptedResponses: string[]        // 正例 few-shot，不是穷举答案表
}

// FREE_OUTPUT：开放答案空间，无支架
interface FreeOutputContent extends PracticeQuestionBase {
  audioUrl?: string | null
  situation: string
  intent: string
  requiredSlots: string[]
  slotTruth: Record<string, string>
  acceptedResponses: string[]
}
```

**示例（LISTENING）:**

```json
{
  "id": "daily_001_sub_1_LISTENING_1",
  "sub_scene_id": "daily_001_sub_1",
  "qa_id": "daily_001_sub_1_qa_1",
  "type": "LISTENING",
  "order": 1,
  "level": "basic",
  "content": {
    "speakerText": "Would you like to see the menu?",
    "speakerTextCn": "您想看菜单吗？",
    "audioUrl": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
    "intentOptions": [
      { "id": "opt_1", "intentCn": "服务员想请你看菜单", "isCorrect": true },
      { "id": "opt_2", "intentCn": "服务员在确认人数", "isCorrect": false }
    ],
    "explanation": "关键词是 menu，对方在给你提供菜单。"
  }
}
```

### 约束与索引

- `practice_questions_type_check`：`CHECK (type IN ('LISTENING','CONTROLLED_OUTPUT','FREE_OUTPUT'))`
- `practice_questions_level_check`：`CHECK (level IN ('basic','natural','polite'))`
- `practice_questions_sub_scene_order_idx`：`UNIQUE (sub_scene_id, order)`——旧数据实测出现过 6 处顺序冲突
- 外键 `sub_scene_id` / `qa_id` 均为 `ON DELETE CASCADE`：删子场景或问答对时题目随之失效，不留孤儿题

### 关联关系

- 一个子场景（`sub_scenes`）可以有多道练习题（一对多）
- 一道练习题**必须**对应一条问答对（`qa_pairs`），多条练习题可以考同一条问答对
- 练习题被 `practice_attempts.question_id` 引用

---

## practice_attempts 表（V5新增）

练习作答记录。**没有这张表，练习阶段的失败永远回不到复盘**：此前 `QAPairResult` 只在 AI 对话阶段产生，`ReviewStage` 因此只能看到对话数据。

### 表定义

```typescript
// src/lib/db/schema.ts
export const practiceAttempts = pgTable('practice_attempts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),     // 归属真源 → users
  questionId: text('question_id').notNull().references(() => practiceQuestions.id),
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id), // 冗余，按子场景聚合免 join
  rawAnswer: text('raw_answer'),                                    // 学习者原始作答；LISTENING 存选项 id
  verdict: text('verdict').notNull(),                               // correct | incorrect | skipped
  hintLevel: integer('hint_level').notNull().default(0),            // 0–2，0 = 未用提示
  attemptNo: integer('attempt_no').notNull(),                       // 同一题第几次尝试，从 1 开始
  reasoning: text('reasoning'),                                     // LLM judge 理由；LISTENING 硬判为 null
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，写入时 `crypto.randomUUID()` |
| `user_id` | text | ✅ | **归属真源**，外键 → `users.id`。与 `user_vocab` 同一条身份口径：一期取 `is_default = true` 的那条记录（`local-default`），二期接入登录后由登录态产出，不需要再改表结构 |
| `question_id` | text | ✅ | 外键 → `practice_questions.id`（`ON DELETE CASCADE`） |
| `sub_scene_id` | text | ✅ | 外键 → `sub_scenes.id`。**故意冗余**：复盘按子场景聚合时不必回 join 题目表 |
| `raw_answer` | text | - | 学习者原始作答。**LISTENING 存的是选项 id（如 `opt_1`）**，不是选项文案——复盘展示时要用题目 `content.intentOptions` 还原成人话 |
| `verdict` | text | ✅ | 判定结果，**仅三值**：`correct` / `incorrect` / `skipped`。CHECK 约束 `practice_attempts_verdict_check` 兜底。**跳过也是一种真实作答**：复盘要知道「这题没做完」，而不是当作不存在 |
| `hint_level` | integer | ✅ | 提示级别 0–2，默认 0（未用提示）。服务端钳位到 `[0, 2]` |
| `attempt_no` | integer | ✅ | 同一题的第几次尝试，从 1 开始。**每次作答都落一条**（含失败），只存最后一次会把「试了三次才说对」抹成「一次就对」 |
| `reasoning` | text | - | LLM judge 的中文理由。LISTENING 是程序硬判，此处为 `null` |
| `created_at` | timestamptz | - | 作答时间，复盘按它升序重建真实作答序列 |

### 统计口径

复盘与大纲页共用同一套口径，**按「题」而不是按「次」**——同一题重试多次不能把一次答对刷成多次：

- **通过**：该题只要有一次 `verdict = 'correct'` 即算通过
- **一次答对**：该题按时间升序的**第一次**作答就 `correct` 且 `hint_level = 0`
- **用过提示**：该题任意一次作答出现过 `hint_level > 0`

### 约束与索引

- `practice_attempts_verdict_check`：`CHECK (verdict IN ('correct','incorrect','skipped'))`
- `practice_attempts_sub_scene_idx`：`(sub_scene_id, created_at)`——复盘按子场景取作答序列

### 关联关系

- 一条作答对应一道练习题（`practice_questions`）、一个子场景（`sub_scenes`）与一个用户（`users`）
- 写入入口：`POST /api/practice/attempt`（每次作答含跳过都写一条）
- 读取入口：`GET /api/sub-scenes/[subSceneId]/practice/attempts`

---

> **已删除的表：`sub_scene_practice_questions`**（迁移 `drizzle/0004_scene_content_model.sql` 中 `DROP TABLE IF EXISTS`）。
> 它的职责由上面的 `practice_questions` + `practice_attempts` 承接。本文档曾用整节篇幅描述它，而它在库里已不存在——按仓库自己的判定，描述一张已删除的表比不写更糟。

---

## user_scene_progress 表（v2新增）

记录用户对每个场景的学习进度与解锁状态，用于场景列表上的完成度展示和顺序解锁。

### 表定义

```typescript
// src/lib/db/schema.ts
export const userSceneProgress = pgTable('user_scene_progress', {
  userId: text('user_id').notNull(),
  sceneId: text('scene_id').notNull().references(() => scenes.id),
  completedSubSceneIds: jsonb('completed_sub_scene_ids').default([]),
  isUnlocked: boolean('is_unlocked').default(true),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `user_id` | text | ✅ | 用户ID |
| `scene_id` | text | ✅ | 关联的场景ID，外键 |
| `completed_sub_scene_ids` | jsonb | - | 已完成的子场景ID数组，默认 `[]` |
| `is_unlocked` | boolean | - | 场景是否解锁，默认 `true` |
| `updated_at` | text | - | 更新时间 |

### 关联关系

- 通过 `scene_id` 关联场景（`scenes`），记录该用户在该场景下的学习进度。
- 一个用户在一个场景上对应一条进度记录。

---
## vocabulary 表（单词功能新增）

系统词库。数据来自 ECDICT（`prepare/vocab/data/vocab_ielts_bnc3000.jsonl`，导入脚本 `prepare/vocab/scripts/import-vocab-db.mjs`），当前 8201 条（雅思标签 5038 条，有音标 7447 条）。

> **口径（第一性原理）**：词表不是「雅思词 ∪ BNC 前 3000」这么简单。按那个口径，项目真实语料（5851 句 / 51292 token / 3483 distinct key）的 token 覆盖率只有 **76.99%**，缺的恰好是 is / am / are / me / them / was / were / had / did —— 它们在 ECDICT 里 bnc 排名两万多（`is` 是 24648），既不在 BNC3000 也没有 ielts 标签。并入语料词后覆盖率 **98.40%**；全 ECDICT 上限是 99.69%，剩余缺口是 `thatll` / `everythings` / `budgetfriendly` 这类 ECDICT 本身没有的口语缩写，交给 `/api/vocab/explain` 兜底。

### 表定义

```typescript
// src/lib/db/schema.ts
export const vocabulary = pgTable('vocabulary', {
  id: text('id').primaryKey(),                                    // = sw（normalizeKey 结果）
  word: text('word').notNull(),                                   // 原形（保留大小写与空格）
  type: text('type').notNull(),                                   // 'word' | 'phrase'
  phonetic: text('phonetic'),                                     // 英式音标
  phoneticUs: text('phonetic_us'),                                // 美式音标
  translation: text('translation'),                               // 中文释义（换行分隔义项）
  definition: text('definition'),                                 // 英文释义
  examples: jsonb('examples').default([]),                        // WordExample[]
  frequency: integer('frequency').default(0),                     // ECDICT frq（越小越常用）
  bnc: integer('bnc').default(0),                                 // BNC 词频排名
  collins: integer('collins'),                                    // 柯林斯星级 1-5
  oxford: boolean('oxford').default(false),                       // 牛津 3000 核心词
  exchange: text('exchange'),                                     // 词形变换
  tags: jsonb('tags').default([]),                                // ECDICT tag 数组
  isIelts: boolean('is_ielts').default(false),                    // 是否带 ielts 标签
  source: text('source').default('ecdict'),                       // 'ecdict' | 'ai' | 'manual'
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | **就是 `sw`**：去非字母数字后转小写（`normalizeKey`）。分词器算出的 key 能直接当主键查，中间不需要再映射 |
| `word` | text | ✅ | 原形，保留大小写与空格 |
| `type` | text | ✅ | `word` / `phrase` |
| `phonetic` | text | - | 英式音标（ECDICT 原始形态，不带斜杠） |
| `phonetic_us` | text | - | 美式音标；ECDICT 源数据无此列，AI 回写时可填 |
| `translation` | text | - | 中文释义。**义项分隔符有两种并存**：真实换行与字面量反斜杠 n（CSV 导入转义未还原），见 `src/lib/vocab/senses.ts` |
| `definition` | text | - | 英文释义（可能很长，界面上默认折叠） |
| `examples` | jsonb | - | `WordExample[]`：`{ en, zh, from }`，`from` 为 `dict` / `scene` / `ai` |
| `frequency` | integer | - | ECDICT `frq`（越小越常用），0 表示无数据 |
| `bnc` | integer | - | BNC 词频排名，0 表示无数据 |
| `collins` | integer | - | 柯林斯星级 1–5，null 表示非柯林斯词 |
| `oxford` | boolean | - | 是否牛津 3000 核心词 |
| `exchange` | text | - | 词形变换，格式 `p:过去式/d:过去分词/i:现在分词/3:三单/s:复数/r:比较级/t:最高级` |
| `tags` | jsonb | - | ECDICT `tag` 数组（ielts / cet4 / cet6 / ky / toefl / gre） |
| `is_ielts` | boolean | - | 是否带 ielts 标签。**只对单词有效，筛不出短语**——ECDICT 里带 ielts 标签且含空格的词组只有 2 条（account for / bring about） |
| `source` | text | - | `ecdict`（词库导入）/ `ai`（AI 现场释义回写）/ `manual` |

### 关联关系

- 被 `user_vocab.vocab_id` 引用；删除词条会连带失败（外键约束），不做级联删除。
- 与 `phrases` 无外键关系，两者键空间与用途不同。

### 数据导入

```bash
python prepare/vocab/scripts/import_vocab.py    # ECDICT + 项目语料 → vocab_ielts_bnc3000.jsonl
node   prepare/vocab/scripts/import-vocab-db.mjs # jsonb_to_recordset 批量 250 条 upsert，幂等
```

**两份输入不入库，都得自己准备**（产物 jsonl 已入库，但它是产物、不是输入）：

| 输入 | 路径 | 为什么需要 |
|------|------|------------|
| ECDICT 词表 | `temp/ecdict.csv` | 词形/音标/释义/词频的原始来源 |
| 项目语料键 | `temp/vocab-corpus.json` | 由 `temp/vocab-corpus-dump.mjs` 从库导出（5851 句）。没有它覆盖率从 98.40% 掉回 76.99%——缺的正是 is/am/are/me/were 这类高频词 |

`temp/` 在 `.gitignore` 里，所以换机器重跑必须重新导出；`corpus_keys()` 在语料缺失时**直接报错退出**（早期版本静默返回空集，产出一份少 1500+ 行的词表却照常打印 `WROTE n`）。

同 `sw` 多行时按 `rank()` 取舍：**ielts 标签 > 有 bnc > bnc 更小 > 有中文释义 > 有音标**。

---

## users 表（单词功能新增）

身份的唯一真源。一期没有登录入口，初始化一条 `is_default = true` 的记录（`local-default`）作为当前用户，所有 `/api/vocab/*` 请求归属它。

> **口径（第一性原理）**：身份的判据必须是「库里有一条记录」，而不是「请求里带了个字符串」。
> 此前用 httpOnly cookie 里的 `deviceId` 当身份，同时有三个问题：① 能被设备所有者重设（httpOnly 只挡读、不挡写）；② 猜不到不等于不存在伪造路径；③ 没有任何记录证明这个 id 存在过——查不出「它是谁」。
> 现在读写权限只看 `user_id`；`device_id` 降级为「首次收藏发生在哪台设备」的归因字段，可空、不参与鉴权。

### 表定义

```typescript
// src/lib/db/schema.ts
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** 一期唯一的那条「当前用户」；改成 false 即可让位给真实登录用户 */
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 用户ID。一期固定为 `local-default` |
| `name` | text | ✅ | 显示名，一期为「本地默认用户」 |
| `is_default` | boolean | ✅ | 是否当前用户。由部分唯一索引保证「全库最多一条为 true」 |

### 约束

- `users_single_default_idx`：`UNIQUE (is_default) WHERE is_default`。**默认用户只能有一个**，用部分唯一索引表达而不是靠应用层自觉——「同时存在两个默认用户」会让所有请求归属不确定，属于数据事故，必须由库挡住。
- 二期接入登录后：把这条记录的 `is_default` 置 false、插入真实用户，并把 `getCurrentUser()` 改为解析登录态。调用方（`repo` 与五个路由）一行都不用改，它们只认 `userId`。

---
## user_vocab 表（单词功能新增）

用户复习册。一条记录 = 「某个用户收藏了某个词」。`device_id` 只记「首次收藏发生在哪台设备」，不参与鉴权。

### 表定义

```typescript
export const userVocab = pgTable('user_vocab', {
  id: text('id').primaryKey(),                                    // {userId}_{sw}
  userId: text('user_id').notNull().references(() => users.id),
  /** 首次收藏的来源设备；仅归因，不参与鉴权，老数据可能为空 */
  deviceId: text('device_id'),
  vocabId: text('vocab_id').notNull().references(() => vocabulary.id),
  sceneId: text('scene_id'),                                      // 来源场景，可空
  sentence: text('sentence'),                                     // 收藏时的原句
  status: text('status').default('new'),                          // 'new' | 'learning' | 'mastered'
  ease: real('ease').default(2.5),
  intervalDays: integer('interval_days').default(0),
  repetitions: integer('repetitions').default(0),
  dueAt: timestamp('due_at', { withTimezone: true }),             // 一期留空，二期 SRS 用
  correctCount: integer('correct_count').default(0),
  wrongCount: integer('wrong_count').default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | `{userId}_{sw}` |
| `user_id` | text | ✅ | **归属真源**，外键指向 `users.id`。读写权限只看它 |
| `device_id` | text | - | 首次收藏的来源设备（来自 httpOnly cookie，不参与鉴权）。可空：老数据在 0003 之前可能没有 |
| `vocab_id` | text | ✅ | 关联 `vocabulary.id`，外键 |
| `scene_id` | text | - | 来源场景（复习册按场景筛选用），可空 |
| `sentence` | text | - | 收藏时的原句，最长 500 字符 |
| `status` | text | - | `new` / `learning` / `mastered`，默认 `new` |
| `ease` | real | - | SRS 难度因子，默认 2.5 |
| `interval_days` | integer | - | SRS 间隔天数，默认 0 |
| `repetitions` | integer | - | SRS 复习次数，默认 0 |
| `due_at` | timestamptz | - | SRS 下次到期时间。**一期留空**，二期启用翻卡复习时不需要再迁移表结构 |
| `correct_count` / `wrong_count` | integer | - | 答对 / 答错次数，默认 0 |

### 约束与索引

- `UNIQUE(user_id, vocab_id)`：同一用户同一词条只有一条，「加入复习册」据此做成幂等（`ON CONFLICT (user_id, vocab_id) DO UPDATE` + `RETURNING (xmax = 0) AS inserted` 区分 201/200）。
- `INDEX (user_id, created_at DESC)`：复习册按加入时间倒序分页。
- `INDEX (user_id, due_at) WHERE due_at IS NOT NULL`：二期「今日待复习」查询。

### 迁移 0003 的三个必做步骤

`drizzle/0003_users.sql` 顺序不能换，每步都有理由：

1. **先加可空 `user_id` → 回填 → 再收紧为 NOT NULL**。一步到位会让存量行在 `ALTER` 那一刻违反约束。
2. **必须去重**。多台设备各有自己的收藏集合，合并到一个用户后同一个 `vocab_id` 会出现多行，直接建唯一约束必然撞键（实测：6 行里 reservation 与 swim 各两行）。保留最早那条（`created_at` 决定排序，不能被后来的收藏覆盖），来源句与场景取最新非空值——那才是用户最后一次见到它的上下文。
3. **主键从 `{deviceId}_{sw}` 改写成 `{userId}_{sw}`，且必须在换约束之前**。反过来会在窗口期内出现「约束要求新列、id 还是旧值」的矛盾。

### 时间列口径

新表的 `created_at` / `updated_at` / `due_at` 一律 **`timestamptz`**，不是老表那种 text。老表用 text 存时间戳是在 timezone 缺失下的妥协，新表没有历史包袱，不必跟着错——而且 text 列会让 `due_at <= now()` 直接报 `operator does not exist: text <= timestamp with time zone`。

---

## 场景分类

当前 39 个场景、15 个主题分布在 6 个分类中（分类 key 与中文文案的对应见 [dictionaries 表](#dictionaries-表迁移-0006-新增)）。

```mermaid
pie showData title 场景分类分布（共 39 个场景）
    "出国旅行 travel" : 11
    "日常餐饮 food" : 7
    "购物消费 shop" : 6
    "城市服务 service" : 5
    "交通出行 transit" : 5
    "社交人际 social" : 5
```

---

| 分类 key | 中文文案（字典） | ID 前缀 | 场景数 | 主题数 | 说明 |
|----------|------------------|---------|--------|--------|------|
| `travel` | 出国旅行 | `travel.` | 11 | 4 | 机场、酒店、餐厅、看医生等出国场景 |
| `food` | 日常餐饮 | `food.` | 7 | 3 | 点餐、咖啡店、外卖等餐饮场景 |
| `shop` | 购物消费 | `shop.` | 6 | 3 | 服装、超市、退换货等购物场景 |
| `service` | 城市服务 | `service.` | 5 | 2 | 看病买药、银行、通信、邮寄、图书馆 |
| `transit` | 交通出行 | `transit.` | 5 | 2 | 问路、公交地铁、打车、火车等 |
| `social` | 社交人际 | `social.` | 5 | 2 | 认识寒暄、邀约聚会、情感关怀 |
| **总计** | - | - | **39** | **15** | - |

---

## 数据查询示例

### 获取场景详情

```typescript
// 使用 Drizzle ORM
const scene = await db.query.scenes.findFirst({
  where: eq(scenes.id, 'daily_001')
})

// 使用原始 SQL (Neon)
const neonSql = neon(process.env.DATABASE_URL || '')
const result = await neonSql`SELECT * FROM scenes WHERE id = ${'daily_001'}`
```

### 获取场景列表（带分页和筛选）

```typescript
// 分页查询
// category 存的是字典 key（如 travel），不是中文
const scenes = await db.query.scenes.findMany({
  where: eq(scenes.category, 'travel'),
  limit: 10,
  offset: 0
})

// 搜索查询
const searchPattern = '%餐厅%'
const result = await neonSql`
  SELECT * FROM scenes 
  WHERE name ILIKE ${searchPattern} 
     OR description ILIKE ${searchPattern}
     OR tags::text ILIKE ${searchPattern}
  ORDER BY category, name 
  LIMIT 10 OFFSET 0
`
```

### 获取子场景的练习题

```typescript
const questions = await db.query.practiceQuestions.findMany({
  where: eq(practiceQuestions.subSceneId, 'daily_001_sub_1'),
  orderBy: asc(practiceQuestions.order)
})
```

### 获取子场景的作答明细（复盘用）

```typescript
// 按时间升序：复盘要按真实作答序列重建，不是只看最后一次
const attempts = await db.query.practiceAttempts.findMany({
  where: eq(practiceAttempts.subSceneId, 'daily_001_sub_1'),
  orderBy: asc(practiceAttempts.createdAt)
})

// 通过口径：同一题只要有一次 correct 即算通过
const passedQuestionIds = new Set(
  attempts.filter(a => a.verdict === 'correct').map(a => a.questionId)
)
```

### 获取短语及其示例

```typescript
// 获取短语
const phrase = await db.query.phrases.findFirst({
  where: eq(phrases.id, 'phrase_001')
})

// 获取该短语的所有示例
const examples = await db.query.phraseExamples.findMany({
  where: eq(phraseExamples.phraseId, 'phrase_001')
})
```

---

## 数据格式规范

### 字段值规范

| 字段 | 允许值 | 说明 |
|------|--------|------|
| `topics.category` / `scenes.category` | `travel`, `food`, `shop`, `service`, `transit`, `social` | 字典 `scene-category` 的 key，**不再使用中文** |
| `scenes.difficulty` | `beginner`, `intermediate`, `advanced` | 字典 `scene-difficulty` 的 key，**不再使用中文** |

> 值域以 `dictionaries` 表为准；新增枚举必须先写字典种子再落数据。改完种子/迁移后跑 `node scripts/check-dictionary-consistency.mjs` 校验引用完整性。

### ID生成规则

| 表 | ID格式 | 示例 |
|----|--------|------|
| topics | `{prefix}_{number}` 或自定义 | `daily_001` |
| scenes | `{prefix}_{number}` | `daily_001` |
| phrases | `phrase_{number}` | `phrase_001` |
| phrase_examples | 自增整数 | `1`, `2`, `3` |
| sub_scenes | `{scene_id}_sub_{n}` | `daily_001_sub_1` |
| qa_pairs | `{sub_scene_id}_qa_{n}` | `daily_001_sub_1_qa_1` |
| practice_questions | `{subSceneId}_{TYPE}_{n}` | `daily_001_sub_1_LISTENING_1` |
| practice_attempts | `crypto.randomUUID()` | `3f2b…`（无业务含义） |
| user_scene_progress | `{user_id}_{scene_id}`（复合） | `user1_daily_001` |
| vocabulary | `sw`（去非字母数字转小写） | `reservation` / `dont` |
| users | 固定 `local-default`，二期由服务端生成 | `local-default` |
| user_vocab | `{user_id}_{sw}`（复合） | `local-default_reservation` |

### 音频URL规范

| 类型 | URL格式 |
|------|---------|
| 短语 | `{cosBaseUrl}/phrases/{phrase_id}.mp3` |
| 短语示例 | `{cosBaseUrl}/phrases/examples/ex_{id}.mp3` |

---

## 索引设计

### 现有索引

PostgreSQL 会自动为主键和外键创建索引。除此之外，迁移里显式建了以下约束性索引：

| 索引 / 约束 | 定义 | 为什么必须有 |
|---|---|---|
| `practice_questions_sub_scene_order_idx` | `UNIQUE (sub_scene_id, order)` | 子场景内顺序是学习推进的依据。旧数据实测 6 处冲突，顺序一旦重复，「第几题」就没有唯一答案 |
| `practice_attempts_sub_scene_idx` | `(sub_scene_id, created_at)` | 复盘与大纲进度都按子场景取作答序列，且按时间升序重建 |
| `users_single_default_idx` | `UNIQUE (is_default) WHERE is_default` | 一期身份真源：全库最多一条默认用户 |
| `user_vocab` 的 `UNIQUE(user_id, vocab_id)` 等 | 见 `drizzle/0002_vocab.sql` / `0003_users.sql` | 复习册幂等与分页 |

### 推荐索引

为提高查询性能，建议创建以下索引：

```sql
-- 场景分类查询索引
CREATE INDEX idx_scenes_category ON scenes(category);

-- 场景名称搜索索引
CREATE INDEX idx_scenes_name ON scenes(name);


-- 短语示例关联索引
CREATE INDEX idx_phrase_examples_phrase_id ON phrase_examples(phrase_id);

-- 场景搜索索引（用于全文搜索）
CREATE INDEX idx_scenes_search ON scenes USING gin(to_tsvector('chinese', name || ' ' || description));

-- 词库：大小写不敏感的词形查找（drizzle/0002_vocab.sql 已建，索引名以迁移为准）
CREATE INDEX vocabulary_word_lower_idx ON vocabulary (lower(word));
-- 词库：按词频排序（部分索引，只覆盖有 bnc 的词）
CREATE INDEX vocabulary_bnc_idx ON vocabulary (bnc) WHERE bnc > 0;

-- 复习册：按用户 + 加入时间倒序分页
CREATE INDEX user_vocab_user_created_idx ON user_vocab (user_id, created_at DESC);
-- 复习册：今日待复习（部分索引）
CREATE INDEX user_vocab_user_due_idx ON user_vocab (user_id, due_at) WHERE due_at IS NOT NULL;
-- 用户：全库最多一条默认用户
CREATE UNIQUE INDEX users_single_default_idx ON users (is_default) WHERE is_default;

-- 练习题：子场景内顺序唯一（drizzle/0004_scene_content_model.sql 已建）
CREATE UNIQUE INDEX practice_questions_sub_scene_order_idx
  ON practice_questions (sub_scene_id, "order");
-- 作答记录：复盘按子场景 + 时间取序列（drizzle/0004_scene_content_model.sql 已建）
CREATE INDEX practice_attempts_sub_scene_idx
  ON practice_attempts (sub_scene_id, created_at);
```

---

## 相关文档

- [技术栈详解](./arch-tech-stack-v1.0.md)
- [项目结构](./arch-project-structure-v1.0.md)
- [API接口文档](../03-api/api-endpoints-v1.0.md)

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
| v2.16 | 2026-12-21 | 练习题按「交际动作」出题与呈现（不改表结构）：① 练习题物化带 `dialogueMode`，`speakerText` 仅对 `user_responds` 下发，`user_asks` 的产出题不再把学习者台词当「对方说」；② 出题骨架按 qa 数推导：每个 qa 各 1 道产出题（禁共用），N=3 → 2 CO + 1 FO + 1 LISTENING（听力必须与同一 user_responds qa 的 CO 配对），N=4 → 3 CO + 1 FO 不设听力；③ `validatePractice` 重写为机械校验：动作覆盖、听力配对、FREE 换新事实、situation/hint 不得含答案整句、FO 真值不得只出现在对方 followUps（仅拦非基础词）、不得是指代词/礼貌语/顺序词/等于槽位名、槽位名黑名单、acceptedResponses 的每个真值都至少由一条逐字覆盖；④ 候选词与听力选项顺序由脚本 FNV-1a 稳定打乱（真值不再恒居首位）；⑤ 生成脚本新增 `--practice-only --scene <id> [--only <subId>]` 只重出题目、不改子场景文件 | AI |
| v2.18 | 2026-12-22 | 题型服从学习目标，取消固定 CO 配额（不改表结构）：① 出题骨架从「N=4 → 3 CO + 1 FO」改为每个动作按学习目标自选 CO/FO，只保留「至少 1 CO + 1 FO」下限，避免为凑句型题硬挖空；② 校验器删除固定 CO/FO 数量断言，改为产出题总数 + 下限；「没有可练语言形式」的报错改为提示改出 FREE_OUTPUT；③ 生成 prompt 明确「找不到值得练的词块就出 FO」；语义复核新增 `co_target`，标记为填空硬挖边角词的情况；④ 新增 `canonicalizePractice`：按来源 alternative 机械还原事实、重挖语言形式，模型挖错不再人工改数据 | AI |
| v2.17 | 2026-12-22 | 把 T1–T5 题型设计写入架构文档，并修正 T2 的考核口径与呈现（不改表结构）：① 新增「练习题型设计（T1–T5）」：掌握定义、五种题型各自考什么/给什么/判什么、出题骨架、判分口径，并标明 T4/T5 尚未落地；② 明确数据库 `type` 只描述答案空间与判定归属，教学题型是上层映射；③ T2 的 `requiredSlots` 从「等于 scaffold 占位」改为「必答事实全集，是占位的超集」：号码/时间/专名等无语言点的实参写死在 template 里，只作为要求说到的事实，空位改挖 `check in` / `flight number` 这类语言形式；④ 候选从「同维度冲突事实」改为「同一句法槽的动作/词块选项」；⑤ 练习页默认不显示英文真值、不展开句型支架，点提示才展开；判定器补「是否用完整的话完成交际动作」，只丢一个事实词（London. / CA839 / two）不算完成 | AI |
| v2.15 | 2026-12-20 | 同步 V5 生成脚本的校验边界（不改表结构）：① 脚本只保留机械可判定规则（条数/字数/枚举/逐字包含/词形还原后连续匹配/模板逐字还原/qaId 独占/编号引用），删除「换说法同骨架」「回答口吻」「换了目的地」「互斥意图」「槽位名与真值语义对齐」「填空真值可替换」等启发式判定；② 这些语义判断改由 GLM-4-flash 语义复核层承担（same_intent / right_speech_act / vocab_is_chunk / slot_class / slot_concrete / scaffold_from_alt 六项），结论只写入 `subScenes[].semanticWarnings` 作提示、默认不阻断，`V5_SEMANTIC_STRICT=1` 才据此重生成一轮；③ vocabulary 的台词校验由「内容词交集」改为「词形还原后连续匹配」（`containsWordLoose`），取材范围明确为「本 qa 的对话台词」——学习者台词与对方台词都算（对方/提问者说的词同样要学），被替换掉的旧学习者应答不算 | AI |
| v2.14 | 2026-12-20 | 同步 V5 生成脚本 followUps 数量口径（不改表结构）：由「恰好 3 条」改为 `QA_FOLLOWUP_RANGE = { min: 2, max: 3 }`——三条反应不是每段对话都天然存在（有些环节只有「顺利办成 / 办不成」两种真实走向），硬凑第三条必然产出语气差异或荒诞分支；下限 2 保住「不止一种走向」的教学价值。同步更新 `user_responds` 行的 followUps 条数说明与 `prepare/scene-v4/README.md` | AI |
| v2.13 | 2026-12-19 | 同步 V5 生成脚本依据 Claude 三轮独立评审新增的质量校验（不改表结构）：① alternatives 加互斥意图检测（两条各有目标实体却无交集＝互斥分支，如一条找餐厅一条买电话卡）与 user_asks 回答口吻检测（不能把对方回答当学习者的另一种问法）；② 填空题槽位名禁泛化占位（thing/landmark＝复述）、地点类槽位真值必须是地点词（禁 place=phone card 语义错配）。同步 practice/resource 两段 prompt | AI |
| v2.12 | 2026-12-19 | 同步 V5 生成脚本质量校验的 4 条根因改造（不改表结构）：① alternatives 加语义锚，同一 qa 的替代说法必须保留原句有区分度的实体词（train/city），换说法不换目的地，也拦 alternatives 彼此换目的地；② vocabulary 匹配从逐字改为词形还原后的内容词交集，user_asks 的学习者台词含 trigger + alternatives，新增不规则动词/单复数/时态/冠词归一，纯礼貌用语回退连续匹配；③ 词汇粒度划线：词条≤4 词、禁句子片段、同 qa 词条不得共享词；④ 练习题 slotTruth 限定场景可替换实参，CONTROLLED_OUTPUT 与 FREE_OUTPUT 都禁形容词/副词/出题术语真值 | AI |
| v2.10 | 2026-12-19 | 语言资源主真源从 `sub_scenes` 下沉到 `qa_pairs`（迁移 0007 / 0008，journal idx 7/8）：① `qa_pairs` 新增 `vocabulary`（`VocabularyItem[]`）与 `alternatives`（`QAAlternative[]`）两列，均为 `jsonb NOT NULL DEFAULT '[]'`；写明没有 `answer` 字段，以及 `user_asks` / `user_responds` 下 `trigger`、`alternatives`、`followUps` 的语义、禁止原句挖槽换地名与旧数据回退口径；② 重写 `sub_scenes` 节：删除 `vocabulary` / `patterns` 两列、`SubSceneVocabulary` / `SubScenePattern*` 旧结构与示例，改为迁移与回填说明（`.temp/backfill-qa-resources.cjs` 不入库；现状 53 条 qa 中 52 条有词汇、53 条有替代，旧替代为 patterns 占位、`text_cn` 为空）；③ 表结构概览、数据量（sub_scenes 16 / qa_pairs 53 / practice_questions 64）、ER 图与关系要点同步；④ 更新 `follow_ups` 字段说明与两份完整示例为逐句资源新语义 | AI |
| v2.9 | 2026-12-18 | 同步场景列表移除顶部分类 tab：`dictionaries.sort_order` 仍决定页面分类分区的展示顺序，描述从「分类 tab」改为「分区」 | AI |
| v2.8 | 2026-12-17 | 迁移 `0006_dictionaries` 去除对库内数据的依赖：删除前置/后置 DO 断言，只按显式 VALUES 表改写命中的旧中文值，未命中的值原样保留；数据一致性改由 `scripts/check-dictionary-consistency.mjs` 独立校验，迁移可在任意数据状态上执行 | AI |
| v2.7 | 2026-12-17 | 缓存小节补充评审修复后的真实行为：在途去重（inflight Promise）、`listDictionaryEntriesByType` 复用全量缓存、失败不缓存下次重试、`resolveDictionaryText` 缺项/空文案告警后回退 null | AI |
| v2.6 | 2026-12-17 | 枚举字典化（迁移 `0006_dictionaries`）：① 新增 `dictionaries` 表（复合主键 `(type,key)`、9 行种子：`scene-category` 6 项 + `scene-difficulty` 3 项）及完整章节——字段语义、种子表、复合主键原因、不加外键的原因（一列指向多态字典不同 type）、缓存、迁移与回滚；② `topics.category` / `scenes.category` / `scenes.difficulty` 只存 key 不再存中文，字段值规范、字段说明、ER 图注释同步；③ 表数量 12 → **13**，同步「场景分类」为当前 6 分类 / 39 场景 / 15 主题分布（替换旧 3 分类 50 场景）；④ 查询示例的 category 改为 key；⑤ 数据量更新为库内实测（topics 15 / scenes 39 / sub_scenes 0 / qa_pairs 0） | AI |
| v2.5 | 2026-12-16 | 沉淀 V5 内容模型的架构约束：新增「场景内容的三层职责」（scene / sub_scene / qa_pair）、「能派生就不存储」与「离线生成、运行时只读」两条边界；移除指向研发过程设计文档的链接，设计稿移交 `.temp/` | AI |
| v2.4 | 2026-12-14 | 按迁移 `0004_scene_content_model` 与 `schema.ts` 校正（评审 B-4）：① **删除 `sub_scene_practice_questions` 全部内容**（目录、概览、ER 实体、整节表结构、查询示例、ID 规则）——该表已 `DROP TABLE`，描述一张已删除的表比不写更糟；新增 `practice_questions`（题型三值 CHECK、`qa_id` 必填外键、`(sub_scene_id, order)` 唯一）与 `practice_attempts`（`verdict` 三值 CHECK、`hint_level` / `attempt_no`、`sub_scene_id` 冗余免 join、`user_id` 归属 `users`）两节；② 删除 `qa_pairs.learn_requirement` 全部描述（字段、字段说明、两处示例数据），判定口径改为 `dialogue_mode`（`user_responds` / `user_asks`）；③ 删除 `scenes.practice_content_cache` 全部描述，练习配置改为从 `sub_scenes` / `qa_pairs` 派生；④ `sub_scenes` 补 `vocabulary` / `patterns` 两个 NOT NULL jsonb 字段与字段格式；⑤ ER 图同步（12 实体）；⑥ 表数量 8 → **12**（补 `users` / `vocabulary` / `user_vocab` / 两张练习表）；⑦ 索引章补两条新索引 | AI |
| v2.3 | 2026-12-12 | 新增 `users` 表，复习册归属从 `device_id` 改为 `user_id`（迁移 `0003_users`）：① 身份唯一真源改为库里的一条记录，`getCurrentUser()` 读 `is_default = true` 那条；② `device_id` 降级为来源归因、可空、不参与鉴权；③ 主键改 `{userId}_{sw}`、唯一约束改 `(user_id, vocab_id)`、索引全部改 `user_id` 前缀；④ 0003 必须先去重（多设备合并到同一用户会撞键，实测 6 行里 2 个重复），并写明「先加可空列 → 回填 → 收紧」与「id 改写先于换约束」的理由 | AI |
| v2.2 | 2026-12-12 | 校正（评审 D-8/D-11）：① 索引名改为与 `drizzle/0002_vocab.sql` 实际一致（`vocabulary_word_lower_idx` / `vocabulary_bnc_idx` / `user_vocab_device_idx` / `user_vocab_due_idx`），此前文档写的 `idx_*` 在库里不存在；② 补「两份输入不入库」——`temp/ecdict.csv` 与 `temp/vocab-corpus.json` 都不在版本库，语料缺失时脚本改为显式报错而非静默降级 | AI |
| v2.1 | 2026-12-12 | 新增单词功能两张表：`vocabulary`（系统词库，8201 条 ECDICT 导入，`id` 即 `sw` 归一化键）与 `user_vocab`（用户复习册，`device_id` 来自 httpOnly cookie，SRS 字段一期留空）；补 ER 图、概览表、ID 规则与索引；明确新表时间列一律 `timestamptz`（老表 text 时间戳会让 `due_at <= now()` 直接报错），以及 `translation` 义项分隔符「真实换行 + 字面量反斜杠 n」两种并存的既成事实 | AI |
| v2.0 | 2026-12-07 | 删除 scene_tests 表及相关 API / 类型定义，移除对已废弃测试体系的引用，表数量从 9 调整为 8 | AI |
| v1.9 | 2026-12-07 | 标注 dialogue / dialogue analysis / vocabulary 为废弃字段并说明替代方案；清理字段值规范与音频URL规范中的旧字段规则 | AI |
| v1.8 | 2026-12-07 | 补入 topics、user_scene_progress、sub_scene_practice_questions 三张表；按 schema.ts 校正 scenes / qa_pairs 字段；更新 ER 图、概览表与 ID 规则 | AI |
| v1.7 | 2026-12-07 | 新增 ER 表关系图、场景分类饼图与阅读指引；修正场景数量与分类表述，使其与 v1.6 精简结果一致 | AI |
| v1.6 | 2026-03-14 | 场景数据精简：删除职场/留学类场景，保留50个高频日常场景（日常28+社交14+旅行8）；更新场景分类统计和字段值规范 | AI |
| v1.5 | 2026-03-08 | 重构 qa_pairs 表字段：新增 dialogue_mode/trigger_speaker_role/scenario_hint 字段；重命名 speaker_text→trigger_text、responses→follow_ups、qa_type→learn_requirement；添加对话模式说明和完整示例 | AI |
| v1.4 | 2026-03-01 | 补充 scene_tests.type 新增题型（fill_blank/guided_roleplay/vocab_activation）；更新字段值规范表 | AI |
| v1.3 | 2026-07-30 | 新增 sub_scenes 和 qa_pairs 表定义（v2场景学习增强功能） | AI |
| v1.2 | 2026-02-25 | 补充dialogue analysis字段格式说明，包括formality字段可选值 | AI |
| v1.1 | 2026-02-24 | 补充scene_tests.content字段详细格式、phrase_examples字段说明、索引设计建议 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
