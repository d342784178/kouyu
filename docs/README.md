# 语习集 · 文档中心

> 面向开发者的项目文档导航。按角色或任务快速找到需要的文档。

---

## 按角色快速入口

| 你的角色 / 目标 | 推荐阅读顺序 |
|----------------|--------------|
| 刚加入项目，想跑起来 | [快速开始](./00-core/core-quickstart-v1.0.md) → [项目概述](./00-core/core-project-overview-v1.0.md) |
| 想理解系统怎么设计 | [项目概述](./00-core/core-project-overview-v1.0.md) → [技术栈详解](./01-architecture/arch-tech-stack-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) → [数据库设计](./01-architecture/arch-database-schema-v1.0.md) |
| 要写业务代码 | [编码规范](./02-development/dev-coding-standards-v1.0.md) → [项目结构](./01-architecture/arch-project-structure-v1.0.md) |
| 要对接接口 | [API接口文档](./03-api/api-endpoints-v1.0.md) → [数据库设计](./01-architecture/arch-database-schema-v1.0.md) |
| 要发布上线 | [部署流程](./04-operations/ops-deployment-v1.0.md) → [故障排查](./04-operations/ops-troubleshooting-v1.0.md) |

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

- 文档按 `00-core`、`01-architecture`、`02-development`、`03-api`、`04-operations`、`tests` 分目录维护。
- 文档头部保留版本、最后更新时间、优先级和阅读时间，便于判断时效。
- 每次内容更新请在文末「变更日志」表格中追加一行。
- 图表统一使用 Mermaid 语法，避免 ASCII 图在不同阅读器中错位。
