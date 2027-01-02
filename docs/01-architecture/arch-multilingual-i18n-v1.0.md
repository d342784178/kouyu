# 语习集 · 多语言架构（V4）

> 版本: v1.38
> 最后更新: 2027-01-02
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
| 内容生成流水线 v6 | 脚本与离线门禁已落地，未切库 | 英文 canonical 三段生成 + 独立语义复核；`zh` overlay 从 canonical 生成、独立复核、受保护地 draft→publish。只验证假模型与只读 SQL 计划，未调用真实付费模型、未写实库；见 §八。 |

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
- `practice_question` 的译文按上表白名单存 overlay；`speakerTextTranslation` 不单独存，非英文需要时从同 `qa_id` 的 `qa_pair.triggerTranslation` 派生，避免两份译文失同步。某题 overlay 缺失或失效时运行时按架构回退英文 canonical（判定与作答永远用 canonical，回退不改变对错）；缺口不做 UI 提示，由 `--check` 覆盖率审计在发布侧兜底（见 §8.1）。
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

## 八、内容生成流水线（v6）

> 实现位于 `prepare/scene-v6/`，测试位于 `prepare/scene-v6/tests/`。**当前状态是脚本、离线门禁与只读 SQL 计划验证已落地，尚未用真实付费模型验收，也未写入实库或切换旧数据。**

### 8.1 入口、产物与模型配置

| 目标 | 命令（`pnpm ... -- ...` 中开头的 `--` 可省略，脚本兼容两者） | 行为 |
|---|---|---|
| 英文 canonical | `pnpm content:canonical -- --sub-scene <id> [--out <json>] [--max-attempts 3] [--apply]` | 默认预览；`--apply` 才写空子场景 |
| 中文 overlay | `pnpm content:overlay -- --type qa_pair --id <canonical id> --locale zh [--out <json>] [--apply] [--publish]` | 默认预览；`--apply` 存 draft；两者同用则存 draft 后再过发布门槛 |
| 只发布已有 draft | `pnpm content:overlay -- --type qa_pair --id <canonical id> --locale zh --publish` | 不调用模型，只重验并发布已有 `draft/llm` 行 |
| 批量 overlay | `npx tsx prepare/scene-v6/generate-overlays.ts [--only <id>] [--dry-run]`（环境变量 `V6_OVERLAY_LOCALES`、`V6_OVERLAY_CONCURRENCY`、`V5_OVERLAY_MAX_ATTEMPTS`） | 枚举本地 artifact（sub_scene / qa_pair）与 DB 全部 `practice_questions`，按 overlay 文件存在性去重后并发生成；加 `--publish` 则每条通过后存 draft 并立即发布。生成客户端从 `V5_API_TOKEN` 读（codekey.ai），可用 `V5_OVERLAY_MODEL` 覆盖默认模型 |
| 覆盖率审计 | `npx tsx prepare/scene-v6/generate-overlays.ts --check` | 只读对账：按 `V6_OVERLAY_LOCALES` 逐语种列出 DB 应有 overlay 的实体（sub_scenes / qa_pairs / practice_questions 全表）与 `content_localizations` 已发布行的差集，`COVERAGE` 汇总 + `COVERAGE_MISSING` 逐条列出；有缺口退出码 1。不看本地产物文件——文件存在不代表已发布 |
| 专项测试 | `pnpm test:content-v6` | 仅跑 `prepare/scene-v6/tests/`；全量 `pnpm verify` 也包含这些用例 |

- `--type` 只接受 `topic`、`scene`、`sub_scene`、`qa_pair`、`practice_question`；字典、短语、词表与词表解释不在本流水线内。`--locale` 当前只有 `zh` 支持生成；`en` 是目标语，拒绝 overlay。`--max-attempts` 为 1–5（默认 3），表示每个确定性阶段/overlay 生成最多尝试次数。
- canonical 拒绝 `--publish`，禁用 `--scene` 批处理，必须显式指定一个 `--sub-scene`。overlay 拒绝未知参数、非法实体/locale；带 `--apply` 时在调用模型前先查保护，非自身 `draft/llm` 的行直接 `OVERLAY_WRITE_PROTECTED`，不先产生模型费用。
- **预览不是无成本试跑**：canonical 默认/overlay 预览（以及 `--dry-run`，它只与 `--apply`/`--publish` 互斥）仍调用生成与复核模型并写本地产物，只保证不写 DB。canonical 默认产物在 `.temp/content-v6/canonical/<subSceneId>.json`，overlay 在 `.temp/content-v6/overlay/<type>__<id>__<locale>.json`；它们是被忽略的临时产物，不是运行时真源。唯一不调用模型的是上面的 `--publish`（无 `--apply`）。

模型客户端不写死厂商或模型；读进程环境，缺省从 `.env.local` 补齐，但已有进程环境优先。缺少任一项直接失败，绝不跳过复核或悄悄换模型：

| 角色 | 必填环境变量 | 说明 |
|---|---|---|
| 生成模型 | `CONTENT_LLM_PROVIDER`（`openai`/`anthropic`）、`CONTENT_LLM_API_BASE`、`CONTENT_LLM_API_KEY`、`CONTENT_LLM_MODEL` | OpenAI 兼容协议追加 `/chat/completions`；Anthropic 追加 `/v1/messages`。`API_BASE` 应是含协议所需版本的基址，脚本不猜网关路径 |
| 独立复核模型 | `CONTENT_REVIEW_PROVIDER`（`openai`/`anthropic`）、`CONTENT_REVIEW_API_BASE`、`CONTENT_REVIEW_API_KEY`、`CONTENT_REVIEW_MODEL` | 复核客户端必须带独立角色标记，且 `CONTENT_REVIEW_MODEL` 与生成模型名不同；同模型在调用前拒绝 |
| 数据库 | `DATABASE_URL` | 复用 Neon HTTP 客户端；与运行时相同，勿把密钥写入命令行或文档 |

传输层只重试 429、5xx、网络/超时、空输出、非法或非对象 JSON（单次模型调用最多 3 次，短暂退避），其余 4xx 立即失败；最终为 `MODEL_CALL_FAILED`，不把推理轨迹、空 content 或坏 JSON 当答案。这与生成阶段的质量重试是两套预算。

### 8.2 英文 canonical：先过机械门，再由独立模型审

输入是 `sub_scenes` 与所属 `scenes` 的英文上下文（名称、描述、分类等，缺字段为 `CANONICAL_CONTEXT_NOT_ENGLISH_READY`），不接受旧中文草稿或已发布 overlay 作为生成起点。三段顺序生成，每段只把上一段已过门的结果交给下一段：

| 阶段 | 产物与确定性门槛（`canonical/validate.ts`） |
|---|---|
| `qa` | 3–5 条对话骨架，至少 1 条 `user_responds`；角色由 `category` 派生（`social` 用 peer，其余 `user_asks=customer` / `user_responds=staff`）；触发句、回应素材、用法说明、学习目标、场景提示均英文，拒绝空话/`n/a`、超词数、重复触发句、B1+ 禁用的模板结构；`user_responds` 的 followUps 在本阶段只是暂定应答 |
| `resources` | 每条 QA 必须且只能提交一次：1–2 条完整英文替代句、2–3 个英文释义词条；词条须真实出现在该 QA 的最终台词中（词形还原后的连续词块），释义/语域校验；`user_responds` 用 2–3 条对方可能反应**替换**暂定 followUps，`user_asks` 不带新 followUps。脚本合并后才是最终 QA |
| `practice` | 固定 4 题，不沿用模型自报难度。前 `min(n,4)` 条 QA 各占一个 production 名额，题型为 `CONTROLLED_OUTPUT` / `FREE_OUTPUT`（有最低配对覆盖）；仅 `n=3` 时多出 1 道 `LISTENING`，挂在 `user_responds` 且与其同 QA 的 production 配对。CO 的模板由某条替代句抽槽，候选 2–3 个、含唯一真值、无重复数值别名，真值不超过 4 词且不是空泛语用标签；FO 的 1–3 个槽位真值须由情境或学习者台词支撑，并至少含一个不在任何 CO 中重复的新信息。production 的 2–3 条 acceptedResponses 必须是 ≤18 词的完整英文句，并逐字义覆盖全部槽位真值（不能靠同义改写绕过）；LISTENING 恰有 4 个英文选项与 1 个正确项，限制选项长度差/最长正确项泄漏，解释不得只写空话。targets 必须解析为 `Q<qa>A|V<n>` 且归属当前 QA，整套题至少覆盖 2 个替代句目标与 2 个词条目标 |

每段校验失败会把结构化错误作为下一次反馈重试，直至 `--max-attempts`；耗尽抛 `ContentQualityError(stage)` 并附明细，**不落库**。三段与物化形状（`assertMaterializedBundle`）全过后，整套英文内容交独立复核模型做语义编辑审（场景一致性、是否真能作答、释义/语域/听力一对一），只把 `blocker` 当失败；语义阻塞直接 `CONTENT_REVIEW_BLOCKED`，不会自动换模型修补或部分接受，`minor` 不阻断。**复核协议是严格的**：`issues` 必须为数组，每一项必须是对象且同时具有非空字符串 `path`、`code`、`reason`，`severity` 只能是精确小写 `blocker` 或 `minor`；大写/未知严重度、缺失字段、空证据或非对象项一律抛 `REVIEW_RESPONSE_INVALID`，不会把坏项过滤成“无阻塞”或成功。提示词版本随结果入产物：`content-v6.1`。

脚本拥有 ID、顺序与结构：`<subSceneId>_qa_<n>`、嵌套 `fu_` / `vocab_` / `alt_`，题 ID 为 `<subSceneId>_<TYPE>_<同类型序号>`；替代句的 `level` 物化为 CO/FO 难度，听力固定 `basic`，选项 ID 与候选顺序用稳定洗牌脱敏原始偏好，`audioUrl` 由脚本填 `null`，不交模型编造。canonical 从生成上就只产英文，不能用中文译文充当 canonical。

### 8.3 中文 overlay：只译可译层，复用运行时发布契约

输入是数据库当前 canonical 行，而不是旧中文。先按 `src/lib/i18n/content-hash.ts` 投影并计算 SHA-256 v1，再走 `src/lib/i18n/overlay-contracts.ts` 的**同一个** `validateOverlayForPublish`（渲染/发布共用），不另抄一套字段表：

- 只允许 `overlay/prompts.ts` 给出的当类可译路径（字段范围见 §4.2）：QA 的触发/情境/用法/学习目标、按 ID 对齐的 followUps/alternatives 译文与 vocabulary 释义；题目的 situation/intent/hint/explanation 与听力完整选项文本（只 `id/text`，不输出 `isCorrect`）；场景/子场景名称描述与 tags。目标英文、acceptedResponses、scaffold、slotTruth、requiredSlots、level、顺序、音频等保护字段不得出现在 payload。
- `checkOverlayDraft` 先 trim 所有字符串，要求顶层键集合与投影出的可译字段**精确一致**（可选 canonical 字段为空才可省略，不能漏非空必译项，也不能多塞保护字段），再由运行时契约验证类型、数量、ID 对齐及同语种合法性（不把 Latin-only 当译文）。最后是当前脚本的 `zh` 语言存在门：每个可译路径必须实际含中文，否则带着路径反馈重试。新增第三种语言不能只改 locale 配置——那时必须为本脚本补目标语语言门，当前非 `zh` 会明确 `OVERLAY_LANGUAGE_GATE_UNSUPPORTED`。
- 确定性门通过后交独立复核模型看漏译、错译、事实/语域/幻觉与术语一致性；`blocker` 反馈重试，耗尽 `OverlayQualityError(stage)` 无写入。复核信封和每一项走与 canonical 相同的严格协议，畸形项立即 `REVIEW_RESPONSE_INVALID`，不产生成功结果、不写 draft；只有 `issues: []` 才表示无阻塞。返回 `{entityType, canonicalId, locale, payload, sourceHash, model, promptVersion}`，版本 `overlay-v6.1`；hash 绑定 canonical 语义，不随译文变化。

仓储边界（`overlay/repo.ts`）在生成之外再强制一次，不能通过直接调用仓库绕过：

| 动作 | 行为与拒绝条件 |
|---|---|
| `saveDraft`（`--apply` 或 `--apply --publish`） | 仅支持已注册且 `translatesTarget` 的 locale；要求模型与 prompt 版本非空；重新读取 canonical 重算 hash，结果过期 `OVERLAY_DRAFT_STALE_BEFORE_SAVE`；重新跑完整 draft 契约，不合格 `OVERLAY_DRAFT_INVALID`；仅插入 `status='draft', source='llm', hash_version='v1'`。已有行只有在自身 `draft/llm` 时允许刷新，且重置 `reviewed_at=NULL`；已发布、`legacy_zh`、`manual`、`runtime` 或发布中行一律 `OVERLAY_WRITE_PROTECTED`。冲突写入返回空则 `OVERLAY_DRAFT_WRITE_REJECTED` |
| `publishDraft`（`--publish`） | 非目标语/未知类型拒绝；要求已有行是 `draft/llm`；再次读取 canonical 重算 hash，`sourceHash`/`hashVersion` 不匹配 `OVERLAY_DRAFT_STALE`；对库中 draft 再跑完整发布契约，篡改/缺失字段 `OVERLAY_DRAFT_INVALID` 且不更新；随后只发一条写语句：先由 `canonical_guard` CTE 以 `WHERE c.id=$2 AND to_jsonb(c)=$6::jsonb FOR UPDATE` 锁定刚验证的**精确 canonical 整行快照**，主语句才更新并同时校验 `status='draft'`、`source='llm'`、hash、`hash_version='v1'`、**精确 payload** 与 `EXISTS (SELECT 1 FROM canonical_guard)`。canonical 的并发改写/删除会让守卫（含 READ COMMITTED 的行锁重检）取不到行，另一份 draft/payload 也无法混入；空返回 `OVERLAY_PUBLISH_STATE_CHANGED`，成功置 `published` 并写 `reviewed_at`。失败保留未发布 draft，不会半发布，也不覆盖旧中文行；若 canonical 在发布提交之后才被改，视为其后发生的变更，已发布行由运行时 hash 判定失效 |

运行时只读 `published` 且重算 source hash/契约通过的行，所以 draft 对学习者不可见，坏生成自然回退英文；canonical 本身没有 draft 状态，切勿把“独立模型复核”写成人类验收。旧的 `legacy_zh` 发布行提供素材参考，但绝不被此流程改写、删除或重新标记来源。

### 8.4 写库边界与失败恢复

1. **canonical 只填空子场景**：`--apply` 在生成前先 `countDependents`；已有任何 QA 或练习题立即 `CANONICAL_SUBSCENE_OCCUPIED`，不付费、不覆盖。生成并复核通过后，`pipeline.ts 入库前的查询前断言确认顶层子场景归属与每条 QA/题目的 `subSceneId` 一致、QA/嵌套资源/题目 ID 与顺序符合脚本物化规则；错归属或擅改 ID/顺序分别拒绝为 `MATERIALIZED_SUBSCENE_MISMATCH` / `MATERIALIZED_*_IDENTITY_INVALID` / `MATERIALIZED_NESTED_ID_INVALID`，不进入 SQL。随后用单条 JSONB `INSERT … SELECT` CTE 写入 `qa_pairs` 与 `practice_questions`：两条插入的子场景直接取顶层参数 `$1::text`（不信任 JSON 子行的 `sub_scene_id`），仅当目标 `sub_scenes` 存在且两张子表都没有该子场景行才插入 QA，仅当插入 QA 数与源数量相等才插入题；最终 JSONB 返回两个实际计数，应用层再与 bundle 长度逐项比较，不等即 `CANONICAL_INSERT_COUNT_MISMATCH`。单语句是 Neon HTTP 下能用的原子边界；若并发抢占撞到唯一键则整条回滚，不留下半套数据。写 canonical 后仍需显式生成/发布 `zh` overlay，未发布时运行时按架构回退英文。
2. **overlay 永不覆盖旧发布**：同一行 `(entity_type, entity_id, locale)` 是 `draft`/`published` 状态机而不是多版本历史；本轮选择保护旧库而不是自动迁移旧中文。重新生成只能刷新自身 LLM draft；要作废草稿由后续人工/运维按明确流程处理，本流水线不提供发布后回滚或批量覆盖。
3. **错误要显式**：CLI 用稳定错误前缀输出实际阶段与明细，设置非零退出码；模型/网络/审查失败不会回退到未经校验的内容，预览产物保留供诊断但 `--apply` 未成功就没有新行。canonical 写成功而后续 overlay 失败是两笔独立显式操作，不会自动回滚 canonical；需要按覆盖/状态核查后重试 overlay 发布。
4. **实库进展（2027-01-02）**：本地 v4 已通过批量脚本为全部 38 道 `practice_questions` 生成并发布 `zh` overlay（`content_localizations` 已发布行共 8,740 条）；canonical 仍来自既有数据，未对旧子场景重新 `--apply`。历史 QA 的旧 `legacy_zh` 载荷还保留当时兼容形状（例如 topic 旧载荷缺 `description`、QA 缺可选 `learningGoal`），不能把它们倒灌进新 draft 或成批重新发布。


### 8.5 V5 子场景生成器（产品化入口）

旧入口 `prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs` 的 active CLI 已切换到`../v6/`，不再走文件顶部保留的 retired 中文优先函数；v6 的命令、模块和测试保持原职责。V5 只编排子场景内容，复用 v6 已落盘的英文 QA/资源/题门禁、独立复核、overlay 契约与保护性仓储。

| 阶段 | 命令 | 写库边界 |
|---|---|---|
| 英文 canonical | `node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --scene <sceneId> [--only <subSceneId>] [--limit N]` | 默认只生成；`--dry-run` 仅列出大纲任务且不调模型/不连库；成功逐子场景写 `prepare/scene-v4/data/canonical-v5/<subSceneId>.json` |
| 写入 canonical | 同上加 `--apply`；或 `canonical --apply-only --only <subSceneId>` | 仅将本地已通过校验的产物单语句 CTE 写入；scene 必须已入库英文 canonical 名/描述与合法 category key；子场景或依赖已占用就整条拒绝（CANONICAL_INSERT_REFUSED），不覆盖旧数据 |
| 校验本地 canonical | `canonical --validate-only` | 只读产物；校验英文元数据/台词/释义、无旧本地化字段、稳定嵌套 ID、生成与评审模型来源不同 |
| 生成 zh overlay | `overlay --type sub_scene|qa_pair --id <canonical DB id> --locale zh` | 只按数据库唯一键读取 canonical；默认写 `prepare/scene-v4/data/overlays-v5/zh/<type>/<id>.json`；`--apply` 才经 v6 repository 保存为 draft/llm |
| 发布已审 draft | 同上把 `--apply` 换成 `--publish` | 不调模型；只重验并发布已有 draft，不能绕过哈希/ID/语义契约；`--apply` 与 `--publish` 互斥 |

- 新增的 canonical 元数据阶段先把旧大纲的子场景标题/说明作为素材，写成英文 canonical name/description；中文或空值/额外字段被拒，按最多尝试次数反馈重试，耗尽即失败。英文 QA、资源（英文释义/替换句/追问）与 4 题由 v6 引擎生成并独立复核；本地 artifact 包含模型/评审/提示词版本与哈希，不夹带 `*_cn`。
- V5 模型环境先读 `CONTENT_LLM_*` / `CONTENT_REVIEW_*`；未配置生成侧时兼容 `V5_PROVIDER/V5_API_BASE/V5_API_TOKEN/V5_MODEL`，评审侧兼容 `V5_REVIEW_*` 或 `GLM_API_KEY`（默认 `glm-4-flash`）。生成与评审模型同名直接拒绝；缺凭据即失败，不跳过复核。
- 当前只读盘点本地 v4 已是 16 个英文 canonical 子场景、57 QA、64 题，并保留 8,702 条旧 zh 发布行。这些现有 ID 已被占用，所以本入口不会覆盖或重写它们；可对现有 canonical DB id 走 overlay 阶段，canonical --apply 面向新子场景。产物不自动导入，旧 `data/sub-scenes`、`data/practice-questions` 与旧 importer 是中文优先历史链路，新入口不读写，也不应再用于生产导入。
- 已验证：新模块通过项目 compiler 配置的类型检查；离线测试覆盖元数据、canonical artifact、DB-key 定位、locale、凭据闭合与传输/诊断事件，旧测试保留作 retired 契约回归。CLI dry-run 与 en overlay 拒绝在本地实测。
- 真实调用诊断（2026-12-30）：旧生成侧中转 `api.codekey.ai` 对带 `temperature` 或 `cache_control` 的 Anthropic 请求返回 HTTP 400 `claude_conversion_unsupported`；生成侧改用 `https://codekey.ai` 且省略这两个字段后可达。共享传输层的 Anthropic 分支因此只发送 `model/max_tokens/system(纯字符串)/messages` 稳定子集，不再声称使用提示词缓存；OpenAI 分支仍可传温度和 JSON response_format。该兼容处理不代表上游模型身份已认证：真实响应中出现过自称其他模型批次的情况，输出 `model` 仅表示请求标签。
- V5 canonical 的每阶段尝试上限由 `V5_MAX_ATTEMPTS` 控制（1–5，默认 3）；设置 `V5_CAPTURE_DIR` 可保存每次原始模型响应供诊断，响应是忽略的临时材料，不得直接作为 canonical 导入。质量门拒绝后只反馈重试，不放松校验或接受部分题目。
- 真实试跑（中转 `claude-sonnet-5-5`，独立评审 `GLM-4-flash`）：food 场景 5 个子场景及 transit 场景 2 个子场景均未产出整套可通过的 canonical，未写库、未发布。food 的失败集中在资源门与整组题门；transit 第一个子场景通过英文元数据与 QA，但资源 5 次失败；第二个子场景通过元数据（1 次）、QA（第 2 次）与资源（第 4 次），其练习原轮 5 次及从已接受阶段恢复再试 12 次仍被整组题门拒绝，常见问题是填空挖到普通事实/数字/专名而非可迁移语言块，以及同一组内的提示泄露/覆盖/谓词约束冲突。已有英文子场景数据、真实模型身份、端到端生成成功率与 OpenAI 分支均未获本轮真实验收；不能把离线契约测试或部分阶段产物当作可上线数据。


- **原子化编排（V5 默认，v6 原整组模式保留兼容）：** `atomicResources` 逐条 QA 请求资源、只反馈该条的机械错误并在通过后独立保留；某条耗尽不会重写或丢弃已通过的兄弟条目。`atomicPractice` 逐题请求：常规题按 blueprint 的 production 顺序生成，n=3 时另起一次 LISTENING 请求并只配对该 user_responds 的 CO。`V5_RESOURCE_MODE=whole` / `V5_PRACTICE_MODE=whole` 仅作回退诊断，不属于默认验收路径。空响应、非法 JSON、旧式 `questions` 包装由单题编排转换为可反馈的失败。若模型仍返回整组多条，仅当其中 `qaIndex` 与 `type` 都等于当前请求且唯一匹配时才取该题；零匹配或有歧义仍拒绝，不按位置猜题。
- **CO 由代码选块并编译，模型只提议替换项：** `practice-atomic-grammar.ts` 对已接受的 alternatives、资源词表与词块跨度做保守词类/形态/语法框架识别，并按 situation/intent 的询问框架（距离、时长等）和教学可迁移性评分选目标；没有可验证且框架相容的词块（如只剩 unclear、easier、simpler 等泛词或整句）就拒绝该题，不硬挖数字、专名或原始事实。模型只按 `content.slotProposals[{candidates:[{text,category,frame}]}]` 提议真值加至少两个同类干扰；代码不信任模型自报类别，交叉检查词类、空位替换后的语法及是否真正改变内容。模板、槽名 `vocab_chunk`、truth、targets 与不泄露候选的 hint 由代码生成；内部 proposals 只留在编排层，`materializePractice` 白名单不把它写进持久题面。分类器和形态规则是保守工程近似，不保证完整语法、所有 A2 表达或干扰项的语义合理性。
- **FO 的可见事实约束与残余缺陷：** FREE_OUTPUT 的每个 truth 必须能在学习者实际可见的 situation（user_responds 另含已显示给对方台词 speakerText）中找到依据；隐藏的 alternatives、只说“heard instructions”或元行为槽名不再算 grounded。禁用标签仅在 truth 确为该 QA 已验收词表目标时归一为 `target_word`，不替模型改散文；acceptedResponses 仍须逐条包含具体真值内容。真实模型仍会把 `verification=is that correct` 之类交际行为当事实、把同义转述写成与 truth 字面不匹配，或将请求的 FO 擅自改成 CO；这些被拦截是有效质量拒绝，但仅靠机械门和当前模型自审无法保证每道口语题的教学效度。
- **真实试跑与人工抽检（2026-12-30，充值后）：** 通过 tracked CLI 以中转标签 `claude-sonnet-5-5` 生成、`GLM-4-flash` 独立复核，生成产物仍只写忽略的 `.temp/canonical-atomic-batch/`，未 `--apply`、未发布。`transit.city.1_sub_2` 经 metadata、QA、4 条原子资源、Q1–Q4 逐题重试及复核通过，artifact hash `8f99edc1eb071a0f08637c63e9a53e1c60f36326b06ad9240b1a5fd1a6cd3169`；`transit.city.1_sub_3` 也整套通过（hash `ac25b8ad88b9d6d35f7e5b1b9e8c70e031867b99ca4b8aebc8d52247fa722f38`）；恢复唯一匹配包装并限制 CO 真值来源后，`transit.city.1_sub_5` 于下一轮真实运行也整套通过（canonical hash `5d68744eafdc27b256c5eaadb4a287c62546091b975636f8b9c6f9a464751946`，原始 artifact 文件 SHA-256 `751b647313c035b4bfd9111a3a583b2ff6b16c4912e2aa66b2f076c242ae9116`）。同轮 `transit.city.1_sub_1` 推进到 Q3 FO 才失败（把话语行为 `clarification` 当槽名、相应真值/答句不合要求）；`sub_4` Q1 FO 失败（答句超 18 词、部分真值未在 situation 明示）。其余 transit 3 个子场景中的 `sub_1/sub_4/sub_5` 曾失败；food 5 个全部失败（资源条数/词条约束、复核阻断、FO 礼貌语当事实/事实泄露/不覆盖）；travel 6 个全部失败（元数据斜杠、资源约束、FO 标签与真值、包装不符）。当前整套成功 **3/16**（全在 transit；food/travel 尚无成功），不能当作全量完成或可发布。
- **教学质量抽检结论：** 首份通过自动门与复核的产物仍有明显教学缺陷，例如 QA2 的 polite 替换句问距离、basic 替换句问时长而资源 truth 只嵌在时长句；CO 原产物出现与介词框架不兼容的干扰项；某 FO accepted 句 `I take the bus goes straight…` 不合语法；部分释义/追问答非所问或角色衔接生硬。最新 `sub_5` 草稿虽通过自动门与 GLM 复核，人工抽检仍见词表释义失准或同义反复（`two blocks north` 被解释成向前走过两条街且“保持在左侧”、`red traffic light` 仅解释红灯意味着停）、CO 干扰项填入后出现 `in easier simpler` / `in easier easier` 而不合语法，且 `unclear` 等功能目标仍被词表/自由题重复使用。因此当前只能作为候选对比草稿，需人工标注 A2 功能词块表、细化的语法/教学 rubric 和第二轮审校，不能直接发布。

- **独立复核升级为教学 rubric v2，先确定性取证再让模型审：** `prepare/scene-v6/canonical/quality-rubric.ts` 定义 C1–C9 与 16 个闭集代码（14 blocker、2 minor，仅 blocker 阻断），要求模型返回 audit、逐项 path/code/severity/evidence/reason/fix；共享协议层验 JSON 结构，rubric 层再拒绝缺证据/修复建议的条目、未知代码或与档位不符的严重度。生成器通过 `reviewCanonicalWithClient` 调用它；观测提醒不代替 blocker。GLM-4-flash 在忽略目录 `.temp/rubric-calibration/` 的 10 次真实校准中，对三份缺陷旧草稿仍返回零问题并泛泛盖章，说明只改提示词无济于事；`detectDeterministicRubricIssues` 对已观察形态给出可复核证据（如 SUB2 的询距资源配问时模板、断句语法、确认题把“Yes”后接新问题、SUB5 的比较词叠加、释义循环/失准、上下文自相矛盾、FO 依赖隐藏替代句）。它是有界模式守卫，不是完整 NLP 正确性证明；真实新 rubric 端到端尚无绿样，不能拿旧草稿被守卫生成的问题数冒充新模型召回率。
- **主代理对子代理方案的驳回与修正：** 独立评审代理只读审阅旧提示词，指出 CO 逐字回填/禁 raw 事实互斥、整组强连坐、metadata 与固定配额过死而 QA 功能多样性与真实教学 rubric 过松、FO 的 learnerLines OR 会造成不可知任务。随后两个实现子代理分别负责语法编译器与 rubric/复核，主代理逐项复核落盘：① 编译子代理一度误删上一轮唯一匹配恢复，已恢复并补测，防止把整组多题按位置误收；② rubric 初版 C5 对所有题型要求 truth 出现在上下文，会误杀本来就挖空目标词的合法 CO，已限定只审 FREE_OUTPUT，并加回归；③ 比较级正则初版会误伤语法正确的 `more slowly/carefully/clearly`，已收窄到明显同义叠加（`more simpler/easier simpler` 等）；④ 新编译器要求 slotProposals，而编排仍附带旧 PRACTICE_SYSTEM 要求 scaffold，真实调用立即暴露冲突；`buildAtomicPracticeSystem` 现将原子模式提示词改为无旧示例/无模板授权的单一 schema，v6 整组默认保持不变。
- **接线后的真实回归（2026-12-30 13:40–13:42，仍未产出新整套）：** 仍用 `.env.local` 的 `V5_MODEL=claude-sonnet-5-5` 标签与 GLM 复审，忽略目录实验不构成官方 Claude 身份认证。`.temp/tracked-v2.log`（捕获 `.temp/tracked-v2-capture/`）中 metadata、QA、四条原子资源首次全过，但 Q1 因新旧 schema 冲突连续三次只给旧 `content.scaffold`，在练习层失败；这促使主代理派生一致的原子提示词。修正后 `.temp/tracked-v3.log`（捕获 `.temp/tracked-v3-capture/`）metadata/QA 首过，资源 Q1/Q2/Q4 首过、Q3 因三条 instead of 1–2 重试一次后通过，四条资源均得到保留；Q1 为 FREE_OUTPUT，三次都未通过：前两次模型把 `verification/is that correct`、整段路线或元行为当作待复述事实，新版可见事实门与字面覆盖门正确拒绝，第三次甚至把要求的 FO 换成 CO 长句填空。故新架构目前是**离线测试与真实集成诊断就绪，但追踪 CLI 尚未产出新完整 artifact**。整套草稿总数仍是重构前的 **3/16**：只保留在忽略的 `.temp/canonical-atomic-batch/`（transit 的 sub2/sub3/sub5），均有上文人工指出的缺陷，不能视为新架构质量验收或可发布；没有写 DB、导入、发布或改备份。最新全量 `pnpm verify` 为 130 文件 / 1,314 用例通过，src 类型检查与字典一致性通过，脚本专用 tsc 通过，boundary 0 FAIL；以上均为未提交改动。
- **主代理二次审视与加固（2026-12-30 14:00–14:21）：** ① 重放真实资源发现严重误收：旧分类器把 go to the main 截断成可教动词短语，生成 I {vocab_chunk} square…；已要求限定词短语必须有名词中心词、动词尾必须为已知小品词/宾语结构，并补 square 与 then 后的原形动词空位。回归验证同一确认真实 QA 现在选 turn left，模板为整句 I go to the main square and then {vocab_chunk} — is that correct?，不再把行动作事实槽位。② 干扰项门不是越严越好：from / to / near the station 词类同为介词短语、均能填入同一空位且构成有教学意义的语义对比；compatibleWithTruth 与声明校验现仅在同类介词短语的方位语义场内互通 origin/destination/landmark/location，非方位框架仍拒绝，错报词类仍拒绝。③ 回归草稿复制到入库夹具 prepare/scene-v6/tests/fixtures/atomic-drafts/，单测不再读忽略的 .temp。④ C5 只约束 FREE_OUTPUT、比较级误报修正与 rubric v2 接线均由主代理复核；新增真实误收/真实 Q2 编译回归。全量 pnpm verify 131 文件 / 1,317 用例通过，脚本 tsc、boundary 0 FAIL、文档结构 100%。
- **最新两次真实付费运行（仍是中转标签，不是官方 Claude 身份认证）：** .temp/tracked-v4.log / .temp/tracked-v4-capture/ 一轮在编译强化后 metadata、QA、四条原子资源与 Q1 通过（资源 Q4 一次词条超限后重试通过，Q1 首轮旧包装不匹配后重试通过），Q2 连续返回截断非法 JSON 或语法/框架不兼容干扰项，5 次耗尽无 artifact；当时的旧门拒绝 to/by the station 直接推动了上条方位语义场修正。修后 .temp/tracked-v5.log / .temp/tracked-v5-capture/ 是新随机运行：metadata、QA（5 对）、资源 Q1–Q4 首过/Q5 重试一次过，Q1 经两次无效干扰项（go to the straight、go fast）被拒后第三次通过 CO；本轮 Q2 被编排定为 FO，模型第 1 次 JSON 截断、第 2/5 次擅自给 Q1 的 CO（不匹配即拒）、第 3 次把 action=walk 这种话语行为当事实且答句漏词、第 4 次把目标问句本身 how far/from here 当要背诵的可见事实；可见事实门与语言槽门正确拦下，最终 Q2 耗尽、零新 artifact。说明调整架构后仍有真实进展，但固定只让一道 CO、其余都套“可见事实 FO”的分类不适配“学习者要主动提问/请求澄清”的交际功能题；这是待设计的功能实现型题型/蓝图选择问题，不能靠继续放宽语法门或虚报全套成功。旧三份候选草稿仍仅作缺陷对照，新 rubric v2 尚无完整真实绿样，DB/备份未动。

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

- 自动化与提示词文本只证明契约，**不代表真实 LLM 对所有输入稳定**；当前没有真人质量验收，也没有生产级真实模型+真实库压力测试。v6 只用可注入假客户端/内存仓储和夹具验证门禁与流程，用真实 Neon 对 canonical 插入 CTE、overlay draft INSERT、publish UPDATE 做过只读 `EXPLAIN`（参数绑定/计划成立，前后业务行数不变）；没有真实付费模型生成、模型质量抽检或任何实库写入。
- i18n 指标目前是进程内低基数计数，未接外部指标后端、跨实例聚合或告警；上线前要设回退率、生成失败率阈值和人工抽检。
- 部分非核心/边界路由和旧兼容路径的错误文案可能仍为中文或英文原文；新增语言前要清点并迁入目录，保留稳定 `code`。
- 运行时中文词条若已有失效的非 runtime 行，守卫会拒绝覆盖，本次返回正确但下次可能再次生成；这是缓存成本，需要人工复核或发布流程刷新。
- 首页/我的进度仍是统一的 mock 占位，只做 locale 格式化；调试页 `/test*` 非产品面。
- 生产数据库迁移、备份恢复演练、部署与监控均未因本地落地而自动完成。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|---|---|---|---|
| v1.38 | 2027-01-02 | `practice_question` 纳入批量 overlay 生成：`generate-overlays.ts` 改 async tasks() 并在 artifact 之外枚举 DB 练习题、新增 `--publish` 一次 draft→publish；本地 38 道练习题 zh overlay 已全部生成并发布（已发布 overlay 总数 8,740）。overlay 缺失不做 UI 提示（覆盖全部页面成本高且易漏接），改由 `--check` 只读覆盖率审计兜底（DB 实体 × locale vs 已发布行，缺口退出码 1）；审计实测 zh 全覆盖，ja 为 3/10、4/45、0/38（历史缺口，此前无工具可见） | AI |
| v1.15 | 2026-12-29 | 记录已落地的 v6 内容生成脚本：canonical 英文三段机械门 + 独立语义复核、zh overlay 复用运行时契约 + 受保护 draft→publish；补入口/环境/失败边界与验证实况，明确尚未真实模型验收或切库。独立评审加固：复核信封严格 fail-closed、publish 单语句以 `canonical_guard` 锁定精确 canonical 快照并核对 draft、canonical 仓储校验子场景归属/ID 顺序且 SQL 由顶层参数写入所属 | AI |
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
| v1.17 | 2026-12-30 | 记录真实试跑与传输兼容：Anthropic 稳定子集、V5 尝试上限与诊断捕获；披露中转模型身份不确定及 7 个子场景零整套产出，未写库；更新 v6 证据为共享传输经 V5 实测，补练题门过严的诊断结论 | AI |
| v1.20 | 2026-12-30 | 接线教学 rubric v2＋确定性守卫并修正 C5/比较级误报；收窄 CO 编译所有权与 FO 可见事实边界；真实集成暴露并修复原子提示词旧 schema 冲突，最新试跑四条资源全过、Q1 FO 三次仍被拒，无新整套、未提交 | AI |
| v1.19 | 2026-12-30 | 原子出题仅取唯一匹配的请求题型/题号并只以最终替代句中的可教词块编译 CO；第三份真实草稿整套通过（3/16），新增抽检释义/干扰项缺陷与失败位置证据，仍未写库 | AI |
| v1.18 | 2026-12-30 | 记录 V5 原子资源/逐题出题编排与 CO 干扰项语法框架约束；回填充值后真实试跑：2/16 整套通过但人工抽检发现练习与释义缺陷，仅草稿、未写库；迁移模型复核期间 claude-sonnet-5-6 网关不可用仅作运行诊断 | AI |
| v1.16 | 2026-12-30 | 现有 V5 子场景入口切到 `prepare/scene-v6/` 两阶段产线：英文 canonical 元数据/产物/原子写，zh overlay 只按 DB 键并复用受保护 draft/publish；明确 v6 保留为共享引擎，旧中文优先函数退役仅作回归参考，未做真实模型或写入验收 | AI |

## 九之一、纯自动 v6 内容生成脚本契约（2026-12-31 定稿）

- 入口：`package.json` 的 `content:canonical` / `content:overlay` / `test:content-v6`；薄包装 `prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs` 委托 `prepare/scene-v6/cli.ts`。实现集中在 `prepare/scene-v6/`，测试在 `prepare/scene-v6/tests/`。
- 全自动 plan-first：internal `DialoguePlan`（`sceneFacts` + 每交换 `dialogueMode`/`goal`/`factType`/`visibleFacts`/`branchOutcomes`/`roleContract`）→ QA → 单 QA 原子资源 → 条件练习题（1–4 题）→ 独立逐项取证复核。全程无人工参与；prompt 只给原则与角色语义，不堆禁用词表。
- 一致性机制：自包含 `ATOMIC_RESOURCE_SYSTEM`；计划模式逐个 QA 失败隔离并重新索引；条件模式词汇可为空、user_responds 的对方反应必须重写；语义槽名由编译器从类别/框架派生；CO 干扰项由编译器从本 QA 规范 span 派生并经语法证明与同义排除；类型化 `situationSource` / `roleContract` 约束角色归属；计数溢出（alternatives 3→2、acceptedResponses 4→3）做确定性归一化。
- 收敛保护：两级重试（纯格式错误用低温 schema 修复）、共享 `retry.ts`、错误反馈上限 5、条件练习题 16 次调用上限、全局 5 分钟截止、局部语义修复 `repair.ts`（最多 2 QA 一次定向重写，仍过全部门槛）；独立取证复核强制逐字举证与证据形状一次修复。
- 发布边界：脚本默认只产出 `.temp/` 草稿；正式库/产物/overlay 需显式 `--apply`，本次定稿未写正式库。真实复跑统计与过程证据见 `.temp/v5-regeneration-and-overlay-evaluation-20261230.md`。


## 九之二、UI 界面文案多语种扩展（v1.37）

- `src/i18n/locales.ts` 注册 7 种支持语言：zh、en、ja、ko、es、fr、de；`messages/<locale>.json` 与 `messages/<locale>/{auto,catalog,learn,open,practice,reply-intent,runtime,server}.json` 与英文基线 key/占位符严格对齐（5495 叶子字符串，0 key 偏差、0 占位符偏差）。
- 翻译由 `claude-haiku-5-5` 自动完成并逐条校验 ICU/标签占位符，复杂复数 ICU 与品牌专名在不匹配时安全回退英文；内容与 UI 文案两层独立，内容 overlay 仍需发布后才生效。
