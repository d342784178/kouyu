# 语习集 - 部署流程文档

> 版本: v1.8
> 最后更新: 2026-12-27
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

- 访问 http://localhost:3000 查看首页
- 访问 http://localhost:3000/api/scenes 测试API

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

### 手写迁移（0004 起）、字典迁移 0006 与语言资源迁移 0007 / 0008

`0002` 之后的迁移是**手写 SQL**（`drizzle/0004_scene_content_model.sql`、`0005_*.sql`、`0006_dictionaries.sql`、`0007_qa_language_resources.sql`、`0008_drop_subscene_language_resources.sql`），只往 `drizzle/meta/_journal.json` 追加一条 `idx`/`when`/`tag`，不再补 snapshot——`drizzle-kit generate` 会尝试补齐缺失快照并夹带无关改动，不要用它生成新迁移。

`0006_dictionaries`（分类/难度枚举 key 化 + 通用字典表）的部署与回滚：

```bash
# 应用：通用手写迁移执行器（随仓库入库，读进程环境或 .env.local；按 --> statement-breakpoint 逐条执行）
node scripts/apply-migration.mjs drizzle/0006_dictionaries.sql

# 校验：字典 9 行、scenes/topics 只含字典 key、被引用 key 有中文文案（需 DATABASE_URL 或 .env.local，失败退出码 1）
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

### V5 生产发布流程（2026-12-27 实测）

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

```javascript
// next.config.js
module.exports = {
  async redirects() {
    return [
      {
        source: '/old-path',
        destination: '/new-path',
        permanent: true,
      },
    ]
  },
}
```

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

> `drizzle/0006_dictionaries.down.sql` 已实测 up → down（中文值完整恢复）→ 再 up；其余手写迁移的回滚按各自 `.down.sql` 执行。回滚后三列是中文原值，不能直接跑 `check:dictionary`；如需再次校验字典一致性，先重新执行 up 再 `pnpm check:dictionary`。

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
| v1.8 | 2026-12-27 | 新增「V5 生产发布流程」：生产库与本地 `.env.local` 是不同 Neon 分支、发布顺序「先库 → 再数据 → 后代码」、0002–0008 迁移与 0003 唯一索引已存在时的处理、V5 内容表同步范围与用户表保留、生产库字典一致性校验、`vercel curl --deployment` 冒烟要点、V5 音频缺口与自定义域名未 alias 的现状 | AI |
| v1.7 | 2026-12-19 | 修复 0007→0008 默认迁移顺序会静默清空语言资源的阻断风险：回填 SQL 内置进 `drizzle/0007_qa_language_resources.sql`（幂等、兼容旧列已删环境），迁移顺序简化为「按顺序 migrate 即可」；`.temp/backfill-qa-resources.cjs` 降级为离线质量复核工具 | AI |
| v1.6 | 2026-12-19 | 手写迁移列表补入 `0007_qa_language_resources.sql`（qa_pairs 加 vocabulary / alternatives）与 `0008_drop_subscene_language_resources.sql`（删 sub_scenes 旧两列），journal idx 7/8；新增「语言资源迁移 0007 / 0008」执行顺序（0007 → `.temp/backfill-qa-resources.cjs` 回填 → 0008 → --stats）、回填现状（53 条 qa 中 52 条有词汇、53 条有替代，旧替代为 patterns 占位且 text_cn 为空）与无 down.sql 的说明 | AI |
| v1.5 | 2026-12-17 | 迁移 0006 去除数据依赖：删除前后置断言，只改写命中的已知中文值，未命中值原样保留；一致性改由 `check:dictionary` 独立校验；本小节同步说明与自动执行前需先对齐数据 | AI |
| v1.4 | 2026-12-17 | 修正复审 G1/G3：①「数据库回滚」小节改为 `node scripts/apply-migration.mjs drizzle/0006_dictionaries.down.sql`，彻底移除 `.temp` 私有脚本引用；② 回滚机制表述与 `down.sql` 对齐——用 `dictionaries` 的 `key→zh` 还原三列（备份表不参与还原），随后 DROP 字典与备份表，需核对原值须在执行前自行导出；③ 注明回滚后三列为中文、要跑 `check:dictionary` 需先重新 up | AI |
| v1.3 | 2026-12-17 | 迁移/回滚命令改用随仓库入库的 `scripts/apply-migration.mjs`（新增 `pnpm db:migrate:file`）与 `scripts/check-dictionary-consistency.mjs`（新增 `pnpm check:dictionary`），移除 `.temp` 私有脚本依赖；回滚说明与 `down.sql` 实际行为统一：中文写回后 DROP 备份表与 `dictionaries`，要留档需在 down 前导出；补充执行器无事务的注意事项 | AI |
| v1.2 | 2026-12-17 | 新增「手写迁移（0004 起）与字典迁移 0006」小节：说明 0004 之后不走 `drizzle-kit generate`、只追加 `_journal.json`；补 0006 应用/校验/回滚命令（`apply-0006.cjs --up/--down`、`verify-0006.cjs`、`verify-restored.cjs`、`scripts/check-dictionary-consistency.mjs`）与「从 0006 起写入必须用字典 key」的约束；回滚策略补定向回滚示例 | AI |
| v1.1 | 2026-12-07 | 将部署架构图改为 Mermaid 分层流程图，新增部署流程图，提升可读性 | AI |
| v1.0 | 2026-02-24 | 初始版本 | AI |
