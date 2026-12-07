# 语习集 - 数据库设计

> 版本: v2.0
> 最后更新: 2026-12-07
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
- [sub_scene_practice_questions 表](#sub_scene_practice_questions-表v2新增)
- [user_scene_progress 表](#user_scene_progress-表v2新增)
- [场景分类](#场景分类)
- [数据查询示例](#数据查询示例)
- [数据格式规范](#数据格式规范)
- [索引设计](#索引设计)

---

## 表结构概览

| 表名 | 说明 | 主要字段 | 数据量 |
|------|------|----------|--------|
| `topics` | 主题表（L2 主题层，v2新增） | 主题名称、分类、封面、排序 | 待生成 |
| `scenes` | 场景表（L3） | 所属主题、分类、难度、练习内容缓存 | 50条 |
| `sub_scenes` | 子场景表（L4，v2新增） | 子场景名称、排序、预计时长 | 待生成 |
| `qa_pairs` | 问答对表（v2新增） | 问答内容、回应表达、音频URL | 待生成 |
| `sub_scene_practice_questions` | 子场景练习题表（v2新增） | 题型、顺序、内容 | 待生成 |
| `phrases` | 短语表 | 英文短语、中文翻译、音频URL | 约200条 |
| `phrase_examples` | 短语示例表 | 示例句子、用法说明 | 约400条 |
| `user_scene_progress` | 用户场景进度表（v2新增） | 已完成子场景、解锁状态 | 按用户 |

---

## 表关系图

下面的 ER 图展示 8 张表的关联关系，帮助读者快速理解数据如何串联。实线为明确的外键关系；信息架构层级为 `分类 → topics（主题）→ scenes（场景）→ sub_scenes（子场景）→ qa_pairs（问答对）`：

```mermaid
erDiagram
    topics        ||--o{ scenes             : "包含"
    scenes        ||--o{ sub_scenes         : "包含"
    scenes        ||--o{ user_scene_progress: "学习进度"
    sub_scenes    ||--o{ qa_pairs           : "问答对"
    sub_scenes    ||--o{ sub_scene_practice_questions : "练习题"
    phrases       ||--o{ phrase_examples    : "示例"

    topics {
        text id PK "主题ID"
        text category "分类"
        text name "主题名称"
        text description "描述"
        text level "层级"
        text cover_image "封面图"
        int order "排序"
    }
    scenes {
        text id PK "场景ID"
        text name "场景名称"
        text category "分类"
        text topic_id FK "主题ID"
        int order "主题内排序"
        jsonb practice_content_cache "练习内容缓存"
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
        jsonb follow_ups "后续表达"
        text learn_requirement "学习要求"
    }
    sub_scene_practice_questions {
        text id PK "练习题ID"
        text sub_scene_id FK "子场景ID"
        text type "题型"
        int order "排序"
        jsonb content "题目内容"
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
```

**关系要点**：

- 信息架构层级：`topics（主题）→ scenes（场景）→ sub_scenes（子场景）→ qa_pairs（问答对）`，逐层一对多。
- `user_scene_progress` 通过 `scene_id` 记录用户对场景的学习进度与解锁状态。
- `phrases` 与 `phrase_examples` 是独立的一对多关系，与场景体系没有外键连接（短语通过 `scene` 文本字段做逻辑关联）。
- `practice_content_cache`、`follow_ups`、`content`、`completed_sub_scene_ids` 都是 JSONB 字段，内部结构见各表章节。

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
| `category` | text | ✅ | 所属分类：`日常`/`社交`/`旅行` |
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
  practiceContentCache: jsonb('practice_content_cache'),
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`)
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式：`{category_prefix}_{number}`，如 `daily_001` |
| `name` | text | ✅ | 场景名称，如"餐厅点餐" |
| `category` | text | ✅ | 分类：`日常`/`社交`/`旅行`（详见[场景分类](#场景分类)） |
| `topic_id` | text | - | 所属主题ID，外键关联 `topics.id`（L2 主题层） |
| `order` | integer | - | 在所属主题内的排序 |
| `description` | text | ✅ | 场景描述，简要说明场景内容 |
| `difficulty` | text | ✅ | 难度：`初级`/`中级`/`高级` |
| `duration` | integer | - | 学习时长（分钟），默认10分钟 |
| `tags` | jsonb | - | 关键词标签数组，如 `["餐厅", "点餐", "食物"]` |
| `practice_content_cache` | jsonb | - | 练习内容缓存（题目生成结果） |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

> ⚠️ **废弃字段说明**：下面三节（`dialogue`、`dialogue analysis`、`vocabulary`）描述的是**旧版场景数据格式，现已废弃**。
> 当前 `schema.ts` 的 `scenes` 表已移除 `dialogue` / `vocabulary` 字段，业务代码也不再读取；它们只残留在早期数据库迁移（`drizzle/0000_daffy_magneto.sql`）中，保留在此仅为历史数据参考。
> 现在的对话内容存放在 `sub_scenes → qa_pairs`，练习内容缓存在 `scenes.practice_content_cache`。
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
  followUps: jsonb('follow_ups').notNull(),                       // FollowUp[]
  usageNote: text('usage_note'),
  audioUrl: text('audio_url'),
  learnRequirement: text('learn_requirement').notNull(),          // 'speak_trigger' | 'speak_followup' | 'listen_only'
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
| `trigger_text` | text | ✅ | 触发文本（英文），根据模式不同含义不同 |
| `trigger_text_cn` | text | ✅ | 触发文本（中文翻译） |
| `trigger_speaker_role` | text | ✅ | 触发说话人的角色，如 "服务员"、"店员"；无明确说话人时可填空字符串 |
| `scenario_hint` | text | - | 场景提示（英文），帮助用户理解语境 |
| `scenario_hint_cn` | text | - | 场景提示（中文翻译） |
| `follow_ups` | jsonb | ✅ | 后续表达数组，见下方格式说明 |
| `usage_note` | text | - | 使用说明 |
| `audio_url` | text | - | trigger_text 的真人音频（`COS:/...` 格式） |
| `learn_requirement` | text | ✅ | 学习要求：`speak_trigger`（需说触发句）、`speak_followup`（需说后续表达）、`listen_only`（听懂即可） |
| `order` | integer | ✅ | 在子场景中的排序，从1开始 |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

### 对话模式说明

`dialogue_mode` 字段定义了问答对的交互模式：

| 模式 | 值 | 说明 | 触发文本含义 |
|------|-----|------|-------------|
| 用户回应 | `user_responds` | 服务方先说话，用户需要回应 | 服务方说的话（如服务员的问题） |
| 用户提问 | `user_asks` | 用户先提问，服务方回答 | 用户应该问的问题 |

**user_responds 模式示例：**
- 场景：餐厅点餐
- 服务员说："Would you like to see the menu?"
- 用户需要回应：选择看菜单或直接点餐

**user_asks 模式示例：**
- 场景：酒店入住
- 用户应该问："What time is breakfast served?"
- 前台回答相关内容

### follow_ups 字段格式

```typescript
interface FollowUp {
  text: string;       // 英文表达
  text_cn: string;    // 中文翻译
  audio_url?: string; // 该表达的音频（COS:/... 格式）
}
```

**示例:**

```json
[
  {
    "text": "I'd like to check in two bags, please.",
    "text_cn": "我想托运两件行李。",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp1.mp3"
  },
  {
    "text": "Two suitcases to check.",
    "text_cn": "两个行李箱要托运。",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp2.mp3"
  }
]
```

### 完整示例数据

**user_responds 模式示例：**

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
    {
      "text": "Yes, please.",
      "text_cn": "好的，谢谢。",
      "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp1.mp3"
    },
    {
      "text": "No thanks, I already know what I want.",
      "text_cn": "不用了，我已经知道想要什么了。",
      "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp2.mp3"
    }
  ],
  "usage_note": "这是餐厅进店后的常见对话，可以根据是否需要看菜单来选择回应。",
  "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
  "learn_requirement": "speak_followup",
  "order": 1
}
```

**user_asks 模式示例：**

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
    {
      "text": "Breakfast is served from 7 to 10 am.",
      "text_cn": "早餐供应时间是早上7点到10点。",
      "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp1.mp3"
    }
  ],
  "usage_note": "在酒店入住时询问早餐时间是常见需求。",
  "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_trigger.mp3",
  "learn_requirement": "speak_trigger",
  "order": 3
}
```

### 关联关系

- 一个子场景（`sub_scenes`）可以有多个问答对（`qa_pairs`）
- 通过 `sub_scene_id` 建立一对多关系

---

## sub_scene_practice_questions 表（v2新增）

子场景练习题挂在子场景之下，用于承载选择、填空、口语等题型的练习内容。

### 表定义

```typescript
// src/lib/db/schema.ts
export const subScenePracticeQuestions = pgTable('sub_scene_practice_questions', {
  id: text('id').primaryKey(),                       // 格式: {sub_scene_id}_pq_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  type: text('type').notNull(),                      // 题目类型（choice/fill_blank/speaking）
  order: integer('order').notNull(),                 // 题目顺序
  content: jsonb('content').notNull(),               // 题目内容
  createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，格式 `{sub_scene_id}_pq_{n}` |
| `sub_scene_id` | text | ✅ | 关联的子场景ID，外键 |
| `type` | text | ✅ | 题目类型：`choice`/`fill_blank`/`speaking` |
| `order` | integer | ✅ | 题目顺序，从1开始 |
| `content` | jsonb | ✅ | 题目内容，结构随题型变化 |
| `created_at` / `updated_at` | text | - | 创建 / 更新时间 |

### 关联关系

- 一个子场景（`sub_scenes`）可以有多道练习题，通过 `sub_scene_id` 建立一对多关系。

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
## 场景分类

下面的饼图展示 50 个高频场景在三个分类中的分布：

```mermaid
pie showData title 场景分类分布（共 50 个）
    "日常" : 28
    "社交" : 14
    "旅行" : 8
```

---

| 分类 | ID前缀 | 数量 | 说明 |
|------|--------|------|------|
| 日常 | `daily_` | 28 | 餐厅、购物、银行等日常场景 |
| 社交 | `social_` | 14 | 聚会、约会、介绍等社交场景 |
| 旅行 | `travel_` | 8 | 机场、酒店、景点等旅行场景 |
| **总计** | - | **50** | - |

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
const scenes = await db.query.scenes.findMany({
  where: eq(scenes.category, '日常'),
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
const questions = await db.query.subScenePracticeQuestions.findMany({
  where: eq(subScenePracticeQuestions.subSceneId, 'daily_001_sub_1'),
  orderBy: asc(subScenePracticeQuestions.order)
})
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
| `category` | `日常`, `社交`, `旅行` | 使用中文 |
| `difficulty` | `初级`, `中级`, `高级` | 使用中文 |

### ID生成规则

| 表 | ID格式 | 示例 |
|----|--------|------|
| topics | `{prefix}_{number}` 或自定义 | `daily_001` |
| scenes | `{prefix}_{number}` | `daily_001` |
| phrases | `phrase_{number}` | `phrase_001` |
| phrase_examples | 自增整数 | `1`, `2`, `3` |
| sub_scenes | `{scene_id}_sub_{n}` | `daily_001_sub_1` |
| qa_pairs | `{sub_scene_id}_qa_{n}` | `daily_001_sub_1_qa_1` |
| sub_scene_practice_questions | `{sub_scene_id}_pq_{n}` | `daily_001_sub_1_pq_1` |
| user_scene_progress | `{user_id}_{scene_id}`（复合） | `user1_daily_001` |

### 音频URL规范

| 类型 | URL格式 |
|------|---------|
| 短语 | `{cosBaseUrl}/phrases/{phrase_id}.mp3` |
| 短语示例 | `{cosBaseUrl}/phrases/examples/ex_{id}.mp3` |

---

## 索引设计

### 现有索引

PostgreSQL 会自动为主键和外键创建索引。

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
```

---

## 相关文档

- [技术栈详解](./arch-tech-stack-v1.0.md)
- [项目结构](./arch-project-structure-v1.0.md)
- [API接口文档](../03-api/api-endpoints-v1.0.md)

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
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
