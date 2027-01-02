# 语习集 - 技术栈详解

> 版本: v1.8
> 最后更新: 2027-01-02
> 优先级: P1
> 阅读时间: 15分钟

---

## 文档简介

本文档详细介绍语习集项目的技术栈选型、依赖版本及环境配置，帮助开发者理解技术决策背后的原因。

---

## 目录

- [技术栈概览](#技术栈概览)
- [前端技术](#前端技术)
- [后端技术](#后端技术)
- [数据存储](#数据存储)
- [AI与语音](#ai与语音)
- [开发工具](#开发工具)
- [选型理由](#选型理由)

---

## 技术栈概览

```
┌─────────────────────────────────────────────────────────────┐
│                        前端层                                │
│  Next.js 14 + React 18 + TypeScript + Tailwind CSS         │
└─────────────────────────────────────────────────────────────┘
                              │
┌─────────────────────────────────────────────────────────────┐
│                        API层                                 │
│  Next.js API Routes + Drizzle ORM                          │
└─────────────────────────────────────────────────────────────┘
                              │
┌─────────────────────────────────────────────────────────────┐
│                        数据层                                │
│  PostgreSQL (Neon) + 腾讯云 COS + Vercel Blob              │
└─────────────────────────────────────────────────────────────┘
                              │
┌─────────────────────────────────────────────────────────────┐
│                        AI服务层                              │
│  GLM-4-Flash + NVIDIA 多场景模型 + Azure Speech SDK        │
└─────────────────────────────────────────────────────────────┘
```

---

## 前端技术

### 核心框架

| 技术 | 版本 | 用途 | 文档 |
|------|------|------|------|
| Next.js | 14.2.15 | React框架，App Router模式 | [官方文档](https://nextjs.org/docs) |
| React | ^18 | UI库 | [官方文档](https://react.dev) |
| TypeScript | ^5 | 类型安全 | [官方文档](https://www.typescriptlang.org) |

### UI与样式

| 技术 | 版本 | 用途 | 说明 |
|------|------|------|------|
| Tailwind CSS | 3.4.14 | 原子化CSS框架 | 快速构建响应式界面 |
| Framer Motion | 12.34.0 | 动画库 | 流畅的交互动画 |
| Lucide React | ^0.575.0 | 图标库 | 统一的图标系统 |
| FontAwesome Free | ^7.1.0 | 图标库 | 仅 `/test` 页局部引入（`src/app/test/ClientComponent.tsx`），已从根 `layout.tsx` 移除全站 CSS import，避免全站首屏多载一份图标样式 |

### 关键依赖

```json
{
  "next": "14.2.15",
  "react": "^18",
  "react-dom": "^18",
  "typescript": "^5",
  "tailwindcss": "^3.4.14",
  "framer-motion": "^12.34.0",
  "lucide-react": "^0.575.0",
  "@fortawesome/fontawesome-free": "^7.1.0"
}
```

---

## 后端技术

### 核心框架

| 技术 | 版本 | 用途 | 说明 |
|------|------|------|------|
| Next.js API Routes | 14.2.15 | API服务 | 内置API路由，无需单独后端 |
| Drizzle ORM | ^0.45.1 | 数据库ORM | 类型安全，轻量级 |
| Drizzle Kit | ^0.31.8 | 数据库工具 | 迁移和生成工具 |

### 数据库

| 技术 | 版本 | 用途 | 说明 |
|------|------|------|------|
| PostgreSQL | - | 关系型数据库 | Neon Serverless |
| @neondatabase/serverless | ^1.0.2 | 数据库连接 | Serverless优化 |

### 关键依赖

```json
{
  "drizzle-orm": "^0.45.1",
  "drizzle-kit": "^0.31.8",
  "@neondatabase/serverless": "^1.0.2",
  "better-auth": "1.3.34",
  "resend": "^6.51.3"
}
```

### 登录与认证（0011 新增）

| 技术 | 版本 | 用途 | 说明 |
|------|------|------|------|
| better-auth | 1.3.34（精确锁） | 认证框架（邮箱 OTP + Google OAuth + 会话 + 限流 + Drizzle adapter） | MIT；内置 `emailOTP` 插件与 `google` social provider；1.3.34 无 peer 约束，兼容 Next 14.2.15 / React 18 / drizzle-orm 0.45.1（1.7.x peer 要求 `drizzle-orm ^0.45.2`，故不升）。微信 provider 已内置，二期加 env 注册即可，本期不接 |
| resend | ^6.51.3 | 事务邮件发送（登录验证码） | 免费额度 3,000 封/月、100 封/天；只在 `src/lib/auth/email.ts` 一处发信，便于替换 Brevo/SMTP；本地可用 `RESEND_BASE_URL` 指向桩服务测试 |

口径：身份由服务端会话解析（`src/lib/vocab/server/identity.ts`），未登录返回 401 `UNAUTHORIZED`、不回退 `local-default`；个人数据 API 统一 `withAuth`；学习路由用 server layout 闸门；浏览型页面（首页/场景/大纲/示范对话）保持公开。登录方式禁用密码（`email-and-password.enabled=false`）。会话以 `auth_sessions` 表为准，不启用 Better Auth `cookieCache`；限流用 `rateLimit.storage='database'`（`auth_rate_limits` 表）而非默认内存计数，避免 Vercel 多实例各自计数被绕过。

### 目录缓存口径

纯目录读取（场景 / 主题 / 子场景 / 问答 / 练习题 / 首页 hero）统一经 `src/lib/db/cache.ts` 的 `cachedCatalog`（`unstable_cache`，默认 `CATALOG_CACHE_TTL_SECONDS=60`，统一 tag `catalog`，另有同 key 在途 Promise 去重）；DB 客户端 `src/lib/db/index.ts` 仍 `fetchOptions.cache='no-store'`，不在 SQL 层做隐式缓存。纯目录接口 `/api/scenes`、`/api/topics`、`/api/topics/[id]` 的响应头统一为 `Cache-Control: public, s-maxage=60, stale-while-revalidate=30`，与 60s TTL 同口径，避免 CDN 与服务端两份缓存漂移；带用户进度的 `/api/scenes/[id]/sub-scenes` 仍 `no-store`，不跨用户共享。

---

## 数据存储

### 数据库存储

| 服务 | 用途 | 特点 |
|------|------|------|
| Neon PostgreSQL | 结构化数据 | Serverless，自动扩缩容 |

**表结构**:
- `scenes` - 场景数据
- `phrases` - 短语数据
- `phrase_examples` - 短语示例

### 文件存储

| 服务 | 用途 | 特点 |
|------|------|------|
| 腾讯云 COS | 音频文件（静态资源） | CDN加速，高可用 |
| Vercel Blob | 动态生成音频 | Serverless存储，自动CDN |

**存储路径格式**:

```
COS:/scene/dialogues/{scene_id}_round{n}_{speaker}.mp3
COS:/scene/vocabulary/{scene_id}_vocab{n}_word.mp3
COS:/phrases/{phrase_id}.mp3
Vercel Blob:/audio/{generated_id}.mp3
```

### 存储相关依赖

```json
{
  "cos-nodejs-sdk-v5": "^2.15.4",
  "@vercel/blob": "^2.2.0"
}
```

---

## AI与语音

### AI服务

| 服务 | 用途 | 特点 |
|------|------|------|
| GLM-4-Flash | 对话生成、题目分析 | 智谱AI，免费额度充足 |
| NVIDIA 多场景模型 | 单句分析、语义评测、翻译 | 按场景路由 quality/fast 模型，废弃模型自动迁移（glm-5.3-flash 为评测首选） |

**API端点**: `https://open.bigmodel.cn/api/paas/v4/chat/completions`

**配置参数**:
- 模型: `glm-4-flash`
- 温度: `0.7`
- 最大Token: `1000`
- Top P: `0.95`

### 语音服务

| 服务 | 用途 | 特点 | 版本 |
|------|------|------|------|
| Azure Speech SDK | 流式语音识别、语音合成(TTS)、发音评估 | 高质量，多音色，音素级反馈；识别走 `PushAudioInputStream` + continuous recognition，支持任意采样率不做转换 | ^1.48.0 |
| Edge TTS | 备用语音合成 | 免费，无需密钥 | ^1.0.1 |
| msedge-tts | 备用语音合成 | Edge浏览器TTS | ^2.0.4 |

**配置参数**:
- 默认音色: `en-US-AriaNeural`
- 语速: 1.2倍速
- 输出格式: MP3, 16Khz, 32Kbps

### 关键依赖

```json
{
  "microsoft-cognitiveservices-speech-sdk": "^1.48.0",
  "edge-tts": "^1.0.1",
  "msedge-tts": "^2.0.4"
}
```

---

## 开发工具

### 代码质量

| 工具 | 版本 | 用途 |
|------|------|------|
| ESLint | ^8 | 代码检查 |
| eslint-config-next | 14.2.15 | Next.js规则 |
| TypeScript | ^5 | 类型检查 |

### 测试工具

| 工具 | 版本 | 用途 |
|------|------|------|
| Playwright | ^1.58.2 | 端到端(E2E)测试框架 |

### 构建工具

| 工具 | 版本 | 用途 |
|------|------|------|
| pnpm | >=8.0 | 包管理 |
| PostCSS | ^8.4.47 | CSS处理 |
| Autoprefixer | ^10.4.20 | CSS前缀 |
| ts-node | ^10.9.2 | TypeScript执行 |

### 部署工具

| 工具 | 版本 | 用途 |
|------|------|------|
| Vercel CLI | ^50.0.1 | 部署和开发 |

### 开发依赖

```json
{
  "@playwright/test": "^1.58.2",
  "@types/node": "^20",
  "@types/react": "^18",
  "@types/react-dom": "^18",
  "autoprefixer": "^10.4.20",
  "dotenv": "^17.2.4",
  "eslint": "^8",
  "eslint-config-next": "14.2.15",
  "postcss": "^8.4.47",
  "ts-node": "^10.9.2",
  "vercel": "^50.0.1"
}
```

---

## 选型理由

### 为什么选择Next.js？

1. **全栈能力**: 前后端一体化，减少技术栈复杂度
2. **App Router**: 最新的路由模式，支持Server Components
3. **性能优化**: 内置图片优化、代码分割、预渲染
4. **部署便利**: 与Vercel深度集成，一键部署

### 为什么选择Drizzle ORM？

1. **类型安全**: 完整的TypeScript支持
2. **轻量级**: 体积小，性能好
3. **SQL-like API**: 接近原生SQL的查询语法
4. **迁移支持**: 完善的数据库迁移工具

### 为什么选择Neon？

1. **Serverless**: 按需付费，自动扩缩容
2. **分支功能**: 支持数据库分支，方便开发测试
3. **连接池**: 内置连接池管理
4. **Vercel集成**: 与Vercel深度集成

### 为什么选择GLM-4-Flash？

1. **免费额度**: 充足的免费调用额度
2. **中文优化**: 对中文场景优化良好
3. **响应速度**: 响应速度快，适合实时对话
4. **API稳定**: 智谱AI服务稳定可靠

### 为什么选择Azure Speech？

1. **音质优秀**: 神经网络语音，音质自然
2. **多语言**: 支持多种语言和口音
3. **SSML支持**: 支持语音标记语言，精细控制
4. **稳定性**: 微软服务稳定可靠

### 为什么选择Vercel Blob？

1. **Serverless**: 无需配置存储服务器
2. **自动CDN**: 全球加速，低延迟
3. **与Next.js集成**: 无缝集成，开发体验好
4. **按需付费**: 适合动态生成内容的存储

---

## 环境变量

### 必需配置

```env
# 数据库
DATABASE_URL=postgresql://username:password@host/database?sslmode=require

# AI服务
GLM_API_KEY=your_glm_api_key
GLM_API_URL=https://open.bigmodel.cn/api/paas/v4/chat/completions
GLM_MODEL=glm-4-flash

# NVIDIA AI（可选，单句分析/评测/翻译模型）
NVIDIA_API_KEY=your_nvidia_api_key

# 音频存储 - 腾讯云COS
NEXT_PUBLIC_COS_BASE_URL=https://your-bucket.cos.ap-region.myqcloud.com
COS_SECRET_ID=your_secret_id
COS_SECRET_KEY=your_secret_key

# 音频存储 - Vercel Blob
BLOB_READ_WRITE_TOKEN=your_blob_token

# 目录缓存 TTL（可选，默认 60 秒）
CATALOG_CACHE_TTL_SECONDS=60

# Azure语音
AZURE_SPEECH_KEY=your_azure_speech_key
AZURE_SPEECH_REGION=your_region

# 登录认证（0011）
BETTER_AUTH_SECRET=至少32字符随机串
BETTER_AUTH_URL=https://your-domain.example
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
RESEND_API_KEY=re_your_resend_api_key
AUTH_EMAIL_FROM=Yu Xi Ji <no-reply@your-domain.example>
# 可选：额外信任的来源（逗号分隔）；默认含 BETTER_AUTH_URL / Vercel 域名 / oral-english.site / coordinationtrainer.cc / localhost:3000
AUTH_TRUSTED_ORIGINS=
```

### 获取配置

| 配置项 | 获取地址 |
|--------|----------|
| DATABASE_URL | [Neon控制台](https://console.neon.tech) |
| GLM_API_KEY | [智谱AI开放平台](https://open.bigmodel.cn) |
| NVIDIA_API_KEY | [NVIDIA NIM](https://build.nvidia.com) |
| COS_BASE_URL | [腾讯云COS控制台](https://console.cloud.tencent.com/cos) |
| BLOB_READ_WRITE_TOKEN | [Vercel控制台](https://vercel.com/dashboard) |
| AZURE_SPEECH_KEY | [Azure门户](https://portal.azure.com) |
| GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET | [Google Cloud Console](https://console.cloud.google.com/apis/credentials)（OAuth 2.0 Web Client，回调 `https://<domain>/api/auth/callback/google`） |
| RESEND_API_KEY | [Resend](https://resend.com/api-keys)（需验证发件域名 DNS） |
| BETTER_AUTH_SECRET | 本地 `openssl rand -base64 32` 或等效随机生成；≥32 字符 |

---

## 浏览器支持

- **推荐**: Microsoft Edge, Chrome 90+
- **支持**: Firefox 88+, Safari 14+
- **移动端**: iOS Safari, Chrome Android

---

## 相关文档

- [项目概述](../00-core/core-project-overview-v1.0.md) - 项目背景和目标
- [项目结构](./arch-project-structure-v1.0.md) - 代码组织方式
- [数据库设计](./arch-database-schema-v1.0.md) - 数据模型说明

---

---

## 多语言依赖与运行时（zh / en 首批）

- **next-intl 4.17.5**：已在 `package.json` 锁定；`next.config.js` 用 `createNextIntlPlugin('./src/i18n/request.ts')` 包裹。负责 `[locale]` 路由、`localePrefix: 'always'`、`NEXT_LOCALE` 偏好、消息目录与 ICU/number/date 格式化；不承担内容翻译或口语评估。
- **三层分离**：目标语 `TARGET_SPEECH` 固定英语（默认 TTS `en-US-AriaNeural`，语音参数白名单拒绝任意 lang/voice）；界面语言 zh/en 由 next-intl 消息与 locale-aware 导航承担；内容语言由英文 canonical + `content_localizations` overlay 承担（哈希 SHA-256 v1、缓存 key 含 locale）。
- **测试与验证**：`pnpm verify`（src 类型 + vitest + 字典一致性）、`pnpm check:boundary`、`pnpm test:docs`、`pnpm check:contract`、`pnpm check:review`、`pnpm build`。首批不引入数据库/翻译服务新依赖；其他语种、RTL、Embedding 检索与运行时全语种词库属于后续扩展，不把这些列为当前运行时依赖。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.8 | 2027-01-02 | 0012 管理后台与用量统计：启用 `better-auth` 1.3.34 内置 `admin()` 插件（role/banned 字段与 banUser/unbanUser 清会话能力；外部 `/api/auth/admin/*` 阻断）；新增 `user_usage_events` 落库账本，无新增第三方依赖（不引入 Langfuse/OTel/网关） | AI |
| v1.7 | 2027-01-01 | 新增登录与认证依赖：`better-auth` 1.3.34（精确锁原因、与 drizzle-orm 0.45.1 兼容、内置 Google/emailOTP/微信二期预留）与 `resend` ^6.51.3（免费额度、单一发信入口、`RESEND_BASE_URL` 本地桩）；补 `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL`/`GOOGLE_*`/`RESEND_API_KEY`/`AUTH_EMAIL_FROM`/`AUTH_TRUSTED_ORIGINS` 环境变量与获取地址 | AI |
| v1.6 | 2026-12-28 | 新增 next-intl 4.17.5 与三轴（目标语固定英语、界面 zh/en、内容英文 canonical + overlay）运行时和验证工具说明 | AI |
| v1.5 | 2026-12-26 | FontAwesome CSS 从全站改为仅 `/test` 局部引入；补目录缓存口径（`cachedCatalog` 60s + `CATALOG_CACHE_TTL_SECONDS` + 纯目录接口 `s-maxage=60, stale-while-revalidate=30`，用户进度接口仍 `no-store`）与可选环境变量 | AI |
| v1.4 | 2026-12-08 | Azure Speech 补充流式语音识别用途（PushAudioInputStream + 连续识别，采样率原样透传不做手写重采样） | AI |
| v1.3 | 2026-12-06 | 补充 NVIDIA 多场景模型（EOL 自动迁移）；Azure Speech 增加发音评估/音素级反馈；新增 NVIDIA_API_KEY 配置 | AI |
| v1.2 | 2026-02-25 | 明确Playwright作为端到端测试框架的说明 | AI |
| v1.1 | 2026-02-24 | 更新依赖版本，补充Vercel Blob、Edge TTS等新依赖 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
