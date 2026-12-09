# 语习集 · 文档中心

> 版本: v1.2
> 最后更新: 2026-12-09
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

- 文档按 `00-core`、`01-architecture`、`02-development`、`03-api`、`04-operations`、`05-components`、`tests` 分目录维护。
- 文档头部保留版本、最后更新时间、优先级和阅读时间，便于判断时效。
- 新增或重命名文档时，必须同时更新本页「文档清单」与 [`.trae/rules/project_rules.md`](../.trae/rules/project_rules.md) 第 2.1 节；结构测试会校验三者一致（索引里有、文件不存在 → 死链；文件存在、索引里没有 → 未索引）。
- 每次内容更新请在文末「变更日志」表格中追加一行。
- 图表统一使用 Mermaid 语法，避免 ASCII 图在不同阅读器中错位。
- 更新文档后执行 `pnpm test:docs`（等价于 `node docs/tests/scripts/run-structure-tests.js`），通过率需 ≥ 95%。
- **改造系统前先读文档、改造后同步文档**：这两条写在仓库根目录的 [`AGENTS.md`](../AGENTS.md) 里，包含「哪个目录什么时候必读」「改了什么必须更新哪篇」的对照表，以及三个验证命令（`pnpm verify` / `pnpm check:boundary` / `pnpm test:docs`）。

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.2 | 2026-12-09 | 维护约定补充根目录 `AGENTS.md` 入口与 `pnpm` 形式的验证命令（原命令指向 `temp/` 下的未入库脚本，新克隆仓库跑不了）；上次更新日期随之刷新 | AI |
| v1.1 | 2026-12-09 | 新增「公共组件（05-components）」分类与「要写对话/语音类 UI」角色入口；补齐元信息、文档简介、目录与变更日志（此前缺失导致结构测试失败）；维护约定补充索引一致性与测试命令 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
