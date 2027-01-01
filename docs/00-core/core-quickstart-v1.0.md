# 语习集 - 快速开始

> 版本: v1.3
> 最后更新: 2027-01-01
> 优先级: P0
> 阅读时间: 15分钟

---

## 文档简介

本文档指导您快速搭建语习集项目的开发环境，并在本地运行项目。

---

## 目录

- [环境要求](#环境要求)
- [安装步骤](#安装步骤)
- [配置环境变量](#配置环境变量)
- [启动项目](#启动项目)
- [验证安装](#验证安装)
- [常见问题](#常见问题)

---

## 环境要求

### 必需软件

| 软件 | 版本 | 说明 |
|------|------|------|
| Node.js | >= 18.0 | JavaScript运行时 |
| pnpm | >= 8.0 | 包管理器 |
| Git | >= 2.0 | 版本控制 |

### 验证环境

```bash
# 检查Node.js版本
node -v

# 检查pnpm版本
pnpm -v

# 检查Git版本
git -v
```

---

## 安装步骤

### 1. 克隆项目

```bash
git clone <repository-url>
cd kouyu
```

### 2. 安装依赖

```bash
pnpm install
```

### 3. 配置环境变量

```bash
cp .env.example .env.local
```

编辑 `.env.local` 文件，填写必要的环境变量。

---

## 配置环境变量

### 必需配置

```env
# 数据库
DATABASE_URL=postgresql://username:password@host/database?sslmode=require

# AI服务
GLM_API_KEY=your_glm_api_key
GLM_API_URL=https://open.bigmodel.cn/api/paas/v4/chat/completions
GLM_MODEL=glm-4-flash

# 音频存储
NEXT_PUBLIC_COS_BASE_URL=https://your-bucket.cos.ap-region.myqcloud.com

# Azure语音
AZURE_SPEECH_KEY=your_azure_speech_key
AZURE_SPEECH_REGION=your_region

# 登录认证（0011 接入邮箱 OTP + Google）
BETTER_AUTH_SECRET=至少32字符随机串
BETTER_AUTH_URL=http://localhost:3000
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
RESEND_API_KEY=re_your_resend_api_key
AUTH_EMAIL_FROM=Yu Xi Ji <no-reply@your-domain.example>
```

> 本地首次拉取含登录迁移的代码后，先执行 `node scripts/apply-migration.mjs drizzle/0011_auth.sql` 创建 `auth_*` 认证/限流表并给 `users` 补 `email/email_verified/image`（幂等；回滚脚本 `drizzle/0011_auth.down.sql`）。不配置 Google 变量时登录页自动隐藏 Google 按钮；未配置 Resend 变量时发送验证码会显式提示失败（不会静默假装已发送）。

### 获取配置值

| 配置项 | 获取方式 |
|--------|----------|
| `DATABASE_URL` | [Neon控制台](https://console.neon.tech) |
| `GLM_API_KEY` | [智谱AI开放平台](https://open.bigmodel.cn) |
| `NEXT_PUBLIC_COS_BASE_URL` | [腾讯云COS控制台](https://console.cloud.tencent.com/cos) |
| `AZURE_SPEECH_KEY` | [Azure门户](https://portal.azure.com) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | [Google Cloud Console](https://console.cloud.google.com/apis/credentials)（OAuth 2.0 Web Client；回调地址 `http://localhost:3000/api/auth/callback/google`） |
| `RESEND_API_KEY` | [Resend](https://resend.com/api-keys)（免费额度 3,000 封/月、100 封/天，需验证发件域名） |
| `BETTER_AUTH_SECRET` | 随机生成 ≥32 字符（如 `openssl rand -base64 32`） |

---

## 启动项目

### 开发模式

```bash
pnpm dev
```

项目将在 `http://localhost:3000` 启动。

### 生产模式

```bash
pnpm build
pnpm start
```

---

## 验证安装

### 检查点1: 首页访问

访问 `http://localhost:3000`，确认能看到首页。

### 检查点2: 场景列表

访问 `http://localhost:3000/scene`，确认能加载场景列表。

### 检查点3: 数据库连接

```bash
# 测试数据库连接（查询场景数量，能返回结果即表示连通）
curl http://localhost:3000/api/scenes | head -c 200
```

### 检查点4: API测试

```bash
# 测试场景API
curl http://localhost:3000/api/scenes
```

---

## 常见问题

### Q1: 安装依赖失败？

**A:** 尝试以下步骤：
1. 清除缓存: `pnpm store prune`
2. 删除node_modules: `rm -rf node_modules`
3. 重新安装: `pnpm install`

### Q2: 数据库连接失败？

**A:** 检查：
1. `DATABASE_URL` 格式是否正确
2. 数据库服务是否运行
3. 网络连接是否正常
4. SSL配置是否正确

### Q3: AI服务调用失败？

**A:** 检查：
1. `GLM_API_KEY` 是否正确
2. API额度是否充足
3. 网络连接是否正常

### Q4: 音频播放失败？

**A:** 检查：
1. `NEXT_PUBLIC_COS_BASE_URL` 配置
2. 音频文件是否存在
3. 浏览器控制台是否有错误

---

## 下一步

- [项目概述](./core-project-overview-v1.0.md) - 了解项目详情
- [编码规范](../02-development/dev-coding-standards-v1.0.md) - 开始开发
- [API文档](../03-api/) - 调用接口

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.3 | 2027-01-01 | 登录一期（0011）：新增 `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` / `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `RESEND_API_KEY` / `AUTH_EMAIL_FROM` 环境变量与获取方式、本地 `0011_auth.sql` 执行说明与 Google 未配置/Resend 未配置的显式行为；版本头同步到 v1.3（前次 v1.2 变更日志漏更版本头） | AI |
| v1.2 | 2026-12-12 | 场景列表检查点路径改为真实路由 `/scene`（原 `/scene-list` 不存在）| AI |
| v1.1 | 2026-12-07 | 修正数据库连接检查命令，改用可直接执行的 API 探测方式 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
