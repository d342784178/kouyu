# 语习集 V5 场景内容模型设计方案

> 版本: v5.16
> 最后更新: 2026-12-14
> 优先级: P0
> 阅读时间: 40分钟

---

## 文档简介

语习集「场景内容模型」的方案真源。它回答三件事：内容分几层、每层有哪些字段与题型、判定与学习页分别归谁。凡涉及 `scenes` / `sub_scenes` / `qa_pairs` / 练习题 / 语言资源 / scene 级练习与复盘的改动，以本文为准；代码与本文不一致时，先确认是不是文档落后。

前提是**全部数据清空重建，不做字段兼容、不做历史数据迁移**。

## 目录

- [一、结论](#一结论)
- [二、问题](#二问题)
- [三、目标模型](#三目标模型)
- [四、关键决策](#四关键决策)
- [五、变更清单](#五变更清单)
- [六、scene 层补全](#六scene-层补全)
- [七、前端改动](#七前端改动)
- [八、实施步骤](#八实施步骤)
- [九、验收标准](#九验收标准)
- [十、明确不做的事](#十明确不做的事)
- [变更日志](#变更日志)

---

## 一、结论

现有内容模型有两个结构性缺陷，都不是"数据质量差"能概括的：

1. **V4 的设计与真实数据错位了一层。** V4 里的 `subScene` 实际对应库里的 `scenes`，V4 里的 `communicationMoves` 实际对应库里的 `sub_scenes`。设计文档按错的层级写，示例数据也按错的层级造。
2. **练习题体系从类型到生成方式都不成立。** 题型混用了"支架形式"和"输出媒介"两个维度；出题是运行时字符串拼接；636 个题目文件只覆盖 212 个子场景，剩下 38 个一道题都没有。

对应的处理：

| 缺陷 | 处理 |
|---|---|
| 层级错配 | 以真实三层（scene / sub_scene / qa_pair）为准重写数据模型，V4 的 `communicationMoves` 层不引入 |
| 练习题 | `sub_scene_practice_questions` 整表删除，改建 `practice_questions` + `practice_attempts`，题目离线重出 |
| scene 层缺内容 | 语言资源下沉到 sub_scene；示范对话与任务目标改为**派生视图**，不落库 |

---

## 二、问题

### 2.1 数据实测

| 层 | 表 | 数量 | 备注 |
|---|---|---|---|
| 场景 | `scenes` | 50 | |
| 子场景 | `sub_scenes` | 250 | 平均每场景 5 个 |
| 问答对 | `qa_pairs` | 750 | **每个子场景恰好 3 个** |
| 练习题 | `sub_scene_practice_questions` | 636 个文件 | 只覆盖 **212 / 250** 个子场景 |

练习题侧的具体缺口：

- 636 文件 = 212 子场景 × 3 题型，**38 个子场景一道题都没有**
- 抽样 120 文件共 210 题，平均每文件 **1.75 题**
- 抽样中文件内 `order` 冲突 6 处
- `audioUrl` 在练习题文件中 **0 命中**（但 qa_pair 的 `audioUrl` 是 750/750 全覆盖）
- `level`（三档表达）在 250 个子场景文件中 **0 命中**

### 2.2 根因一：层级错配

真实数据的层级（以 `travel_056` 酒店入住为例）：

```
酒店入住（scene）
├── 确认预订（sub_scene）—— 3 个 qa_pair
├── 出示证件
├── 支付押金
├── 询问设施
└── 领取房卡
```

V4 文档的示例把 "酒店办理入住" 写成 `subScene`，带 5 个 `communicationMoves`（提供姓名 / 回答晚数 / 确认房型 / 询问早餐 / 确认退房）。**这是 scene 级内容被写进了 subScene 字段。**

而且两套切法不可互换：

- 真实 `sub_scenes` 按**服务环节**切（确认 → 证件 → 押金 → 设施 → 房卡）
- V4 `communicationMoves` 按**信息点**切（姓名 → 晚数 → 房型 → 早餐 → 退房）

一个环节包含多个信息点。例如"确认预订"里既有姓名也有晚数；而"确认退房"在真实数据里是**另一个场景**（`scenes` 的"酒店退房"）。

**结论：`communicationMoves` 这一层在本项目不存在，也不新增。** 它的职责已由 `qa_pairs` 承担——每个 qa_pair 的 `usageNote` + `triggerText` + `followUps` 就是"这个信息点怎么问、怎么答"。

由此还得到一个简化：**不新增 `scenarioType`**。V4 的 `RESPONDING` / `INITIATING` 想编码"谁先开口"，而 `qa_pairs.dialogueMode`（`user_responds` / `user_asks`）已经编码了这件事，可按多数票派生到 scene / sub_scene 级。

### 2.3 根因二：练习题体系的结构缺陷

不是某段代码写得不好，是三层叠加的结构问题：

**第一层：类型空间缺一个维度。** 现有 `type` 的三个值 `choice / fill_blank / speaking` 混用了两套分类法——前两个按"支架形式"分，第三个按"输出媒介"分。结果是这个字段既表达不出"考理解还是考产出"，也表达不出"给不给支架"。

**第二层：`qaId` 允许为空。** 线上历史数据 **57% 为 null**。一旦允许空，"题目和哪个 qa_pair 同源"就无法校验，出题脚本便可以用 `filteredQaPairs[index % len]` 顺序对齐蒙混过去。实测错配样例：

> `speakerText` = "How many in your party?"（问人数）
> `hint` = "想表达希望坐在靠窗的位置"
> `answer` = `a window seat`
> `template` = "Just one, and ___ if possible."

题干问人数、答案答座位，两件事被拼到一起。

**第三层：出题是运行时字符串拼接。** 已被删除的 `src/lib/scene-learning/practice.ts`（当时第 134 行的 `generateFillBlankTemplate`）用停用词表过滤后取词序列正中间的两个词挖空，完全不读语义；`prepare/scene/scripts/generate-practice-questions.js` 用索引取模对齐 qa_pair。这套机制**排除了质量管控的可能**：题目不落盘，就无法人工抽检、无法进校准集、无法复现问题。

`generate-practice-questions.js` 自己的文件头已记录三条缺陷，其中一条关键：

> 填空题产出的是「选词填空」，选项池即答案集合，**训练的是识别而非产出**。

### 2.4 根因三：同一事实存了两处

| 事实 | 存了哪两处 | 后果 |
|---|---|---|
| 场景是什么样 | `sub_scenes` / `qa_pairs`（结构化）；`scenes.practice_content_cache`（LLM 现编） | 同一场景两套内容，必然漂移 |
| 学习者该说什么 | `dialogueMode`；`learnRequirement` | 实测 22 处矛盾标注 |
| 三档表达 | 无从查证 | `level` 字段 0 命中，基础/进阶模式是空开关 |

这是本仓库反复出现的同一类缺陷——**同一事实存在两处，其中一处必然腐烂**。V4.5 删除沟通动作枚举就是这个原因。V5 的处理原则由此推出：**能派生的一律不存**。

---

## 三、目标模型

### 3.1 三层职责

| 层 | 表 | 回答的问题 | 粒度 |
|---|---|---|---|
| scene | `scenes` | 我要办成什么事？ | 一个完整任务（酒店入住） |
| sub_scene | `sub_scenes` | 任务拆成哪几个环节？ | 一个服务环节（确认预订） |
| qa_pair | `qa_pairs` | 这个环节里对方会说什么、我怎么答？ | 一个话轮 |

### 3.2 表设计

#### `scenes`——不改结构

不加 `task.outcome`、不加 `successCriteria`、不加 `demoDialogue`、不加 `scenarioType`——它们都是派生视图（见第四章决策 4.4）。

删除一个字段：

```diff
- practiceContentCache: jsonb('practice_content_cache'),
```

#### `sub_scenes`——新增语言资源

```diff
  estimatedMinutes: integer('estimated_minutes').default(5),
+ /** 本环节核心词汇 [{word, meaning, level}] */
+ vocabulary: jsonb('vocabulary').notNull(),
+ /** 句型模板 [{template, slots, level}]，level ∈ basic|natural|polite */
+ patterns: jsonb('patterns').notNull(),
```

主真源定在 sub_scene。scene 级展示时按 word/template 去重合并，**不存储**。

| 字段 | 形状 | 说明 |
|---|---|---|
| `vocabulary` | `[{word, meaning, level}]` | 3–5 个词，必须全部出现在该环节的 qa_pair 里 |
| `patterns` | `[{template, slots, level}]` | `template` 含 `{slot}` 占位，三档各至少 1 条 |

> 不复用 `vocabulary` 表：那是 8201 条的 ECDICT 系统词库（单词功能用），与"本环节要掌握的 5 个词"是两件事。**场景词汇是教学内容，词库是字典。**

#### `qa_pairs`——删除一个字段

```diff
- learnRequirement: text('learn_requirement').notNull(),
```

其余字段保持不变，已足够：`dialogueMode` / `triggerText` / `triggerTextCn` / `triggerSpeakerRole` / `scenarioHint` / `scenarioHintCn` / `followUps` / `usageNote` / `audioUrl` / `order`。

#### `practice_questions`——替代 `sub_scene_practice_questions`

```typescript
export const practiceQuestions = pgTable('practice_questions', {
  id: text('id').primaryKey(),                                 // {subSceneId}_{TYPE}_{n}
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  /** LISTENING | CONTROLLED_OUTPUT | FREE_OUTPUT */
  type: text('type').notNull(),
  /** 必填外键：这一题考的是哪个 qa_pair */
  qaId: text('qa_id').notNull().references(() => qaPairs.id),
  /** 子场景内全局顺序，唯一 */
  order: integer('order').notNull(),
  /** basic | natural | polite */
  level: text('level').notNull(),
  /** 题型专属载荷，形状由 type 唯一决定 */
  content: jsonb('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

库级约束（不靠应用层自觉）：

| 约束 | 挡住什么 |
|---|---|
| `qa_id` NOT NULL + FK | 题干/答案不同源；`qaId` 为空 |
| `type` CHECK ∈ 三值 | 题型随意扩张、两个维度混用 |
| `level` NOT NULL | 三档表达缺失、模式开关空转 |
| `(sub_scene_id, order)` UNIQUE | 顺序冲突（旧数据已出现 6 处） |

#### `practice_attempts`——新增

```typescript
export const practiceAttempts = pgTable('practice_attempts', {
  id: text('id').primaryKey(),
  questionId: text('question_id').notNull().references(() => practiceQuestions.id),
  /** 冗余一份，按子场景聚合时免 join */
  subSceneId: text('sub_scene_id').notNull().references(() => subScenes.id),
  /** 学习者原始作答；LISTENING 存选项 id */
  rawAnswer: text('raw_answer'),
  /** correct | incorrect | skipped */
  verdict: text('verdict').notNull(),
  /** 提示级别 0–2，0 = 未用（V4 maxHintLevels=2） */
  hintLevel: integer('hint_level').notNull().default(0),
  /** 同一题第几次尝试，从 1 开始 */
  attemptNo: integer('attempt_no').notNull(),
  /** LLM judge 的理由；LISTENING 硬判时为 null */
  reasoning: text('reasoning'),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`CURRENT_TIMESTAMP`),
})
```

**没有这张表，练习阶段的失败永远回不到复盘**——现有 `outcome.ts` 的 `QAPairResult` 只在 AI 对话阶段产生，`ReviewStage` 因此只能看到对话数据。

### 3.3 三种题型

题型区分的是**「考什么」与「给不给支架」**，判定方式由答案空间决定。

| | LISTENING | CONTROLLED_OUTPUT | FREE_OUTPUT |
|---|---|---|---|
| 考什么 | 理解 | 产出（有支架） | 产出（无支架） |
| 答案空间 | 封闭 | 开放 | 开放 |
| 判定 | 索引硬判 | LLM judge | LLM judge |
| 支架 | 无 | `scaffold` + `hint` | 无 |
| 音频 | 必须 | 建议 | 建议 |

#### LISTENING

```json
{
  "audioUrl": "COS:/qa/questions/travel_056_sub_1_qa_1.mp3",
  "speakerText": "Do you have a reservation with us today?",
  "speakerTextCn": "您今天有在我们酒店预订吗？",
  "intentOptions": [
    { "id": "opt_1", "intentCn": "询问你今天是否有预订", "isCorrect": true },
    { "id": "opt_2", "intentCn": "询问你打算住几晚", "isCorrect": false },
    { "id": "opt_3", "intentCn": "请你出示护照", "isCorrect": false },
    { "id": "opt_4", "intentCn": "告知你的房间号", "isCorrect": false }
  ],
  "explanation": "对方在确认你是否有预订，尚未问到人数或证件。"
}
```

选项是**意图**（他在问什么），不是**回应**（我该说哪句）。这是与旧 `choice` 的本质区别。

#### CONTROLLED_OUTPUT

```json
{
  "situation": "前台在确认你的预订姓名。",
  "speakerText": "Could I have the name on the reservation?",
  "speakerTextCn": "请问预订是用谁的名字？",
  "scaffold": {
    "template": "It's under {name}.",
    "slots": [{ "name": "name", "candidates": ["Chen", "Wang", "Li"] }]
  },
  "hint": "用 It's under + 姓氏 的句式。",
  "intent": "告诉对方预订姓名",
  "requiredSlots": ["name"],
  "slotTruth": { "name": "Chen" },
  "acceptedResponses": ["It's under Chen.", "The reservation is under Chen.", "Chen."]
}
```

`scaffold` 是**句型模板**，不是挖空。旧 `fill_blank` 的选项池就是答案集合，训练的是识别；这里给 `{slot}` 占位与候选值，训练的是产出。

#### FREE_OUTPUT

```json
{
  "situation": "你刚走进酒店大堂，前台抬头看你。",
  "speakerText": "Good evening! How can I help you?",
  "speakerTextCn": "晚上好！有什么可以帮您？",
  "intent": "说明你要办理入住",
  "requiredSlots": ["action"],
  "slotTruth": { "action": "check in" },
  "acceptedResponses": [
    "I'd like to check in, please.",
    "Hi, I have a reservation and I'd like to check in.",
    "I'm here to check in."
  ]
}
```

无 `scaffold`、无 `hint`，只有情境 + 对方的话 + 意图契约。

---

## 四、关键决策

每条按「问题 → 选择 → 理由」记录，理由里的"因为"是载荷，不能省。

### 4.1 全部数据清空重建，不做兼容

**问题**：旧数据是否要迁移。
**选择**：不做。练习题表连同数据一起删，636 个题目文件全删，`sub_scenes` / `qa_pairs` 按新模型重出。
**理由**：旧数据的问题在结构层不在字段层——`type` 的类型空间缺维度、`qaId` 57% 为空、`level` 完全缺失。任何"兼容迁移"都要在错误的类型空间里做映射，迁移出来的数据仍然带着原罪。清空重建的成本是重跑生成，保留兼容的成本是永久维护一套错误的映射。

### 4.2 练习题表删表重建，不改字段

**问题**：改字段还是重建。
**选择**：`DROP TABLE` 后新建两张表。
**理由**：见 4.1。此外旧表的 `order` 同时承担"题型内顺序"和"跨题型顺序"，已出现 6 处冲突；`content` 是自由 jsonb，不同题型字段名各不相同（`speakerText` vs `triggerText`、`responseTemplate` vs `template`），API 层被迫写了一层改名垫片（`src/app/api/sub-scenes/[subSceneId]/practice/route.ts:23-40`）。字段名不统一是旧数据的历史产物，新表字段名即最终名，垫片整段删除。

### 4.3 `qaId` 必须是 NOT NULL 外键

**问题**：题目与 qa_pair 的关联如何保证。
**选择**：库级 NOT NULL + 外键。
**理由**：错配不是出题脚本"不小心"，而是**允许为空这个许可本身**。空值意味着"这题考什么"没有答案，任何语义校验都失去锚点，`index % len` 这种对齐方式才能蒙混过关。改成 NOT NULL 后，错配在写入时就会被库拒绝，不可能出现在数据里。

### 4.4 scene 表一个字段都不加

**问题**：示范对话、任务目标、场景类型要不要存。
**选择**：都不存，全部派生。

| 候选 | 派生来源 |
|---|---|
| `task.outcome` | `sub_scenes` 的 name 按 order 串联 |
| `task.successCriteria` | 就是 `sub_scenes` 列表本身 |
| `demoDialogue` | `qa_pairs` 按 `(sub_scene.order, qa.order)` 串联 |
| `scenarioType` | `qa_pairs.dialogueMode` 多数票 |
| `languageResources` | sub_scene 级聚合去重 |

**理由**：这些都是"已有数据的视图"。一旦独立存储，子场景增删改时必然脱节——这正是 2.4 描述的病灶。派生视图永远与现实一致，成本为零。

### 4.5 删除 `learnRequirement`

**问题**：它与 `dialogueMode` 是否重复。
**选择**：删字段。
**理由**：`speak_followup` ↔ `user_responds`、`speak_trigger` ↔ `user_asks`，是同一件事的两种说法，实测 22 处矛盾标注。既然清空重建，把冗余字段一并去掉，不留"以谁为准"的歧义。`dialogue.ts` 已经只认 `dialogueMode`，删掉它不需要改判定逻辑。

### 4.6 删除 `practice_content_cache`

**问题**：scene 级练习配置从哪来。
**选择**：删字段，运行时从结构化数据派生。

| 现有字段 | 派生来源 |
|---|---|
| `roles` | `scenes.name` + 该场景 `triggerSpeakerRole` 分布 |
| `scenario_context` | `scenes.description` + `sub_scenes` 列表 |
| `suggested_opening` | `user_asks` → `triggerText`；`user_responds` → 场景开场引导语 |
| `analysis` | `sub_scenes` 的 `vocabulary` + `patterns` 聚合 |
| `topic` | `scenes.name` |

**理由**：现状是 LLM 现编一套 `roles/topic/analysis/scenario_context` 并与 `sub_scenes` 完全脱钩——同一场景有两套互不相干的内容。这是 2.4 的又一例。`/api/scenes/[id]/practice-content` 里"有缓存就返回、没有就生成再写库"的整段逻辑随之删除。

### 4.7 `fill_blank` 不是独立题型

**问题**：四类还是三类。
**选择**：三类。`fill_blank` 并入 `CONTROLLED_OUTPUT` 作为支架形态。
**理由**：题型应由**答案空间 + 支架强度**定义。`fill_blank` 与 `CONTROLLED_OUTPUT` 的答案空间相同（都开放）、判定方式相同（都走 LLM judge），差别只在"给不给模板"。设为独立题型会让 `type` 同时承载两个维度——这正是旧表 `choice/fill_blank/speaking` 混乱的成因。

### 4.8 LISTENING 的音频复用 qa_pair，不新建管线

**问题**：练习题 `audioUrl` 0 命中，是否要先建音频管线。
**选择**：直接复用。
**理由**：`qa_pairs.audioUrl` 已 750/750 全覆盖，而 LISTENING 的 `speakerText` **就是** `triggerText`，COS 对象现成。出题时把 `qa_pair.audioUrl` 写进 `content.audioUrl` 即可。现有管线也齐备：`prepare/qa_audio/1_generate_audio.py`（edge-tts 生成）、`2_upload_to_cos.py`（上传 COS）、`prepare/scene/scripts/generate_qa_audio.py`（读 `sub-scenes/*.json` 直接生成）。

真正的约束是：**出题只能落在有音频的 qa_pair 上**，缺音频先补再出题。

### 4.9 出题必须离线，不能运行时拼

**问题**：题目在运行时生成还是离线生成入库。
**选择**：离线。

```
prepare/scene/data/sub-scenes/*.json
   ↓ ① 生成（LLM + 结构化约束）
prepare/scene/data/practice-questions/*.json
   ↓ ② 自动校验 + 人工抽检
   ↓ ③ 导入
practice_questions / practice_attempts
```

**理由**：运行时拼题排除了质量管控的全部可能——不落盘就无法人工抽检、无法进校准集、无法复现问题。`src/lib/scene-learning/practice.ts` 因此整个删除（已核实 `generatePracticeQuestions` 全仓库无调用方，是死代码）。

删除后职责由现有实现承接，**引用这些文件而不是 `practice.ts`**：

| 能力 | 现实现 |
|---|---|
| 开放题的语义判定 | `src/lib/scene-learning/practice-judge.ts`（`buildJudgeMessages` / `parseJudgeOutput`，temperature=0） |
| 练习进度派生（进行中 / 已完成 / 继续上次） | `src/lib/scene-learning/scene-progress.ts`（`deriveSubSceneState` / `pickContinueTarget`） |
| scene 级示范对话与「你」视角目标 | `src/lib/scene-learning/demo-dialogue.ts`（`buildSceneDemoDialogue` / `toSubSceneGoal`） |
| 练习题与本节词表的回链（题面标注「本题会用到」） | `src/lib/scene-learning/word-hint.ts`（`findVocabularyHints`） |

②的自动校验规则，必须全过：

| 规则 | 判据 |
|---|---|
| qaId 有效 | 能在 `sub-scenes/*.json` 找到；用 `Map<qaId, QAPair>` 精确取，禁止索引对齐 |
| 同源 | `speakerText` 逐字等于该 qa_pair 的 `triggerText` |
| 意图选项唯一 | `intentOptions` 恰好一个 `isCorrect: true` |
| 干扰项不重复 | 4 个 `intentCn` 互不相同，且不是正确答案的同义改写 |
| 模板占位一致 | `template` 的 `{…}` 集合 === `slots[].name` 集合 |
| 槽位真值覆盖 | `requiredSlots` ⊆ `Object.keys(slotTruth)` |
| 音频存在 | LISTENING 的 `audioUrl` 非空且对象可访问 |
| level 合法 | ∈ {basic, natural, polite} |
| 数量下限 | 每子场景 ≥ 1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT |

第三项"干扰项不重复"是自动校验判不了的部分，**必须 10% 人工抽检**——旧题最容易出错的正是这里。

### 4.10 判定归属：程序只判非语义项

| 归程序 | 归 LLM judge |
|---|---|
| LISTENING 的选项索引 | 意图命中 |
| 提示级别、重试计数 | 必填槽位是否齐全 |
| 完成率门槛（70%）、进入条件 | 槽位值是否语义等值、表达质量 |

**不做字符串比对**：口语的多样性是表达的多样性，不是信息的多样性。"two / a couple of nights / 两晚"都算对。

**结构化校验 ≠ 语义判定**：JSON 可解析只保证能读，不保证判对。

judge 的输入契约（两类开放题共用）：

```typescript
// 输入
{
  purpose: string            // content.intent
  requiredSlots: string[]
  slotTruth: Record<string, string>   // 场景真值，作上下文
  acceptedResponses: string[]         // 正例 few-shot
  userAnswer: string
}
// 输出
{ completed: boolean, missingSlots: string[], reasoning: string }
```

输出只判**任务是否完成**；表达质量单独走 `normalizeEvaluationResult` 的 `expression` 维度，不影响 `completed`——这是 `outcome.ts` 的既有原则：反馈永远存在，分数只描述表现。

---

## 五、变更清单

### 5.1 删除

| 对象 | 类型 | 理由 |
|---|---|---|
| `sub_scene_practice_questions` | 表 + 数据 | type 空间缺维度（4.2） |
| `prepare/scene/data/practice-questions/*.json` | 636 个文件 | 质量不可修，根因在生成方式（2.3） |
| `src/lib/scene-learning/practice.ts` | 整个模块（已删除） | 运行时拼题，且已是死代码（4.9）。判定/进度/示范对话/题目回链分别由 `practice-judge.ts` / `scene-progress.ts` / `demo-dialogue.ts` / `word-hint.ts` 承担 |
| `src/app/api/sub-scenes/[subSceneId]/practice/route.ts:23-40` | 改名垫片 | 新表字段名统一（4.2） |
| `qa_pairs.learn_requirement` | 字段 | 与 dialogueMode 重复（4.5） |
| `scenes.practice_content_cache` | 字段 + 相关逻辑 | 第二个内容真源（4.6） |
| `src/types.ts` 的 `PracticeQuestion` 联合类型 | 类型 | 按 3.3 重写 |

### 5.2 新建

| 对象 | 说明 |
|---|---|
| `practice_questions` | 含 `qa_id` NOT NULL FK、`level` NOT NULL、`(sub_scene_id, order)` UNIQUE |
| `practice_attempts` | 作答记录 + `hint_level` + `attempt_no` |
| `sub_scenes.vocabulary` / `.patterns` | 语言资源主真源 |
| 出题脚本（重写） | 离线生成 + 9 条校验 + 抽检（4.9） |
| 导入脚本（重写） | 导入新两表 |

### 5.3 新增派生能力

| 能力 | 实现 |
|---|---|
| scene 示范对话 | 由 `qa_pairs` 派生（6.2） |
| scene 大纲 | `sub_scenes` 列表 + `toLearnerGoal` 视角转换（6.3） |
| scene 目标判定 | `buildSceneRubric(subScenes)`，复用 `dialogue.ts` 引擎（6.4） |
| 复盘确定性化 | `buildReviewPlan` 派生结构化建议，LLM 只润色文案（6.5） |

---

## 六、scene 层补全

### 6.1 语言资源

主真源在 `sub_scenes`，scene 级按 word/template 去重合并展示，不存储。详见 3.2。

语言资源同时是**出题的原料**：CONTROLLED_OUTPUT 的 `scaffold.template` 取自 `patterns`，`slotTruth` 取场景真值；FREE_OUTPUT 的 `acceptedResponses` 取自 `followUps`。**所以语言资源必须先于题目重出实施**（即第七章第 1 步先于第 4 步），否则出题的答案是猜的。

### 6.2 示范对话（派生）

把 scene 下所有 qa_pair 按 `(sub_scene.order, qa.order)` 串联，每条取 `followUps[0]` 作为学习者台词：

```
[确认预订] 前台：Do you have a reservation with us today?
            学习者：Yes, I booked a standard room for tonight under Lee.
[出示证件] 前台：May I see your passport, please?
            学习者：Sure, here it is.
…
```

不存储的理由见 4.4。

### 6.3 大纲（派生）

大纲就是 `sub_scenes` 按 `order` 排列的 `name` + `description`。展示时把第三人称旁白（"旅客向前台确认预订信息"）转成学习者视角（"向酒店前台确认你的预订"）——`dialogue.ts:28-58` 的 `toLearnerGoal` 已有这套规则，直接复用。

示范对话不再作为独立区块：它按环节内嵌进对应的路线卡片（"看这段示范对话（6 句）"），避免同一份内容在页面上出现两次，也避免"大纲"与"路线"两个标题表达同一件事。

### 6.4 目标判定

**现状**：scene 级 AI 练习（`/scene/[sceneId]/practice/chat`）只按 `maxRounds` 结束，没有任何目标判定，且与 `sub_scenes` 完全脱钩。

**改造**：`dialogue.ts` 的 `buildRubric` 已是成熟的目标驱动引擎（`acceptCoverage` / `nextUncovered` / `isGoalAchieved` / `DEFAULT_MAX_TURNS = 12`）。scene 级只换输入维度：

```typescript
buildRubric(qaPairs)        // 现状：一个 qa_pair = 一个覆盖目标（sub_scene 级）
buildSceneRubric(subScenes) // 新增：一个 sub_scene = 一个覆盖目标（scene 级）
```

**目标粒度必须是"环节覆盖"而非"句子覆盖"**：scene 级对话自由展开，不能要求学习者逐句命中 15 个 qa_pair，但要求覆盖 5 个环节是合理的。

**判定不阻断**：覆盖情况进复盘（"你完成了 3/5 个环节：确认预订 ✓、出示证件 ✓、支付押金 ✓、询问设施 ✗、领取房卡 ✗"），不中断对话。

**任务级完成判定**：`completedSubSceneIds ⊇ 该 scene 全部 sub_scene id`。`user_scene_progress` 已有这个字段，不需要新增。

### 6.5 复盘改造

**现状**：`ReviewStage` 每次挂载都 `POST /api/sub-scenes/[id]/review` 实时调 LLM。同一份 `outcome` 两次复盘会得到不同建议，断网就没了。

**改造**：`outcome.ts` 的 `buildReviewPlan` 已能确定性派生 `focusQaIds` / `polishQaIds` / `needsRetry`。**结构化建议由它派生，LLM 只负责"这条建议怎么说"的文案润色**，并缓存到 `outcome` 上。判定归程序，措辞归 LLM——与 4.10 同一原则。

### 6.6 scene 级判定的真正价值

单个子场景学会 ≠ 整个任务能办成。真实交际中"确认预订 → 出示证件 → 支付押金 → 询问设施 → 领取房卡"是连续流程，学习者在**环节切换**时会卡住（不知道下一步该说什么）。

**scene 级练习的核心价值在这个切换能力**，而不是把 5 个环节各练一遍。目标判定应特别关注环节间过渡是否顺畅——这是 sub_scene 级练不到的能力。

---

## 七、前端改动

数据模型变了，前端有 8 处必须跟着改。下面每一处都标了现状取证（文件:行号），改法按"删什么 / 换什么 / 加什么"写。

### 7.1 影响面总览

| # | 文件 | 现状 | 改动性质 |
|---|---|---|---|
| F1 | `learn/[subSceneId]/components/PracticeStage.tsx`（977 行） | 三题型渲染 + 字符串判题 | **重写** |
| F2 | `learn/[subSceneId]/components/LearningStage.tsx`（650 行） | 依赖 `learnRequirement` 出标签与分支 | **改判定来源 + 加语言资源区** |
| F3 | `learn/[subSceneId]/page.tsx` | PracticeStage 只传 `subSceneId` | **补传数据** |
| F4 | `overview/SceneOverviewClient.tsx` | 子场景卡片只有名称 + 时长 | **加进度与资源摘要** |
| F5 | `practice/chat/page.tsx` | 读 `practice-content`，无目标判定 | **改数据源 + 接覆盖账本** |
| F6 | `practice/role-selection/page.tsx` | 读 `practice-content` | **改数据源** |
| F7 | `src/types.ts` | `PracticeQuestion` 三旧题型联合 | **重写类型** |
| F8 | `api/sub-scenes/[subSceneId]/route.ts` | 返回 `subScene` 整对象 | **无需改**（见 7.8） |

### 7.2 F1 PracticeStage：三题型重写

**现状**：三个渲染器按 `question.type` 分派（`PracticeStage.tsx:949 / 957 / 965`），标题映射写死在 L878：

```typescript
{currentQuestion.type === 'choice' ? '选择题' : currentQuestion.type === 'fill_blank' ? '填空题' : '问答题'}
```

**要删的两个函数**：

| 位置 | 函数 | 为什么删 |
|---|---|---|
| `PracticeStage.tsx:34` | `validateFillBlankAnswer` | 字符串校验填空答案 |
| `PracticeStage.tsx:41` | `compareAnswer` | 字符串比对正确答案 |

这两个函数是"程序做语义判定"的残留。按 4.10，答案对错只能由 LLM judge 判，程序只判选项索引与计数。留着它们，新的 CONTROLLED_OUTPUT 就会退化成"和 acceptedResponses 做字符串匹配"——而 `acceptedResponses` 是正例 few-shot，不是穷举。

**新的三个渲染器**：

```
ListeningQuestion
  ├─ AudioButton（必须播；有 audioUrl 只播录音，缺失才合成文本；失败显示 error 可重试）
  ├─ speakerText / speakerTextCn（默认隐藏：首次作答之后才显示；只有录音 error 才允许提前看）
  ├─ 4 个 intentOptions（单选；反馈前可点，反馈后禁用并标 ✓/✗）
  ├─ 反馈：role=status + aria-live，标题「✓ 听对了 / ✗ 答错了」并明写「正确答案：intentCn」
  └─ 答错可「再听一遍，再选一次」（重置选择、attemptNo+1），提交即硬判，不调 API

ControlledOutputQuestion / FreeOutputQuestion
  ├─ 角色卡：situation + intent（对方想确认什么）+ roleFacts(requiredSlots, slotTruth)
  │   —— 给的是「我有什么信息」，不是必答清单，否则自由表达退化成清单填空
  ├─ speakerText + AudioButton（partner 台词直接显示，产出题不需要先听后看）
  ├─ scaffold.template 渲染成带空槽的句子；slots[].candidates 用 legalCandidates 过滤
  ├─ hint（0→1→2 级，点"提示"递增；显示「已用提示 n/2」）
  ├─ 麦克风输入（复用 useSpeechRecognition）/ 打字（Ctrl-⌘+Enter 提交）
  └─ 提交 → POST judge；反馈显示中文槽位标签 + 参考说法 + 「改一句再提交」
```

**反馈与操作栏的两条硬约束**：

1. **反馈后不锁死输入**：失败时保留学习者原话，主按钮变「提交修改」（attemptNo+1），「进入下一题」降为文字链接。答错后把原话清空，等于惩罚愿意再改一次的人。
2. **操作栏 sticky 在滚动容器底部**：练习阶段只有一层滚动（`page.tsx` 给容器 `min-h-0`），提交/下一题不得随内容滚出视口；出反馈与切题时把滚动容器复位并滚到反馈卡（用容器 `scrollTo`，页面不得直接 `scrollIntoView`）。

### 7.2.1 结果页（完成态）：一屏给出结论，再给出下一步

结果页不是「把题目再列一遍」，它要在一屏内回答两个问题：**过没过**、**下一步点什么**。五处设计决定：

| 决定 | 为什么 | 反例（本轮改掉） |
|---|---|---|
| 分数占最大字号，70% 刻度直接画在进度条上，且**画在填充条之上**（`z-10`；已过线时刻度线改白 `bg-white/75`） | 门槛是个位置，不是一个数字：把它画在量表上，「过没过、差多少」不用读第二遍文字。刻度若在填充条下层，答对率过线后整根线被盖住，只剩一个悬空的「70% 可进对话」 | 64px 圆圈里的 ✓ ＋ 一行「答对 3 / 4 题（75%）」，两处信息各说一半；刻度线被填充条吃掉 |
| 未通过的题在前、通过的在后的两组 | 注意力应该全部给没通过的那几题 | 一个琥珀色大方块，通过的题完全不出现，学习者不知道哪些已经稳了 |
| 未通过那组每题展开三段：对方说 / 你的回答 / 可以这样说 | 「我当时说了什么、差在哪里、可以怎么说」缺一段都只是把题干再列一遍 | 只有题型名和对方台词，学习者认不出是哪道题 |
| 两个出口**横向并排**：左「补练这 N 题」（次要、约 40% 宽）、右「开始 AI 对话」（主要、撑满剩余） | 一行表达「退一步修 / 进一步走」的取舍 | 上下两个满宽按钮，次要动作和主要动作看起来同样重要 |
| 未达门槛时主按钮**置灰但不隐藏** | 藏起来学习者就不知道进度条的意义；置灰且原位，读到的是「这里本来有个门，还没开」 | 按钮直接消失，页面只剩一个孤零零的补练 |

另外三条：

- **完成态不画页头**：外层 `HeaderBar` 已写着「场景 1 / 5 · 入座问候」，结果页再叠一行同样的字只是重复；题号、进度条、「跳过练习」都是答题过程的控件，此时一并收起。
- **题目标题 = 题型 · 必答槽位中文名**（如「句型练习 · 座位偏好」）。四道题里三道都叫「句型练习」时，只标题型等于没标。
- **通过的题只留「我当时说了什么」**：听力题显示「听出「询问是否有预订」」，产出题显示原话；不再重复「参考说法」，那是给没通过的题用的。

### 7.2.2 题库侧的通病防线（`validate-practice-questions.js`）

课堂上重复出现的不是某一题的错，而是**同一类**出题失误。这些规则与具体场景无关，逐条对应一个已经发生过的学习者困惑：

| 规则 | 级别 | 防的是什么 |
|---|---|---|
| `scaffold.slots[].candidates` 必须包含该槽位 `slotTruth` | error | 候选词里没有正确答案，学习者只能猜 |
| 候选词与真值冲突（如真值 two、候选含 four） | warn | 学习者选了 App 自己给的词、造出语法正确的句子却被判错。界面按 `legalCandidates` 过滤，只展示与真值一致的候选 |
| `acceptedResponses` 必须覆盖每个槽位真值 | warn | 反馈里的「参考说法」反而没说到必答信息 |
| `FREE_OUTPUT.requiredSlots` ≥ 2 | warn | 只考一个槽位的「自由表达」起不到综合作用 |
| `FREE_OUTPUT` 不得复用同子场景 `LISTENING` 的 `qaId` | warn | 时间线倒退（刚点完菜又问「有预订吗」） |

校验发生在导入前：这里能查出来的，就不必等学习者答错才发现。

**必须新增的两个 UI 元素**（现在完全没有）：

1. **提示级别指示**：显示"已用提示 1/2"。V4 `maxHintLevels=2`，`practice_attempts.hint_level` 要存这个值，UI 不显示就没法让学习者知道自己在依赖支架。
2. **重试计数**：显示"第 2 次尝试"。`attempt_no` 要存，且 `consecutiveFailuresForRepair=2`（连续 2 次失败进补练）这个规则依赖它。

**提交后必须落库**：每次作答写一条 `practice_attempts`（`questionId` / `rawAnswer` / `verdict` / `hintLevel` / `attemptNo` / `reasoning`）。现在练习阶段一条记录都不落，所以 `ReviewStage` 只能看到 AI 对话的数据。

> 边界：`PracticeStage` 是页面级组件，按 `05-components` 的硬规则不得直接 `new Audio`。现在页面只传 `audio.stateOf(...)` / `audio.onToggle(...)`，播放实现与阶段都在 L1 `useAudioPlayback`，按钮是 L2 `AudioButton`（四态）。

### 7.3 F2 LearningStage：标签改判定来源 + 加语言资源区

**现状一：标签依赖 `learnRequirement`。**

```typescript
// LearningStage.tsx:21-52  QATypeTag
if (learnRequirement === 'speak_trigger')  → "需要会问"（紫）
if (learnRequirement === 'speak_followup') → "需要会说"（蓝）
else                                        → "听懂就好"（灰）
```

**现状二：练习入口依赖 `learnRequirement`。**

```typescript
// LearningStage.tsx:207-208
const needSpeakTrigger = learnRequirement === 'speak_trigger'
const needSpeakFollowup = learnRequirement === 'speak_followup'
```

**改法**：字段删除后（4.5），两处都改用 `dialogueMode`：

```typescript
// QATypeTag 改为接收 dialogueMode
user_asks      → "需要会问"
user_responds  → "需要会说"
```

灰档"听懂就好"**直接去掉**——实测 `listen_only` 在 750 条数据中 **0 命中**，这个分支从来没有真实数据进入过，是个死分支。

`needSpeakTrigger` 直接等于 `dialogueMode === 'user_asks'`，与 `dialogue.ts` 已确立的口径一致。

**现状三：语言资源无处展示。**

`sub_scenes` 新增 `vocabulary` / `patterns` 后，前端**没有任何消费路径**——`LearningStage` 只渲染 qa_pair 的 `triggerText` / `followUps`，没有词汇区、没有句型区。

**改法（V5.7 起）**：核心表达不再是列表页顶部的折叠区块，而是与逐句跟读平级的两屏：

- 第 1 屏「先学词汇和句型」：本环节目标（学习者视角）+ 词汇卡（发音按钮 + 档位 + 释义）+ 三档句型（占位符直接替换为候选值，配语用说明），底部主按钮进入跟读。
- 第 2 屏「逐句跟读」：一次只显示一组问答（顶部 `第 x / n 组` 与分段进度），卡片常展开，可直接看回应/提问并做开口练习；底部「上一组 / 下一组」，最后一组是「跟读完成，去练习」。
- 两屏共用同一份 `practiceStates`，来回切换不丢开口练习进度。

原设计（折叠区块）保留为历史记录：

```
核心表达 · 确认预订
├─ 词汇   reservation / under the name / check-out        [🔊] [＋复习]
└─ 句型   basic      The reservation is under Chen.
          natural    I have a reservation under Chen.
          polite     Could I possibly confirm the reservation under Chen?
          [🔊] [跟读]
```

三档并排展示，而不是让用户切换——切换会把"我只会基础版"这件事藏起来，并排才能看到差距。

「＋复习」接现有 `user_vocab`（单词功能已有 SRS 字段），不新建收藏机制。当前只保留「点单词查用法」。单词/词卡/复习册发音于 2026-12-14 改走有道词典 CDN 现成音频（`lib/vocab/speech.ts` → `lib/audioUrl.ts` 的 `buildYoudaoAudioUrl` 拼 URL → 直接 `playAudioUrl` 播放，无 TTS 兜底；英式 type=1、美式 type=2），不再走服务器 TTS 合成，也不需要给 `vocabulary` 加 `audioUrl` 列。学习页「本环节会用到的词」的喇叭按钮也改用同一 `buildYoudaoAudioUrl` 直连有道（经 `getAudioUrl` 分流：外部完整 URL 直连，自有 COS 路径才走代理），与词卡/复习册读音一致。例句与句型模板仍走服务器 TTS（有道不接受带标点的整句，实测返回 500）。`vocabulary` 无音频列：实测 ECDICT 源数据的 audio 列 770,611 行全为空（官方标注「待添加」）。

### 7.4 F3 学习页：补传数据

```typescript
// page.tsx:144 现状
<PracticeStage subSceneId={subSceneId} onProceed={handleNextStage}
               sceneName={data.subScene.name} sceneId={data.subScene.sceneId} />
```

PracticeStage 只拿到 id 和名字，拿不到 `level`，也拿不到 sub_scene 的语言资源。需要补：

- `PracticeStage`：无需补（题目自带 `level`，从 API 拿）
- `LearningStage`：补 `vocabulary` / `patterns`（来自 `data.subScene`）

`page.tsx:133-141` 的 `LearningStage` 调用同样要补这两个 prop；V5.7 起再加 `goal={toSubSceneGoal(data.subScene.description)}`，把编者视角的环节描述转成学习者目标。

**输入必须先于输出**：核心表达在视觉上是「第 1 步」，默认展开（收起会让页面权重只剩问答卡与练习按钮，学习者 0 成本跳过输入）；问答卡列表标为「第 2 步 · 逐句跟读」。词汇带档位与中文释义，句型里的 `{slot}` 直接用候选值渲染（`under {name}` → `under Smith`，虚线标注可替换），三档各配一句语用说明。

### 7.5 F4 场景大纲页：加进度与资源摘要

**现状（V5.5 已落地）**：大纲页按「学习路线」重排，所有状态均为派生：

- 顶部状态卡：`已完成 x/n` + 分段进度 + 「继续上次 / 开始第 x 节」；由 `practice_attempts` 的 `total/attempted/passed` 与 `lastAttemptAt` 派生（`src/lib/scene-learning/scene-progress.ts`）。
- 卡片状态 chip：`未开始` / `进行中 x/y` / `已完成`；当前目标额外标「下一节」，不锁顺序。
- 卡片用 `qa_pair` 派生的「你会说」代表台词替代旁白式目标；meta 合并题量、词汇、句型、时长。
- 示范对话内嵌进每张环节卡片：默认收起，点开看该节 6 句（学习者台词加粗）；不再单列「大纲 / 示范对话」区块。

**为什么不用 `completedSubSceneIds`**：该字段目前在 `src` 内只有 `schema.ts` 定义、没有读写路径；练习完成度由 `practice_attempts` 唯一决定，再存一份会在重做后失真。

### 7.6 F5 scene 级 AI 练习：改数据源 + 接覆盖账本

**现状一：数据源是 `practice-content`。**

`practice/chat/page.tsx` 通过 `/api/scenes/[id]/practice-content` 拿 `testContent`（`roles/topic/analysis/scenario_context/suggested_opening`）。这个接口按 4.6 要删。

**现状二：没有目标判定。**

对话只按 `DEFAULT_MAX_ROUNDS`（`conversation-store.ts:77`，值 `7`）结束。

**改法一**：配置改为运行时派生（按 4.6 的映射表），接口改为读 `scenes` + `sub_scenes` + `qa_pairs` 组装，不再 LLM 生成、不再写缓存。

**改法二**：覆盖度直接复用 sub_scene 级已有的账本——**这套 UI 和状态机已经建好了，不需要重写**：

```
src/lib/chat/useCoverageLedger.ts     ← 覆盖账本（唯一真源，重放派生）
src/lib/chat/coverage-ledger.ts       ← CoverageMark 类型
learn/[subSceneId]/components/CoverageMenu.tsx   ← 覆盖度菜单 UI
```

`AIDialogueStage.tsx:142-153` 已经这样用：

```typescript
const ledger = useCoverageLedger()
const coverageDerived = ledger.derived
const isComplete = coverageDerived.isComplete
const turnCount = coverageDerived.turnCount
```

scene 级只需把 rubric 的来源从 `buildRubric(qaPairs)` 换成 `buildSceneRubric(subScenes)`（6.4），账本、菜单、完成判定全部不动。

### 7.7 F6 role-selection：改数据源

`practice/role-selection/page.tsx` 同样读 `/api/scenes/[id]/practice-content` 拿 `roles`。按 4.6 改为派生：`roles` 来自 `scenes.name` + 该场景 `triggerSpeakerRole` 分布。

### 7.8 F7 类型重写

`src/types.ts` 三处：

| 位置 | 现状 | 改法 |
|---|---|---|
| L260-263 | `PracticeQuestion` = choice \| fill_blank \| speaking | 重写为三种新题型，见 3.3 |
| L225 | `SubSceneDetailResponse` 含 `subScene` | `subScene` 类型自动带上 `vocabulary/patterns`（`SubScene` 类型来自 schema） |
| `QAPair` 类型 | 含 `learnRequirement` | 随 schema 删除自动消失 |

**F8 不需要改**：`api/sub-scenes/[subSceneId]/route.ts:37-42` 返回的是 `subScene` 整对象，新增字段自动流到前端，无需改路由。

### 7.9 前端改动顺序

前端不能先动，否则会对着一批不存在的字段写 UI。

```
后端第 3 步（建表）完成
   ↓
F7 类型重写              ← 先让 tsc 报出所有受影响位置
   ↓
F1 PracticeStage 重写    ← 依赖新表 + 新题型
   ↓
F2/F3 语言资源区         ← 依赖 sub_scenes.vocabulary/patterns 有数据
   ↓
F4 大纲页进度            ← 依赖 practice_attempts 有数据
   ↓
F5/F6 scene 级改数据源    ← 依赖派生接口
```

---

## 八、实施步骤

```
第 0 步  清空
        DROP practice_questions / practice_attempts / sub_scene_practice_questions
        删 636 个旧题目文件、删 practice.ts、删 API 改名垫片（判定改走 practice-judge.ts）、
        删 learn_requirement、删 practice_content_cache
   ↓
第 1 步  sub_scenes 补 vocabulary / patterns（含 level 三档）   ← 出题的原料
   ↓
第 2 步  核对 qa_pairs.audioUrl 覆盖，缺的补生成              ← LISTENING 前置
   ↓
第 3 步  建表 practice_questions + practice_attempts           ← 判定的落点
   ↓
第 4 步  出题管线：生成 → 9 条校验 → 10% 抽检 → 导入          ← 依赖 1、2、3
   ↓
第 5 步  scene 示范对话 + 大纲（纯派生）                        ← 可随时做
   ↓
第 6 步  buildSceneRubric + scene 级目标判定                   ← 依赖 4
   ↓
第 7 步  前端改造（F7 类型 → F1 练习页 → F2/F3 资源区
        → F4 大纲进度 → F5/F6 scene 级数据源）                  ← 依赖 3、4
   ↓
第 8 步  复盘改造（outcome 驱动 + 缓存）                        ← 收口
```

**第 0 步不可省**：不先删，新出题脚本会与旧数据混在一起，"哪些是新的"说不清，旧表的 `order` 冲突与 `type` 旧值也会污染校验结果。

**第 5 步零风险、纯派生**，任何时候做都行，做完 scene 页立刻有内容可看。

---

## 九、验收标准

| 项 | 通过线 |
|---|---|
| 层级 | 250 个子场景全部可追溯到 scene，无孤儿 |
| 出题覆盖 | 250/250 子场景各 ≥ 1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT |
| 题目自洽 | 100% 的 `qa_id` 外键有效；`speakerText` 与 `triggerText` 逐字一致 |
| 结构约束 | `type` 仅三值；`level` 无空值；`(sub_scene_id, order)` 无冲突 |
| LISTENING 音频 | 100% 带 `audioUrl` 且对象可访问 |
| 三档表达 | 每子场景 `patterns` 覆盖 basic / natural / polite 至少各 1 条 |
| 作答记录 | 每次作答落 `practice_attempts`，含 `hint_level` / `attempt_no` |
| scene 判定 | 复盘显示"完成 N/M 个环节"，与实际覆盖一致 |
| 示范对话 | 与 qa_pair 数据 100% 一致（派生校验） |
| 旧内容清零 | 636 旧文件已删；`practice.ts`、改名垫片、两个废弃字段均已移除；现行判定 / 进度 / 示范对话 / 题目回链分别在 `practice-judge.ts` / `scene-progress.ts` / `demo-dialogue.ts` / `word-hint.ts` |

---

## 十、明确不做的事

| 不做 | 理由 |
|---|---|
| 引入 `communicationMoves` 层或动作枚举 | V4.5 已删；职责由 `qa_pairs` 承担（2.2） |
| 新增 `scenarioType` 字段 | 可由 `dialogueMode` 派生（2.2） |
| 新增 `demoDialogue` / `successCriteria` 存储 | 派生视图，存了必然漂移（4.4） |
| 旧练习题与旧表的字段兼容 | 数据全部清空重建（4.1） |
| 保留 `learnRequirement` / `practice_content_cache` | 同一事实的第二处真源（4.5 / 4.6） |
| 把 `fill_blank` 当独立第四类 | 它是支架强度，不是答案空间差异（4.7） |
| 改动 sub_scene 级 AI 对话 | 它是目前唯一有完整判定闭环的实现（`buildRubric` + `coverage` + `isGoalAchieved`），动它会打散整条链路 |
| 用 `vocabulary` 表存场景词汇 | 那是 8201 条 ECDICT 词库，与教学内容是两件事（3.2） |

---

## 变更日志

| 版本 | 日期 | 变更 |
|---|---|---|
| V5.16 | 2026-12-14 | 音频来源分流：`getAudioUrl` 对外部完整 URL（有道 CDN）浏览器直连、自有 COS 相对路径走 `/api/audio/proxy`，学习页词汇发音统一直连有道 | AI |
| V5.15 | 2026-12-14 | 7.3 发音链路更新：单词/词卡/复习册发音改走有道词典 CDN 现成音频（拼 URL 收口 `lib/audioUrl.ts`、`playWord` 直连无兜底、英式 type=1 / 美式 type=2），例句仍走服务器 TTS | AI |
| V5.14 | 2026-12-14 | 结果页 70% 刻度改为画在填充条之上（`z-10`，过线时改白），修复答对率过 70% 后刻度线被填充条盖住、只剩悬空标签的问题；答题三视图视觉规格记入 `05-components` §20.6 | AI |
| V5.13 | 2026-12-14 | 结果页（练习完成态）重新设计：分数占最大字号 + 70% 刻度画在进度条上；未通过题在前、通过题在后两组，未通过每题展开「你的回答 / 可以这样说」；两个出口**横向并排**（补练约 40% 宽、开始对话撑满剩余），未达门槛时主按钮置灰不隐藏；完成态收起页头与题号进度、「跳过练习」；题目标题改为「题型 · 必答槽位中文名」，通过的题只留「我当时说了什么」。新增 7.2.1 记录这五条决定与各自的反例 | AI |
| V5.12 | 2026-12-14 | 练习页按两份评审（通用 UI + 英语讲师）整改，仅前端：① 角色卡前置 situation/intent/roleFacts，候选词按 `legalCandidates` 过滤冲突项（新增 L0 `src/lib/scene-learning/practice-guidance.ts`：`SLOT_LABEL`/`slotLabel`/`legalCandidates`/`roleFacts`/`humanizeJudgeText`）；② 反馈保留原话，「提交修改」重交、失败给中文槽位 + 参考说法；③ 听力改为首次作答后才显原文（仅录音 error 可提前看）、答错可重听重选、反馈标题「✓ 听对了 / ✗ 答错了」并明写正确答案；④ 操作栏 sticky 吸底、切题回顶、反馈滚入（容器 `scrollTo`）、`page.tsx` 练习容器补 `min-h-0`；⑤ 完成页可行动反馈（未达门槛不用绿勾、显示「再答对 N 题」、错题列「你的回答 → 参考说法」），「跳过练习」按用户要求保留但加确认说明；⑥ 无障碍（麦克风 aria-label、反馈 role=status aria-live、正误 ✓/✗）；⑦ 新增 7.2.2 题库通病防线，`validate-practice-questions.js` 增 5 条规则，生成提示词同步约束 |
| V5.11 | 2026-12-14 | 音频口径改为「有录音只播录音」：录音 404 不再自动换 TTS（失败显示 error 可重试），只有无 `audio_url` 才合成；播放层统一为 L1 `useAudioPlayback` + L2 `AudioButton`，页面不再持 `playingUrl`/`audioRef`。同步 7.2 渲染器与边界说明、7.3 发音链路 | AI |
| V5.10 | 2026-12-14 | 文档同步到代码真实状态（评审 B-4）：① 清掉对已删除文件 `src/lib/scene-learning/practice.ts` 的引用（2.3 / 4.9 / 5.1 / 第八步 / 验收标准），改为指向现有实现——判定在 `practice-judge.ts`、进度派生在 `scene-progress.ts`、示范对话在 `demo-dialogue.ts`、练习题回链在 `word-hint.ts`；② 学习页发音由 `useSpeechSynthesis` 更正为 `useVocabSpeech`，并说明它走服务器 TTS（Azure `en-US-AriaNeural`），不是浏览器 `speechSynthesis` | AI |
| V5.9 | 2026-12-14 | 头部元信息改为规范的 `> 版本: vX.Y` 四行格式（原为全角冒号且缺优先级/阅读时间，导致结构测试缺元信息），补「文档简介」与「目录」两章 | AI |
| V5.8 | 2026-12-14 | 词表发音改走服务器 TTS（`useVocabSpeech`，与词卡同一条 Azure 链路）。核对 ECDICT 源数据：`ecdict.csv` 770,611 行 `audio` 列全空（官方 README 标注「待添加」），`vocabulary` 表也无 `audioUrl` 列——音频从未进过词表，不是导入遗漏 |
| V5.7 | 2026-12-14 | 学习页拆屏：核心词汇/句型成为独立一屏（默认完整展示、词与句型可朗读），逐句跟读独立一屏且一次只显示一组问答；练习页按本节词表在题面标注「本题会用到」，补 `useVocabSpeech` 与 `word-hint` 两个 lib/hook（当时写作 `useSpeechSynthesis`，V5.8 起统一改走服务器 TTS，见该行） |
| V5.6 | 2026-12-14 | 交互收敛：①大纲页把示范对话内嵌进环节卡片，去掉与「学习路线」语义重复的独立「示范对话」区块与「场景大纲」眉标；②学习页核心表达改为默认展开的「第 1 步」，问答列表标「第 2 步 · 逐句跟读」，句型占位符直接用候选值呈现并解释三档语用差异 |
| V5.5 | 2026-12-13 | 大纲页按「学习路线」重排信息架构（F4 落实）：顶部改为「已完成 x/n + 分段进度 + 继续上次」；卡片用状态 chip（未开始/进行中 x/y/已完成）、以 qa_pair 派生的「你会说」代表台词替代旁白式目标、合并题量/词汇/句型/时长为一行 meta；示范对话移到路线之后，收起态给 2 句预览，展开态按环节切换并支持「只看我的台词」「去练这一节」；补齐对比度与 aria。状态与「继续上次」抽为纯派生 src/lib/scene-learning/scene-progress.ts（不新增存储字段） |
| V5.4 | 2026-12-13 | 第 6 步（scene 级示范对话 / 大纲）已按 6.2 / 6.3 实现：新增 `src/lib/scene-learning/demo-dialogue.ts`（`buildSceneDemoDialogue` 按 `(sub_scene.order, qa.order)` 串联、无 `followUps` 不编造学习者台词；`toSubSceneGoal` 把第三人称旁白转为「你」视角），大纲页渲染「示范对话」折叠区与每环节目标文案；补单测 7 例 |
| V5.3 | 2026-12-13 | 新增第七章「前端改动」：列 F1–F8 八处影响面（PracticeStage 977 行重写、LearningStage 改判定来源并加语言资源区、学习页补传数据、大纲页加进度与资源摘要、scene 级练习改派生数据源并复用覆盖账本、role-selection 改数据源、types.ts 类型重写、sub-scenes 路由无需改），每处附文件行号取证与删除清单（`validateFillBlankAnswer` / `compareAnswer` / 只读 `learnRequirement` 的标签分支、`listen_only` 死分支）；实施步骤并入第 7 步前端改造，复盘改造顺延为第 8 步；章节重编号至十 |
| V5.2 | 2026-12-13 | 结构重写：合并原"现状取证/根因/补充改进项"三章为第二章「问题」；把散落各处的设计理由集中为第四章「关键决策」（10 条，每条问题→选择→理由）；删除与新章重复的段落，消除 12 处交叉引用；全文 590 行压缩至单一线性叙事 |
| V5.1 | 2026-12-13 | 按「数据全部清空重建、不做兼容」改写：练习题整表删除改建两表；三题型定契约；增出题管线与 9 条校验；删 `practice.ts` / 改名垫片 / `learnRequirement` / `practice_content_cache` / 636 个题目文件 |
| V5.0 | 2026-12-13 | 初版：修正 V4 与真实数据的层级错配，确立三层职责与「能派生不存储」原则 |
