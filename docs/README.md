# 语习集 · 文档中心

> 版本: v1.9
> 最后更新: 2026-12-13
> 优先级: P0
> 阅读时间: 8分钟

---

## 文档简介

面向开发者的项目文档导航。按角色或任务快速找到需要的文档；同时承担「文档索引」职责——本页列出的每一篇都必须真实存在，新增文档也必须同时出现在这里与 `.trae/rules/project_rules.md` 第 2.1 节。

---

## 按角色快速入口

| 你的角色 / 目标 | 推荐阅读顺序 |
|----------------|--------------|
| 刚加入项目，想跑起来 | [快速开始](./00-core/core-quickstart-v1.0.md) → [项目概述](./00-core/core-project-overview-v1.0.md) |
| 想理解系统怎么设计 | [项目概述](./00-core/core-project-overview-v1.0.md) → [技术栈详解](./01-architecture/arch-tech-stack-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) → [数据库设计](./01-architecture/arch-database-schema-v1.0.md) |
| 要写业务代码 | [编码规范](./02-development/dev-coding-standards-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) |
| 要写对话/语音类 UI | [公共组件与共享能力](./05-components/ui-shared-components-v1.0.md) → [编码规范](./02-development/dev-coding-standards-v1.0.md) |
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
- [子场景学习过程产品方案](./00-core/prod-subscene-learning-v1.0.md) — 从零设计的「一个子场景怎样被学会」：三层架构（内容/引擎/体验）、Objective 语料包四件套、掌握度三维模型、活动库与四步验收
- [子场景学习 · 一页看懂](./00-core/prod-subscene-learning-onepage-v1.0.md) — 产品到底长什么样：界面不变量（只有三样东西）、6 分钟时间轴、目标贯穿对比、11 屏原型清单
- [子场景学习通用流程 v3.0（最终方案）](./00-core/prod-subscene-learning-final-v1.0.md) — **最终方案**：5 步主干 × 4 道判定关卡、三元组判定模型（DNF + 四态 + 指代约束）、四类场景只改声明、3/10 分钟两档与砍序、重算的账、一周验证 5 条通过线

### 架构（01-architecture）

- [数据库设计](./01-architecture/arch-database-schema-v1.0.md) — 8 张表结构与 ER 关系图（含 topics 主题层）、JSONB 字段格式、查询示例与索引设计
- [项目结构](./01-architecture/arch-project-structure-v1.0.md) — 目录划分、命名规范、Server/Client 组件选择指南
- [技术栈详解](./01-architecture/arch-tech-stack-v1.0.md) — 前后端技术、存储、AI 与语音服务及选型理由

### 开发（02-development）

- [编码规范](./02-development/dev-coding-standards-v1.0.md) — 命名、文件组织、TypeScript、错误处理与注释规范

### API（03-api）

- [API接口文档](./03-api/api-endpoints-v1.0.md) — 全部接口（含主题API）的请求/响应格式、错误码与使用示例

### 运维（04-operations）

- [部署流程](./04-operations/ops-deployment-v1.0.md) — 架构图、环境配置、Vercel 部署、数据库迁移与回滚
- [故障排查](./04-operations/ops-troubleshooting-v1.0.md) — 环境、依赖、数据库、API、AI、音频与部署问题的解决方案

### 公共组件（05-components）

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

- [数据库设计](./01-architecture/arch-database-schema-v1.0.md)：8 表 ER 关系图、场景分类饼图
- [项目概述](./00-core/core-project-overview-v1.0.md)：技术架构图、AI 对话流程图
- [部署流程](./04-operations/ops-deployment-v1.0.md)：部署架构分层图、部署流程图

---

## 维护约定

- 文档按 `00-core`、`01-architecture`、`02-development`、`03-api`、`04-operations`、`05-components`、`06-review`、`tests` 分目录维护。
- `06-review/` 与其余目录定位不同：它是**给 AI 评审的判定基线**。原则问「什么算好架构」，清单问「旧坑回来没有」，两者必须成对维护——清单条目必须挂靠真实存在的 `P-xx`，由 `node scripts/contract-lint.mjs` 强制检查；补充说明性内容请写回对应主题文档，不要往契约里堆散文。
- 文档头部保留版本、最后更新时间、优先级和阅读时间，便于判断时效。
- 新增或重命名文档时，必须同时更新本页「文档清单」与 `.trae/rules/project_rules.md` 第 2.1 节（深度规范，见 [AGENTS.md](../AGENTS.md) 第一节）；结构测试会校验三者一致（索引里有、文件不存在 → 死链；文件存在、索引里没有 → 未索引）。
- 每次内容更新请在文末「变更日志」表格中追加一行。
- 图表统一使用 Mermaid 语法，避免 ASCII 图在不同阅读器中错位。
- 更新文档后执行 `pnpm test:docs`（等价于 `node docs/tests/scripts/run-structure-tests.js`），通过率需 ≥ 95%。
- **改造系统前先读文档、改造后同步文档**：这两条写在仓库根目录的 [`AGENTS.md`](../AGENTS.md) 里，包含「哪个目录什么时候必读」「改了什么必须更新哪篇」的对照表，以及三个验证命令（`pnpm verify` / `pnpm check:boundary` / `pnpm test:docs`）。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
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
