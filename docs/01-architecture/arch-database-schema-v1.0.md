# 语习集 - 数据库设计

> 版本: v2.27
> 最后更新: 2027-01-02
> 优先级: P1
> 阅读时间: 25分钟

---

## 文档简介

本文档详细说明语习集项目的数据库表结构、字段定义、约束与索引、数据格式规范及使用示例。以 `src/lib/db/schema.ts`、`drizzle/*.sql` 与本地 v4 实库为准，已整合迁移 `0009_i18n_expand.sql` 与 `0010_i18n_contract.sql` 的最终结构：**英语 canonical + `content_localizations` 多态 overlay**（中文等非英语内容只存在已发布 overlay，不再写回 canonical 列）。

> **阅读指引**：先看[表关系图](#表关系图)建立整体印象，再按需查阅各表的字段定义；[content_localizations 表](#content_localizations-表迁移-0009-新增)是本地化真源，[迁移口径：0009 与 0010](#迁移口径0009-与-0010)把旧列去向压缩成一张对照表；想快速了解数据分布可跳到[场景分类](#场景分类)。文中图表使用 Mermaid 语法，支持 Mermaid 的阅读器（GitHub、Typora、VS Code 插件等）可直接渲染。

---

## 目录

- [表结构概览](#表结构概览)
- [表关系图](#表关系图)
- [dictionaries 表](#dictionaries-表迁移-0006-新增)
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
- [content_localizations 表](#content_localizations-表迁移-0009-新增)
- [场景分类](#场景分类)
- [数据查询示例](#数据查询示例)
- [数据格式规范](#数据格式规范)
- [索引设计](#索引设计)
- [迁移口径：0009 与 0010](#迁移口径0009-与-0010)
- [相关文档](#相关文档)

---

## 表结构概览

当前 `src/lib/db/schema.ts` 共定义 **19 张表**：14 张业务/统计表（含 0012 新增的 `user_usage_events`）+ 1 张多态本地化 overlay 表 `content_localizations` + 4 张认证/限流表（`auth_sessions` / `auth_accounts` / `auth_verifications` / `auth_rate_limits`，0011 新增）。下列数据量来自本地 v4 实库（2026-12-29 只读核对，登录相关表 0 行）；生产库尚未执行 0009/0010，也未执行 0011。

| 表名 | 说明 | 当前主要字段（canonical 英文） | 数据量（本地 v4） |
|------|------|------------------------------|-------------------|
| `dictionaries` | 枚举字典表（0006 新增，0010 收口） | 类型、枚举 key、英文 `label`、排序、元数据 | 9 条 |
| `topics` | 主题表（L2 主题层） | 英文主题名/描述、分类 key、封面、排序 | 15 条 |
| `scenes` | 场景表（L3） | 所属主题、分类/难度 key、英文名称/描述/标签、时长 | 39 条 |
| `sub_scenes` | 子场景表（L4） | 英文子场景名/描述、排序、预计时长 | 16 条 |
| `qa_pairs` | 问答对表 | 对话模式、英文触发句与 `learning_goal`、后续表达、逐句语言资源、音频URL | 57 条 |
| `practice_questions` | 练习题表（V5） | 题型、所属问答对、子场景内唯一顺序、三档 `level`、英文 canonical `content` | 64 条 |
| `practice_attempts` | 练习作答记录表（V5，0009 扩展） | 用户、题目、子场景、原始作答、判定、结构化事实、`question_hash`、`feedback_locale` | 33 条 |
| `phrases` | 短语表 | 英文短语、词性、场景/难度 key、英文发音提示、音频URL | 100 条 |
| `phrase_examples` | 短语示例表 | 英文例句、英文标题/描述/用法说明、音频URL | 200 条 |
| `user_scene_progress` | 用户场景进度表 | 已完成子场景、解锁状态 | 0 条 |
| `vocabulary` | 系统词库 | 归一化键、词形、音标、英文 `definition`、canonical `examples[{id,en,from}]`、词频/标签 | 8202 条 |
| `users` | 用户表（身份真源） | 名称、邮箱、邮箱已验证、头像、是否默认用户（遗留标记） | 1 条（`local-default`，`is_default=false`） |
| `user_vocab` | 用户复习册 | 用户、来源设备、词条、来源场景/句子、SRS 字段 | 0 条 |
| `content_localizations` | 多态本地化 overlay（0009 新增） | `(entity_type, entity_id, locale)`、`payload`、`status`、`source_hash` | 8702 条（全 `zh` / `published` / `legacy_zh`） |
| `auth_sessions` | 登录会话（0011 新增，Better Auth session） | 用户、token、过期时间、IP、UA | 0 条 |
| `auth_accounts` | 登录方式绑定（0011 新增，Better Auth account） | 用户、providerId、accountId、token 字段 | 0 条 |
| `auth_verifications` | 验证凭据（0011 新增，Better Auth verification） | identifier、value（OTP 存 hash）、过期时间 | 0 条 |
| `auth_rate_limits` | 认证限流计数（0011 新增，Better Auth `rateLimit.storage='database'`） | key、count、last_request（毫秒时间戳） | 0 条 |
| `user_usage_events` | 用户付费用量事件（0012 新增） | 用户、能力、provider/model、路由、数量与单位、状态、时间 | 0 条 |
| `user_quota_grants` | 临时额度发放（0014 新增） | 用户、capability、amount、remaining、expires_at、status、created_by | 0 条 |

> **语言真源边界（0010 后）**：上表 13 张业务表的中文/展示文本列与 `_cn` JSON 键已删除或改写为英语 canonical；非英语展示文案统一存于 `content_localizations.payload`，按 `status='published'` 且 `source_hash` 与当前 canonical 重算值一致才可被运行时读取。英语不读 overlay，直接回退 canonical；缺 overlay 时永远回退英语，绝不回退中文。完整契约见[多语言架构设计](./arch-multilingual-i18n-v1.0.md)。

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

下面的 ER 图覆盖内容与用户相关的 14 张表；0011 新增的 4 张认证/限流表（`auth_sessions` / `auth_accounts` / `auth_verifications` / `auth_rate_limits`）以 `users.id` 外键或独立凭据/计数表存在，结构见后文「登录认证表」章节。连线表示数据库外键关系；`dictionaries` 被多个表按 `type + key` 逻辑引用，`content_localizations` 是按 `(entity_type, entity_id, locale)` 与 9 类实体逻辑对应的多态 overlay，二者没有数据库外键，作为独立实体列在图中。信息架构层级为 `分类 → topics（主题）→ scenes（场景）→ sub_scenes（子场景）→ qa_pairs（问答对）→ practice_questions（练习题）`；语言资源（`vocabulary` / `alternatives`）作为 `qa_pairs` 的 JSONB 列挂在每条问答对上：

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
        text label "canonical英文标签"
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
        text learning_goal "英文交际目标 0010 NOT NULL"
        jsonb follow_ups "后续表达 [{id,text,audio_url?}]"
        jsonb vocabulary "逐句核心词汇 [{id,word,meaning,level}]"
        jsonb alternatives "换一种说法 [{id,text,level}]"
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
        text reasoning "LLM 判定理由 历史审计"
        text question_hash "作答时题目canonical哈希"
        boolean completed "结构化判定是否完成"
        jsonb missing_slots "结构化缺失槽位key数组"
        jsonb evidence "按槽位存逐字原话证据"
        text feedback_locale "旧reasoning回显语言 默认zh"
        timestamptz created_at "作答时间"
    }

    content_localizations {
        text entity_type PK "9类实体枚举"
        text entity_id PK "业务主键 字典为type:key"
        text locale PK "BCP-47 locale"
        jsonb payload "可本地化字段译文"
        text status "draft/published/stale"
        text source_hash "canonical投影SHA256"
        text hash_version "默认v1"
        text source "llm/legacy_zh/ecdict/manual/runtime"
        text model "生成模型"
        text prompt_version "提示词版本"
        timestamptz reviewed_at "审核时间"
        timestamptz created_at "创建时间"
        timestamptz updated_at "更新时间"
    }

    user_scene_progress {
        text user_id PK "用户ID 复合主键之一"
        text scene_id PK "场景ID 复合主键之一并外键"
        jsonb completed_sub_scene_ids "已完成子场景"
        boolean is_unlocked "是否解锁"
    }
    phrases {
        text id PK "短语ID"
        text english "英文"
        text scene "适用场景"
    }
    phrase_examples {
        serial id PK "示例ID"
        text phrase_id FK "短语ID"
        text english "英文例句"
    }
    vocabulary {
        text id PK "sw（归一化键）"
        text word "词形"
        text type "word/phrase"
        text phonetic "英式音标"
        text definition "canonical英文释义 NOT NULL"
        jsonb examples "canonical [{id,en,from}]"
        int bnc "BNC 词频排名"
        boolean is_ielts "是否雅思"
        text source "ecdict/ai/manual"
    }
    users {
        text id PK "用户ID"
        text name "显示名"
        boolean is_default "默认用户标记（遗留）"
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
- `qa_pairs.vocabulary` / `qa_pairs.alternatives`、`follow_ups`、`content`、`completed_sub_scene_ids`、`content_localizations.payload`、`practice_attempts.missing_slots` / `evidence` 都是 JSONB 字段，内部结构见各表章节；`sub_scenes` 的原 `vocabulary` / `patterns` 两列已由迁移 0008 删除。
- 子场景列表接口与大纲页的 `vocabularyCount` / `alternativeCount` 不是存储列，而是各自子场景下所有 `qa_pairs.vocabulary` / `alternatives` 的 jsonb 数组长度之和（SQL 聚合，无 qa 的子场景按 0 返回）。
- `practice_questions` 挂在子场景之下，并通过必填外键 `qa_id` 指向它考的那个 `qa_pairs` 记录；`practice_attempts` 同时冗余 `sub_scene_id`，为的是按子场景聚合复盘时不必回 join 题目表。
- `practice_attempts.user_id` 归属 `users`：0011 起由登录会话解析出的 `user.id` 写入，与 `user_vocab` 同一条身份口径（未登录不落库，接口返回 401 `UNAUTHORIZED`）。
- `users` 与 `user_vocab` 是一对多：一个词条可被多个用户收藏，同一用户同一词条只有一条（唯一约束 `user_id + vocab_id`）。
- `user_vocab.device_id` 只是来源归因，**不参与鉴权**：判断「这是谁的复习册」只看 `user_id`。
- `vocabulary` 与 `phrases` **不是同一件事**：`phrases` 是「要教的表达」（人工挑选、带场景与难度），`vocabulary` 是「要查的词条」（ECDICT 导入、按 `sw` 归一化）。
- `content_localizations` 与上述 9 类实体（topic / scene / sub_scene / qa_pair / practice_question / phrase / phrase_example / vocabulary / dictionary）是逻辑一对多，不建数据库外键；嵌套 JSONB 数组元素靠稳定 `id` 与 overlay 对齐，不按数组下标。

---

## dictionaries 表（迁移 0006 新增）

枚举字典表：保存「枚举 key → 英文 canonical 标签」的唯一真源；场景分类、场景难度的展示文案可在库中按 locale 切换，代码只认 key。迁移 0006 建表（原 `zh` / `en` 两列），迁移 0010 将 `en` 改名为 `label` 并删除 `zh`；旧中文标签已迁入 `content_localizations`（`entity_type='dictionary'`、`entity_id='<type>:<key>'`、payload `{label}`）。前端统一经 `GET /api/dictionaries?locale=...` + `useDict().t(type, key)` 解析，不在页面里另写中文映射。

### 表定义

```typescript
// src/lib/db/schema.ts
export const dictionaries = pgTable('dictionaries', {
  type: text('type').notNull(),
  key: text('key').notNull(),
  label: text('label').notNull(),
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
| `key` | text | ✅ | 枚举 key（复合主键之一），存入 `topics.category` / `scenes.category` / `scenes.difficulty` 的就是它；overlay 编码为 `<type>:<key>` |
| `label` | text | ✅ | **canonical 英文标签**（0010 由 `en` 改名，0010 守卫确保非空；实库列仍为可空但已有值非空）。中文标签只在 `dictionary` overlay 的 `payload.label` |
| `sort_order` | integer | ✅ | 同 type 内展示顺序（默认 0）；场景列表分区顺序即来自此列 |
| `extra` | jsonb | ✅ | 与渲染框架无关的元数据（默认 `{}`）；Tailwind class 等样式串不得入库 |

### 种子数据（9 行，`label` 为 0010 收口后的英文 canonical）

| type | key | label（canonical） | zh overlay `payload.label` | sort_order |
|------|-----|--------------------|---------------------------|------------|
| `scene-category` | `travel` | Travel Abroad | 出国旅行 | 1 |
| `scene-category` | `food` | Food & Dining | 日常餐饮 | 2 |
| `scene-category` | `shop` | Shopping | 购物消费 | 3 |
| `scene-category` | `service` | Everyday Services | 城市服务 | 4 |
| `scene-category` | `transit` | Getting Around | 交通出行 | 5 |
| `scene-category` | `social` | Social & Relationships | 社交人际 | 6 |
| `scene-difficulty` | `beginner` | Beginner | 初级 | 1 |
| `scene-difficulty` | `intermediate` | Intermediate | 中级 | 2 |
| `scene-difficulty` | `advanced` | Advanced | 高级 | 3 |

### 约束与边界

- **复合主键 `(type, key)`**：同一 key 在不同 type 下允许重名（`travel` 只属于 category，`beginner` 只属于 difficulty）；主键名 `dictionaries_type_key_pk`。
- **不加外键**：`topics.category` 与 `scenes.category` 同指 `scene-category`、`scenes.difficulty` 指 `scene-difficulty`，是「一列指向同一张多态字典表不同 type」的引用，Postgres 外键无法表达按 type 过滤；迁移本身不对现有数据做断言，一致性由 `scripts/check-dictionary-consistency.mjs` 独立校验（无 `DATABASE_URL` 时 SKIP）。
- **只存 key，不抄文案**：展示标签来自 `dictionaries.label`（en）或 `content_localizations` 的 `dictionary` overlay（zh 等）；代码里 `CATEGORY_KEYS` / `SCENE_DIFFICULTY_KEYS` 仅是防手滑的类型白名单，不承载文案。
- **语义隔离**：`scene-difficulty` 只服务场景难度；语音练习的 `easy/medium/hard` 与短语难度（`phrases.difficulty`）是另一套值域，不放进本表。
- **缓存**：`listDictionaryEntries(locale)` 60 秒进程内缓存按 locale 分区（只缓存成功、失败下次重试），并发请求共享同一个在途 Promise（inflight 去重）；`listDictionaryEntriesByType(type, locale)` 复用全量缓存再按 type 过滤，不单独查库；查询时同时按 `entity_type='dictionary'` 与 `locale` 读 published overlay 并校验 `source_hash`。`/api/dictionaries` 仅显式 locale 的响应可用共享缓存；`resolveDictionaryText()` 遇缺失 key 或空标签会 `console.warn` 并回退 null（生产每 key 一次），缺 overlay 回退英文 canonical、绝不回退中文。

### 迁移与回滚（`drizzle/0006_dictionaries.sql`）

- 迁移先建 `_bak_0006_scene_category` / `_bak_0006_topic_category` 两张备份表并写入字典种子，再按显式 VALUES 表只把命中的旧中文值改为 key；未命中的值原样保留，不读取现有数据做前置/后置断言（迁移不依赖库内数据，可在任意数据状态上执行）。数据是否全部符合字典由 `scripts/check-dictionary-consistency.mjs` 单独校验。
- 回滚脚本 `drizzle/0006_dictionaries.down.sql` 按字典 key→zh 还原三列，并 DROP `dictionaries` 与两张备份表；已在 Neon 分支实测 up → down（中文完整恢复）→ 再 up。
- 从 `drizzle/0006` 起，任何写 `topics.category` / `scenes.category` / `scenes.difficulty` 的脚本必须写 key；导入脚本（`.temp/scene-taxonomy-v5/import-final-taxonomy.cjs`）已内置中文→key 映射与未知值报错。
- **0010 收口**：`ALTER TABLE dictionaries RENAME COLUMN en TO label; ALTER TABLE dictionaries DROP COLUMN zh;`。0006 的中文回填属于历史步骤；当前中文标签的唯一真源是 zh overlay，不再从 `dictionaries` 读中文（0010 回滚口径见[迁移口径](#迁移口径0009-与-0010)）。

---

## topics 表（L2 主题层）

主题是信息架构的第二层：`分类 → 主题 → 场景 → 子场景`。主题把同一分类下的场景再做一次聚合，前端主题页通过它组织场景列表。`name` / `description` 为英文 canonical，中文展示文案住在 `topic` overlay 的 `{name, description}`（0010 后无中文列）。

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
| `name` | text | ✅ | 英文主题名称；zh overlay `{name}` |
| `description` | text | - | 英文主题描述；zh overlay `{description}` |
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

场景是 L3 内容层。`name` / `description` / `tags` 在 0010 后都是英文 canonical；中文标题、描述与标签住在 `scene` overlay 的 `{name, description, tags}`。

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
| `name` | text | ✅ | 英文场景名称，如 `Dining at a Restaurant`；zh overlay `{name}` |
| `category` | text | ✅ | 分类 key（`dictionaries` 中 `type='scene-category'` 对应条目）：`travel`/`food`/`shop`/`service`/`transit`/`social`（详见[场景分类](#场景分类)） |
| `topic_id` | text | - | 所属主题ID，外键关联 `topics.id`（L2 主题层） |
| `order` | integer | - | 在所属主题内的排序 |
| `description` | text | ✅ | 英文场景描述；zh overlay `{description}` |
| `difficulty` | text | ✅ | 难度 key（`dictionaries` 中 `type='scene-difficulty'`）：`beginner`/`intermediate`/`advanced`；展示文案查字典 |
| `duration` | integer | - | 学习时长（分钟），默认10分钟 |
| `tags` | jsonb | - | 英文关键词标签数组；zh overlay `{tags}` |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

### 历史格式（已删除，仅作迁移口径）

`drizzle/0000_daffy_magneto.sql` 曾在 `scenes` 上建过 `dialogue`（含 `DialogueContent` / `DialogueAnalysis` / `Answer` / `VocabularyItem` 的旧 JSON 形状）与 `vocabulary` 两列，业务代码早已不读；`drizzle/0004_scene_content_model.sql` 又删除了第二份内容真源 `practice_content_cache`。三者都不在当前 `schema.ts` 与实库中，不作为现结构真源：对话在 `sub_scenes → qa_pairs`，练习题在 `practice_questions`，作答在 `practice_attempts`，练习配置由 `sub_scenes` / `qa_pairs` 派生。

---

## phrases 表

0010 删除 `chinese` 列：原中文译文迁入 `phrase` overlay 的 `{translation, pronunciationTips}`；`english` 是目标短语、`pronunciation_tips` 改写为英文教学提示，`scene` / `difficulty` / `part_of_speech` 是稳定 key。

### 表定义

```typescript
export const phrases = pgTable('phrases', {
  id: text('id').primaryKey(),
  english: text('english').notNull(),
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
| `part_of_speech` | text | ✅ | 词性 key（实库全为 `phrase`） |
| `scene` | text | ✅ | 适用场景 key（`conversation` / `daily_life` / `social` / `work`），非中文文案 |
| `difficulty` | text | ✅ | 难度 key：`beginner` / `intermediate` / `advanced`（实库 58 / 37 / 5） |
| `pronunciation_tips` | text | ✅ | 英文 canonical 发音提示；zh overlay `{pronunciationTips}` |
| `audio_url` | text | - | 音频文件URL |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

---

## phrase_examples 表

0010 删除 `chinese` 列；`english` / `title` / `desc` / `usage` 为英文 canonical，中文译文与教学说明住在 `phrase_example` overlay 的 `{translation, title?, desc?, usage?}`。

### 表定义

```typescript
export const phraseExamples = pgTable('phrase_examples', {
  id: serial('id').primaryKey(),
  phraseId: text('phrase_id').notNull().references(() => phrases.id),
  title: text('title').notNull(),
  desc: text('desc').notNull(),
  english: text('english').notNull(),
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
| `title` | text | ✅ | 英文示例标题；zh overlay `{title?}` |
| `desc` | text | ✅ | 英文示例描述；zh overlay `{desc?}` |
| `english` | text | ✅ | 英文例句 |
| `usage` | text | ✅ | 英文用法说明；zh overlay `{usage?}` |
| `audio_url` | text | - | 例句音频URL |
| `created_at` | text | - | 创建时间 |
| `updated_at` | text | - | 更新时间 |

### 关联关系

- 一个短语（`phrases`）可以有多个示例（`phrase_examples`）
- 通过 `phrase_id` 建立一对多关系

---

## sub_scenes 表（v2新增）

`name` / `description` 在 0010 后为英文 canonical（旧「中文 / English」混排标题已拆分），中文在 `sub_scene` overlay 的 `{name, description}`。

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
| `name` | text | ✅ | 英文子场景名称；zh overlay `{name}` |
| `description` | text | ✅ | 英文子场景描述；zh overlay `{description}` |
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

**回填现状（0007/0008 历史）**：回填时的 53 条 qa 中 52 条有 `vocabulary`、53 条有 `alternatives`；旧 `alternatives` 来自旧 `sub_scenes.patterns` 模板占位、`text_cn` 为空。0010 之后旧 `text_cn` 键与中文列已删除、全部 JSON 数组元素补稳定 `id`，本地 v4 现为 57 条 qa，其 `vocabulary[].meaning` 为英文语境义、译文在 `qa_pair` overlay。0007 / 0008 没有配套的 `.down.sql`。

### 关联关系

- 一个场景（`scenes`）可以有多个子场景（`sub_scenes`）
- 通过 `scene_id` 建立一对多关系

---

## qa_pairs 表（v2新增）

0010 收口：新增 English canonical `learning_goal`（0009 加列、0010 `SET NOT NULL`），删除 `trigger_text_cn` / `scenario_hint_cn`，`follow_ups` / `alternatives` / `vocabulary` 数组元素删除 `text_cn` 并统一补稳定 `id`（`fu_N` / `alt_N` / `vocab_N`）；中文译文与中文教学说明全部迁入 `qa_pair` overlay。

### 表定义

```typescript
export const qaPairs = pgTable('qa_pairs', {
  id: text('id').primaryKey(),                                    // 格式: {sub_scene_id}_qa_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  dialogueMode: text('dialogue_mode').notNull(),                  // 'user_responds' | 'user_asks'
  triggerText: text('trigger_text').notNull(),                    // 触发文本（英文）
  triggerSpeakerRole: text('trigger_speaker_role').notNull(),     // 触发说话者角色
  scenarioHint: text('scenario_hint'),                            // 场景提示（英文）
  usageNote: text('usage_note'),                                  // 英文使用说明
  learningGoal: text('learning_goal').notNull(),                  // 英文交际目标；0010 NOT NULL，供量规/判定
  followUps: jsonb('follow_ups').$type<QAFollowUp[]>().notNull(), // 后续表达；user_asks=对方回答，user_responds 新数据=对方听到回答后的反应
  /** 本 qa 的核心词汇 VocabularyItem[]，最多 3 条 */
  vocabulary: jsonb('vocabulary').$type<VocabularyItem[]>().notNull().default([]),
  /** 换一种说法的完整句 QAAlternative[]，最多 2 条；旧数据为空数组 */
  alternatives: jsonb('alternatives').$type<QAAlternative[]>().notNull().default([]),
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
| `sub_scene_id` | text | ✅ | 关联的子场景ID，外键 `qa_pairs_sub_scene_id_sub_scenes_id_fk`（`ON DELETE NO ACTION`） |
| `dialogue_mode` | text | ✅ | 对话模式：`user_responds`（用户回应）或 `user_asks`（用户提问） |
| `trigger_text` | text | ✅ | 英文目标触发文本（不随 locale 翻译），根据模式不同含义不同（见下方逐句语言资源）；zh overlay 的 `triggerTranslation` 才是译文 |
| `trigger_speaker_role` | text | ✅ | 触发说话人的中性角色键，如 `customer` / `staff`；展示文案按 locale 解析 |
| `scenario_hint` | text | - | 英文场景提示，帮助用户理解语境；zh overlay `{scenarioHint}` |
| `usage_note` | text | - | 英文使用说明（0010 由中文改写为英文）；zh overlay `{usageNote}` |
| `learning_goal` | text | ✅ | **英文交际目标**（0009 新增、0010 `SET NOT NULL`），供量规与判定；展示译文可在 `qa_pair` overlay 的 `learningGoal` |
| `follow_ups` | jsonb | ✅ | 后续表达数组 `QAFollowUp[] = {id, text, scenario?, audio_url?}`；语义随模式不同：`user_asks` 是对方可能的回答；`user_responds` 新数据是对方听到学习者回答后的反应。0010 删除 `text_cn` 并统一补 `id` |
| `vocabulary` | jsonb | ✅ | 逐句核心词汇 `VocabularyItem[] = {id, word, meaning, level}`，**NOT NULL DEFAULT `'[]'::jsonb`**（0007 新增）；`meaning` 是英文语境义，中文释义在 overlay 按 `id` 对齐 |
| `alternatives` | jsonb | ✅ | 换一种说法的完整句 `QAAlternative[] = {id, text, level}`，**NOT NULL DEFAULT `'[]'::jsonb`**（0007 新增）；0010 删除 `text_cn` 并补 `id` |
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

语言资源的主真源已从 `sub_scenes` 下沉到 `qa_pairs`：每条 qa 自带 `vocabulary` 与 `alternatives`。两列共用三档表达档位 `LanguageLevel`；类型定义在 `src/lib/db/schema.ts`，并由 `qaPairs` 列 `$type` 约束。**0010 后数组元素必须带稳定唯一 `id`**，`alternatives` / `follow_ups` 不再有 `text_cn`，`vocabulary[].meaning` 是英文语境义；中文译文按 `id` 存在 `qa_pair` overlay 中：

```typescript
/** 表达档位：basic 敢开口 / natural 像本地人 / polite 更得体 */
export type LanguageLevel = 'basic' | 'natural' | 'polite'

/** 问答对携带的核心词汇（由该 qa 的台词与语境决定，不再挂在子场景上） */
export interface VocabularyItem {
  id: string          // 稳定唯一 id（如 vocab_1），overlay 按 id 对齐
  word: string
  meaning: string     // 英文语境义；非英语释义在 overlay
  level: LanguageLevel
}

/** 同义/换一种说法的完整句替代，不是原句挖槽换地名 */
export interface QAAlternative {
  id: string          // 稳定唯一 id（如 alt_1）
  text: string
  level: LanguageLevel
}

/** 后续表达（对方回答或反应） */
export interface QAFollowUp {
  id: string          // 稳定唯一 id（如 fu_1）
  text: string
  scenario?: string
  audio_url?: string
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
- **旧数据兼容（0010 后历史口径）**：0007/0008 回填阶段 `user_responds` 的 `alternatives` 为空时，学习卡、示范对话、复盘参考句与对话量规曾回退到 `follow_ups`（取其中作为学习者应答的旧语义）；0010 后本地 v4 已按真实语义重生成，新数据的 `user_responds` 学习卡不展示 `follow_ups` 反应区，中文等展示文本一律读 overlay，不读已删除的 `text_cn`。
- **0010 守卫的 JSONB 契约**：`follow_ups` / `alternatives` / `vocabulary` 必为 JSON 数组；元素为对象且每个数组内 `id` 非空且唯一；`follow_ups[].text`、`alternatives[].text`、`vocabulary[].word`、`vocabulary[].meaning` 为非空字符串；`alternatives[].level` 与 `vocabulary[].level` 必须属于 `basic/natural/polite`。

### follow_ups 字段格式

```typescript
interface QAFollowUp {
  id: string;         // 稳定唯一 id（如 fu_1），与 qa_pair overlay 的 followUps[].id 对齐
  text: string;       // 英文表达（对方台词/反应）
  scenario?: string;
  audio_url?: string; // 该表达的音频（COS:/... 格式）
}
```

`follow_ups` 在不同模式中的含义见上节；0010 后元素的字段形状是 `QAFollowUp`，中文翻译在 overlay 的 `followUps:[{id,translation}]`。示例（`user_asks` 的对方可能回答 / `user_responds` 新数据的对方反应）：

```json
[
  {
    "id": "fu_1",
    "text": "Of course. Here is our menu.",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp1.mp3"
  },
  {
    "id": "fu_2",
    "text": "No problem. Take your time.",
    "audio_url": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_resp2.mp3"
  }
]
```

### 完整示例数据

**user_responds 模式示例（0010 最终形状：学习者回应在 alternatives，follow_ups 是对方反应，无 `*_cn` 字段）：**

```json
{
  "id": "daily_001_sub_1_qa_1",
  "sub_scene_id": "daily_001_sub_1",
  "dialogue_mode": "user_responds",
  "trigger_text": "Would you like to see the menu?",
  "trigger_speaker_role": "staff",
  "scenario_hint": "The waiter is offering you a menu at a restaurant.",
  "usage_note": "Choose a response depending on whether you want to see the menu.",
  "learning_goal": "Acknowledge and request a menu.",
  "follow_ups": [
    { "id": "fu_1", "text": "Of course. Here is our menu.", "audio_url": null },
    { "id": "fu_2", "text": "No problem. Take your time.", "audio_url": null },
    { "id": "fu_3", "text": "Sure. I will give you a few minutes.", "audio_url": null }
  ],
  "vocabulary": [
    { "id": "vocab_1", "word": "menu", "meaning": "a list of dishes available for eating", "level": "basic" },
    { "id": "vocab_2", "word": "in English", "meaning": "the language of English", "level": "natural" }
  ],
  "alternatives": [
    { "id": "alt_1", "text": "Yes, please.", "level": "basic" },
    { "id": "alt_2", "text": "No thanks, I already know what I want.", "level": "natural" }
  ],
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
  "trigger_speaker_role": "customer",
  "scenario_hint": "You want to know the breakfast hours at your hotel.",
  "usage_note": "Ask about the breakfast hours when checking in at a hotel.",
  "learning_goal": "Ask what time breakfast is served.",
  "follow_ups": [
    { "id": "fu_1", "text": "Breakfast is served from 7 to 10 am.", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp1.mp3" },
    { "id": "fu_2", "text": "It's served from 7 to 10 every morning.", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp2.mp3" },
    { "id": "fu_3", "text": "From 7 to 10 am. Would you like a table by the window?", "audio_url": "COS:/scene/sub_scenes/travel_001_sub_2_qa_3_resp3.mp3" }
  ],
  "vocabulary": [
    { "id": "vocab_1", "word": "breakfast", "meaning": "the first meal of the day", "level": "basic" },
    { "id": "vocab_2", "word": "served", "meaning": "provided as food or drink", "level": "basic" }
  ],
  "alternatives": [
    { "id": "alt_1", "text": "Could you tell me when breakfast is served?", "level": "natural" },
    { "id": "alt_2", "text": "What are the breakfast hours?", "level": "basic" }
  ],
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

0010 收口后 `content` 只保留英文 canonical 与判定字段：删除顶层 `speakerTextCn` / `speakerTextTranslation` / `situationCn` / `intentCn` / `hintCn` / `explanationCn` / `analysisCn` / `intentTranslation` / `explanationTranslation`，以及 `intentOptions[].intentCn` / `textCn`；听力选项改为 `{id, text, isCorrect}`，中文选项文本在 `practice_question` overlay 的 `intentOptions:[{id,text}]` 按 `id` 对齐。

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
  speakerText?: string       // 仅 user_responds（对方先开口）且题目自身需要时有：与 qa_pair.trigger_text 逐字一致
}
// 说明：user_asks 的 triggerText 是学习者自己的台词，不能作为 speakerText 下发/展示（否则卡片会把学习者台词标成「对方说」）。
// 物化产物另带 dialogueMode；level 由脚本按来源 alternative 的 level 派生（LISTENING 恒为 basic），不再由模型自由填。
// 非 en 的 speakerText 译文不存 practice overlay，按 qa_id 从 qa_pair overlay 的 triggerTranslation 派生，避免同句两份副本漂移。

// LISTENING：封闭答案空间
interface ListeningContent extends PracticeQuestionBase {
  audioUrl: string | null            // 复用 qa_pairs.audioUrl
  intentOptions: { id: string; text: string; isCorrect: boolean }[]  // 英文文本，恰好一个 isCorrect；overlay 按 id 覆盖 text
  explanation: string               // 英文解析
}

// CONTROLLED_OUTPUT：开放答案空间 + 支架
interface ControlledOutputContent extends PracticeQuestionBase {
  audioUrl?: string | null
  situation: string                 // 英文情境
  // template 的占位只挖语言形式；requiredSlots 是全部必答事实（含写死在句子里的事实）
  // 例：template="Here is my {document}. My {info_type} is CA839."
  //     requiredSlots=["document","info_type","flight_code"]
  //     slotTruth={document:"passport", info_type:"flight number", flight_code:"CA839"}
  //     scaffold.slots 只列 document / info_type
  scaffold: { template: string; slots: { name: string; candidates: string[] }[] }
  hint: string                      // 英文提示
  intent: string                    // 这一题的英文交际意图，判定的锚点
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

**示例（LISTENING，0010 最终形状）:**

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
    "audioUrl": "COS:/scene/sub_scenes/daily_001_sub_1_qa_1_trigger.mp3",
    "intentOptions": [
      { "id": "opt_1", "text": "Asking if you would like to see the menu", "isCorrect": true },
      { "id": "opt_2", "text": "Asking how many people are in your party", "isCorrect": false }
    ],
    "explanation": "The key word is menu: the speaker is offering you a menu."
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

0009 追加结构化判定与版本列（additive），0010 未删本表任何列：`reasoning` 保留作历史/审计，新写入同时落结构化事实；复盘按当前 locale 重渲染，不把旧中文 `reasoning` 当当前语言反馈。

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
  questionHash: text('question_hash'),                              // 作答时题目 canonical 版本（0009）
  completed: boolean('completed'),                                  // 结构化判定：是否完成交际任务（0009）
  missingSlots: jsonb('missing_slots').$type<string[]>(),           // 结构化缺失槽位 key 数组（0009）
  evidence: jsonb('evidence').$type<Record<string, string> | null>(), // 按槽位存学习者原话逐字证据（0009）
  feedbackLocale: text('feedback_locale').notNull().default('zh'),  // 旧 reasoning 的历史回显语言（0009）
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 主键，写入时 `crypto.randomUUID()` |
| `user_id` | text | ✅ | **归属真源**，外键 → `users.id`。与 `user_vocab` 同一条身份口径：0011 起由登录会话解析出的 `user.id` 写入（不再使用 `is_default` / `local-default` 兜底），表结构无需再改 |
| `question_id` | text | ✅ | 外键 → `practice_questions.id`（`ON DELETE CASCADE`） |
| `sub_scene_id` | text | ✅ | 外键 → `sub_scenes.id`。**故意冗余**：复盘按子场景聚合时不必回 join 题目表 |
| `raw_answer` | text | - | 学习者原始作答。**LISTENING 存的是选项 id（如 `opt_1`）**，不是选项文案——复盘展示时要用题目 `content.intentOptions` 还原成人话 |
| `verdict` | text | ✅ | 判定结果，**仅三值**：`correct` / `incorrect` / `skipped`。CHECK 约束 `practice_attempts_verdict_check` 兜底。**跳过也是一种真实作答**：复盘要知道「这题没做完」，而不是当作不存在 |
| `hint_level` | integer | ✅ | 提示级别 0–2，默认 0（未用提示）。服务端钳位到 `[0, 2]` |
| `attempt_no` | integer | ✅ | 同一题的第几次尝试，从 1 开始。**每次作答都落一条**（含失败），只存最后一次会把「试了三次才说对」抹成「一次就对」 |
| `reasoning` | text | - | LLM judge 的中文理由。LISTENING 是程序硬判，此处为 `null` |
| `question_hash` | text | - | 作答时题目的完整 canonical 投影哈希（`question_hash` / `currentQuestionHash` 含 `id` / `qaId` / `type` / `level` 与判定、题面字段，不只是 `content`）；题面已变版本时保留原始作答值，不按当前选项重新解释 |
| `completed` | boolean | - | 结构化判定：是否完成交际任务 |
| `missing_slots` | jsonb | - | `string[]`，缺失的必答槽位 key 数组 |
| `evidence` | jsonb | - | `Record<string, string> \| null`，按槽位存学习者原话逐字证据 |
| `feedback_locale` | text | ✅ | 默认 `'zh'`（列注释：旧 `reasoning` 的语言；结构化反馈按读者当前 locale 渲染）。旧记录跨语言时只按原 `feedback_locale` 或标 stale 展示，不冒充已被翻译 |
| `created_at` | timestamptz | - | 作答时间，复盘按它升序重建真实作答序列 |

### 统计口径

复盘与大纲页共用同一套口径，**按「题」而不是按「次」**——同一题重试多次不能把一次答对刷成多次：

- **通过**：该题只要有一次 `verdict = 'correct'` 即算通过
- **一次答对**：该题按时间升序的**第一次**作答就 `correct` 且 `hint_level = 0`
- **用过提示**：该题任意一次作答出现过 `hint_level > 0`

### 约束与索引

- `practice_attempts_verdict_check`：`CHECK (verdict IN ('correct','incorrect','skipped'))`
- `practice_attempts_user_sub_scene_idx`：`(user_id, sub_scene_id, created_at)`——迁移 0005 替换了旧 `practice_attempts_sub_scene_idx`，按用户 + 子场景取作答序列并避免退化成扫全表
- 外键：`question_id` → `practice_questions.id`、`sub_scene_id` → `sub_scenes.id` 均为 `ON DELETE CASCADE`；`user_id` → `users.id` 无级联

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

> **PK 口径**：实库主键为复合主键 `(user_id, scene_id)`（`user_scene_progress_pkey`），`scene_id` 另有外键 `user_scene_progress_scene_id_fkey → scenes.id`；`schema.ts` 未显式声明该复合主键与 `user_id` 外键，属 schema 文件与实库的已知漂移。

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
| `user_id` | text | ✅ | 用户ID，复合主键之一 |
| `scene_id` | text | ✅ | 关联的场景ID，复合主键之一 + 外键 → `scenes.id` |
| `completed_sub_scene_ids` | jsonb | - | 已完成的子场景ID数组，默认 `[]` |
| `is_unlocked` | boolean | - | 场景是否解锁，默认 `true` |
| `updated_at` | text | - | 更新时间 |

### 关联关系

- 通过 `scene_id` 关联场景（`scenes`），记录该用户在该场景下的学习进度。
- 一个用户在一个场景上对应一条进度记录。

---
## vocabulary 表（单词功能新增）

系统词库。数据来自 ECDICT（`prepare/vocab/data/vocab_ielts_bnc3000.jsonl`，导入脚本 `prepare/vocab/scripts/import-vocab-db.mjs`），本地 v4 实库当前 8202 条（雅思标签 5038 条，有音标 7447 条；0010 后 `definition` 全部非空）。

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
  definition: text('definition').notNull(),                       // canonical English definition
  examples: jsonb('examples').$type<VocabExample[]>().default([]), // canonical：仅英文 + 稳定 id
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

> v1.8 口径：表定义已按本地 v4 的 0010 收口结果更新。`vocabulary` 只存英文 canonical（`definition`、`examples[{ id, en, from }]`）；支持语言的释义与例句译文住在 `content_localizations` 的 `vocabulary` overlay。旧 `translation` 列已在 0010 删除，旧例句的 `zh` 键不再入库。读取时 `toLocalizedEntry` 才合并为 `LocalizedWordEntry { meaning, examples[{ en, translation, from }] }`；旧例句缺 `id` 时 `mapCanonicalVocabRow` 只在内存中补 `legacy_N`，不写库。

> **overlay 契约**：`vocabulary` overlay 的 payload 为 `{meaning, examples?: [{id, translation}]}`，示例译文按 `examples[].id` 对齐；0010 前置守卫要求每个 `vocabulary` 行都有 `locale='zh'` 的 published overlay 且 `examples` 为数组、元素具备非空 `en` 与唯一 `id`。

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | **就是 `sw`**：去非字母数字后转小写（`normalizeKey`）。分词器算出的 key 能直接当主键查，中间不需要再映射 |
| `word` | text | ✅ | 原形，保留大小写与空格 |
| `type` | text | ✅ | `word` / `phrase` |
| `phonetic` | text | - | 英式音标（ECDICT 原始形态，不带斜杠） |
| `phonetic_us` | text | - | 美式音标；ECDICT 源数据无此列，AI 回写时可填 |
| `definition` | text | ✅ | canonical 英文释义（可能很长，界面上默认折叠）；不被本地化解释覆盖 |
| `examples` | jsonb | - | `VocabExample[]`（canonical）：`{ id, en, from }`，`from` 为 `dict` / `scene` / `ai`；`id` 是 overlay 对齐键，旧数据缺 id 只在读取映射中补稳定值 |
| `frequency` | integer | - | ECDICT `frq`（越小越常用），0 表示无数据 |
| `bnc` | integer | - | BNC 词频排名，0 表示无数据 |
| `collins` | integer | - | 柯林斯星级 1–5，null 表示非柯林斯词 |
| `oxford` | boolean | - | 是否牛津 3000 核心词 |
| `exchange` | text | - | 词形变换，格式 `p:过去式/d:过去分词/i:现在分词/3:三单/s:复数/r:比较级/t:最高级` |
| `tags` | jsonb | - | ECDICT `tag` 数组（ielts / cet4 / cet6 / ky / toefl / gre） |
| `is_ielts` | boolean | - | 是否带 ielts 标签。**只对单词有效，筛不出短语**——ECDICT 里带 ielts 标签且含空格的词组只有 2 条（account for / bring about） |
| `source` | text | - | `ecdict`（词库导入）/ `ai`（AI 现场释义回写）/ `manual` |
| `created_at` / `updated_at` | timestamptz | - | 创建 / 更新时间（默认 `now()`） |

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

同 `sw` 多行时按 `rank()` 取舍：**ielts 标签 > 有 bnc > bnc 更小 > 有释义 > 有音标**（0010 后按英文 `definition` 判定，不再按已删除的中文 `translation`）。

---

## users 表（单词功能新增；0011 接入登录后复用为 Better Auth user 表）

身份的唯一真源。一期没有登录入口，初始化一条 `is_default = true` 的记录（`local-default`）作为当前用户；0011_auth 接入登录后，身份改为 Better Auth 会话解析（`auth_sessions` + 签名 cookie），`users` 表复用为 Better Auth 的 user 表（`modelName: 'users'`），补齐邮箱与头像列；`is_default` 退位为遗留标记（迁移已把 `local-default` 置 false，代码不再按它兜底）。

> **口径（第一性原理）**：身份的判据必须是「库里有一条记录」，而不是「请求里带了个字符串」。
> 此前用 httpOnly cookie 里的 `deviceId` 当身份，同时有三个问题：① 能被设备所有者重设（httpOnly 只挡读、不挡写）；② 猜不到不等于不存在伪造路径；③ 没有任何记录证明这个 id 存在过——查不出「它是谁」。
> 现在读写权限只看 `user_id`；`device_id` 降级为「首次收藏发生在哪台设备」的归因字段，可空、不参与鉴权。
> 0011 之后：登录态解析给出 `user_id`，**未登录绝不回退 `local-default`**；浏览类页面用 `getOptionalCurrentUser()`，个人数据入口用 `getCurrentUser()`（无会话抛 `UnauthorizedError` → 401 `UNAUTHORIZED`，见 `src/lib/auth/api-guard.ts`）。

### 表定义

```typescript
// src/lib/db/schema.ts
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** 一期遗留的默认用户标记；0011 起置为 false，不再作为身份判据 */
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | text | ✅ | 用户ID。一期固定为 `local-default`；登录用户由 Better Auth 生成 |
| `name` | text | ✅ | 显示名；邮箱 OTP 注册时由 `databaseHooks` 在 `name` 为空时填邮箱前缀 |
| `email` | text | - | 登录邮箱；Better Auth user.email。可空是为兼容无邮箱的历史 `local-default` 行（Better Auth 用户均有邮箱；Google 缺邮箱时 OAuth 流程直接报错，不会写空邮箱用户）；唯一索引允许多个 NULL |
| `email_verified` | boolean | ✅ | 邮箱是否已验证，默认 false；OTP 登录成功或 Google 返回已验证邮箱时置 true |
| `image` | text | - | OAuth 头像 URL |
| `is_default` | boolean | ✅ | 一期默认用户标记（遗留）。0011 起 `local-default` 置 false，不再作为身份判据 |
| `created_at` / `updated_at` | timestamptz | - | 创建 / 更新时间（默认 `now()`） |

### 约束

- `users_single_default_idx`：`UNIQUE (is_default) WHERE is_default`。**默认用户只能有一个**，用部分唯一索引表达而不是靠应用层自觉——一期「同时存在两个默认用户」会让请求归属不确定。0011 之后该索引保留（兼容历史），但代码不再使用 `is_default` 判身份。
- `users_email_unique`：`UNIQUE (email) WHERE email IS NOT NULL`。邮箱唯一（0011 新增）；部分索引允许多个 NULL 且可幂等创建。
- 0011 接入登录的落地口径：`getCurrentUser()` 改为解析会话、未登录不回退 `local-default`；`local-default` 行与一期历史数据保留，不做自动归属迁移；调用方（repo 与路由）仍只认 `userId`。

### 登录认证表（0011_auth 新增，Better Auth 核心模型 + 限流表）

四张表显式加 `auth_` 前缀，避免与业务表/将来会话概念撞名。适配器映射见 `src/lib/auth/server.ts`：`drizzleAdapter(db, { provider: 'pg', schema: { ...schema, users, auth_sessions, auth_accounts, auth_verifications, auth_rate_limits } })` + 顶层 `user/session/account/verification` 的 `modelName` 与 `rateLimit: { storage: 'database', modelName: 'auth_rate_limits' }`（实测 1.3.34 的 `getSchema(model)` 按 `modelName` 查 `config.schema` key，缺一会报 `Model "user" not found in schema`）。

#### auth_sessions（Better Auth session）

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | text PK | 会话 id |
| `user_id` | text NOT NULL FK → `users.id` ON DELETE CASCADE | 归属用户 |
| `token` | text NOT NULL UNIQUE | 会话 token（cookie 存签名值） |
| `expires_at` | timestamptz NOT NULL | 过期时间（`session.expiresIn = 30 天`） |
| `ip_address` / `user_agent` | text | 设备信息（可空） |
| `created_at` / `updated_at` | timestamptz NOT NULL | 创建 / 更新时间 |

索引：`auth_sessions_user_id_idx (user_id)`。**不启用 Better Auth `cookieCache`**：启用后 `getSession` 走签名 cookie 快路径，登出/撤销后旧 cookie 仍可能被当有效会话；会话以库为准。

#### auth_accounts（Better Auth account）

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | text PK | 本地绑定行 id |
| `user_id` | text NOT NULL FK → `users.id` ON DELETE CASCADE | 归属用户 |
| `account_id` | text NOT NULL | 第三方侧稳定 id（如 Google sub） |
| `provider_id` | text NOT NULL | 登录方式（`google` 等） |
| `access_token` / `refresh_token` / `id_token` | text | OAuth token（可空） |
| `access_token_expires_at` / `refresh_token_expires_at` | timestamptz | token 过期时间（可空） |
| `scope` | text | OAuth scope（可空） |
| `password` | text | 密码登录用，本期禁用密码（恒空） |
| `created_at` / `updated_at` | timestamptz NOT NULL | 创建 / 更新时间 |

索引：`auth_accounts_provider_account_idx (provider_id, account_id)`、`auth_accounts_user_id_idx (user_id)`。

#### auth_verifications（Better Auth verification）

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | text PK | 记录 id |
| `identifier` | text NOT NULL | 凭据键（邮箱 OTP 为 `sign-in-otp-<email>`；OAuth state 亦存此表） |
| `value` | text NOT NULL | 凭据值（OTP 使用 `storeOTP: 'hashed'` 存 hash） |
| `expires_at` | timestamptz NOT NULL | 过期时间（OTP 5 分钟） |
| `created_at` / `updated_at` | timestamptz NOT NULL | 创建 / 更新时间 |

索引：`auth_verifications_identifier_idx (identifier)`。

#### auth_rate_limits（Better Auth database rate limit）

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | text PK | 行 id（Better Auth adapter 通用 id 字段，INSERT 时生成） |
| `key` | text NOT NULL UNIQUE | `ip + path` 限流键（Better Auth 内部格式） |
| `count` | integer NOT NULL | 当前窗口计数 |
| `last_request` | bigint NOT NULL | 上次请求毫秒时间戳（对应 Better Auth `lastRequest`） |

**为什么不用内存存储**：Vercel 是多实例 + 冷启动，进程内 Map 每实例各算各的；攻击者在实例间轮换即可绕过 `/email-otp/send-verification-otp` 的 60s/5 次限额，刷爆 Resend 免费额度。`storage: 'database'` 让所有实例共享同一份计数。

#### 迁移与回滚（`drizzle/0011_auth.sql`）

- 全部 `IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`，幂等可重跑；只加表/列，**不删任何业务数据**。
- 迁移最后把 `local-default` 的 `is_default` 置 false，保留该行与一期历史数据。
- 回滚：`drizzle/0011_auth.down.sql`（删四张 auth 表、删 users 三列、恢复 `local-default.is_default = true`）。执行前须确认无活跃真实用户会话；删表会清空登录会话、OAuth 绑定与限流计数，`users` 行保留。
- 发布顺序遵循「先库、再数据、后代码」：0011 须在任何登录相关代码发布前执行；该迁移无破坏性删除，可用 `node scripts/apply-migration.mjs drizzle/0011_auth.sql`（`pnpm db:migrate:file`）。

#### 0012 管理后台与用量统计（`drizzle/0012_usage_admin.sql`）

- `users` 补 Better Auth `admin()` 插件的 `role`（`text NOT NULL DEFAULT 'user'`）、`banned`（`boolean NOT NULL DEFAULT false`）、`ban_reason`、`ban_expires`；`auth_sessions` 补 `impersonated_by`。
- **列名契约**：drizzleAdapter 的 `checkMissingFields` 按 Drizzle TS 属性名校验，故 `schema.ts` 中属性名必须是插件约定的 camelCase（`role` / `banned` / `banReason` / `banExpires` / `impersonatedBy`），SQL 列名保持 snake_case，由 Drizzle 列映射承载，不再给 `admin()` 配 `schema.fieldName`。
- 新增 `user_usage_events`：一条事件 = 一次付费外部调用（LLM / TTS / ASR / 发音评估），`unit` 解释 `quantity`（`tokens` / `chars` / `seconds` / `calls`），`status` 区分 `success` / `error` / `aborted`；索引 `(user_id, created_at DESC)` 与 `(created_at DESC)`。不建日汇总表，后台按 `date_trunc` / `GROUP BY` 现算（遵循「能派生就不存储」）。
- 发布顺序：0012 须在启用 `admin()` 插件的代码前执行，否则插件 `init()` 注入的 `role` 会让 drizzleAdapter 抛字段不存在。按 `pnpm db:migrate` 单事务执行；回滚 `drizzle/0012_usage_admin.down.sql` 会删 `user_usage_events`（先确认不再需要历史用量）。

#### 0013 用户额度（`drizzle/0013_user_quota.sql`，已由 0014 替换）

- `users` 补 `monthly_quota integer`（可空；`null`=不限额，默认；`0`=禁止付费能力；正整数=自然月付费调用次数上限）与部分索引 `users_monthly_quota_idx`；回滚 `drizzle/0013_user_quota.down.sql`。
- 本月已用次数直接对 `user_usage_events` 按自然月 `count(*)`，不建第二份汇总真源（遵循「能派生就不存储」）。

#### 0014 三维额度与临时额度（`drizzle/0014_quota_v2.sql`）

- 删 `users.monthly_quota` 与 `users_monthly_quota_idx`，加 `quota_llm_tokens` / `quota_tts_chars` / `quota_asr_seconds`（可空，null=不限，0=禁止该维度）；
- 新增 `user_quota_grants`（临时额度发放，`remaining` 为派生余额，`created_by ON DELETE SET NULL`，amount>0 与 remaining>=0 CHECK）与索引 `user_usage_events_user_cap_created_idx`；
- `down` 恢复 `monthly_quota` 列与部分索引（数据不恢复）。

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
| `created_at` / `updated_at` | timestamptz | - | 创建 / 更新时间（默认 `CURRENT_TIMESTAMP`） |

### 约束与索引

- `user_vocab_user_id_vocab_id_unique`：`UNIQUE (user_id, vocab_id)`：同一用户同一词条只有一条，「加入复习册」据此做成幂等（`ON CONFLICT (user_id, vocab_id) DO UPDATE` + `RETURNING (xmax = 0) AS inserted` 区分 201/200）。
- `user_vocab_user_created_idx`：`(user_id, created_at DESC)`：复习册按加入时间倒序分页。
- `user_vocab_user_due_idx`：`(user_id, due_at) WHERE due_at IS NOT NULL`：二期「今日待复习」查询。
- 外键 `user_id → users.id`、`vocab_id → vocabulary.id` 均无级联删除。

### 迁移 0003 的三个必做步骤

`drizzle/0003_users.sql` 顺序不能换，每步都有理由：

1. **先加可空 `user_id` → 回填 → 再收紧为 NOT NULL**。一步到位会让存量行在 `ALTER` 那一刻违反约束。
2. **必须去重**。多台设备各有自己的收藏集合，合并到一个用户后同一个 `vocab_id` 会出现多行，直接建唯一约束必然撞键（实测：6 行里 reservation 与 swim 各两行）。保留最早那条（`created_at` 决定排序，不能被后来的收藏覆盖），来源句与场景取最新非空值——那才是用户最后一次见到它的上下文。
3. **主键从 `{deviceId}_{sw}` 改写成 `{userId}_{sw}`，且必须在换约束之前**。反过来会在窗口期内出现「约束要求新列、id 还是旧值」的矛盾。

### 时间列口径

新表的 `created_at` / `updated_at` / `due_at` 一律 **`timestamptz`**，不是老表那种 text。老表用 text 存时间戳是在 timezone 缺失下的妥协，新表没有历史包袱，不必跟着错——而且 text 列会让 `due_at <= now()` 直接报 `operator does not exist: text <= timestamp with time zone`。

---

## content_localizations 表（迁移 0009 新增）

多态本地化 overlay 表：每条记录 = 「某类实体的某个主键 × 某个 locale」的一份可本地化字段覆盖。0010 删除各业务表的中文列/中文 JSON 键后，中文及其他非英语展示文案的唯一真源就是本表的 `payload`。**与 9 类实体无数据库外键**，按 `entity_type` + `entity_id` 逻辑关联；由 `src/lib/db/localizations.ts` 统一读取与校验。

### 表定义

```typescript
// src/lib/db/schema.ts
export const contentLocalizations = pgTable('content_localizations', {
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  locale: text('locale').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('draft'),
  sourceHash: text('source_hash'),
  hashVersion: text('hash_version').notNull().default('v1'),
  source: text('source').notNull().default('llm'),
  model: text('model'),
  promptVersion: text('prompt_version'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  pk: primaryKey({ columns: [table.entityType, table.entityId, table.locale] }),
}))
```

### 字段说明

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `entity_type` | text | ✅ | 复合主键之一，CHECK 九值：`topic` / `scene` / `sub_scene` / `qa_pair` / `practice_question` / `phrase` / `phrase_example` / `vocabulary` / `dictionary` |
| `entity_id` | text | ✅ | 复合主键之一。前八类为业务表主键字符串；`dictionary` 唯一编码为 `"<type>:<key>"`（如 `scene-category:food`），由共享 helper 生成/解析 |
| `locale` | text | ✅ | 复合主键之一，BCP-47 形态，CHECK `^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$`；首批 `zh` / `en`（`en` 不建 overlay，直接用 canonical） |
| `payload` | jsonb | ✅ | 可本地化字段的 JSON 对象（默认 `{}`）；published 行必须是 object。不含目标英文句、ID、`level`、`isCorrect`、音频 URL 或判定字段 |
| `status` | text | ✅ | `draft` / `published` / `stale`（默认 `draft`）；运行时只读 `published` |
| `source_hash` | text | - | canonical 投影的稳定 SHA-256；published 行必须非空（`content_localizations_published_requires_hash`），且须与运行时重算值一致 |
| `hash_version` | text | ✅ | 哈希投影版本，默认 `v1`；运行时仅接受 `v1` |
| `source` | text | ✅ | `llm` / `legacy_zh` / `ecdict` / `manual` / `runtime`（默认 `llm`） |
| `model` | text | - | 生成模型标识，便于审计 |
| `prompt_version` | text | - | 生成提示词版本，便于审计 |
| `reviewed_at` | timestamptz | - | 人工/自动复核时间 |
| `created_at` / `updated_at` | timestamptz | ✅ | 创建 / 更新时间，默认 `now()` |

### 约束、索引与读取语义

| 约束 / 索引 | 定义 | 作用 |
|---|---|---|
| `content_localizations_pkey` | `PRIMARY KEY (entity_type, entity_id, locale)` | 同一实体同一 locale 唯一一行 |
| `content_localizations_entity_type_check` | `entity_type IN (9 类)` | 阻止未知实体类型 |
| `content_localizations_locale_check` | `locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'` | 规范化 BCP-47 短码 |
| `content_localizations_status_check` | `status IN ('draft','published','stale')` | 草稿/已发布/过期三态 |
| `content_localizations_source_check` | `source IN ('llm','legacy_zh','ecdict','manual','runtime')` | 来源可审计 |
| `content_localizations_published_requires_hash` | `status <> 'published' OR source_hash IS NOT NULL` | 已发布必须有源哈希 |
| `content_localizations_locale_type_status_idx` | `(locale, entity_type, status)` | 按 locale 批量拉取已发布 overlay |

- **发布与哈希校验**：`isUsableOverlay()` 要求 `status='published'`、`hash_version='v1'`、`source_hash` 非空且等于 `computeContentSourceHash(entityType, canonical, 'v1')` 重算结果，**并且 `payload` 通过该 `entity_type` 的 render 契约校验**。任一不满足即忽略并回退英语 canonical（绝不回退中文）。统一分类 `overlayRejectionReason()` 把拒绝原因分为 `hash_mismatch`、`invalid_payload`、`id_mismatch`，与 `missing` 一起经 `recordOverlayRejections()` 计入 `overlay.unusable`；`loadUsableOverlays()` 与字典的直读路径共用它，指标只带 locale / entityType / reason / count，不带实体 ID 或载荷。`en` 不读 overlay。
- **可执行契约**：哈希只绑定 canonical，不能证明 overlay 的形状或嵌套 ID 正确。统一规则在 `src/lib/i18n/overlay-contracts.ts`（`validateOverlayPayload` / `validateOverlayForPublish`），与上表一一对应，不依赖校验库。现场校验拒绝错类型、`null`、空白串、未知/受保护 key、非对象条目、空发布载荷、重复/未知/缺失 ID；`render` 允许真实存量中的合法部分字段（如仅 `name` 的旧 topic），但拒绝已提供字段的畸形值；`publish` 还要求必填字段和非空 canonical 集合完整覆盖，供写入口在落库前调用。运行时词表写入 `saveAiWord()` 已在 INSERT 前调用发布门槛。
- **哈希投影范围**：包含实体 id、目标英文句、英文支持字段、嵌套稳定 ID、选项 ID / `isCorrect`、槽位与判定约束；排除 `audio_url` 等媒体地址、排序、时间戳及统计字段。投影定义集中在 `src/lib/i18n/content-hash.ts` 并配单测。
- **整行投影不变量**：`phrase_example` 投影含 `phraseId`（DB `phrase_id`），详情查询必须用含该字段的原始行计算/校验叠加，不能把丢了 `phraseId` 的展示 DTO 回喂哈希；`practice_question` 的 `question_hash` / `currentQuestionHash` 无论读或写、en 或 zh，都取完整 canonical 投影（含 `id` / `qaId` / `type` / `level` 与判定/题面字段），不只是 `content`。
- **多态代价**：数据库不能为 `entity_id` 建单一外键；孤立行与字段完整性由内容校验脚本按 `entity_type` 逐类兜底，新增语种只加行，不改表结构。

### 各实体 overlay payload 契约（0010 最终口径）

| `entity_type` | `entity_id` | payload 可本地化字段 | 不进入 overlay（canonical 真源） |
|---|---|---|---|
| `topic` | `topics.id` | `{name, description}` | `category` / `order` / `cover_image` / `level` |
| `scene` | `scenes.id` | `{name, description, tags}` | `category` / `topic_id` / `order` / `difficulty` / `duration` |
| `sub_scene` | `sub_scenes.id` | `{name, description}` | `scene_id` / `order` / `estimated_minutes` |
| `qa_pair` | `qa_pairs.id` | `{triggerTranslation, scenarioHint, usageNote, learningGoal?, followUps:[{id,translation}], alternatives:[{id,translation}], vocabulary:[{id,meaning}]}` | `trigger_text` / `follow_ups[].text` / `alternatives[].text` / `vocabulary[].word` / `level` / `audio_url` / `learning_goal` |
| `practice_question` | `practice_questions.id` | 按题型：`CONTROLLED_OUTPUT` 为 `{situation, hint, intent, explanation?}`；`FREE_OUTPUT` 为 `{situation, intent, hint?, explanation?}`；`LISTENING` 为 `{explanation, intentOptions:[{id,text}]}` | `type` / `qa_id` / `level` / `speakerText` / `requiredSlots` / `slotTruth` / `acceptedResponses` / `isCorrect` / `scaffold` |
| `phrase` | `phrases.id` | `{translation, pronunciationTips}` | `english` / `part_of_speech` / `scene` / `difficulty` / `audio_url` |
| `phrase_example` | `phrase_examples.id::text` | `{translation, title?, desc?, usage?}` | `phrase_id` / `english` / `audio_url` |
| `vocabulary` | `vocabulary.id` | `{meaning, examples?: [{id,translation}]}` | `word` / `definition` / `examples[].en` / `examples[].id` / 音标 / 词频 / 标签 |
| `dictionary` | `"<type>:<key>"` | `{label}` | `type` / `key` / `sort_order` / `extra` / canonical `label` |

> 嵌套数组按稳定 `id` 对齐，不按数组下标；数组顺序可不同，但每个条目只能有 `id` 和规定译文 key，`id` 必须逐字等于 canonical，重复、未知或发布时漏项都会被拒绝。`intentOptions[].isCorrect`、`followUps[].text`、`vocabulary[].word` 等 canonical/判定字段不允许出现在条目里。`practice_question` 的 `speakerTextTranslation` 不另存，按 `qa_id` 从 QA overlay 的 `triggerTranslation` 派生，避免同句两份译文漂移。完整合并规则与判定边界见[多语言架构设计](./arch-multilingual-i18n-v1.0.md)。
>
> `vocabulary.examples` 是明确的可选、可部分集合：运行时只保存能按英文原句对齐的译文，未命中时存 `[]` 或省略，读取时逐项回退 canonical 英文。若 canonical 例句缺少稳定 ID，契约与 `extractCanonicalExamples()` 一样使用只读别名 `legacy_<原位置>`，不把别名写回 canonical。旧 `topic` 的 15 行仅有 `name`、缺 `description`，属于合法部分译文：render 通过，但按 `publish` 重放会报 `missing_field@description`，不能把它们当新发布模板。

### 本地 v4 实测分布（8702 行）

| entity_type | topic | scene | sub_scene | qa_pair | practice_question | phrase | phrase_example | vocabulary | dictionary |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 行数 | 15 | 39 | 16 | 57 | 64 | 100 | 200 | 8202 | 9 |

全部为 `locale='zh'`、`status='published'`、`source='legacy_zh'`、`hash_version='v1'`，且 `source_hash` 与 canonical 重算一致。生产库尚未执行 0009 / 0010。
以统一契约重放本地 8,702 行：render **8,702 通过**（不破坏现有读取）；publish **8,687 通过、15 不通过**（全部为旧 topic 缺 `description`），两类拒绝都作用于写入/审计，不会让现有合法部分译文下线。

---

## 场景分类

当前 39 个场景、15 个主题分布在 6 个分类中（分类 key 与英文 canonical `label`、zh overlay 中文文案的对应见 [dictionaries 表](#dictionaries-表迁移-0006-新增)）。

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

| 分类 key | canonical label（英文） | zh overlay（中文） | 场景数 | 主题数 | 说明 |
|----------|------------------------|-------------------|--------|--------|------|
| `travel` | Travel Abroad | 出国旅行 | 11 | 4 | 机场、酒店、餐厅、看医生等出国场景 |
| `food` | Food & Dining | 日常餐饮 | 7 | 3 | 点餐、咖啡店、外卖等餐饮场景 |
| `shop` | Shopping | 购物消费 | 6 | 3 | 服装、超市、退换货等购物场景 |
| `service` | Everyday Services | 城市服务 | 5 | 2 | 看病买药、银行、通信、邮寄、图书馆 |
| `transit` | Getting Around | 交通出行 | 5 | 2 | 问路、公交地铁、打车、火车等 |
| `social` | Social & Relationships | 社交人际 | 5 | 2 | 认识寒暄、邀约聚会、情感关怀 |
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

// 搜索查询（0010 后 canonical 只有英文；中文检索需 join locale overlay 的 payload）
const searchPattern = '%Restaurant%'
const result = await neonSql`
  SELECT * FROM scenes 
  WHERE name ILIKE ${searchPattern} 
     OR description ILIKE ${searchPattern}
     OR tags::text ILIKE ${searchPattern}
  ORDER BY category, name 
  LIMIT 10 OFFSET 0
`
```

### 读取 canonical + 已发布 overlay（多语言）

```typescript
import { loadUsableOverlays } from '@/lib/db/localizations'

// 英语不读 overlay；zh 等语言必须按 canonical 重算 source_hash 校验后才可使用
const overlays = await loadUsableOverlays('scene', ids, locale, canonicalById)
const displayName = overlays.get(id)?.name ?? canonicalById.get(id)?.name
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

// 题面 hash 与当前 canonical 不一致的旧作答，不按当前选项重新解释
const staleAttempts = attempts.filter(a => a.questionHash && a.questionHash !== currentQuestionHash)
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
| `phrases.difficulty` | `beginner`, `intermediate`, `advanced` | 短语难度 key（与语音练习 `easy/medium/hard` 不同域） |
| `content_localizations.entity_type` | `topic`, `scene`, `sub_scene`, `qa_pair`, `practice_question`, `phrase`, `phrase_example`, `vocabulary`, `dictionary` | 库级 CHECK 约束 |
| `content_localizations.locale` | BCP-47 短码，如 `zh`, `en`, `zh-CN` | 库级正则 CHECK；首批仅 `zh` overlay，`en` 直接用 canonical |
| `content_localizations.status` | `draft`, `published`, `stale` | 运行时只读 `published` 且 `source_hash` 匹配的行 |
| `content_localizations.source` | `llm`, `legacy_zh`, `ecdict`, `manual`, `runtime` | 0010 首批全为 `legacy_zh`；`/api/vocab/explain` 回写为 `runtime` |
| `practice_attempts.feedback_locale` | `zh`, `en`（默认 `zh`） | 旧 `reasoning` 的历史回显语言；结构化反馈按读者当前 locale 渲染 |

> 分类/难度值域以 `dictionaries` 表为准；新增枚举必须先写字典种子再落数据。改完种子/迁移后跑 `node scripts/check-dictionary-consistency.mjs` 校验引用完整性。**0010 后 canonical 不保存任何中文展示文案**；新增语种只写 `content_localizations` 行，不改列。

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
| user_scene_progress | `(user_id, scene_id)` 复合主键 | `('local-default','daily_001')` |
| vocabulary | `sw`（去非字母数字转小写） | `reservation` / `dont` |
| users | 登录用户由 Better Auth 生成；`local-default` 仅保留为历史行 | `local-default`（历史） |
| user_vocab | `{user_id}_{sw}`（复合） | `local-default_reservation` |
| dictionaries | `(type, key)` 复合主键 | `('scene-category','travel')` |
| content_localizations | `(entity_type, entity_id, locale)` 复合主键 | `('dictionary','scene-category:travel','zh')` |

### 音频URL规范

| 类型 | URL格式 |
|------|---------|
| 短语 | `{cosBaseUrl}/phrases/{phrase_id}.mp3` |
| 短语示例 | `{cosBaseUrl}/phrases/examples/ex_{id}.mp3` |

---

## 索引设计

### 现有索引

以下为本地 v4 实库 `pg_indexes` 中除各表主键索引外的全部显式索引（含迁移创建与手工补齐的索引）：

| 索引 / 约束 | 定义 | 为什么必须有 |
|---|---|---|
| `content_localizations_locale_type_status_idx` | `(locale, entity_type, status)` | 按 locale + 实体类型批量拉已发布 overlay；另有主键 `(entity_type, entity_id, locale)` |
| `practice_questions_sub_scene_order_idx` | `UNIQUE (sub_scene_id, order)` | 子场景内顺序是学习推进的依据。旧数据实测 6 处冲突，顺序一旦重复，「第几题」就没有唯一答案 |
| `practice_attempts_user_sub_scene_idx` | `(user_id, sub_scene_id, created_at)` | 0005 替换旧 `practice_attempts_sub_scene_idx`；按用户 + 子场景取作答序列，避免退化成扫全表 |
| `users_single_default_idx` | `UNIQUE (is_default) WHERE is_default` | 兼容历史：全库最多一条默认用户；0011 起不再作为身份判据 |
| `user_vocab_user_id_vocab_id_unique` | `UNIQUE (user_id, vocab_id)` | 复习册「加入」幂等（`ON CONFLICT`） |
| `user_vocab_user_created_idx` | `(user_id, created_at DESC)` | 复习册按加入时间倒序分页 |
| `user_vocab_user_due_idx` | `(user_id, due_at) WHERE due_at IS NOT NULL` | 二期「今日待复习」查询 |
| `vocabulary_word_lower_idx` | `(lower(word))` | 大小写不敏感词形查找 |
| `vocabulary_bnc_idx` | `(bnc) WHERE bnc > 0` | 按词频排序，只覆盖有 BNC 排名的词 |
| `idx_topics_category_order` | `(category, "order")` | 主题页按分类与顺序读取（手工补齐，不在迁移 SQL 中） |
| `idx_scenes_topic_order` | `(topic_id, "order")` | 主题内场景按序读取（手工补齐，不在迁移 SQL 中） |

### 未建的性能建议

下列索引**当前实库尚未创建**，仅作后续性能候选；不要与上面的现有索引混淆：

```sql
-- 场景分类查询索引
CREATE INDEX idx_scenes_category ON scenes(category);

-- 场景名称搜索索引
CREATE INDEX idx_scenes_name ON scenes(name);

-- 场景搜索索引（canonical 英文全文检索；中文检索需另评估 overlay payload）
CREATE INDEX idx_scenes_search ON scenes USING gin(to_tsvector('english', name || ' ' || description));
```

---

## 相关文档

- [多语言架构设计](./arch-multilingual-i18n-v1.0.md) — 英语 canonical + overlay 契约、locale 路由、哈希投影与运行时合并规则
- [技术栈详解](./arch-tech-stack-v1.0.md)
- [项目结构](./arch-project-structure-v1.0.md)
- [API接口文档](../03-api/api-endpoints-v1.0.md)

---

## 迁移口径：0009 与 0010

本地 v4 已按顺序应用 `drizzle/0009_i18n_expand.sql`（additive expand）→ 回填与发布 zh overlay → `drizzle/0010_i18n_contract.sql`（contract 收口）；**生产库尚未执行**。各表正文已直接写最终结构，本节只保留旧列/旧键去向与执行边界，避免双重真源。

### 旧列 / 旧 JSON 键去向对照（0010）

| 位置 | 旧名称（已删除/改名） | 0010 处理方式 | 现真源 |
|---|---|---|---|
| `dictionaries` | `zh` / `en` | `DROP COLUMN zh`；`RENAME COLUMN en TO label` | `label` 英文 canonical；`dictionary` overlay `{label}` 中文 |
| `qa_pairs` | `trigger_text_cn` / `scenario_hint_cn` | `DROP COLUMN` | `qa_pair` overlay `triggerTranslation` / `scenarioHint` |
| `qa_pairs` | `learning_goal`（0009 加可空列） | `SET NOT NULL` | 英文交际目标 canonical |
| `qa_pairs.follow_ups[]` | `text_cn`、无 `id` | 元素 `- 'text_cn'`；稳定 `id` 在 0009→0010 间补齐并由 `$guard_jsonb$` 校验（SQL 的 `COALESCE(..., 'fu_' \|\| ordinality)` 仅兜底） | `QAFollowUp[]` + overlay `followUps:[{id,translation}]` |
| `qa_pairs.alternatives[]` | `text_cn`、无 `id` | 元素 `- 'text_cn'`，保留 `level`；稳定 `id` 同上在收口前补齐并校验 | `QAAlternative[]` + overlay `alternatives:[{id,translation}]` |
| `qa_pairs.vocabulary[]` | 无 `id`、中文 `meaning` | 0010 不改写本列，只由 `$guard_jsonb$` 校验稳定 `id` 与英文 `word/meaning/level`；`id` 与英文 `meaning` 在 0009→0010 间的数据准备阶段补齐 | `VocabularyItem[]` + overlay `vocabulary:[{id,meaning}]` |
| `phrases` / `phrase_examples` | `chinese` | `DROP COLUMN chinese` | `phrase` / `phrase_example` overlay `{translation}` |
| `vocabulary` | `translation`；`examples[].zh` / `cn`；`definition` 可空 | `DROP COLUMN translation`；`examples` 元素 `- 'zh' - 'cn'`；`definition SET NOT NULL`。`examples[].id` 与英文 `definition` 在收口前补齐并由 `$guard_jsonb$` / `$guard_canonical$` 校验 | `definition` + `examples[{id,en,from}]`；overlay `{meaning, examples:[{id,translation}]}` |
| `practice_questions.content` | 顶层 `speakerTextCn` / `speakerTextTranslation` / `situationCn` / `intentCn` / `hintCn` / `explanationCn` / `analysisCn` / `intentTranslation` / `explanationTranslation`；`intentOptions[].intentCn` / `textCn` | `content - <上述键>`；`intentOptions[]` 元素 `- 'intentCn' - 'textCn'` 并保留 `id` / `text` / `isCorrect` | 英文 canonical；`practice_question` overlay 按 `id` 覆盖文本 |
| `practice_attempts` | 无（0009 增列） | 新增 `question_hash` / `completed` / `missing_slots` / `evidence` / `feedback_locale NOT NULL DEFAULT 'zh'` | 结构化事实 + current locale 渲染 |
| `sub_scenes` | `vocabulary` / `patterns`（0004 加入） | 早于 0009 已由 0008 `DROP COLUMN` | `qa_pairs.vocabulary` / `alternatives` |

### 执行边界与守卫（0010）

- 首个破坏性 DDL 前有 4 个只读 `DO` 守卫：`$guard_schema$`（表/列齐备且 `dictionaries.label` 不存在）、`$guard_canonical$`（`learning_goal` / `definition` / `dictionaries.en` / `qa_pairs` 英文支持字段无空值）、`$guard_overlays$`（每条 canonical 行都有 `locale='zh'`、`status='published'`、`hash_version='v1'`、非空 `source_hash` 的 overlay，且 published payload 为 object）、`$guard_jsonb$`（三套 QA 数组与 `practice_questions.content` / `intentOptions` / `vocabulary.examples` 的稳定唯一 `id` 与英文目标字段）。任一失败抛 SQLSTATE `P0001`，整笔事务回滚。
- 0010 只允许经 `drizzle-kit migrate`（`pnpm db:migrate`）的**单事务 runner** 执行并写 `drizzle.__drizzle_migrations`；`scripts/apply-migration.mjs` / `pnpm db:migrate:file` 是 neon-http 无事务逐句执行，已硬拒绝 0010。文件内不得自行加 `BEGIN/COMMIT`。
- 守卫是纵深防御，不替代备份、哈希重算审计或英文质量审查；新守卫已通过静态合同测试，**未在真实 PostgreSQL 做回滚演练**。备份与审计在 `.temp/i18n-run/`、`.temp/v4-i18n-backup.json`（不入库），回滚与发布步骤见部署文档及[多语言架构设计](./arch-multilingual-i18n-v1.0.md)。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v2.27 | 2027-01-02 | 用量额度 P0+P1（0014_quota_v2）：删 `monthly_quota` 加三列 `quota_llm_tokens/tts_chars/asr_seconds`，新增 `user_quota_grants` 临时额度表，表数 19 → 20 | AI |
| v2.26 | 2027-01-02 | 用户额度（0013_user_quota）：`users` 补 `monthly_quota` 与部分索引、迁移/回滚及「本月已用由账本现算」口径 | AI |
| v2.25 | 2027-01-02 | 管理后台与付费用量统计（0012_usage_admin）：表数 18 → **19**，新增 `user_usage_events` 与 0012 迁移/回滚及列名映射契约；`users` 补 `role/banned/ban_reason/ban_expires`、`auth_sessions` 补 `impersonated_by` | AI |
| v2.24 | 2027-01-01 | 登录一期（0011_auth）：表数 14 → **18**，新增 `auth_sessions` / `auth_accounts` / `auth_verifications` / `auth_rate_limits` 四张认证/限流表章节；`users` 补 `email` / `email_verified` / `image` 与 `users_email_unique` 部分唯一索引，`is_default` 退位为遗留标记（迁移置 `local-default` 为 false）；说明 Better Auth drizzle 映射、`cookieCache` 禁用原因、`rateLimit.storage='database'` 跨实例限流与 0011 迁移/回滚顺序；身份解析改为会话、未登录不回退默认用户；修正 ER/ID 规则/索引表的遗留一期口径 | AI |
| v2.23 | 2026-12-29 | 补充可执行 overlay 契约：新增统一 `overlay-contracts.ts`（render 兼容存量部分译文 / publish 严格完整）、读取校验与 `invalid_payload`/`id_mismatch` 指标、词表 runtime 发布门槛；更新按题型白名单与本地 8,702 行重放结果（8,702 render 通过、8,687 publish 通过） | AI |
| v2.22 | 2026-12-29 | 按 `src/lib/db/schema.ts`、`drizzle/0009_i18n_expand.sql`、`drizzle/0010_i18n_contract.sql` 与本地 v4 实库做全量 as-built 整合：表数 13 → **14**，新增 `content_localizations` 正式章节（字段/CHECK/索引/payload 契约/8702 行分布/哈希与发布语义）；把 0009/0010 最终结构写进全部受影响表的主章节与 ER 图（旧 `_cn` 中文列与 JSON 键、废弃 `scenes.dialogue`/`vocabulary` 大段历史压缩为迁移口径对照）；修正索引与数据量（`practice_attempts_user_sub_scene_idx`、57 qa / 100 phrases / 200 examples / 8202 vocabulary / 8702 overlays）及示例 JSON；追加 0010 四组守卫与事务 runner 边界 | AI |
| v2.21 | 2026-12-29 | 词表 as-built 同步：`vocabulary` 定义移除已删除的 `translation`，明确 `definition` NOT NULL、`examples` canonical `{ id, en, from }`，并记录 `CanonicalWordEntry` → `LocalizedWordEntry` 的 `meaning`/`translation` 读映射与旧数据兼容边界 | AI |
| v2.20 | 2026-12-29 | 独立评审后补记运行时哈希整行投影（phrase_example 含 phrase_id、practice attempts 含题目类型/level）与题面过期时保留原始作答；补记 0010 四组只读守卫、事务 runner 边界与未做实库回滚演练的证据范围 | AI（复核独立评审修复） |
| v2.19 | 2026-12-28 | 新增多语言数据模型：`content_localizations` overlay（published + 源哈希校验）、英文 canonical 收口（旧中文列/JSON 键删除）、`practice_attempts` 结构化列与本地 v4 8702 条实测；迁移 0009/0010 仅本地已应用 | AI |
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
