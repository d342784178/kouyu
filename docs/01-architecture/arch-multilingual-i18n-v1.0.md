# 语习集 · 多语言架构（V4）

> 版本: v1.14
> 最后更新: 2026-12-29
> 优先级: P0
> 阅读时间: 8分钟

---

## 文档简介

本文说明 V4 如何支持「不同国家的学习者练英语口语」：**目标语固定英语，界面、教学解释和反馈随学习者的支持语言变化**。本文记录当前架构与已落地边界；表结构、DDL 和字段级契约以[数据库设计](./arch-database-schema-v1.0.md)为准。

### 一分钟看懂

| 问题 | 结论 |
|---|---|
| 学什么？ | 永远学英语。目标句、发音评估、ASR、TTS 不随界面语言变化。 |
| 界面和反馈用什么语言？ | 用支持语言 `supportLocale`。首批 `zh`（中文）、`en`（英文），默认 `en`。 |
| 多语言内容怎么存？ | 每实体一份英文 canonical，每个语种一份 `content_localizations` overlay；新增语种只加行，不改表。 |
| 加一种新语言做什么？ | 注册 locale → 补消息目录 → 从英文 canonical 生成并发布该语种 overlay → 真实模型抽检与界面验收。 |
| 什么绝不能翻译？ | 目标英文、标准答案、选项 ID、`isCorrect`、槽位真值、分数和语音配置。 |

### 当前状态（2026-12-29）

| 范围 | 状态 | 说明 |
|---|---|---|
| 界面壳与路由 | 已落地 | `zh` / `en` 路由、消息目录、切换器已接入；业务层无按语言复制的页面。 |
| 数据模型 | 已落地（仅本地 v4） | 迁移 0009 / 0010 已在本地应用；8,702 条 `zh` overlay 已发布，英文为 canonical。**生产库未执行。** |
| 判定与反馈 | 已落地（有边界） | 判定只读 canonical；核心反馈类 AI 端点按注入 locale 输出；英文界面不产英文译文。 |
| 语音 | 已落地 | 目标固定 `en-US`；切换界面不改 ASR、评估或 TTS。 |
| 第三种语言 | 未上线、未验收 | 只做过伪 locale 回归测试；RTL、真实模型输出质量、外部观测和生产迁移仍需专项验证。 |

### 怎么读

| 你关心什么 | 读哪里 |
|---|---|
| 5 分钟理解设计 | 一、三条轴 → 二、系统总览 |
| 改页面或接口 | 三、页面与路由 → 五、API、AI 与语音 |
| 改数据或生成内容 | 四、内容模型 → 六、本地数据 → 八、生成约束 |
| 评估新增语种、上线 | 当前状态 → 七、新增语种 → 九、验证与边界 |

---

## 目录

- [一、三条轴与不可变边界](#一三条轴与不可变边界)
- [二、系统总览](#二系统总览)
- [三、页面与路由](#三页面与路由)
- [四、内容数据模型](#四内容数据模型)
- [五、API、AI 与语音](#五apiai-与语音)
- [六、本地 v4 数据现状](#六本地-v4-数据现状)
- [七、新增第三种语言怎么做](#七新增第三种语言怎么做)
- [八、内容生成约束](#八内容生成约束)
- [九、验证与已知边界](#九验证与已知边界)
- [变更日志](#变更日志)

---

## 一、三条轴与不可变边界

多语言不是把中文页面翻译成英文，而是拆开三件独立的事：

| 轴 | 作用 | 谁决定 |
|---|---|---|
| 目标语 `targetLanguage` | 练什么语言、识别与评估什么语言 | 产品定位：固定英语 |
| 支持语言 `supportLocale` | 界面、解释、提示、反馈、译文用什么语言 | 用户选择；当前存 cookie，未来可接账号 |
| 内容语言 | 每个字段以什么语言存储 | 英语 canonical + 离线生成并经校验的 overlay |

由此形成五条硬规则：

1. **英语是唯一 canonical。** 可展示的英文教学辅助字段存在 canonical；中文等内容只是 overlay。
2. **目标英文和判定不可翻译。** `trigger_text`、`follow_ups[].text`、`alternatives[].text`、`acceptedResponses`、`scaffold`、`slotTruth`、词条 `word`、英文短语/例句和音频 URL 不进 overlay。
3. **界面语言不改变对错。** 分数、`isCorrect`、`level`、`requiredSlots`、选项 ID 和顺序由 canonical 决定；overlay 只替换人读文本。
4. **缺失或不匹配时回退英语 canonical，绝不回退中文。** 回退要记指标，不能把英文当已翻译。
5. **语音永远练英语。** `supportLocale` 不进入识别语言或评估语言参数。

---

## 二、系统总览

```mermaid
flowchart TB
  subgraph Client["浏览器 / 移动端 WebView"]
    U["用户"]
    R["/[locale]/...<br/>next-intl 消息目录"]
    L["LocaleSwitcher<br/>cookie NEXT_LOCALE"]
  end
  subgraph App["Next.js App Router"]
    MW["middleware<br/>locale 检测 / 重定向 / cookie"]
    LAYOUT["[locale]/layout.tsx<br/>html lang/dir + Provider"]
    PAGES["页面与共享组件<br/>useTranslations / getTranslations"]
    API["/api/*（无 locale 前缀）<br/>显式 locale 或请求头/cookie"]
  end
  subgraph Core["内容与能力层"]
    CORE_I18N["locale 注册表 / 消息目录"]
    DBQ["DB 查询层<br/>canonical + overlay 合并"]
    AI["AI 提示词语言适配<br/>确定性反馈模板"]
    SPEECH["TARGET_SPEECH<br/>英语 ASR / TTS / 评估"]
  end
  subgraph Data["PostgreSQL"]
    CANON[("英语 canonical")]
    LOC[("content_localizations")]
  end
  U --> R
  L --> R
  R --> MW --> LAYOUT --> PAGES
  PAGES --> DBQ
  PAGES --> API
  API --> AI
  API --> DBQ
  API --> SPEECH
  CORE_I18N --> PAGES
  CORE_I18N --> API
  DBQ --> CANON
  DBQ --> LOC
```

| 请求 | 语言从哪里来 | 结果 |
|---|---|---|
| 页面文案 | URL 的 `[locale]` 路由段 | 消息目录中的界面字符串 |
| 页面内容 | 页面从路由取 locale，**显式**传给查询/fetcher | canonical 与有效 overlay 合并为本地化视图 |
| AI 反馈 | API 解析 locale，传给提示词或模板 | 英文目标不变，解释/反馈用支持语言 |
| 英语语音 | `TARGET_SPEECH` 单一真源 | 始终英语识别、评估、合成 |

**分层职责：** L0 放纯规则（locale 注册表、overlay 合并、哈希、提示词语言指令、`TARGET_SPEECH`）；数据层把 locale 当显式实参并纳入缓存 key；UI 层只消费消息目录和本地化视图，不自己判断语言。

---

## 三、页面与路由

### 3.1 locale 注册表与 URL

- 技术：Next `14.2.15` + `next-intl` 4.x + App Router `src/app/[locale]/...`；API 不移动、不加 locale 前缀。
- URL 始终带前缀：`/zh/...`、`/en/...`。访问 `/` 时按 `NEXT_LOCALE` cookie → `Accept-Language` → 默认 `en` 重定向。
- `<html lang>`、`dir`、元信息、导航都从当前 locale 派生；旧无前缀链接由 middleware / `next.config.js` 307 补全并保留 query。
- `src/i18n/locales.ts` 是唯一语言注册表：`code`、`bcp47`、`label`、`dir`、`promptName`、`translatesTarget`。路由、回退、AI 语言名都从它派生，业务模块不新增 `zh`/`en` 分支。

**切换器**在「我的」设置列表首行。切换时调用 next-intl 带 locale 的 `router.replace`，保留 path、query、hash 并写 cookie；Provider 按 locale 重挂。不能只 `router.refresh()`，因为服务端刷新清不掉客户端缓存。

**客户端缓存也必须带上 locale：** 替代表达、翻译存储、查词都按 locale 分区；查词在途请求和结果属于对应代次，旧 locale 的晚到响应不能写进新语言状态。

### 3.2 消息目录与格式化

| 主题 | 约定 |
|---|---|
| 目录 | `messages/zh.json` / `messages/en.json` 是基础目录；`messages/<locale>/` 放独立功能组，如 `practice`、`reply-intent`、`runtime`、`auto`。 |
| 回退 | 英文逐叶回退；允许只翻译子集，但英文回退不算已翻译。独立功能组绑定自己的命名空间。 |
| 使用 | 页面和组件只用 `useTranslations` / `getTranslations`；服务端元信息和错误页同样走目录。纯函数与模板接收注入的 `TextTranslator`，不内置中文。 |
| 格式化 | 日期用 `Intl.DateTimeFormat` / `useFormatter`；复数与计数用 ICU。mock 进度数值集中在 `src/lib/demo-progress.ts`，只格式化，不按国家编造数据。 |
| 运行时错误 | 稳定语义映射到 `runtime` / `server` 消息 key；未知诊断原文透传，已知 `code` 不靠解析自然语言展示。 |

---

## 四、内容数据模型

```text
英语 canonical（每实体一份）
        +
content_localizations（每实体 × 每 locale 一行 overlay）
        ↓ 只接受 published 且重算哈希一致的行
本地化视图（API 与页面只消费它）
```

### 4.1 表与发布门槛

`content_localizations` 以 `(entity_type, entity_id, locale)` 为主键，存可本地化字段的 `payload`、`status`（`draft` / `published` / `stale`）、`source_hash` / `hash_version`、来源和审计列。完整 DDL、CHECK 与索引见[数据库设计 § content_localizations](./arch-database-schema-v1.0.md#content_localizations-表迁移-0009-新增)。

运行时一条 overlay 可用必须同时满足：

1. `status = 'published'`；
2. `hash_version = 'v1'`；
3. 用当前 canonical 重算的哈希等于 `source_hash`；
4. `payload` 通过该实体的可执行契约（`validateOverlayPayload(entityType, canonical, payload)`，默认 `render` 模式）。

任一不满足就忽略**整条** overlay、回退英语 canonical。哈希只覆盖会影响译文正确性的 canonical 语义字段（实体 ID、目标英文、支持字段、嵌套稳定 ID、选项 ID、`isCorrect`、槽位与约束；排除音频地址、展示排序、时间戳和统计），它不能证明译文 JSON 的结构正确。读取时由统一分类 `overlayRejectionReason()` 把拒绝原因拆为 `hash_mismatch`、`invalid_payload`（错类型、空白串、未知/受保护 key、畸形条目等）、`id_mismatch`（重复、未知或发布缺失的 canonical ID），与 `missing` 一起计入 `overlay.unusable`；`loadUsableOverlays()` 与字典直读路径使用同一分类和计数入口。只有低基数枚举和计数，不记录实体 ID 或载荷。canonical 更新后旧 overlay 必须失效或标 `stale`，不能继续冒充当前译文。

**规则只有一份，两种使用强度。** 纯规则与类型在 `src/lib/i18n/overlay-contracts.ts`，`validateOverlayPayload()` 返回 `{ok:true,value}` 或 `{ok:false,issues:[{path,code,message}]}`，信息只含路径、错误码和通用说明：

- `render`：兼容已经发布的合法部分译文，只校验**出现过**的字段及其类型、空白、未知 key 和已提供条目的 ID。真实存量中只有 `name` 的旧 topic、只带 `meaning` 的词表行因此仍可读取；合法缺失字段由合并层逐项回退英文。空对象、错误类型、畸形条目、错误 ID 不享受逐字段回退，整行不可用。`vocabulary.examples` 是明确的可选/部分集合，`[]` 或仅含已对齐例句都合法。
- `publish`：新增或更新为 `published` 的写入口必须先调用 `validateOverlayForPublish()`；除上述规则外，还要求必填字段齐全、非空 canonical 集合完整覆盖。不完整的草稿应留在 `draft`，不能以部分载荷冒充正式发布。运行时词表 `saveAiWord()` 已在 INSERT 前执行该门槛；后续离线生成器发布其他实体时也必须复用同一函数，不在脚本里另写字段判断。

### 4.2 各实体什么可以覆盖

| 实体 | `entity_id` | 当前语言的 overlay payload |
|---|---|---|
| `topic` | `topics.id` | `name`、`description` |
| `scene` | `scenes.id` | `name`、`description`、`tags` |
| `sub_scene` | `sub_scenes.id` | `name`、`description` |
| `qa_pair` | `qa_pairs.id` | `triggerTranslation`、`scenarioHint`、`usageNote`、可选 `learningGoal`、`followUps[].translation`、`alternatives[].translation`、`vocabulary[].meaning` |
| `practice_question` | `practice_questions.id` | 按题型白名单：`CONTROLLED_OUTPUT` 为必填 `situation` / `hint` / `intent`、可选 `explanation`；`FREE_OUTPUT` 为必填 `situation` / `intent`、可选 `hint` / `explanation`；`LISTENING` 为必填 `explanation` 与完整的 `intentOptions[].text`。未知题型拒绝 |
| `phrase` | `phrases.id` | `translation`、`pronunciationTips` |
| `phrase_example` | `phrase_examples.id` | `translation`、可选 `title`、`desc`、`usage` |
| `vocabulary` | `vocabulary.id` | `meaning`、可选 `examples[].translation` |
| `dictionary` | `"<type>:<key>"` | `label` |

补充边界：

- 嵌套数组按稳定 `id` 对齐，绝不按下标；overlay 不存 ID、布尔值、分数或音频。
- 机器契约与上表一一对应：顶层只允许列出的 key，嵌套条目只允许 `{id, translation}`、`{id, meaning}` 或 `{id, text}`，`id` 必须是 canonical 中逐字存在的稳定字符串。数组可乱序，但重复 ID、自造 ID、非对象条目、`isCorrect` / `isRequired` 等夹带 key 一律拒绝。`scene.tags` 发布时必须有与 canonical 同数量的非空字符串；`vocabulary.examples` 例外，只保存已对齐子集且允许 `[]`，旧例句缺少 ID 时沿用只读 `legacy_<位置>` 别名。字符串必须非空白，`null`、数字、对象都不能当译文。
- `learningGoal` 只是展示/复盘提示，不参与判定；判定器用的英文 `learning_goal` 只在 canonical。
- `practice_question` 不另存题面译文；非英文需要 `speakerTextTranslation` 时，从同 `qa_id` 的 `qa_pair.triggerTranslation` 派生，避免两份译文失同步。
- `qa_pairs.vocabulary[].meaning` 是**句子语境义**；`vocabulary.meaning` 是**词表释义**，两层不互相覆盖。
- canonical 改动、例如目标句或选项变化，会让依赖它的 overlay 哈希失配；不能只靠人工记得标 stale。

### 4.3 合并规则

| 场景 | 行为 |
|---|---|
| `en` | 直接读 canonical，忽略 overlay，不显示「译文」区；只显示英文 canonical 的解释。 |
| `zh` | 有效 overlay 覆盖对应字段；缺失字段**逐字段**回退英语 canonical 并记录缺失，不整条丢弃。 |
| 无效 overlay | 哈希不符、载荷畸形或 ID 不对齐时整条不参与合并，返回英语 canonical 并分别记 `hash_mismatch` / `invalid_payload` / `id_mismatch`；与「格式合法但只翻译了一部分」严格区分。 |
| 未来 locale | 同上；词表缺解释可走运行时生成，但绝不读取旧 `zh` 字段。 |
| 判定、复盘 | 同一 canonical 无论 overlay 存在、缺失、换成伪 locale，judge payload 与 rubric 不变；读层不把 localized 类型交给判定器。 |

---

## 五、API、AI 与语音

### 5.1 API locale 解析与缓存

`resolveRequestLocale(request, explicit?)` 是 L0 纯函数，优先级如下：

| 优先级 | 来源 | 规则 |
|---|---|---|
| 1 | 显式 `locale`：query 或 JSON body | 必须通过注册表白名单；非法值或空字符串返回 400 `UNSUPPORTED_LOCALE` |
| 2 | `x-app-locale` 请求头 | 白名单；属于隐式来源 |
| 3 | `NEXT_LOCALE` cookie | 同上 |
| 4 | `Accept-Language` | 按 q 值处理 `*` 与 q=0，支持 `en-US→en`、`zh-CN/TW/Hans→zh` 主语言回退 |
| 5 | 默认 | `en`，按隐式来源处理 |

- 页面服务端从路由取 locale；客户端从 `useLocale()` 取值后显式带 `?locale=` 或请求头，不依赖 cookie 写入时序。
- **只有显式 query/path locale** 可进共享缓存：`Cache-Control: public, s-maxage=...`，缓存键是完整 URL 含 locale。
- header、cookie、`Accept-Language`、默认值都属于隐式来源，响应必须 `private, no-store`；`Vary: Cookie` 不能代替 CDN 隔离。
- 错误响应给稳定的机器 `code` 和当前 locale 的可读 `error`。429 与非法 JSON 在解析 body 前发生，只能从 query/header/cookie/语言头解析，因此客户端查词等场景同步在 query 带 locale。

### 5.2 运行时 AI 说什么语言

统一入口 `src/i18n/prompts.ts`：语言名来自注册表，是否生成译文由 `translatesTarget` 决定。**评分逻辑、阈值与判定不随 locale 变化。**

| 功能 | 保持不变 | 随支持语言变化 |
|---|---|---|
| 翻译 `/api/translate` | 不改写目标 | 译成支持语言；`en` 已是目标语，直接跳过不调模型 |
| 替代表达 `/api/expression-alternatives` | 目标英文表达、机器键 | `scenario` 是解释，按 locale 生成和校验，不再要求含中文 |
| 回复意图 `/api/reply-intent` | 枚举 key、原文引用 | 译文、模型总结标签；`title/hint` 由服务端从 `replyIntent` 目录回填，不由模型生成 |
| 开放练习 `/api/open-test/*` | 角色英文台词、评分、目标英文表达 | 分析、评价、建议、角色与场景描述按 locale；不再写「所有输出必须中文」 |
| 逐句/练习反馈（utterance、attempt、review、speaking-practice、guided-roleplay 等） | 分数、对错、`acceptedResponses`、`correctIndex`、英文台词 | 理由、提示、错误解释、复盘建议按 locale；提示词不注入旧中文列 |
| 查词 `/api/vocab/explain` | 词形、音标、英文例句、英文 `definition`、词性 | `meaning` 与例句译文按 locale；`en` 不要求译文；缓存按 locale 隔离 |

**改写提示词的纪律：**

1. 删除原有「必须中文」等强约束，再注入 `feedbackLanguageInstruction(locale)`；只在末尾追加会被前文覆盖。
2. 指令框架保持稳定英文，只参数化语言名与是否产译文；不写新的 `locale === 'zh'` 分支。
3. 用三类回归验收：无面向模型的中文强约束、伪 locale 下目标英文不被翻译、英文界面无中文残留且无多余译文区。

**确定性反馈与历史记录：**

- 代码拼出的理由、槽位标签、缺项说明也必须来自消息目录或注入式模板，不能藏在判定器里写死中文。
- `practice_attempts` 保存结构化事实（`missing_slots`、`evidence`、`completed`）、`question_hash` 和当时的 `feedback_locale`；原始 `reasoning` 仅审计或历史展示。
- 题面哈希一致时，用结构化事实 + 当前语言模板/有效 overlay 重新渲染理由；题面已变时只显示与版本无关的结果（如分数、verdict），保留原始作答，不用新题面重新解释旧答案。
- 旧中文自由文本不能伪装成当前语言反馈；异语查看旧行时隐藏不可靠解释（如 `reasoning: null`）。新题面是否过期由整题投影哈希判断，不只看 `content`。

### 5.3 语音固定英语

- `src/i18n/target-speech.ts` 的 `TARGET_SPEECH` 是 ASR、评估、TTS 的唯一来源，默认 `en-US-AriaNeural`，只允许英文音色白名单。
- 识别、评估、实时通话、练习适配器都不再把 `supportLocale` 当识别语言；省略或传入其他 `lang`/`voice` 仍走英语。
- 预生成音频按英文内容复用，不因界面语言重复生成；界面语言最多影响语音 API 的错误文案。

### 5.4 词卡与运行时 overlay

- 已有词也查 overlay：`en` 用 canonical `definition`；`zh` 有有效 `meaning` 直接复用。
- `zh` 只有英文回退时，用户点词调用 `/api/vocab/explain`，基于 canonical 英文释义/例句生成中文 `meaning` 与对齐译文，经 `validateOverlayForPublish('vocabulary', canonical, payload)` 校验后保存 `source='runtime'` 的 published overlay 和当前哈希；若校验失败则不写库并记 `vocab.explain.overlay_failed`（`invalid_output`），继续返回英文回退。
- 其他新语言不在本地全量翻译 8,202 个词，按需运行时生成并缓存；绝不批量写新语言，也绝不读旧 `zh` 列。
- 运行时只创建或更新 `source='runtime'` 的行，不覆盖人工/LLM 条目；生成失败保持英文回退，不发布半成品。
- 模型多返回或漏掉例句时丢弃不匹配项，按稳定 ID 对齐；只命中部分例句仍是合法发布载荷（`examples` 可选且可部分），一条都不命中可存 `[]` 或省略，读取逐项显示英文。缺 ID 的旧数据只读使用合成 `legacy_<位置>`，该别名可存入 overlay 作为对齐键但不写回 canonical。

---

## 六、本地 v4 数据现状

> 本节记录已执行的本地改造。**生产库未执行 0009/0010，生产部署也未切到这套数据。**

实际顺序：`0009 只加结构` → `旧中文回填为 zh draft` → `生成/校验英文 canonical` → `校验哈希并发布` → `代码切读` → `0010 删除旧列并收紧约束`。

| 项目 | 当前事实 |
|---|---|
| canonical | 旧中文列与 JSON 键已由 0010 收口；英文目标、英文教学辅助、判定字段留在各业务表。 |
| zh overlay | 8,702 行全部 `published` / `legacy_zh` / `hash_version=v1`；实测重算哈希全部一致，无孤立行。`en` 不建 overlay。 |
| 契约重放 | 同一批 8,702 行经 `validateOverlayPayload(..., {mode:'render'})` 全部通过；经 `validateOverlayForPublish()` 8,687 通过，仅 15 条旧 topic 因缺 `description` 报 `missing_field`。旧数据是合法的部分译文，不能把 publish 结果当成线上读取失败。 |
| 行数分布 | topic 15、scene 39、sub_scene 16、qa_pair 57、practice_question 64、phrase 100、phrase_example 200、vocabulary 8,202、dictionary 9。 |
| 迁移守卫 | 0010 先检查英文 canonical、zh overlay 覆盖、JSON 稳定 ID，再由单事务 runner 执行；任一守卫失败整笔回滚。 |
| 回滚 | `.down.sql` 只用于结构可逆演练；0010 后的最终恢复依据是迁移前备份或整库快照。 |

表级字段与旧列去向表见[数据库设计 · 迁移口径](./arch-database-schema-v1.0.md#迁移口径0009-与-0010)。

---

## 七、新增第三种语言怎么做

当前只有 `zh` / `en`。新增语种是「配置 + 内容 + 验收」，不需要复制页面或改表：

| 步骤 | 要做的事 | 完成标准 |
|---|---|---|
| 1 注册与界面 | 注册表加 `code/bcp47/label/dir/promptName/translatesTarget`；补消息目录；RTL 先审计逻辑方向、固定宽度、图标、底栏与抽屉 | 切换器可选，路由/回退可用，目标英文与语音不变 |
| 2 内容 overlay | 从英文 canonical 生成该 locale 的 payload，校验字段、ID、事实、语言后发布；写模型/prompt 版本 | 覆盖率真实可查，缺失逐字段回退英文且不回退中文；质量人工抽检 |
| 3 真实运行验证 | 用真实模型 + 真实数据抽查解释、反馈、开放练习和词卡；确认分数/对错与目标英文不变 | 输出语言正确且质量可接受；不以伪 locale 单测替代 |
| 4 残余文案与观测 | 审计非核心路由、上游诊断、旧兼容错误；接入外部指标与告警 | 用户可见错误有本地化消息或稳定 code；回退率/运行时生成失败率可观测 |
| 5 生产上线 | 在维护窗口按序执行迁移、备份、全量审计、回滚演练和发布 | 生产库/部署验证通过；本地完成不等于生产完成 |

**不要混淆：** 伪 locale（`fr`、`ar` 等）只用于证明代码不写死语言；它们不代表该语言已翻译或已适配。非 RTL 的新语言也要做字体、换行和 390px 长文案实测。

---

## 八、内容生成约束

1. 输入是英文 canonical（目标英文 + 英文支持字段），目标是当前支持语言的 overlay；只输出请求的字段，保留所有 ID、布尔值、数字、角色、约束和语域。
2. 目标英文、`acceptedResponses`、`scaffold`、`slotTruth`、`requiredSlots`、`isCorrect`、level、顺序和音频 URL 不交模型改写。
3. `situation` 要完整到不看英文支架也能作答；`hint` 指向缺失信息但不泄露答案；LISTENING 恰好一个正确选项，`isCorrect` 与原题一致。
4. 旧中文只作 `zh` 素材入 draft，不当作英文 canonical 的生成起点；事实不清时保守表述并标人工复核，不编造词源或文化假设。
5. 生成走 draft → 校验 → 发布，失败保留英文回退；最终材料与判定以本地 v4 已发布数据为准。

---

## 九、验证与已知边界

**自动化门禁：** `pnpm verify`、`pnpm check:boundary`、`pnpm test:docs`、`pnpm check:contract`、`pnpm check:review`；涉及构建与页面交互时还要跑 build 和浏览器实测。

| 领域 | 必须保持的行为 |
|---|---|
| 路由与缓存 | `/zh`、`/en` 切换保留 path/query/hash；public 只给显式 locale；并发、禁 cookie、不同浏览器语言不串内容。 |
| 数据与判定 | published + hash v1 + 重算一致 + render 载荷契约通过才读；合法缺省逐字段回退英文，畸形/错 ID 整条拒绝并按原因计数；发布写入口过 publish 门槛；目标字段、评分、accepted 不变。 |
| 历史记录 | 同题切语言显示当前语言模板；旧题面不把旧答案按新选项重解释；异语旧自由文本不可冒充当前语言。 |
| AI 与词卡 | 伪 locale 下英文目标不变、反馈随 locale；英文不产译文；运行时只写 `source='runtime'` 且不覆盖人工/LLM 行。 |
| 语音 | 任意界面 locale、缺省或异常 `lang`/`voice` 都保持英语识别、评估、合成。 |
| 数据 | 各实体行数与覆盖、哈希/孤立行、canonical 中文残留、目标字段未变都有报告。 |

**仍存在的边界，不能当成已完成：**

- 自动化与提示词文本只证明契约，**不代表真实 LLM 对所有输入稳定**；当前没有真人质量验收，也没有生产级真实模型+真实库压力测试。
- i18n 指标目前是进程内低基数计数，未接外部指标后端、跨实例聚合或告警；上线前要设回退率、生成失败率阈值和人工抽检。
- 部分非核心/边界路由和旧兼容路径的错误文案可能仍为中文或英文原文；新增语言前要清点并迁入目录，保留稳定 `code`。
- 运行时中文词条若已有失效的非 runtime 行，守卫会拒绝覆盖，本次返回正确但下次可能再次生成；这是缓存成本，需要人工复核或发布流程刷新。
- 首页/我的进度仍是统一的 mock 占位，只做 locale 格式化；调试页 `/test*` 非产品面。
- 生产数据库迁移、备份恢复演练、部署与监控均未因本地落地而自动完成。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|---|---|---|---|
| v1.14 | 2026-12-29 | 补齐可执行 overlay 契约：统一九类载荷、render/publish 双模式与结构化 issues；读取校验并拆分 `invalid_payload` / `id_mismatch` 指标，词表 runtime 写入发布前校验；记录本地 8,702 行重放（render 全通过、publish 8,687 通过）与旧词表对齐例外 | AI |
| v1.13 | 2026-12-29 | 可读性重整：合并「规划稿」与「as-built」的重复叙述，改为按当前职责组织的短表格与约束；字段级 DDL/迁移对照只保留在数据库设计，本文保留设计决策、运行时契约与上线边界；不改变技术契约 | AI |
| v1.12 | 2026-12-29 | 新增先看结论与阅读路径，将大段叙述改为速查表，合并重复的落地记录 | AI |
| v1.11 | 2026-12-29 | 修复架构总览 Mermaid 子图与节点语法，验证 SVG | AI |
| v1.10 | 2026-12-29 | 复审收尾：统一查词写入布尔值口径，收紧 runtime 指标计数 | AI |
| v1.9 | 2026-12-29 | 词表 runtime 守卫、旧 zh 字段只读兼容、例句稳定 ID；查词会话换代隔离 | AI（独立评审修订） |
| v1.8 | 2026-12-29 | 词表 canonical/localized 分型与中性 wire；路由正则由 LOCALES 派生；i18n 观测 | AI |
| v1.7 | 2026-12-29 | 扩展性收尾：注册表驱动语言，确定性模板目录化，DB 缓存去枚举，校正落地边界 | AI |
| v1.6 | 2026-12-29 | 中文听力只接受可信 overlay 或确定性兜底；补 POST→GET 回归 | AI（复核评审） |
| v1.5 | 2026-12-29 | 首轮独立评审修复：哈希投影、旧题面作答保留、空 locale 400、私有缓存、核心错误本地化、canonical∪overlay 搜索 | AI |
| v1.4 | 2026-12-28 | 回写切换器位置与重挂；头像品牌字固定，防自动翻译溢出 | AI |
| v1.3 | 2026-12-28 | 回写 zh/en 首批落地：路由、消息、8,702 条 overlay 审计、判定边界与验证 | AI |
| v1.2 | 2026-12-27 | 勘误：expand 保留旧键到 0010；复用 question_id；题面失配展示边界；overlay learningGoal 可选；缓存签名 | AI |
| v1.1 | 2026-12-27 | 吸收首轮评审：判定只读 canonical、结构化作答、显式 locale 缓存、迁移顺序与回滚、逐实体/逐端点契约 | AI |
| v1.0 | 2026-12-27 | 初始架构评审稿：三轴分离、英语 canonical + overlay、next-intl、AI/语音边界、本地数据改造方案 | AI |
