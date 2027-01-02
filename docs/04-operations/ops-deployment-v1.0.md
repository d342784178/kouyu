# 语习集 - 部署流程文档

> 版本: v1.15
> 最后更新: 2027-01-02
> 优先级: P1
> 阅读时间: 15分钟

---

## 文档简介

本文档详细说明语习集项目的部署流程，包括开发环境、测试环境和生产环境的部署步骤及配置说明。

---

## 目录

- [部署架构](#部署架构)
- [环境配置](#环境配置)
- [开发环境部署](#开发环境部署)
- [生产环境部署](#生产环境部署)
- [多语言部署](#多语言部署)
- [数据库迁移](#数据库迁移)
- [域名与SSL](#域名与ssl)
- [监控与日志](#监控与日志)
- [回滚策略](#回滚策略)

---

## 部署架构

```mermaid
flowchart TB
    subgraph L1["用户层"]
        U["浏览器 / 移动端 WebView"]
    end
    subgraph L2["CDN 层 (Vercel Edge)"]
        CDN["静态资源缓存 / 边缘计算"]
    end
    subgraph L3["应用层 (Vercel)"]
        APP["Next.js 应用 / API Routes / Serverless Functions"]
    end
    subgraph L4["数据层"]
        PG["Neon PostgreSQL"]
        COS["腾讯云 COS · 静态音频"]
        BLOB["Vercel Blob · 动态音频"]
    end
    subgraph L5["AI 服务层"]
        GLM["GLM-4-Flash · 智谱AI"]
        AZ["Azure Speech · 语音合成"]
    end
    U --> CDN --> APP
    APP --> PG
    APP --> COS
    APP --> BLOB
    APP --> GLM
    APP --> AZ
```

用户请求先经 Vercel 边缘网络缓存与分发，再由应用层处理业务逻辑；数据层负责结构化数据与音频文件存储，AI 服务层按需提供对话与语音能力。

---

## 环境配置

### 环境变量清单

| 变量名 | 开发环境 | 测试环境 | 生产环境 | 说明 |
|--------|----------|----------|----------|------|
| `NODE_ENV` | development | staging | production | 运行环境 |
| `DATABASE_URL` | Neon Dev | Neon Staging | Neon Prod | 数据库连接 |
| `GLM_API_KEY` | 开发密钥 | 测试密钥 | 生产密钥 | AI服务 |
| `AZURE_SPEECH_KEY` | 开发密钥 | 测试密钥 | 生产密钥 | 语音服务 |
| `NEXT_PUBLIC_COS_BASE_URL` | 开发Bucket | 测试Bucket | 生产Bucket | 静态音频 |
| `BLOB_READ_WRITE_TOKEN` | 开发Token | 测试Token | 生产Token | 动态音频 |
| `BETTER_AUTH_SECRET` | 开发随机串（≥32 字符） | 测试随机串 | 生产随机串（独立） | 会话/状态签名；不得复用其它环境 |
| `BETTER_AUTH_URL` | `http://localhost:3000` | 预览域名 | 生产域名（如 `https://oral-english.site`） | Better Auth baseURL；OAuth 回调以此为准 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 可选（不配则隐藏 Google 按钮） | 测试凭据 | 生产凭据 | Google OAuth Web Client，回调 `https://<domain>/api/auth/callback/google` |
| `RESEND_API_KEY` | 开发 key 或本地桩（`RESEND_BASE_URL=http://127.0.0.1:3020`） | 测试 key | 生产 key | 邮箱 OTP 发信（免费 3,000 封/月、100 封/天） |
| `AUTH_EMAIL_FROM` | 测试发件人 | 测试发件人 | 已验证域名发件人 | 需在 Resend 验证域名 SPF/DKIM |
| `AUTH_TRUSTED_ORIGINS` | 可选 | 可选 | 可选 | 额外信任来源（逗号分隔）；默认含 baseURL、Vercel 域名、`oral-english.site`、`coordinationtrainer.cc`、`localhost:3000` |

---

```mermaid
flowchart LR
    A["克隆仓库"] --> B["安装依赖<br/>pnpm install"] --> C["配置环境变量"] --> D["构建<br/>pnpm build"] --> E["部署上线"] --> F["验证与监控"]
```

## 开发环境部署

### 前置要求

- Node.js >= 18.0
- pnpm >= 8.0
- Git

### 部署步骤

```bash
# 1. 克隆项目
git clone <repository-url>
cd kouyu

# 2. 安装依赖
pnpm install

# 3. 配置环境变量
cp .env.example .env.local
# 编辑 .env.local 填入开发环境配置

# 4. 启动开发服务器
pnpm dev
```

### 验证部署

- 访问 http://localhost:3000 查看首页（根路径由 middleware 重定向到 `/zh` 或 `/en`）
- 分别访问 http://localhost:3000/zh 与 http://localhost:3000/en 检查两套界面
- 访问 http://localhost:3000/api/scenes 测试API

### 发布前验证（pnpm verify，2026-12-28 起）

`pnpm verify` 等价 `bash scripts/verify.sh`，现在依次执行三步，任一步失败最终退出码非 0：

1. **typecheck（仅 `src`）**：`npx tsc --noEmit`，只把日志中以 `src/` 开头的错误计入门禁；`prepare/`、`temp/` 的历史类型错误不计入。
2. **单元测试**：`npx vitest run --reporter=dot` 全量。
3. **字典一致性**：`node scripts/check-dictionary-consistency.mjs`。优先读进程环境 `DATABASE_URL`，没有则读仓库根 `.env.local`；两者都没有时打印 `[dictionary-consistency] SKIP: DATABASE_URL 未设置` 并以 0 退出——此时 verify 看似通过，实际没有校验字典。连上库后检查：
   - `scenes.category`、`topics.category` 的每个值都在 `dictionaries(type='scene-category')` 中，`scenes.difficulty` 的每个值都在 `dictionaries(type='scene-difficulty')` 中；
   - 每条被引用的 key 在 `dictionaries.label` 有非空 canonical 英文文案；
   - 同一 key 在 `content_localizations` 有 `entity_type='dictionary'`、`locale='zh'`、`status='published'`、`source_hash IS NOT NULL` 且 `payload->>'label'` 非空的 zh overlay（`entity_id = '<type>:<key>'`）。任一不满足退出码 1。

2026-12-28 本地实测（`.temp/i18n-run/final-verify3.log`）：src 无类型错误、105 个测试文件 / 1006 条测试全部通过、字典一致性 PASS（`scenes.category` 与 `topics.category`：food/service/shop/social/transit/travel；`scenes.difficulty`：beginner/intermediate；scene-category 字典 6 项、scene-difficulty 字典 3 项）。

---

## 生产环境部署

### Vercel 部署

#### 方式一：Git集成部署（推荐）

```bash
# 1. 在 Vercel 控制台导入 Git 仓库
# 访问 https://vercel.com/new

# 2. 配置环境变量
# 在 Vercel 控制台 → Project Settings → Environment Variables 中添加：
# - DATABASE_URL
# - GLM_API_KEY
# - AZURE_SPEECH_KEY
# - NEXT_PUBLIC_COS_BASE_URL
# - BLOB_READ_WRITE_TOKEN

# 3. 配置构建命令
# Build Command: pnpm build
# Output Directory: .next
# Install Command: pnpm install
```

#### 方式二：Vercel CLI 部署

```bash
# 1. 安装 Vercel CLI
npm i -g vercel

# 2. 登录 Vercel
vercel login

# 3. 部署到预览环境
vercel

# 4. 部署到生产环境
vercel --prod
```

### 部署配置 (vercel.json)

```json
{
  "version": 2,
  "buildCommand": "pnpm build",
  "devCommand": "pnpm dev",
  "installCommand": "pnpm install",
  "framework": "nextjs",
  "regions": ["hkg1"],
  "headers": [
    {
      "source": "/api/(.*)",
      "headers": [
        {
          "key": "Cache-Control",
          "value": "no-store, no-cache, must-revalidate"
        }
      ]
    }
  ]
}
```

---

## 多语言部署

> 更新于 2026-12-28：v4 分支已落地 zh / en 多语言。这里只讲界面与支持语言（默认 en），**目标语始终固定为英语**；内容存储为英文 canonical + `content_localizations` overlay，数据迁移见「数据库迁移」中的「多语言迁移 0009 → 0010」。

### 运行时与路由（next-intl 4.17.5）

- **依赖与接线**：`package.json` 锁定 `next-intl` 为 `4.17.5`；`next.config.js` 用 `createNextIntlPlugin('./src/i18n/request.ts')` 包裹配置。`src/i18n/request.ts` 的 `getRequestConfig` 校验 `requestLocale`，非法或缺失时回退 `routing.defaultLocale`，并按 locale 加载消息目录。
- **`[locale]` 动态路由**：页面全部位于 `src/app/[locale]/**`。`src/i18n/routing.ts` 定义 `locales: ['zh', 'en']`、`defaultLocale: 'en'`、`localePrefix: 'always'`，所以页面 URL 必须显式带 `/zh` 或 `/en` 前缀。`src/app/[locale]/layout.tsx` 对不在 `routing.locales` 的 locale 调 `notFound()`，并把 `<html lang>` 设为 `zh-CN`（zh）或 `en`（en）；`generateMetadata` 输出 `hreflang` alternate：`zh → /zh`、`en → /en`。
- **middleware**：`src/middleware.ts` 默认导出 `createMiddleware(routing)`（来自 `next-intl/middleware`），matcher 为 `['/((?!api|_next|_vercel|.*\\..*).*)']`：只拦页面请求，不拦 `/api/**`、`_next`、`_vercel` 与带扩展名的静态文件。API 的语言解析不走 middleware，见排障文档 Q31。
- **根路径与语言判定**：访问 `/` 或不带 locale 前缀的页面路径时，由 middleware 重定向到带前缀的 URL；目标 locale 按 `NEXT_LOCALE` cookie → `Accept-Language` → 默认 `en` 的顺序解析（next-intl `resolveLocale`）。显式 `/zh/...`、`/en/...` 路径以路径为准，不会被旧 cookie 覆盖。
- **`NEXT_LOCALE` cookie**：next-intl 默认 cookie 名为 `NEXT_LOCALE`（`sameSite: 'lax'`，本仓库未设 `HttpOnly`，可在浏览器 Console 用 `document.cookie` 查看）。middleware 对文档请求会在已有 cookie 与当前解析到的 locale 不一致、或缺失 cookie 且需要记录语言协商结果时写入该 cookie；next-intl 的 `Link` / router 在带 `locale` 切换时也会同步写该 cookie。`src/i18n/navigation.ts` 用 `createNavigation(routing)` 导出 `Link`、`redirect`、`usePathname`、`useRouter`、`getPathname` 供页面使用。API 侧由 `src/i18n/request-locale.ts` 的 `LOCALE_COOKIE = 'NEXT_LOCALE'` 读取它作为隐式语言来源之一。
- **旧链接重定向**：`next.config.js` 的 `redirects()` 把 7 条旧路径（`/scene/:sceneId` → `/overview`，旧 `dialogue` → `sub/.../demo`、`learn/:subSceneId/practice` → `sub/.../train`、`learn/:subSceneId` → `sub/.../learn`、`practice/role-selection` → `open-practice/role-selection`、`practice/chat` → `open-practice/chat`、`practice` → `open-practice`）同时生成「无前缀」和「`/:locale(zh|en)` 前缀」两组规则，全部 `permanent: false`（307，迁移期临时重定向，避免浏览器把临时规则永久缓存）。未在 destination 声明的 query（如逐句学习 `?retry=`）由 Next 原样透传。无前缀旧链接由 middleware 补 locale 前缀，显式带前缀的旧链接命中 `/:locale(zh|en)` 规则；两者最终都落到 `/zh/...` 或 `/en/...` 的新结构。

### 部署检查清单（多语言相关）

1. 生产/预览环境部署的是带 `messages/`、`src/i18n/`、`src/lib/i18n/` 的完整分支；`next-intl` 已在依赖中，无需单独环境变量。
2. 数据库先完成 `0009 → 回填/校验 → 0010`（见下节），再切读多语言代码；`0010` 之后旧中文列已删，回滚代码也不能让旧查询继续读旧列。
3. 冒烟分别访问 `/zh` 与 `/en`（含一个旧链接，如 `/scene/<id>`），确认落到带前缀新路径；用 `NEXT_LOCALE` 检查根路径跳转；抽查 `/api/topics?locale=en` 与 `?locale=zh` 的响应语言及 `Cache-Control`。
4. 发布前跑 `pnpm verify`（见「发布前验证」），并在有本地 `DATABASE_URL` 时确认字典一致性不是 SKIP。

---

## 数据库迁移

### Drizzle ORM 迁移

```bash
# 1. 生成迁移文件
npx drizzle-kit generate

# 2. 执行迁移
npx drizzle-kit migrate

# 3. 推送 schema 到数据库（开发环境）
npx drizzle-kit push
```

### 手写迁移（0004 起）、字典迁移 0006、语言资源迁移 0007 / 0008、多语言迁移 0009 / 0010 与登录迁移 0011

`0002` 之后的迁移是**手写 SQL**（`drizzle/0004_scene_content_model.sql`、`0005_*.sql`、`0006_dictionaries.sql`、`0007_qa_language_resources.sql`、`0008_drop_subscene_language_resources.sql`、`0009_i18n_expand.sql`、`0010_i18n_contract.sql`、`0011_auth.sql`、`0012_usage_admin.sql`、`0013_user_quota.sql`、`0014_quota_v2.sql`），只往 `drizzle/meta/_journal.json` 追加一条 `idx`/`when`/`tag`（0009 / 0010 / 0011 / 0012 / 0013 / 0014 的 journal `idx` 为 9 / 10 / 11 / 12 / 13 / 14），不再补 snapshot——`drizzle-kit generate` 会尝试补齐缺失快照并夹带无关改动，不要用它生成新迁移。

`0006_dictionaries`（分类/难度枚举 key 化 + 通用字典表）的部署与回滚：

```bash
# 应用：通用手写迁移执行器（随仓库入库，读进程环境或 .env.local；按 --> statement-breakpoint 逐条执行）
node scripts/apply-migration.mjs drizzle/0006_dictionaries.sql

# 校验：字典 9 行、scenes/topics 只含字典 key、被引用 key 有非空 canonical 英文 label 与已发布的 zh overlay label
#（v4 起语义见「发布前验证」；需 DATABASE_URL 或 .env.local，缺 DATABASE_URL 时 SKIP 并以 0 退出，校验失败退出码 1）
node scripts/check-dictionary-consistency.mjs   # 等价 pnpm check:dictionary

# 回滚：按字典 key→zh 还原三列，并 DROP dictionaries 与两张备份表
node scripts/apply-migration.mjs drizzle/0006_dictionaries.down.sql
```

- 迁移只按显式 VALUES 表改写命中的旧中文值，不读取现有数据做前置/后置断言；未命中的值原样保留，数据一致性由上面的 `check-dictionary-consistency` 独立校验。
- 从 0006 起，任何导入/生成脚本写 `topics.category` / `scenes.category` / `scenes.difficulty` 必须写 key；`.temp/scene-taxonomy-v5/import-final-taxonomy.cjs` 已内置中文→key 映射，遇到未登记的中文值直接报错。
- 回滚是**数据回退**：`down.sql` 用 `dictionaries` 的 `key→zh` 映射把三列翻回中文，随后 DROP `dictionaries` 与两张 `_bak_0006_*` 备份表（恢复迁移前结构，允许再次 up）。备份表**不参与还原**，脚本也不保留备份表；需要核对迁移前原值，请在执行 down 前自行导出这两张表（如 `pg_dump -t _bak_0006_scene_category -t _bak_0006_topic_category`）。迁移后若新增了字典里不存在的 key，UPDATE 会跳过该行——先补字典再回滚。
- 执行器不包事务（neon-http 无交互式事务），中途失败不会自动回滚已执行语句，需先核对库状态再重试。迁移 SQL 不依赖库内现有数据，但未命中的旧值会保留，需另跑一致性检查确认数据已全部 key 化。

#### 语言资源迁移 0007 / 0008（2026-12-19）

语言资源主真源从 `sub_scenes.vocabulary` / `patterns` 下沉到 `qa_pairs.vocabulary` / `alternatives`。**回填已内置在 0007 的 SQL 里**，按顺序执行迁移即可，不需要任何手工中间步骤：

```bash
# 按顺序 migrate（0007 加列 + 回填 → 0008 删旧列）；空库从 0000 一路 migrate 走的是同一条路径
npx drizzle-kit migrate

# 或逐文件执行（按 journal idx 顺序）
node scripts/apply-migration.mjs drizzle/0007_qa_language_resources.sql
node scripts/apply-migration.mjs drizzle/0008_drop_subscene_language_resources.sql
```

- 0007（`idx: 7`）先 `ADD COLUMN IF NOT EXISTS`（`jsonb NOT NULL DEFAULT '[]'::jsonb`），再用 SQL 从所属 `sub_scenes` 的旧 `vocabulary` / `patterns` 回填：词汇按台词文本命中优先取前 3 条；替代说法由 `patterns` 模板填首个候选、`user_responds` 取旧 `followUps` 文本，去重取前 2 条；只填 `jsonb_array_length(...) = 0` 的 qa，已有资源不覆盖。旧列统一用 `to_jsonb(s) -> 'key'` 读取，列已被手工删除的环境（预览库）读不到键，整段回填为 no-op，不会改写任何现有数据。
- 0008（`idx: 8`）只做 `DROP COLUMN IF EXISTS`，可重复执行；因为 0007 已自带回填，默认顺序 `0007 → 0008` 不再有「加空列后立刻删旧列」的数据丢失窗口。
- `.temp/backfill-qa-resources.cjs` 保留为 0007 SQL 的离线等价版，仅用于质量复核（`--dry-run` / `--stats` 只读）；无参数写入只用于历史补救，新环境不要再跑。该脚本不入库，不能作为部署流程的一环。
- 现状：53 条 qa 中 52 条有 `vocabulary`、53 条有 `alternatives`；旧数据的 `alternatives` 由旧 `sub_scenes.patterns` 模板填占位，`text_cn` 为空，需重新生成才能得到真实的「换一种说法」。
- 0007 / 0008 均没有配套的 `.down.sql`；0007 的 `DEFAULT '[]'::jsonb` 刻意保留，保证后续插入未显式提供两列时得到空数组而不是 `NULL`。

---

#### 多语言迁移 0009 → 0010（2026-12-28，本地 v4 已应用）

`0009_i18n_expand.sql` / `0010_i18n_contract.sql` 已写入 `drizzle/meta/_journal.json`（`idx: 9` / `idx: 10`，tag 分别为 `0009_i18n_expand` / `0010_i18n_contract`），属于手写 SQL、不补 snapshot。分两段：**0009 expand（只加不删）→ 回填并发布 zh overlay、校验 → 0010 contract（收口删旧列/旧译文键）**。

```bash
# 0009（仅加表/加列，可用逐文件执行器）
node scripts/apply-migration.mjs drizzle/0009_i18n_expand.sql

# …回填/生成/发布/独立审计全部通过后，才收口 0010。
# 先用只读查询核对 drizzle.__drizzle_migrations：只允许 0010 待执行，再走事务 runner。
pnpm db:migrate
```

- **执行器边界（0010 不可用 `apply-migration.mjs` / `pnpm db:migrate:file`）**：该脚本走 `neon-http`，逐条自动提交且不写 `drizzle.__drizzle_migrations`，中途失败无法回滚；脚本已在读取环境变量/建立连接前硬拒绝 `0010_i18n_contract.sql`。`pnpm db:migrate`（`drizzle-kit migrate`）在当前锁定的依赖解析下使用 `@neondatabase/serverless` 的 `Pool(max: 1)` + `neon-serverless/migrator`，`PgDialect.migrate` 把整批待迁移语句包在一个 `session.transaction` 中，任一语句（包括 guard）失败会回滚，成功后才写账本；不要在 SQL 内再加 `BEGIN`/`COMMIT`。它按 `created_at` 决定是否已应用，只把文件 SHA-256 记录进账本而不回比磁盘；旧版本用手工执行器落地 0002–0008 而不写账本时，不能直接全目录 migrate，须先按真实 schema 核对并补齐已应用迁移基线，确保本次只执行 0010。
- **0010 前置守卫**：首个 `ALTER` 前有 4 个只读 `DO` 块，依次检查 0009 后所需表/列且未处于已收口状态；canonical 必填字段非空；9 类 canonical 实体逐行存在 `zh`、`published`、`hash_version='v1'`、非空 `source_hash` 的 overlay 且 payload 为 object；JSONB 容器/元素/稳定唯一 id/canonical 目标字段形状正确。任一不满足即 `RAISE EXCEPTION` 中止。这些是失败保护，不是应用层哈希重算、英文质量审计或备份替代品；真实 PostgreSQL 上的通过/失败回滚路径须在一次性非生产库演练后才能宣称已验证。
- **0009 `i18n_expand`（additive only，不删不改旧列）**：
  - 新建 `content_localizations`（主键 `(entity_type, entity_id, locale)`）：`payload jsonb NOT NULL DEFAULT '{}'`、`status`（`draft` / `published` / `stale`，默认 `draft`）、`source_hash`、`hash_version`（默认 `v1`）、`source`（`llm` / `legacy_zh` / `ecdict` / `manual` / `runtime`，默认 `llm`）、`model`、`prompt_version`、`reviewed_at`、`created_at`、`updated_at`；约束：`entity_type` 限 `topic` / `scene` / `sub_scene` / `qa_pair` / `practice_question` / `phrase` / `phrase_example` / `vocabulary` / `dictionary`，`status = 'published'` 必须有非空 `source_hash`；索引 `(locale, entity_type, status)`。
  - 追加列：`qa_pairs.learning_goal text`；`practice_attempts.question_hash text`、`completed boolean`、`missing_slots jsonb`、`evidence jsonb`、`feedback_locale text NOT NULL DEFAULT 'zh'`（列注释：旧 `reasoning` 的语言；结构化反馈按读者当前 locale 渲染）。
- **0010 `i18n_contract`（contract，删旧列/旧 JSONB 译文键）**：
  - 收紧 NOT NULL：`qa_pairs.learning_goal`、`vocabulary.definition`。
  - `dictionaries.en` 重命名为 `label`，删除 `dictionaries.zh`。
  - 删旧列：`qa_pairs.trigger_text_cn`、`qa_pairs.scenario_hint_cn`、`phrases.chinese`、`phrase_examples.chinese`、`vocabulary.translation`。
  - 清理 JSONB：`qa_pairs.follow_ups` / `alternatives` 去 `text_cn`（前置守卫已要求稳定唯一 `id` 存在；SQL 的 `COALESCE` 兜底只作防御，不应被触发）；`practice_questions.content` 去 9 个译文键（`speakerTextCn`、`speakerTextTranslation`、`situationCn`、`intentCn`、`hintCn`、`explanationCn`、`analysisCn`、`intentTranslation`、`explanationTranslation`），`intentOptions[]` 去 `intentCn` / `textCn`；`vocabulary.examples[]` 去 `zh` / `cn`（仅当 `examples` 是数组）。
  - canonical 列从 0010 起只存英文，中文只存在于 `content_localizations` 的 zh overlay。**不要再查 `dictionaries.zh` 或任何旧中文列。**
- **本地 v4 实测现状（只读审计 `.temp/i18n-run/final-data-audit.json`，2026-12-28）**：
  - canonical 共 8702 条：topic 15、scene 39、sub_scene 16、qa_pair 57、practice_question 64、phrase 100、phrase_example 200、vocabulary 8202、dictionary 9。
  - `content_localizations` 共 8702 行，全部 `status = published`、`locale/source = zh/legacy_zh`；`source_hash` 与当前 canonical 重算结果匹配 8702 条、`hashMismatch` 0、`bad` 0。
  - canonical 字段的 CJK / 空值残留检查全部为 0（topicNameCjk、sceneDescriptionCjk、qaJsonCjk、practiceContentCjk、vocabDefinitionCjk、dictLabelCjk 等）；`dictionaries.label`、`qa_pairs.learning_goal` 与 `practice_attempts` 的 `question_hash` / `completed` / `missing_slots` / `evidence` / `feedback_locale` 均已存在。
  - zh overlay 中不含汉字的条目仅 `vocabulary` 2 条，其余 8 类为 0（属于已发布 overlay 本身不含汉字，不是缺行或哈希不匹配）。
- **备份与报告只在 `.temp`、不入库**：迁移前全库备份（`.temp/i18n-run/backup.json`）、应用/校验报告与审计 JSON 都在 `.temp/i18n-run/`；根 `.gitignore` 的 `.temp/` 规则忽略整个目录，`git ls-files .temp` 为空。备份含业务数据内容，禁止提交、打印或随部署上传；换机或清目录前需另行留存。
- **回滚**：`0009` / `0010` 没有配套 `.down.sql`，0010 是破坏性删列；事务只保证失败时整笔回滚，成功提交后仍只能依赖迁移前备份或上游快照。执行 0010 前先确认备份已落盘、zh overlay 已发布且校验通过；若已误用非事务执行器留下半迁移，停止发布、不要重跑，先按备份/快照整库恢复再走事务 runner。
- **旧 schema 注意**：新版 `check-dictionary-consistency.mjs` 已改查 `dictionaries.label` 与 `content_localizations`；停在 0008 或更早的库没有这些列/表，不能直接用新版脚本校验（会失败而不是给出旧语义结论）。

> 以上现状只代表**本地 v4 分支数据库**；本轮未验证生产库已应用 0009 / 0010，生产发布前须按实际状态补齐「先库、再数据、后代码」顺序。

#### 登录迁移 0011_auth（2027-01-01，本地 v4 已应用）

`0011_auth.sql` / `0011_auth.down.sql` 已写入 `drizzle/meta/_journal.json`（`idx: 11`，tag `0011_auth`），手写 SQL、不补 snapshot。

- **内容**：`users` 增加 `email` / `email_verified` / `image`（`email` 唯一部分索引 `users_email_unique`）；新建 `auth_sessions` / `auth_accounts` / `auth_verifications` / `auth_rate_limits` 四张表及索引（`auth_rate_limits` 让发码/登录限流跨 Vercel 实例共享，不落库时内存计数可被多实例轮换绕过）；把 `local-default` 的 `is_default` 置 false（保留该行与一期历史数据）。全部语句 `IF NOT EXISTS` 幂等，不删任何业务数据。
- **执行**：该迁移无破坏性删列、不依赖 0010 的事务/账本口径，可在任何待发布库直接用通用执行器应用：
  ```bash
  node scripts/apply-migration.mjs drizzle/0011_auth.sql
  ```
  仍须遵循「先库、再数据、后代码」：先在生产库执行 0011，再发布登录代码；若生产库尚未应用 0009/0010，先按前节完成多语言迁移再执行 0011。
- **回滚**：`node scripts/apply-migration.mjs drizzle/0011_auth.down.sql` 会删四张 auth 表、删 `users` 三列并恢复 `local-default.is_default = true`；执行前确认无活跃真实用户会话；删表会清空所有登录会话、OAuth 绑定与限流计数（`users` 行保留）。仅用于回滚到无登录代码版本。
- **环境变量**：发布前在 Vercel 配置 `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` / `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `RESEND_API_KEY` / `AUTH_EMAIL_FROM`（见环境变量清单）。Google 回调地址须加入 Google Cloud Console；Resend 发件域名须完成验证。Google 变量缺失时按钮隐藏、Resend 变量缺失时发码显式报错，都不会静默伪装成功。
- **本地现状**：本地 v4 已执行 0011（`local-default` 的 `is_default = false`、四张 auth 表已建）；生产库 0011 尚未执行，发布时按本节顺序补。

#### 管理后台与用量统计迁移 0012_usage_admin（2027-01-02）

`0012_usage_admin.sql` / `0012_usage_admin.down.sql` 已写入 `drizzle/meta/_journal.json`（`idx: 12`，tag `0012_usage_admin`），手写 SQL、不补 snapshot。

- **内容**：`users` 补 `role`（默认 `'user'`）、`banned`（默认 false）、`ban_reason`、`ban_expires`；`auth_sessions` 补 `impersonated_by`（Better Auth `admin()` 插件所需）；新增 `user_usage_events` 及两个时间索引。全部 `IF NOT EXISTS` 幂等。
- **执行**：**须在任何启用 admin 插件的代码发布前执行**，否则 drizzleAdapter 的 `checkMissingFields` 会因缺少 `role` 列让注册/登录直接报错。按 `pnpm db:migrate` 单事务应用（目标库须已按 0010/0011 账本对齐；真实生产库仍停在 0000，需先补齐迁移基线）。
- **初始化管理员**：迁移本身不预设任何 admin 账号；发布后用一次性 SQL 指定：`UPDATE users SET role = 'admin' WHERE email = '<管理员邮箱>';`。不要通过 `/api/auth/admin/*` 提权（该路径已 403 阻断）。
- **回滚**：`node scripts/apply-migration.mjs drizzle/0012_usage_admin.down.sql` 会删 `user_usage_events` 并撤掉 5 列；执行前确认不再需要历史用量与 ban 状态，且先回滚启用 admin 插件的代码。

#### 用户额度迁移 0013_user_quota（2027-01-02）

`0013_user_quota.sql` / `0013_user_quota.down.sql` 已写入 `drizzle/meta/_journal.json`（`idx: 13`），后由 0014 替换三维额度，手写 SQL、不补 snapshot；给 `users` 加 `monthly_quota integer` 与部分索引。用 `node scripts/apply-migration.mjs drizzle/0013_user_quota.sql` 应用，回滚用 `0013_user_quota.down.sql`。须在额度拦截代码发布前执行。

#### 用量额度迁移 0014_quota_v2（2027-01-02）

`0014_quota_v2.sql` / `0014_quota_v2.down.sql` 已写入 `drizzle/meta/_journal.json`（`idx: 14`），手写 SQL、不补 snapshot。

- **内容**：删 `users.monthly_quota` 与 `users_monthly_quota_idx`；加 `quota_llm_tokens` / `quota_tts_chars` / `quota_asr_seconds`；新建 `user_quota_grants` 与索引 `user_usage_events_user_cap_created_idx`。全部 `IF NOT EXISTS` 幂等。
- **执行**：须在 0014 额度拦截代码发布前执行（先库后代码）：
  ```bash
  node scripts/apply-migration.mjs drizzle/0014_quota_v2.sql
  ```
- **回滚**：`node scripts/apply-migration.mjs drizzle/0014_quota_v2.down.sql`（删临时额度表与三列、恢复 `monthly_quota` 列与部分索引；**不恢复 old monthly_quota 数据，回滚前请先导出**）。

---

### V5 生产发布流程（2026-12-27 实测）

> 以下是 V5（仅到 0008）的发布实测记录，供历史对照。v4 多语言分支新增 0009 → 0010，且 `pnpm check:dictionary` 已改为校验 `dictionaries.label` + `content_localizations` zh overlay；若生产库尚未应用 0009 / 0010，直接照搬下面的 0002→0008 循环再跑 `pnpm check:dictionary` 会因缺列/缺表失败。发布 v4 代码时须把「多语言迁移 0009 → 0010」纳入发布顺序后再跑新校验。

前提事实：Vercel 的 `Production` 环境变量 `DATABASE_URL` 与本地 `.env.local` 指向**不同 Neon 分支**，且生产库长期停留在 `0000` 迁移 + V4 内容（中文分类、`sub_scene_practice_questions`、`scenes.practice_content_cache`、`qa_pairs.learn_requirement`）。当前代码是 V5 契约，直接 `vercel --prod` 会因缺表 / 缺列 / 分类 key 不匹配而报错。发布顺序必须是「先库、再数据、后代码」：

```bash
# 1) 取生产环境变量到 .temp（含密钥，已在 .gitignore；不要打印或提交）
vercel env pull .temp/.env.production --environment=production
export DATABASE_URL="$(grep '^DATABASE_URL=' .temp/.env.production | cut -d= -f2- | tr -d '"')"

# 2) 备份：有 pg_dump 时优先 pg_dump；本机无 pg_dump 可用 @neondatabase/serverless 逐表导出 JSON
#    （本次产出 .temp/prod-backup-20261227.json，12 表 / 11058 行）

# 3) 按 drizzle/meta/_journal.json 顺序应用 0002 → 0008
for f in drizzle/0002_vocab.sql drizzle/0003_users.sql drizzle/0004_scene_content_model.sql \
         drizzle/0005_practice_attempts_user.sql drizzle/0006_dictionaries.sql \
         drizzle/0007_qa_language_resources.sql drizzle/0008_drop_subscene_language_resources.sql; do
  node scripts/apply-migration.mjs "$f"
done
# 已知环境差异：0003 第 14 条 CREATE UNIQUE INDEX "user_vocab_user_id_vocab_id_unique"
# 在生产库已存在时会报 42P07；核对剩余 15–18 条（FK / device_id 可空 / 旧索引清理）已执行即可。

# 4) 同步 V5 内容表（dictionaries、topics、scenes、sub_scenes、qa_pairs、practice_questions）
#    从 DEV 按外键逆序清空、正序批量插入；不动 users / user_vocab / user_scene_progress /
#    practice_attempts 与短语、词库（两者已一致）。0004 明确「内容全量重建」，旧练习表不做数据迁移。
pnpm check:dictionary   # 用生产 DATABASE_URL 校验 key 化分类与字典一致性

# 5) 部署代码并冒烟（项目开启了 Vercel Authentication，须用 vercel curl 并显式 --deployment）
vercel --prod --yes
vercel curl /api/topics --deployment https://<prod-deployment>.vercel.app -- -s -i
```

注意：`vercel curl` 不带 `--deployment` 时会打到最新一次预览部署而非生产部署，冒烟结果可能误报 404。V5 的 57 条 `qa_pairs.audio_url` 目前全为空，本地 758 个现成音频均为 V4 旧 ID，因此示范对话 / 逐句精学按既定口径静默跳过，待 V5 音频生成上传后回填 `audio_url`。自定义域名 `oral-english.site` / `coordinationtrainer.cc` 已登记，尚未 alias 到本次生产部署。

### 数据库备份

```bash
# 使用 pg_dump 备份
pg_dump $DATABASE_URL > backup_$(date +%Y%m%d).sql

# 使用 Neon 控制台备份
# 访问 https://console.neon.tech 创建快照
```

---

## 域名与SSL

### 自定义域名配置

1. **在 Vercel 添加域名**
   - 进入 Project Settings → Domains
   - 添加域名：例如 `yuxiji.com`

2. **配置 DNS 记录**
   ```
   Type: CNAME
   Name: www
   Value: cname.vercel-dns.com
   ```

3. **SSL 证书**
   - Vercel 自动提供 SSL 证书
   - 支持自动续期

### 域名重定向

旧页面路径由 `next.config.js` 收敛到新结构。多语言上线后，每条规则同时生成「无前缀」与「`/:locale(zh|en)` 前缀」两组，全部是迁移期临时重定向（307，`permanent: false`），避免浏览器把临时规则永久缓存：

```javascript
// next.config.js（节选，2026-12-28）
async redirects() {
  const rules = [
    ['/scene/:sceneId', '/scene/:sceneId/overview'],
    ['/scene/:sceneId/dialogue/:subSceneId', '/scene/:sceneId/sub/:subSceneId/demo'],
    ['/scene/:sceneId/learn/:subSceneId/practice', '/scene/:sceneId/sub/:subSceneId/train'],
    ['/scene/:sceneId/learn/:subSceneId', '/scene/:sceneId/sub/:subSceneId/learn'],
    ['/scene/:sceneId/practice/role-selection', '/scene/:sceneId/open-practice/role-selection'],
    ['/scene/:sceneId/practice/chat', '/scene/:sceneId/open-practice/chat'],
    ['/scene/:sceneId/practice', '/scene/:sceneId/open-practice'],
  ];
  return rules.flatMap(([source, destination]) => [
    { source, destination, permanent: false },
    { source: `/:locale(zh|en)${source}`, destination: `/:locale${destination}`, permanent: false },
  ]);
}
```

无前缀链接由 middleware 补 locale 前缀；显式 `/zh/...`、`/en/...` 旧链接命中带 `/:locale(zh|en)` 的规则。destination 未声明的 query（如逐句学习 `?retry=`）由 Next 原样透传。

---

## 监控与日志

### Vercel Analytics

```bash
# 启用 Web Analytics
# 在 Vercel 控制台 → Analytics 中启用

# 启用 Speed Insights
# 在 Vercel 控制台 → Speed Insights 中启用
```

### 日志查看

```bash
# 使用 Vercel CLI 查看日志
vercel logs <project-name>

# 查看实时日志
vercel logs <project-name> --follow
```

### 错误监控

建议集成 Sentry 进行错误监控：

```bash
# 安装 Sentry
pnpm add @sentry/nextjs

# 配置 Sentry
# 参考 https://docs.sentry.io/platforms/javascript/guides/nextjs/
```

---

## 回滚策略

### 自动回滚

Vercel 自动保留最近 10 个部署版本，可快速回滚：

```bash
# 通过 CLI 回滚到上一个版本
vercel rollback

# 回滚到指定版本
vercel rollback <deployment-id>
```

### 手动回滚

1. 在 Vercel 控制台进入 Deployments
2. 找到要回滚的版本
3. 点击 "..." → "Promote to Production"

### 数据库回滚

```bash
# 使用备份恢复
psql $DATABASE_URL < backup_20260115.sql

# 单个迁移的定向回滚（以 0006_dictionaries 为例，详见「数据库迁移」的手写迁移小节）
node scripts/apply-migration.mjs drizzle/0006_dictionaries.down.sql
```

> `drizzle/0006_dictionaries.down.sql` 已实测 up → down（中文值完整恢复）→ 再 up；其他手写迁移只在存在配套 `.down.sql` 时可定向回滚（0007 / 0008 / 0009 / 0010 均无 down）。回滚后三列是中文原值，不能直接跑 `check:dictionary`；如需再次校验字典一致性，先重新执行 up 再 `pnpm check:dictionary`。
>
> 多语言迁移 `0009` / `0010` 没有 `.down.sql`；`0010` 会删除旧中文列与 JSONB 译文键，回滚只能依赖迁移前备份或上游快照。本地备份仅存于 `.temp/i18n-run/backup.json`（已被 `.gitignore` 忽略、不入库），需要回滚前须提前另存到受控位置。

---

## 性能优化

### 构建优化

```javascript
// next.config.js
module.exports = {
  // 启用压缩
  compress: true,

  // 图片优化
  images: {
    domains: ['your-bucket.cos.ap-beijing.myqcloud.com'],
    formats: ['image/webp'],
  },

  // 代码分割
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
}
```

### 缓存策略

```typescript
// API 路由缓存控制
export async function GET() {
  const data = await fetchData()

  return NextResponse.json(data, {
    headers: {
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
    },
  })
}
```

---

## 相关文档

- [快速开始](../00-core/core-quickstart-v1.0.md) - 环境搭建
- [技术栈详解](../01-architecture/arch-tech-stack-v1.0.md) - 技术选型
- [API接口文档](../03-api/api-endpoints-v1.0.md) - 接口定义

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.15 | 2027-01-02 | 0014_quota_v2 迁移：手写迁移清单与 journal 补 0014（删 monthly_quota、加三列与 user_quota_grants 表） | AI |
| v1.14 | 2027-01-02 | 用户额度迁移 0013_user_quota：手写迁移清单补 0013，新增迁移与回滚小节 | AI |
| v1.13 | 2027-01-02 | 0012 管理后台与用量统计迁移：手写迁移清单补 `0012_usage_admin`；新增「迁移 0012_usage_admin」小节（admin 插件 5 列、`user_usage_events`、先库后代码、一次性 SQL 指定管理员、生产库 0000 漂移提醒与 down 回滚） | AI |
| v1.12 | 2027-01-01 | 登录一期（0011）：环境变量清单新增 `BETTER_AUTH_SECRET`、`BETTER_AUTH_URL`、`GOOGLE_CLIENT_ID/SECRET`、`RESEND_API_KEY`、`AUTH_EMAIL_FROM`、`AUTH_TRUSTED_ORIGINS`；新增「登录迁移 0011_auth」小节（内容、`apply-migration.mjs` 执行与 down 回滚、先库后代码、Google 回调与 Resend 域名验证、本地已应用/生产未执行现状）；手写迁移清单补 0011 | AI |
| v1.9 | 2026-12-28 | 新增「多语言部署」：next-intl 4.17.5、`[locale]` 动态路由与 middleware、`localePrefix: 'always'`、`NEXT_LOCALE` cookie、根路径语言判定与旧链接 307 重定向及部署检查清单；新增「多语言迁移 0009 → 0010」：expand/contract 的 DDL 与 JSONB 收口明细、本地 v4 审计（8702 条 zh/legacy_zh published overlay 哈希全部匹配、canonical CJK/空值残留全 0、vocab 2 条 zh overlay 本身不含汉字）、备份与报告仅存 `.temp/i18n-run/` 不入库且两迁移无 down；补充 `pnpm verify` 三步与 `check-dictionary-consistency` 的 canonical label + published zh overlay 语义（含无 DATABASE_URL 时 SKIP 退出 0）；标注 V5 生产发布记录只到 0008、新版字典校验不适用于旧 schema；「域名重定向」示例改为实际 `permanent: false` 双组规则 | AI |
| v1.11 | 2026-12-29 | 纠正多语言部署口径：`routing.defaultLocale`/middleware 根路径回退现为 `en`（`DEFAULT_LOCALE`），不再写旧默认 `zh` | AI |
| v1.10 | 2026-12-29 | 加固 0010 运维契约：明确只有 `drizzle-kit migrate` 的事务路径可执行收口，`apply-migration.mjs` 在载入环境前拒绝 0010；记录四组只读 preflight（schema/canonical/overlay/JSONB）与成功提交后仍只能靠备份恢复的边界，补充 ledger 基线与一次性非生产演练要求；静态合同测试通过，未在真实 PostgreSQL 上执行新守卫 | AI（复核独立评审修复） |
| v1.8 | 2026-12-27 | 新增「V5 生产发布流程」：生产库与本地 `.env.local` 是不同 Neon 分支、发布顺序「先库 → 再数据 → 后代码」、0002–0008 迁移与 0003 唯一索引已存在时的处理、V5 内容表同步范围与用户表保留、生产库字典一致性校验、`vercel curl --deployment` 冒烟要点、V5 音频缺口与自定义域名未 alias 的现状 | AI |
| v1.7 | 2026-12-19 | 修复 0007→0008 默认迁移顺序会静默清空语言资源的阻断风险：回填 SQL 内置进 `drizzle/0007_qa_language_resources.sql`（幂等、兼容旧列已删环境），迁移顺序简化为「按顺序 migrate 即可」；`.temp/backfill-qa-resources.cjs` 降级为离线质量复核工具 | AI |
| v1.6 | 2026-12-19 | 手写迁移列表补入 `0007_qa_language_resources.sql`（qa_pairs 加 vocabulary / alternatives）与 `0008_drop_subscene_language_resources.sql`（删 sub_scenes 旧两列），journal idx 7/8；新增「语言资源迁移 0007 / 0008」执行顺序（0007 → `.temp/backfill-qa-resources.cjs` 回填 → 0008 → --stats）、回填现状（53 条 qa 中 52 条有词汇、53 条有替代，旧替代为 patterns 占位且 text_cn 为空）与无 down.sql 的说明 | AI |
| v1.5 | 2026-12-17 | 迁移 0006 去除数据依赖：删除前后置断言，只改写命中的已知中文值，未命中值原样保留；一致性改由 `check:dictionary` 独立校验；本小节同步说明与自动执行前需先对齐数据 | AI |
| v1.4 | 2026-12-17 | 修正复审 G1/G3：①「数据库回滚」小节改为 `node scripts/apply-migration.mjs drizzle/0006_dictionaries.down.sql`，彻底移除 `.temp` 私有脚本引用；② 回滚机制表述与 `down.sql` 对齐——用 `dictionaries` 的 `key→zh` 还原三列（备份表不参与还原），随后 DROP 字典与备份表，需核对原值须在执行前自行导出；③ 注明回滚后三列为中文、要跑 `check:dictionary` 需先重新 up | AI |
| v1.3 | 2026-12-17 | 迁移/回滚命令改用随仓库入库的 `scripts/apply-migration.mjs`（新增 `pnpm db:migrate:file`）与 `scripts/check-dictionary-consistency.mjs`（新增 `pnpm check:dictionary`），移除 `.temp` 私有脚本依赖；回滚说明与 `down.sql` 实际行为统一：中文写回后 DROP 备份表与 `dictionaries`，要留档需在 down 前导出；补充执行器无事务的注意事项 | AI |
| v1.2 | 2026-12-17 | 新增「手写迁移（0004 起）与字典迁移 0006」小节：说明 0004 之后不走 `drizzle-kit generate`、只追加 `_journal.json`；补 0006 应用/校验/回滚命令（`apply-0006.cjs --up/--down`、`verify-0006.cjs`、`verify-restored.cjs`、`scripts/check-dictionary-consistency.mjs`）与「从 0006 起写入必须用字典 key」的约束；回滚策略补定向回滚示例 | AI |
| v1.1 | 2026-12-07 | 将部署架构图改为 Mermaid 分层流程图，新增部署流程图，提升可读性 | AI |
| v1.0 | 2026-02-24 | 初始版本 | AI |
