# 语习集 · 文档中心

> 版本: v2.67
> 最后更新: 2027-01-02
> 优先级: P0
> 阅读时间: 8分钟

---

## 文档简介

面向开发者的项目文档导航。按角色或任务快速找到需要的文档；同时承担「文档索引」职责——本页「文档清单」是唯一索引源：列出的每一篇都必须真实存在，新增文档也必须登记在这里（结构测试直接读本节校验，见 [测试说明](./tests/README.md)）。

---

## 按角色快速入口

| 你的角色 / 目标 | 推荐阅读顺序 |
|----------------|--------------|
| 刚加入项目，想跑起来 | [快速开始](./00-core/core-quickstart-v1.0.md) → [项目概述](./00-core/core-project-overview-v1.0.md) |
| 想理解系统怎么设计 | [项目概述](./00-core/core-project-overview-v1.0.md) → [技术栈详解](./01-architecture/arch-tech-stack-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) → [数据库设计](./01-architecture/arch-database-schema-v1.0.md) |
| 要写业务代码 | [编码规范](./02-development/dev-coding-standards-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) |
| 要写对话/语音类 UI | [交互风格说明](./05-components/ui-interaction-style-v1.0.md) → [公共组件与共享能力](./05-components/ui-shared-components-v1.0.md) → [编码规范](./02-development/dev-coding-standards-v1.0.md) |
| 要对接接口 | [API接口文档](./03-api/api-endpoints-v1.0.md) → [数据库设计](./01-architecture/arch-database-schema-v1.0.md) |
| 要发布上线 | [部署流程](./04-operations/ops-deployment-v1.0.md) → [故障排查](./04-operations/ops-troubleshooting-v1.0.md) |

---

## 目录

- [按角色快速入口](#按角色快速入口)
- [文档清单](#文档清单)
- [图表说明](#图表说明)
- [维护约定](#维护约定)
- [变更日志](#变更日志)

---

## 文档清单

### 核心（00-core）

- [项目概述](./00-core/core-project-overview-v1.0.md) — 背景、目标、核心功能、技术架构与目标用户
- [快速开始](./00-core/core-quickstart-v1.0.md) — 环境搭建、安装配置与本地验证

### 架构（01-architecture）

- [数据库设计](./01-architecture/arch-database-schema-v1.0.md) — 当前 19 张表（14 张业务/统计表 + `content_localizations` + 4 张认证/限流表）的结构与 ER 关系图、迁移 0009 / 0010 收口后的英文 canonical 与 overlay 字段契约、0011 登录与 0012 用量统计/管理员字段、旧列去向、JSONB 格式、查询示例与索引
- [多语言架构设计](./01-architecture/arch-multilingual-i18n-v1.0.md) — 面向开发的当前架构：三轴分离、英语 canonical + overlay、next-intl 路由与消息目录、AI/语音边界、zh / en 已落地现状与第三种语言的准备清单、v6 内容生成流水线（英文 canonical 独立复核、zh overlay 受保护 draft→publish；尚未切库）
- [项目结构](./01-architecture/arch-project-structure-v1.0.md) — 目录划分、命名规范、Server/Client 组件选择指南
- [技术栈详解](./01-architecture/arch-tech-stack-v1.0.md) — 前后端技术、存储、AI 与语音服务及选型理由
- [对话流内核与插件设计](./01-architecture/arch-dialogue-flow-plugin-design-v1.0.md) — Slice 0/1 已实施（对话流内核 + 覆盖/引导插件 + 引导卡试点），Slice 2/3 待评估：内核/插件边界、回合事务与撤销、L3 界面贡献、引导卡与迁移验收

### 开发（02-development）

- [编码规范](./02-development/dev-coding-standards-v1.0.md) — 命名、文件组织、TypeScript、错误处理与注释规范

### API（03-api）

- [API接口文档](./03-api/api-endpoints-v1.0.md) — 全部接口（含主题API）的请求/响应格式、错误码与使用示例

### 运维（04-operations）

- [部署流程](./04-operations/ops-deployment-v1.0.md) — 架构图、环境配置、Vercel 部署、数据库迁移与回滚
- [故障排查](./04-operations/ops-troubleshooting-v1.0.md) — 环境、依赖、数据库、API、AI、音频与部署问题的解决方案

### 公共组件（05-components）

- [交互风格说明文档](./05-components/ui-interaction-style-v1.0.md) — Dawn Chapter 暖纸晨光全站视觉与交互约定：色彩 token、字族字号、布局与悬浮底栏几何、共享原语规格、动效、九条硬约束与 16 屏风格映射
- [公共组件与共享能力清单](./05-components/ui-shared-components-v1.0.md) — L2 语义组件（ChatBubble 家族 / MessageAction / AudioInputBar / CallOverlay）、L3 组合容器（ChatSurface / InputDock / ConversationStage）、L1 Hook（语音识别 / 通话 / 朗读 / 会话 store / 流式回合 / 单句分析 / 重听 / 译文 / 自动滚动）、L0 能力层（speech-player / 队列 / 流式朗读 / SSE / 会话真源 / 单句分析）的签名与复用约定，含分层边界、五条硬性禁止与迁移中目标

### 评审基线（06-review）

- [架构原则](./06-review/arch-review-contract.md) — 给 AI 评审者读的判定基线：21 条 `P-xx` 原则，分结构分层、每层职责、组件原则、维护性设计原则四组，每条含为什么、判定信号、反例与例外；用于评审**没见过的代码**
- [违规清单](./06-review/arch-review-checklist.md) — 37 条 `ARCH-xxx` 具体违规实例，每条挂靠 `P-xx` 原则并标判据、校验方式（脚本/人工/待纳管）与失效条件；用于判定**已知缺陷是否复现**
- [人工确认记录](./06-review/human-confirmations.md) — 评审按现有规则判不出来的项在此确认：写成是非题、给出两种答案的结论、确认后回填清单或原则
- [架构评审流程](./06-review/review-prompt.md) — 固定三段输入（契约 + 记忆检索 + diff）、执行纪律（取证回合成本与并发规则）、判定纪律、输出格式与收尾三选一

### 测试（tests）

- [测试说明](./tests/README.md) — 文档质量测试的运行方法与报告说明

---

## 图表说明

以下文档包含 Mermaid 图表，在支持 Mermaid 的阅读器（GitHub、Typora、VS Code 插件等）中可直接渲染：

- [数据库设计](./01-architecture/arch-database-schema-v1.0.md)：14 表 ER 关系图、场景分类饼图
- [项目概述](./00-core/core-project-overview-v1.0.md)：技术架构图、AI 对话流程图
- [部署流程](./04-operations/ops-deployment-v1.0.md)：部署架构分层图、部署流程图

---

## 维护约定

- 文档按 `00-core`、`01-architecture`、`02-development`、`03-api`、`04-operations`、`05-components`、`06-review`、`tests` 分目录维护。
- `06-review/` 与其余目录定位不同：它是**给 AI 评审的判定基线**。原则问「什么算好架构」，清单问「旧坑回来没有」，两者必须成对维护——清单条目必须挂靠真实存在的 `P-xx`，由 `node scripts/contract-lint.mjs` 强制检查；补充说明性内容请写回对应主题文档，不要往契约里堆散文。
- 文档头部保留版本、最后更新时间、优先级和阅读时间，便于判断时效。
- 新增或重命名文档时，只需更新本页「文档清单」——它是唯一索引源，结构测试（`TC-STRUCT-003/004`）直接读本节校验：索引里有、文件却不存在 → 死链；文件存在、清单里没有 → 未索引。
- 每次内容更新请在文末「变更日志」表格中追加一行。
- 图表统一使用 Mermaid 语法，避免 ASCII 图在不同阅读器中错位。
- 更新文档后执行 `pnpm test:docs`（等价于 `node docs/tests/scripts/run-structure-tests.js`），通过率需 ≥ 95%。
- **改造系统前先读文档、改造后同步文档**：这两条写在仓库根目录的 [`AGENTS.md`](../AGENTS.md) 里，包含「哪个目录什么时候必读」「改了什么必须更新哪篇」的对照表，以及三个验证命令（`pnpm verify` / `pnpm check:boundary` / `pnpm test:docs`）。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v2.67 | 2027-01-02 | 三维额度 P0+P1（0014）文档同步：数据库 v2.27、API v2.40、项目结构 v4.10、部署 v1.15；文档清单不增减 | AI |
| v2.66 | 2027-01-02 | 评审修复同步：API v2.39（动态付费路由精确匹配、503 `QUOTA_CHECK_UNAVAILABLE`）、项目结构 v4.9（48 个 route.ts 计数校正） | AI |
| v2.65 | 2027-01-02 | 用户额度控制（0013）：数据库 v2.26、API v2.38（`PATCH /api/admin/users/[id]/quota`、403 `QUOTA_EXCEEDED`）、项目结构 v4.9、部署 v1.14（0013 迁移）；文档清单不增减 | AI |
| v2.64 | 2027-01-02 | 0012 用户付费用量统计与 PC 中文管理后台文档同步：数据库 v2.25（19 表、`user_usage_events`、admin 插件列映射）、API v2.37（3 个 `/api/admin/*`、`/api/translate` 补鉴权、403 `USER_DISABLED`/`ADMIN_FORBIDDEN`）、项目结构 v4.8、技术栈 v1.8、部署 v1.13（0012 迁移与管理员初始化）、公共组件 v1.152（`PageShell wide` 与 `/admin` 视觉契约）；文档清单不增减 | AI |
| v2.63 | 2027-01-02 | 场景学习页 PC 滚轮横滑：新增 L1 `useWheelHorizontalScroll`（边界放行、不拦截缩放/横向手势），项目结构升至 v4.7、公共组件升至 v1.151；文档清单不增减 | AI |
| v2.62 | 2027-01-01 | 登录一期（邮箱 OTP + Google，0011_auth）文档同步：数据库设计 v2.24（表数 18、users 新列与 4 张认证/限流表、`rateLimit.storage='database'`、迁移回滚）、API v2.35/v2.36（`/api/auth/[...all]`、401 `UNAUTHORIZED`、鉴权边界、各个人数据端点错误表、API 层学习/LLM/语音路由全覆盖 `withAuth` 与静态回归守卫）、编码规范 v1.25（身份会话口径 3.5）、项目结构 v4.6（`src/lib/auth/*`、登录页、闸门 layout、`useAuthLogin`、`messages/*/auth.json`）、技术栈 v1.7（better-auth 1.3.34 / resend 6.x）、快速开始 v1.3、部署 v1.12（环境变量与 0011 迁移）；文档清单不增减 | AI |
| v2.61 | 2026-12-31 | 多语言架构升至 v1.37：新增 ja/ko/es/fr/de 的 UI 文案目录并注册语种，key 与占位符全量校验通过 | AI |
| v2.60 | 2026-12-31 | 数据生成脚本统一收敛到 prepare/scene-v6（11 模块 + INDEX.md），架构文档同步目录与索引 | AI |
| v2.59 | 2026-12-31 | 多语言架构升至 v1.35、项目结构升至 v4.2：定稿纯自动 v6 内容生成脚本契约（角色契约、编译器干扰项、计数归一化、共享格式修复与有界局部修复）；文末过程性记录收敛为最终契约 | AI |
| v2.58 | 2026-12-30 | 多语言架构升至 v1.17、项目结构升至 v3.88：补充 Anthropic 稳定请求子集、V5 重试上限与捕获诊断、真实试跑零整套产出及模型身份未认证的边界；文档清单不增减 | AI |
| v2.57 | 2026-12-29 | 多语言架构升至 v1.15：记录 v6 内容生成流水线、命令/环境变量/严格复核协议、写库并发保护（canonical 快照行锁与子场景归属绑定）和未切库边界；项目结构升至 v3.86（新增 prepare/scene-v6、tests/unit/content-v6 与包入口）；文档清单不增减，仅更新索引说明 | AI |
| v2.56 | 2026-12-29 | 多语言架构重排为 v1.13（按当前职责组织、去重、字段级 DDL 归数据库文档）；数据库设计升至 v2.22 并回写本地实库最终结构（14 表、content_localizations、迁移 0009/0010 收口）；索引同步表数与说明，并修复一条旧变更日志缺列 | AI |
| v2.55 | 2026-12-29 | 多语言架构索引更新到 v1.6；关联同步 API v2.30、编码规范 v1.21、项目结构 v3.81 的二轮评审收尾 | AI（复核第二轮独立评审） |
| v2.54 | 2026-12-29 | 多语言架构索引说明更新到 v1.5；关联同步 API v2.29、数据库 v2.20、项目结构 v3.80、编码规范 v1.20 与部署文档的评审修复范围 | AI（复核独立评审修复） |
| v2.53 | 2026-12-28 | 多语言架构文档 v1.3 回写 as-built（zh / en 首批已落地、实测数据与验证、未覆盖项）；索引说明同步为已落地；关联同步数据库/项目结构/API/技术栈/组件/编码规范文档 | AI |
| v2.52 | 2026-12-27 | 新增架构设计评审稿 `arch-multilingual-i18n-v1.0`：三轴分离、英语 canonical + overlay、next-intl 路由、AI/语音边界、本地 v4 数据改造与验证方案；登记文档清单 | AI |
| v2.43 | 2026-12-27 | 逐句精学页三项优化（用户 m02381）：跟读资格按角色分（`isPracticeSentence`：对方句只听、我方句听+跟读）、并列句同级展示（删暖底斜体推荐句）、词区「这句的词与短语」自适应换行；同步 `ui-shared-components` v1.133、`ui-interaction-style` v5.2、`arch-project-structure` v3.71；文档清单不变 | AI |
| v2.44 | 2026-12-27 | 修正逐句精学页视觉重心：按「谁要说」分 focus / reference 两档，我方要开口说的话进 `.focus-paper` 纸白发丝线层，对方句褪为 14px 裸纸面参考；同步 `ui-shared-components` v1.134、`ui-interaction-style` v5.3、`arch-project-structure` v3.72；文档清单不变 | AI |
| v2.45 | 2026-12-27 | 你问屏视觉改三级主次：主句「我该怎么说」独占 `.focus-paper` → 「对方可能这样答」15px → 「换一种说法」13px，组内仍并列无推荐句；同步 `ui-shared-components` v1.135、`ui-interaction-style` v5.4、`arch-project-structure` v3.73；文档清单不变 | AI |
| v2.46 | 2026-12-27 | 精学屏改「材质三分」回补美感并保持三级主次：主句「我该怎么说」裸纸面 24px → 「对方可能这样答」白纸托盘 `.paper-tray` 15.5px → 「换一种说法」桃雾旁注 `.alt-note` 14.5px，组内仍并列无推荐句；同步 `ui-shared-components` v1.136、`ui-interaction-style` v5.5、`arch-project-structure` v3.74；文档清单不变 | AI |
| v2.47 | 2026-12-27 | 精学屏去掉左上「你问 / 你答」角色胶囊，顶栏只留右上「第 x / N 句」进度；同步 `ui-shared-components` v1.137、`ui-interaction-style` v5.6、`arch-project-structure` v3.75；文档清单不变 | AI |
| v2.48 | 2026-12-27 | 精学屏恢复左上墨色「你问 / 你答」角色胶囊，右上保留「第 x / N 句」进度；同步 `ui-shared-components` v1.138、`ui-interaction-style` v5.7、`arch-project-structure` v3.76；文档清单不变 | AI |
| v2.51 | 2026-12-27 | `ops-deployment` v1.8：记录 V5 生产发布流程（库迁移、内容同步、部署与 `--deployment` 冒烟）；文档清单不变 | AI |
| v2.50 | 2026-12-27 | 练习页录音覆盖、底栏「上一题」与去「已答对」、对话页「目标」去下划线；同步 `ui-shared-components` v1.140、`ui-interaction-style` v5.9；文档清单不变 | AI |
| v2.49 | 2026-12-27 | 你问屏三档主次重排为严格单调递减：唯一纸白托盘给「我该怎么说」24px →「对方可能这样答」裸纸 15px →「换一种说法」裸纸 13px，黑底角色胶囊保留；同步 `ui-shared-components` v1.139、`ui-interaction-style` v5.8、`arch-project-structure` v3.77；文档清单不变 | AI |
| v2.42 | 2026-12-27 | `ui-shared-components` v1.132：示范对话英文台词接入 `ClickableText` 支持点词；不新增文档，文档清单不变 | AI |
| v2.41 | 2026-12-27 | `ui-shared-components` v1.131：示范对话 idle 底栏去掉与「播放对话」重复的 44px 播放圆钮；不新增文档，文档清单不变 | AI |
| v2.40 | 2026-12-27 | 将 `demands/交互风格说明文档.md` 迁至 `docs/05-components/ui-interaction-style-v1.0.md` 并纳入文档清单（结构测试 TC-STRUCT-003/004）：补齐元信息、文档简介与目录，修正对内相对路径，角色入口补「交互风格说明」；视觉内容不变 | AI |
| v2.39 | 2026-12-27 | `ui-shared-components` v1.130：示范对话 idle 底栏主按钮改「播放对话」、右侧加「跳过」直达逐句精学；不新增文档，文档清单不变 | AI |
| v2.38 | 2026-12-27 | `ui-shared-components` v1.129：修复 `TimeScale` 大/小刻度错拍（细步长由主步长 / 8 派生）并去掉首页重复的「从第 1 节开始」小字；不新增文档，文档清单不变 | AI |
| v2.37 | 2026-12-27 | 同步评审修补与 HC-002 契约回填：`api-endpoints` v2.27 补 `/api/dictionaries?fresh=1` 绕开 CDN 与 `/review` 200/503 口径、`ui-shared-components` v1.128 补 `useDictionary` 重试通道、`ops-troubleshooting` v1.14 补字典超时不取消底层 fetch 的限制、`human-confirmations` v1.3 与 `arch-review-contract` v2.3 / `arch-review-checklist` v1.4 完成 HC-002 回填；`ReviewStage` 显式失败态与重试、404 归因保留、复盘建议顺序稳定；不新增文档，文档清单不变 | AI |
| v2.36 | 2026-12-26 | 同步本轮性能/体验优化：`arch-project-structure` v3.70、`arch-tech-stack` v1.5、`api-endpoints` v2.26、`ui-shared-components` v1.127、`human-confirmations` v1.2（HC-002 确认）、`ops-troubleshooting` v1.13（DYNAMIC_SERVER_USAGE 排查口径）；首页与 `/train` 改 SSR 首屏取数、目录缓存与纯目录短 CDN 缓存同口径、字典超时静态中文兜底、LLM 流式与取消信号、波形 `scaleY` 与电平节流；不新增文档，文档清单不变 | AI |
| v2.35 | 2026-12-22 | 同步示范对话「只播预生成音频、不做实时 TTS」更正：`ui-shared-components` 升至 v1.88（删除 `ensureSpeechUrl` / `preparing` / 下一句 TTS 预热；无 `audioUrl` 的句子停留后跳过且不渲染音频按钮；测试断言 3 个按钮 + 源码禁止实时合成）、`arch-project-structure` 升至 v3.63（`/demo` 路由说明同步）；文档清单不变 | AI |
| v2.34 | 2026-12-22 | 同步示范对话页音频轮播去噪：`ui-shared-components` 升至 v1.87（气泡内撤掉「播放中」状态条与打字指示、每句音频按钮改挂 `BubbleShell` `actions` 插槽并复用 `MessageAction tone="audio"`、无录音句按文本现合成）、`arch-project-structure` 升至 v3.62（`/demo` 路由说明同步）；文档清单不变 | AI |
| v2.33 | 2026-12-20 | 同步对话流内核与引导卡试点落地：设计文档状态由「设计草案（待实施）」改为「Slice 0/1 已实施、Slice 2/3 待评估」并补实施偏差与变更日志；`api-endpoints` v2.22（done 增 `goalAchieved/exhausted/finishReason`、`nextFocus` 可空语义）、`ui-shared-components` v1.71（flow 内核/插件、L1 新 Hook、L3 贡献与观察包装、引导卡）、`arch-project-structure` v3.49（新目录/文件职责）；文档清单登记说明同步 | AI |
| v2.32 | 2026-12-20 | 新增架构设计草案「对话流内核与插件设计」（`arch-dialogue-flow-plugin-design-v1.0.md`）：内核/插件分层、轮次事务与撤销、强类型插件协议、L3 界面贡献与滚动、引导卡端到端、服务端 done/terminal/nextFocus 契约、能力归属与 Slice 0–3 迁移验收；文档清单登记该草案，状态标注为已定方向待实施 | AI |
| v2.31 | 2026-12-20 | 同步逐句精学页句级跟读数据层（`ui-shared-components` 升至 v1.70、`arch-project-structure` 升至 v3.48）：v1.69/v3.47 登记 `StudySentence` / `studySentenceKey` / `LearningCard.sentences` / `practiceKey`；v1.70/v3.48 按用户选定 B 方向落地页面内 `PracticeControls`（每句无底色喇叭 icon + 「麦克风 icon + 跟读」文字按钮，覆盖五种句位）、撤掉 `SpeakingPracticeTrigger` / `PassedBanner` / `passedResults`、跟读结果暂不保存且每次重开面板从零开始、底栏固定为圆形返回 + 蓝色主按钮（下一句 / 完成本节）并与全局 80px `BottomNav` 分层共存；校正 `/learn` 路由、组件表、关键文件索引、`PracticeControls` aria/音频降级与重挂口径、删除已不存在的「回看示范对话」链接描述，并修正 v1.68 旧入口/通过态分流的当前态措辞；文档清单不变 | AI |
| v2.30 | 2026-12-20 | 同步逐句精学页跟读入口调整：`ui-shared-components` 升至 v1.68（`SpeakingPracticeTrigger` 改为句内轻量描边胶囊，`user_asks` 贴「我该怎么说」标题行右端、`user_responds` 贴首选回应浅蓝卡顶部左端；吸底栏只做翻句导航，未通过时右侧为轻量文字「下一句」/「跳过」，通过或无跟读内容时才出现蓝色主按钮；卡片加 `scrollbar-hide` + `overflow-x-hidden` 修复右侧圆角被裁），`arch-project-structure` 升至 v3.46（路由说明、组件表、关键文件索引同步） | AI |
| v2.29 | 2026-12-20 | 同步逐句精学页内容重排：`arch-project-structure` 升至 v3.45（新增 L2 公共跟读面板 `components/practice/SpeakingPracticeSheet.tsx` 与 L0 结果口径 `lib/scene-learning/practice-result.ts`，删除已被取代的 `SpeakingPracticeEmpty.tsx` 与无引用的 `SpeakingPractice.tsx`；目录树、组件表、关键文件索引与 `/learn` 路由说明同步）、`ui-shared-components` 升至 v1.67（公共跟读面板与结果口径契约、`useSpeechRecognition` 直调点 3 处、逐句精学页 v1.67 重排说明）；文档清单不变 | AI |
| v2.28 | 2026-12-19 | 同步语言资源下沉到 `qa_pairs`（迁移 0007 / 0008）与学习页逐句精学：`arch-database-schema` 升至 v2.10（qa_pairs 新增 `vocabulary` / `alternatives`、删除 sub_scenes 旧两列、迁移回填与新示例）、`api-endpoints` 升至 v2.20（子场景计数改 `vocabularyCount` / `alternativeCount`、qa 内联逐句资源、补 practice-content 文档、重写 review 参考句口径）、`arch-project-structure` 升至 v3.39（新增 `learning-stage-model.ts` 与单测、迁移 0007/0008、V5 生成/导入脚本与目录树更新）、`ui-shared-components` 升至 v1.64（新增「逐句精学页」章节、逻辑层与 `SpeakingPracticeEmpty` 新契约、示范对话新口径）、`ops-deployment` 升至 v1.6（补 0007/0008 迁移顺序与回填说明）；文档清单不变，仅修正文档中心里数据库表数 12 → 13 | AI |
| v2.27 | 2026-12-16 | 大纲页学习路线简化（只显示子场景简介，点击进对话页而非展开），新增示范对话路由；沉淀到 `arch-project-structure` v3.24（路由）与 `05-components` v1.59（音频驱动对话页规格）；不新增文档，文档清单不变 | AI |
| v2.26 | 2026-12-16 | 同步 V5 产物目录去冗余后缀（-v5 → 无后缀，同目录按 sceneId 区分）；`arch-project-structure` 升至 v3.23；不新增文档，文档清单不变 | AI |
| v2.25 | 2026-12-16 | 同步 V5 生成脚本优化（自适应数量 + 段间确定性锚定 + A2 门槛）；`arch-project-structure` 升至 v3.22；不新增文档，文档清单不变 | AI |
| v2.24 | 2026-12-16 | 同步 V4 子场景生成脚本移除（脚本/单测/fixture/spec），`arch-project-structure` 升至 v3.21；不新增文档，文档清单不变 | AI |
| v2.23 | 2026-12-16 | 清理 `prepare/scene-v4/data/` 下未上线的 2026-12-16 v5 候选（`sub-scenes-v5/`、`practice-questions-v5/`）与 `*-failures.json`、`regenerate-v5-progress.json`；同步 `arch-project-structure` v3.20，数据表改为「按需生成、当前未保留」 | AI |
| v2.22 | 2026-12-16 | 移除研发过程文档 `00-core/prod-scene-content-model-v5.0.md`（移至 `.temp/`）：docs 只保留架构文档；其可长期复用的内容已沉淀到 `arch-database-schema` v2.5（三层职责、能派生不存储、离线生成、判定归属）与 `arch-project-structure` v3.19（场景数据双目录与运行时只读边界） | AI |
| v2.21 | 2026-12-16 | `prepare/scene/` 按内容模型拆为两套目录：旧 V9 链路保留（只读数据 + 486 个旧练习题 + 音频）；V5 语言资源/出题/校验/导入与 V4/V5 子场景生成脚本及产物迁至 `prepare/scene-v4/`，两套同名 `generate-practice-questions.js` 分属不同目录；同步 `arch-project-structure` v3.19、`prod-scene-content-model` V5.17，新增 `prepare/scene-v4/README.md` | AI |
| v2.20 | 2026-12-16 | 新增正式 V4 子场景生成脚本 `generate-sub-scenes-v4.cjs`（spec 驱动 / 并发 / 检查器回归单测），同步 `arch-project-structure` v3.17；不新增文档，文档清单不变 | AI |
| v2.19 | 2026-12-14 | `getAudioUrl` 按来源分流：外部完整 URL（有道 CDN）浏览器直连、自有 COS 相对路径走服务端代理，学习页词汇发音随之直连有道；同步 `05-components` v1.58、`arch-project-structure` v3.16、`prod-scene-content-model` V5.16 | AI |
| v2.18 | 2026-12-14 | 单词发音改走有道词典 CDN：`lib/audioUrl.ts` 新增 `buildYoudaoAudioUrl`（拼链接收口），`playWord` 直连播放、无 TTS 兜底，例句保留 TTS；同步 `05-components` v1.57、`arch-project-structure` v3.15、`prod-scene-content-model` V5.15 | AI |
| v2.17 | 2026-12-14 | 练习答题三视图按用户选定的 **A 单卡流** 落地：整题一张白卡 + 1px 分隔线分段（听力播放条与选项行式化、判定长在卡内、产出六段同构、语音输入行式、操作栏 `mt-auto` 贴底）；未换设计风格，只重排内容层级。`05-components` §20.6 规格表同步更新（v1.56） | AI |
| v2.16 | 2026-12-14 | 练习答题三视图（听力 / 产出 / 已答反馈）按信息层级重设计：选项加序号三态圆标、反馈卡改白底描边、操作栏按钮同高同圆角、空槽由 `___` 改虚线「待填」、提示改左竖线批注、题头改分段进度、播放占位改居中大播放键；`05-components` §20.6 新增「答题三视图的视觉规格」表 | AI |
| v2.15 | 2026-12-14 | 四个练习相关页面按 A 方向统一重设计并落地：角色选择（渐变场景卡 + 分段难度 + 底部单按钮）、对话练习（点阵轮次进度 + 「轮到你说了」提示卡）、逐句跟读（对方台词放大、首条回应主选高亮、底栏横向并排）、复盘（分数卡 + 逐题三态列表）；修复逐句跟读底部 `pb-32`+`spacer` 叠出近 200px 空白；`05-components` 新增「四屏统一视觉语言」与「吸底栏与滚动容器的两条硬约束」 | AI |
| v2.14 | 2026-12-14 | 练习结果页按设计稿重做（A「成绩单」方向）：分数占最大字号 + 70% 刻度画在进度条上、未通过/通过分两组、未通过题展开「你的回答 / 可以这样说」、两个出口横向并排（未达门槛主按钮置灰不隐藏）、完成态收起页头与题号进度；`00-core` 新增 7.2.1 结果页五条设计与反例、`05-components` §20.6 补结果页装配三条约束 | AI |
| v2.13 | 2026-12-14 | 练习页按两份评审（通用 UI + 英语讲师）整改并同步文档：新增 L0 `src/lib/scene-learning/practice-guidance.ts`（槽位中文名 / 按真值过滤候选词 / 角色卡 / 判定理由去内部词）；练习页改为角色卡前置、反馈保留原话可「提交修改」、听力首答后才显原文且可重听重选、操作栏吸底 + 切题回顶、完成页可行动反馈、无障碍补齐；`05-components` 新增 §20.6 装配规范、`00-core` V5.12 新增 7.2.2 题库通病防线（`validate-practice-questions.js` 增 5 条规则，只对 `prepare/` 数据生效，不改后端判定） | AI |
| v2.12 | 2026-12-14 | 音频层重构并同步文档：删除 `useAudio` / `useSceneAudio` / `useVocabSpeech`，新增 L1 `useAudioPlayback`（url/tts 两种来源、全局互斥、loading/playing 阶段、失败可重试）与 L2 `AudioButton`（四态 + 播放动画）；**取消录音 404 自动 TTS 兜底**；`05-components` §20/§20.5 与 §21 契约、`01-architecture` hooks 表、`04-operations` Q25、`00-core` V5.11 同批更新 | AI |
| v2.11 | 2026-12-14 | 音频兜底落地并补文档：新增 L1 `useSceneAudio`（录音 404 时用服务器 TTS 兜底，`PracticeStage` / `LearningStage` 已接入，记六条不变量）；`useVocabSpeech` 补 `stop()`；`04-operations` 新增 Q25（音频 404 与「按钮点了不灭」的两种根因）与 Q26（dev 的 `.next` 陈旧导致改了不生效、禁止双 dev） | AI |
| v2.10 | 2026-12-14 | 文档同步到代码真实状态（评审 B-4）：①「数据库设计」简介与「图表说明」的表数 8 → **12**（`schema.ts` 实际 12 张 pgTable；旧计数既漏了 users / vocabulary / user_vocab，又算进了已 DROP 的 `sub_scene_practice_questions`）；② 简介补两张练习表（`practice_questions` / `practice_attempts`）；③ 同批同步：数据库设计 v2.4（删已删除表与两个已 DROP 列、补两节新表）、API 文档 v2.16（新增练习判定与作答明细两个端点）、场景内容模型 V5.10（`practice.ts` 引用改为现有实现、`useVocabSpeech`） | AI |
| v2.9 | 2026-12-14 | 文档索引源收敛为唯一真源：`.trae/rules/project_rules.md` 已随 24c14ca 删除，结构测试 TC-STRUCT-003/004 与内容测试改读本页「文档清单」，提取逻辑同时支持编号表格与列表两种写法；`.trae` 的其余 8 处引用（AGENTS.md、README.md、project-structure、ui-shared、checklist）一并更正。结构测试通过率 90% → 100% | AI |
| v2.8 | 2026-12-14 | 词表发音改走服务器 TTS（useVocabSpeech 取代 useSpeechSynthesis，与词卡同一声源）；确认 vocabulary 无 audioUrl 列、ECDICT 源 audio 列全空 | AI |
| v2.7 | 2026-12-14 | 「场景内容模型与练习体系 V5」升至 V5.7：学习页拆成「词汇/句型」「逐句跟读（每组一屏）」两屏；练习题标注本节词汇；新增 useSpeechSynthesis 与 word-hint | AI |
| v2.6 | 2026-12-14 | 「场景内容模型与练习体系 V5」升至 V5.6：大纲页示范对话内嵌进环节卡片（去掉重复区块），学习页核心表达默认展开并分「第 1 步 / 第 2 步」 | AI |
| v2.5 | 2026-12-13 | 「场景内容模型与练习体系 V5」升至 V5.5：大纲页重排为「学习路线」（顶部进度 + 继续上次、卡片状态与代表台词、示范对话按环节切换/只看我的台词），进度派生抽为 scene-progress.ts 并补单测 | AI |
| v2.4 | 2026-12-13 | 「场景内容模型与练习体系 V5」升至 V5.4：第 6 步 scene 级示范对话 / 大纲落地（`demo-dialogue.ts` 纯派生，无 `followUps` 不编台词，第三人称旁白转「你」视角），大纲页新增折叠区与环节目标文案 | AI |
| v2.3 | 2026-12-13 | 「场景内容模型与练习体系 V5」升至 V5.3：新增第七章「前端改动」，列 F1–F8 八处影响面并附文件行号取证（PracticeStage 重写为三新题型 + 提示级别/重试计数 + 作答落库；LearningStage 改 `dialogueMode` 判定并加三档语言资源区；大纲页加进度与资源摘要；scene 级练习改派生数据源并复用 `useCoverageLedger`）| AI |
| v2.2 | 2026-12-13 | 「场景内容模型与练习体系 V5」升至 V5.2：结构重写为单一线性叙事（结论 → 问题 → 目标模型 → 关键决策 → 变更清单 → scene 层补全 → 实施步骤 → 验收 → 不做的事），把散落的理由集中为 10 条「问题→选择→理由」决策，删除重复段落与 12 处交叉引用 | AI |
| v2.1 | 2026-12-13 | 「场景内容模型与练习体系 V5」升至 V5.1：按「数据全部清空重建、不做字段与历史数据兼容」改写——练习题整表删除改建 `practice_questions`（`qaId` NOT NULL 外键 / `level` NOT NULL / `order` 唯一索引）+ `practice_attempts`；三题型定为 LISTENING / CONTROLLED_OUTPUT / FREE_OUTPUT 并给出内容契约；新增出题管线与 9 条自动校验规则；删除 `practice.ts` 运行时拼题、API 改名垫片、`learnRequirement`、`practice_content_cache` 与 636 个旧题目文件 | AI |
| v2.0 | 2026-12-13 | 新增「场景内容模型与练习体系 V5」（`00-core/prod-scene-content-model-v5.0.md`）：修正 V4 与真实数据的层级错配（V4 `subScene`→真实 `scene`、`communicationMoves`→真实 `sub_scene`）、确立「能派生不存储」原则、练习题重建为 LISTENING/CONTROLLED_OUTPUT/FREE_OUTPUT 三类、语言资源主真源下沉 sub_scene、新增 `practice_attempts` 表、scene 级目标判定复用 `buildRubric` 改为 `buildSceneRubric` | AI |
| v1.9 | 2026-12-13 | 新增「子场景学习通用流程 v3.0（最终方案）」（`00-core/prod-subscene-learning-final-v1.0.md`）：5 步主干 × 4 道判定关卡、三元组判定模型（DNF + 四态 + 指代约束）、四类场景只改声明、3/10 分钟两档与砍序、重算的账、一周验证 5 条通过线；配套原型 `demands/原型图/subscene-learning-v3.html`（一条流程跑四类真实场景）；AGENTS.md 目录树同步 | AI |
| v1.8 | 2026-12-12 | 新增「子场景学习 · 一页看懂」（`00-core/prod-subscene-learning-onepage-v1.0.md`）与配套可交互原型 `demands/原型图/subscene-learning-v1.html`（11 屏，真实文案）；补充 PROD 类文档的「原理 / 形态」分工说明 | AI |
| v1.7 | 2026-12-12 | 新增「子场景学习过程产品方案」（`00-core/prod-subscene-learning-v1.0.md`）：以专业教师/学习者双视角从零设计学习过程，含三层架构、Objective 定义与语料包四件套、掌握度与调度、活动库、与现方案九维差异、四步落地验收 | AI |
| v1.6 | 2026-12-12 | 06-review 计数与描述同步：违规清单 35 → 37 条（ARCH-036/037 加入后未回改）；`review-prompt.md` 描述补「执行纪律（取证回合成本与并发规则）」一节——该节把 2026-12-12 单词功能评审的实测开销（39 回合中 27 回合串行 grep，占 96% 耗时）沉淀为三条硬纪律 | AI |
| v1.5 | 2026-12-12 | 06-review 基线按本轮架构调整同步：原则 20→21（新增 P-21 异步结果必须带身份与时效），清单 34→35（新增 ARCH-035 异步结果必须带身份与时效）；新增 `human-confirmations.md`（判不出来的项转为人工确认：写成是非题、给两向结论、确认后回填清单/原则），评审流程与自检脚本同步 | AI |
| v1.4 | 2026-12-12 | 06-review 重构为「原则 + 清单」双文件：`arch-review-contract.md` 改为 20 条架构原则，新增 `arch-review-checklist.md` 收纳原 27 条实例并挂靠 `P-xx`；维护约定与自检说明同步 | AI |
| v1.3 | 2026-12-12 | 新增「评审基线（06-review）」分类：`arch-review-contract.md`（27 条可判定规则）与 `review-prompt.md`（固定评审流程）；维护约定补充该目录的定位与自检命令 | AI |
| v1.2 | 2026-12-09 | 维护约定补充根目录 `AGENTS.md` 入口与 `pnpm` 形式的验证命令（原命令指向 `temp/` 下的未入库脚本，新克隆仓库跑不了）；上次更新日期随之刷新 | AI |
| v1.1 | 2026-12-09 | 新增「公共组件（05-components）」分类与「要写对话/语音类 UI」角色入口；补齐元信息、文档简介、目录与变更日志（此前缺失导致结构测试失败）；维护约定补充索引一致性与测试命令 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
