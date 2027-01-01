# 语习集 - 常见问题解决方案

> 版本: v1.18
> 最后更新: 2027-01-01
> 优先级: P1
> 阅读时间: 20分钟

---

## 文档简介

本文档汇总了语习集项目开发、部署和使用过程中常见的问题及解决方案，帮助开发者快速定位和解决问题。

---

## 目录

- [环境搭建问题](#环境搭建问题)
- [依赖安装问题](#依赖安装问题)
- [数据库问题](#数据库问题)
- [API服务问题](#api服务问题)
- [AI服务问题](#ai服务问题)
- [音频问题](#音频问题)
- [音频与交互问题（本轮重构新增）](#音频与交互问题本轮重构新增)（含 Q25 音频 404 与 TTS 兜底、Q26 dev 缓存陷阱）
- [多语言问题](#多语言问题)（Q28–Q34：前缀与 NEXT_LOCALE、缺词/collision、auto、API locale 与缓存头、英文界面译文、canonical 回退、TTS 500 边界）
- [部署问题](#部署问题)
- [性能问题](#性能问题)

---

## 环境搭建问题

### Q1: Node.js 版本不兼容

**问题描述:**
```
error: Next.js requires Node.js >= 18.0.0
```

**解决方案:**

```bash
# 检查 Node.js 版本
node -v

# 如果版本低于 18，使用 nvm 升级
nvm install 18
nvm use 18

# 或使用 n
n install 18
```

---

### Q2: pnpm 未安装

**问题描述:**
```
command not found: pnpm
```

**解决方案:**

```bash
# 安装 pnpm
npm install -g pnpm

# 验证安装
pnpm -v
```

---

## 依赖安装问题

### Q3: 安装依赖失败

**问题描述:**
```
ERR_PNPM_NO_MATCHING_VERSION
```

**解决方案:**

```bash
# 1. 清除缓存
pnpm store prune

# 2. 删除 node_modules
rm -rf node_modules

# 3. 重新安装
pnpm install

# 4. 如果仍失败，尝试使用 npm
npm install
```

---

### Q4: 依赖冲突

**问题描述:**
```
ERR_PNPM_PEER_DEP_ISSUES
```

**解决方案:**

```bash
# 使用 --legacy-peer-deps 标志
pnpm install --legacy-peer-deps

# 或在 .npmrc 中添加
# legacy-peer-deps=true
```

---

## 数据库问题

### Q5: 数据库连接失败

**问题描述:**
```
Error: connect ECONNREFUSED
```

**解决方案:**

1. **检查环境变量**
   ```bash
   # 确认 .env.local 中 DATABASE_URL 格式正确
   DATABASE_URL=postgresql://username:password@host/database?sslmode=require
   ```

2. **验证数据库服务**
   ```bash
   # 测试连接
   psql $DATABASE_URL
   ```

3. **检查网络连接**
   - 确认数据库服务运行中
   - 检查防火墙设置
   - 确认 SSL 配置正确

---

### Q6: Drizzle ORM 查询失败

**问题描述:**
```
Error: relation "scenes" does not exist
```

**解决方案:**

```bash
# 1. 推送 schema 到数据库
npx drizzle-kit push

# 2. 或执行迁移
npx drizzle-kit migrate

# 3. 验证表结构
npx drizzle-kit studio
```

---

### Q7: 数据库字段映射错误

**问题描述:**
字段名与数据库列名不匹配（如 `audioUrl` vs `audio_url`）

**解决方案:**

```typescript
// 手动映射字段
const scene = {
  id: sceneData.id,
  audioUrl: sceneData.audio_url, // 手动映射
  // ...
}
```

---

### Q27: 页面数据比数据库/接口旧（例如子场景数一直显示 0）

**问题描述:**
数据库里 `sub_scenes` 已经是新值，`/api/topics/[id]` 也返回新值，但 SSR 页面仍渲染旧值；清浏览器缓存、加时间戳 query、重新部署都无效。

**根因:**
Next.js 14 的 fetch 数据缓存会把**服务端 SQL 请求**也按 query 文本写进 Data Cache（路由未显式声明动态时走 `auto cache`），而该缓存跟随部署持久化。于是同一句 SQL 在数据变更后仍命中旧结果。

判定方法：在同一个函数里把同一句 SQL 执行两次，第二次在 SQL 末尾加 `/* variant */`。若旧文本返回旧值、新文本返回新值，即为缓存命中；也可以对比 runtime logs 里的查询结果与 API 返回值。

**解决方案:**
DB 客户端统一在 `src/lib/db/index.ts` 创建，并强制 `fetchOptions: { cache: 'no-store' }`：

```typescript
export const sql = neon(process.env.DATABASE_URL || '', {
  fetchOptions: { cache: 'no-store' },
})
```

页面与路由一律 `import { sql } from '@/lib/db'`，不再各自 `neon()`。注意：写成 `neonConfig.fetchOptions = ...` 无效——`fetchOptions` 只接受传给 `neon(...)` 的客户端级参数。

**目录数据的 TTL 缓存与在途去重（v1.7，v1.9 扩面，v1.11 补在途去重）：** DB 层仍保持 no-store；主题 / 场景 / 子场景 / 问答 / 练习题以及场景大纲元数据（`scene-overview-scene`）、语言资源条数（`language-resource-counts`）、场景基础信息（`scene-basic-info`）这类目录只读数据由 `src/lib/db/cache.ts` 的 `cachedCatalog` 显式缓存（`unstable_cache`，默认 TTL 60s，环境变量 `CATALOG_CACHE_TTL_SECONDS` 可调，统一 tag `catalog`）。`unstable_cache` 自身不合并冷缓存的并发请求，所以 `cachedCatalog` 另有一层按 `keyParts + args` 的模块级 in-flight Promise 去重（`finally` 释放、失败不缓存 Promise），`generateMetadata` 与页面组件并发调用或冷缓存并发只打一次 SQL，不再另套 `React.cache`。因此数据更新后页面最多延迟一个 TTL 生效，无需重新部署；同一服务端进程内的写路径可用 `revalidateTag('catalog')` 立即失效。带 `userId` 的进度 / 作答查询不缓存。若页面显示旧值：先确认是否仍在 TTL 内，再按上面的 `/* variant */` 方法判断是否 SQL 层被缓存。

**点击导航后先看到骨架、稍后才出内容：** 全站只有根 `src/app/[locale]/loading.tsx`（locale-aware `usePathname()` → `resolveRouteLoading()` → `RouteLoading`），骨架与目标页同 `glow` / 高度 / 版式；Neon HTTP 冷连接仍可能带来 1–5 s 真等待（间歇 `ECONNRESET` 会拖到 ~30s），骨架只消除「点了没反应」的真空期，不消除网络延迟。若骨架与目标页色温、高度或版式不一致，检查 L0 单一真源 `src/lib/route/visual.ts` 的 `resolveRouteVisual()`（glow / immersive / skeletonPreset），以及消费方 `AppShell`、`PageShell`、`SubSceneLearnShell`、`RouteLoading` 是否都从中派生，不得在页面或骨架里另写 `glow="gX"` / `page-glow--gX`；同时核对预设几何是否与目标页同源（`index` 左对齐 `PageHead`、`scene-list` 分类标题 + 横向 248×158 封面轨、`topbar` 44px 返回钮、`topic` 240px 封面 + 序号场景行、`overview` 24px hero + 单 42px 墨胶囊 + 发丝线路线、`immersive` 7px 气泡收角 + `.dock.reader-dock`）。服务端读失败会由根 `src/app/[locale]/error.tsx` 接住并给出重试按钮，不应在页面里 catch 成 `notFound()` 或空数组。

---

## API服务问题

### Q8: API 返回 500 错误

**问题描述:**
```json
{
  "error": "Internal server error"
}
```

**解决方案:**

1. **查看服务器日志**
   ```bash
   # 开发环境
   pnpm dev
   
   # 查看 Vercel 日志
   vercel logs <project-name>
   ```

2. **检查环境变量**
   - 确认所有必需的环境变量已配置
   - 检查变量名是否正确

3. **验证数据库连接**
   ```bash
   curl http://localhost:3000/api/scenes
   ```

---

### Q9: API 返回 404

**问题描述:**
```json
{
  "error": "Not found"
}
```

**解决方案:**

1. **检查路由路径**
   - 确认 API 路由文件位置正确
   - 检查动态路由参数

2. **验证文件结构**
   ```
   src/app/api/scenes/
   ├── route.ts          # GET /api/scenes
   ├── [id]/
   │   └── route.ts      # GET /api/scenes/[id]
   └── categories/
       └── route.ts      # GET /api/scenes/categories
   ```

---

## AI服务问题

### Q10: GLM API 调用失败

**问题描述:**
```
Error: GLM API调用失败: 401
```

**解决方案:**

1. **检查 API 密钥**
   ```bash
   # 确认 .env.local 中 GLM_API_KEY 正确
   GLM_API_KEY=your_actual_api_key
   ```

2. **验证 API 额度**
   - 访问 [智谱AI控制台](https://open.bigmodel.cn)
   - 检查剩余额度

3. **检查网络连接**
   ```bash
   # 测试 API 连通性
curl https://open.bigmodel.cn/api/paas/v4/chat/completions \
     -H "Authorization: Bearer $GLM_API_KEY"
   ```

---

### Q11: AI 响应超时

**问题描述:**
```
Error: Request timeout
```

**解决方案:**

```typescript
// 增加超时时间
const response = await fetch(GLM_API_URL, {
  method: 'POST',
  headers: { ... },
  body: JSON.stringify({ ... }),
  signal: AbortSignal.timeout(30000), // 30秒超时
})
```

---

## 音频问题

### Q12: 音频播放失败

**问题描述:**
音频无法播放，控制台显示 404 或跨域错误

**解决方案:**

1. **检查音频 URL**
   ```typescript
   // 确认 URL 格式正确
   const audioUrl = buildAudioUrl('COS:/scene/daily_001/dialogues/...')
   ```

2. **使用音频代理**
   ```typescript
   // 通过代理解决跨域
   const proxyUrl = `/api/audio/proxy?url=${encodeURIComponent(audioUrl)}`
   ```

3. **检查 COS 配置**
   - 确认 Bucket 存在
   - 检查文件是否存在
   - 验证 CORS 配置

---

### Q13: 语音生成失败

**问题描述:**
```
Error: Speech synthesis failed
```

**解决方案:**

1. **检查 Azure 配置**
   ```bash
   # 确认环境变量
   AZURE_SPEECH_KEY=your_key
   AZURE_SPEECH_REGION=your_region
   ```

2. **使用备用 TTS**
   ```typescript
   // 降级到 Edge TTS
try {
     const result = await azureSpeech(text)
   } catch {
     const result = await edgeTTS(text)
   }
   ```

---

## 音频与交互问题（本轮重构新增）

### Q18: 整段朗读没有声音，但接口看着「正常」

**问题描述:**
点击播放/重听毫无反应，控制台只有一串 400，或干脆什么都没有；`/api/open-test/speech` 在网络面板里全是红。

**根本原因:**
客户端的 `difficultyLevel` 是**非法值**（最常见：界面用 beginner，服务端只认 easy/medium/hard）。服务端返回 400 `INVALID_DIFFICULTY`，客户端 `catch` 把失败吞成 `null`，于是「合成失败」与「这段本来就没音频」在调用方看起来一模一样。

**排查:**

1. 网络面板看 `/api/open-test/speech` 的**响应体**，不要只看状态码：`{ "code": "INVALID_DIFFICULTY" }` 就是它。
2. 读朗读诊断账本：`tts-client` 的 `getSpeechFailure()` 会记下稳定 `code`——这正是 `code` 字段存在的理由，自然语言的错误信息检索不到。

**修复:**

```typescript
import { normalizeDifficultyLevel } from '@/lib/conversation/difficulty-classifier'
const difficultyLevel = normalizeDifficultyLevel(rawFromUi)  // 不要写成 as DifficultyLevel
```

`as` 只骗编译器，运行时字符串分毫未变——这正是这个缺陷能穿过 `tsc` 的原因。

---

### Q19: 两段声音叠在一起，点「听自己」时老师还在念

**问题描述:**
老师慢读没结束就点用户录音的「听自己」，两层声音同时响，且没有任何按钮能停下。

**根本原因:**
页面直接 `new Audio()` 播放，绕过了 `speech-player` 的实例仲裁与 `GlobalAudioController` 的互斥。**同一时刻只应有一个输出源**，这条约束不能靠自觉。

**修复:**
页面侧禁止 `new Audio`（`pnpm check:boundary` 会 FAIL），统一走 `playAudioUrl(url, { key, owner, onStateChange })`。注意 `key` 是「播放实例身份」，`owner` 是「界面归属身份」——重听同一段时必须每次换 `key`（否则第二次点击被当成暂停），而 `owner` 保持不变（否则高亮会丢）。

---

### Q20: 「完成学习」跳到 404

**问题描述:**
复盘页点完成，落到 `/scene/{id}`，页面不存在。

**根本原因:**
路由是凭印象拼的。旧版本真实存在的只有 `/scene/[sceneId]/overview` 与场景级 `/scene/[sceneId]/practice/*`，`/scene/{id}` 没有任何 `page.tsx`。现在 `/scene/{id}` 由 `next.config.js` 永久重定向到 `overview`，子场景页面也已统一收敛到 `/scene/{id}/sub/{subSceneId}/*`。

**修复:**
跳到 `/scene/{id}/overview`。判断依据仍是 `src/app/**/page.tsx` 的实际存在与 `next.config.js` 的重定向表，不是「看起来应该有」。

---

### Q21: 底部按钮点不动 / 被导航栏遮住

**问题描述:**
复盘页底部的固定操作条与自主练习页的底部按钮，视觉上在、点击无反应；iPhone（有 Home Indicator）上更明显。

**根本原因:**
底部带高度有**两个真源**：`main` 的 `pb` 只让了 5rem，而固定元素让的是 5rem + `env(safe-area-inset-bottom)`。差值恰好等于安全区高度，在有刘海的机型上就是「按钮被导航压住」。

**修复:**
只用一个 token（`src/styles/globals.css`）：

```css
--bottom-nav-h: 5rem;
--bottom-nav-safe: env(safe-area-inset-bottom, 0px);
--bottom-reserve: calc(var(--bottom-nav-h) + var(--bottom-nav-safe));
```

`main` 用 `pb-[var(--bottom-reserve)]`；固定元素用 `.bottom-above-nav { bottom: var(--bottom-reserve); }`。**不要再单独写 `env(safe-area-inset-bottom)`**——同一概念两个值就会再次漂移。

> 排查口诀：元素「看得见但点不到」时，先用 `document.elementsFromPoint(x, y)` 看命中的最上层是谁。如果命中的是 NAV，就不是 z-index 问题，而是**布局留白不足**——加 `z-index` 只会让它盖住导航，问题更糟。

---

### Q22: 窄屏下输入区的圆形按钮变成椭圆 / 语音按钮被挤成一条

**问题描述:**
自主练习页在真机（320–390px 宽）上，键盘切换、发送、麦克风三个 48px 圆钮明显变扁；语音态下「开始录音」按钮几乎占满整行、键盘按钮被压到屏幕边缘。

**根本原因:**
输入框同时写了 `flex-1` 与固定 `w-64`（底宽 256px），而三个圆钮**没有 `shrink-0`**。flex 容器宽度不够时浏览器默认压缩所有可压缩项——输入框有 `flex-1` 会伸，按钮没写 `shrink-0` 就会被压缩。圆角是 `rounded-full` + 固定 `w-12 h-12`，宽度被压到 40px 而高度仍是 48px，于是圆变成椭圆。语音态的主按钮同样是把宽度写进 padding（`px-24`：左右各 96px），窄屏直接溢出。

**修复:**
弹性布局要表达的是「谁能伸、谁不能缩」，而不是「谁多宽」：

```html
<!-- 输入框：可伸、可缩到 0，不声明底宽 -->
<input class="flex-1 min-w-0 h-12 px-5 rounded-full" />
<!-- 圆形按钮：尺寸是契约，绝不参与压缩 -->
<button class="shrink-0 h-12 w-12 rounded-full" />
<!-- 语音主按钮：用 flex-1 + max-w 表达"尽量宽但有上限" -->
<button class="h-12 min-w-0 flex-1 max-w-[260px] px-6 rounded-full" />
```

> 排查口诀：圆钮变椭圆几乎总是 `shrink` 问题，不是 `rounded-full` 写错了。桌面全屏看不出这类问题——它只在容器宽度接近内容宽度时出现，所以验收必须把视口拉到 375px 宽。

---

### Q23: AI 回复气泡没有翻译 / 没有重听按钮

**问题描述:**
AI 对话页里，学习者自己的发言有「分析」按钮，AI 的回复气泡下方却什么都没有；同一套组件在自主练习页是正常的。

**根本原因（两个，必须分开看）:**

1. **构建版本落后**：`onReplay` / `onTranslate` 的接线是在 `50285f6`（分层重构）里才加进 `AIDialogueStage` 的，再之前的版本确实一个动作都没有。看到「界面上没有按钮」时先确认浏览器跑的是不是最新构建，而不是直接改组件。
2. **入口条件被误读**：`AiMessage` 只在**拿到回调**时渲染按钮（`onReplay && hasText` / `onTranslate`）。页面漏传回调不会报错，只是安静地不画按钮——这正是「可用性缺陷伪装成设计选择」的典型形态。

**排查顺序:**

```bash
# 1) 组件层是否真的会画（不依赖页面、不依赖浏览器）
node temp/verify-refactor.mjs   # 断言 AI 气泡同时有「播放 AI 语音」与「翻译成中文」
# 2) 页面是否传了回调
grep -n "onReplay\|onTranslate" "src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx"
```

两处都成立却仍然看不到按钮，才去看是不是被流式占位吞掉了：页面先插一条空 AI 消息当打字机容器，空 `text` 时 `AiMessage` 返回 `null`（否则屏幕上会同时出现气泡与「正在输入」两个框）。等第一个 delta 到达、`text` 非空，动作条就会一起出现——这属于正常的首字延迟，不是按钮缺失。

---

### Q24: AI 对话页找不到「本次目标」了（或者它跑到了别处）

**问题描述:**
改造后「本次目标」不再是消息区上方的一张卡片，收起态只显示一个「目标 0 / 3」的胶囊触发器，位置在页头右栏空位（与大纲页同款两行标题并排，不撑高页头）。按旧习惯在消息区上方找，会以为功能被删了。

**这是设计变更，不是缺陷。** 根因：这张卡回答的是「还差什么」，答案多数轮次不变，却按块级元素独占约 64px 高度，把消息区挤成一条缝——而页头右栏那一大片本来是空白。

**排查顺序:**

```bash
# 1) 触发器是否真的被 portal 进页头右栏插槽（不依赖肉眼）
grep -n "sub-scene-header-slot" "src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx"
grep -n "slotId=" "src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/AIDialogueStage.tsx"

# 2) 浏览器里确认 DOM 归属
#    在控制台执行：
#    document.getElementById('sub-scene-header-slot')
#      .contains(document.querySelector('button[aria-controls="coverage-drawer"]'))
#    应返回 true
```

**三种典型误判:**

1. **按可见文字找**。收起态可见文字只有「目标 0 / 3」，语义在 `aria-label`（`本次目标，已覆盖 0 / 3，点击展开清单`）上。`getByText('本次目标')` 永远等不到，`getByRole('button', { name: /本次目标/ })` 才能命中。
2. **点开发现没有遮罩**，以为点外面不会关。关闭靠 `document` 级 `pointerdown` 与 `Escape`，不是全屏透明层——透明层会吃掉页面上的一次点击（点消息区以为在滚动，实际只是关掉了浮层）。
3. **以为展开会撑开页头**。展开是 `absolute` 浮层，覆盖在消息区之上，消息区的 `y` 坐标不应变化。若发现展开后消息区整体下移，说明有人把它改回了内联展开——那是回退，不是新标准。

---

### Q25: 听力题/跟读屏点播放没声音，或者按钮一直转圈

**问题描述:**
三种表象，根因不同：

1. 点下去按钮一直转圈（`loading`），几秒后才出声或变红。
2. 点了立刻变红（`error`），再点还是红。
3. 播放中音量很小/没有声音，但按钮显示 `playing`。

**背景（这是数据现状，不是代码 bug）:**
`qa_pairs.audio_url` 的 750 条、`practice_questions.content.audioUrl` 的 40 条**全部指向不存在的 COS 对象**（桶里没有 `qa/` 目录）。直连返回 404：

```bash
curl -sI "https://kouyu-scene-1300762139.cos.ap-guangzhou.myqcloud.com/qa/questions/daily_001_sub_1_qa_1.mp3" | head -1
# HTTP/1.1 404 Not Found
```

**当前口径（v1.51 起）：有录音就只播录音，不再自动换 TTS。** 录音坏掉时按钮进入 `error` 态（红底、可重试），而不是把失败伪装成「有声音」。只有**没有 `audio_url`** 的来源（例如跟读屏某句没有录音）才由 `sceneAudioSource()` 选择 `{ kind: 'tts' }` 走服务器合成（`/api/open-test/speech` → `/api/open-test/audio/<id>`）。

**排查顺序:**

```bash
# 1) TTS 链路本身是否通（只影响「没有录音」的条目）
curl -s -X POST http://localhost:3000/api/open-test/speech \
  -H 'Content-Type: application/json' \
  -d '{"text":"Welcome! Do you have a reservation?"}' | head -c 200
# 期望：{"audioUrl":"/api/open-test/audio/...","voice":"en-US-AriaNeural",...}

# 2) 录音代理链路（404 = 对象不存在，属数据问题，不是播放层 bug）
curl -sI "http://localhost:3000/api/audio/proxy?path=COS%3A%2Fqa%2Fquestions%2Fdaily_001_sub_1_qa_1.mp3" | head -1

# 3) 页面里不应再有 <audio> 或 audioRef（v1.51 起播放元素只由 speech-player 创建）
grep -rn "audioRef\|<audio" src/app | grep -v "phrase-detail" || echo "clean"
```

**看状态而不是猜:** 四个页面的音频按钮都带 `data-state`（`idle`/`loading`/`playing`/`error`）。`error` 是资源问题（重试无用，先修数据）；`loading` 卡住是合成慢（实测首包 1.3–7.7s，属正常）；`playing` 但没声音查系统音量/静音标签页。

**两种典型误判:**

1. **「点了没声音」先怀疑 TTS 挂了**。先看 `data-state`：录音 404 现在是 `error`，不会再静默换 TTS；只有无录音的条目才走合成。
2. **「按钮点了不灭」以为是 CSS**。全局互斥由 `speech-player` 单例完成，身份键 `audioSourceKey()` 在整段播放期间不变；停必须走 `useAudioPlayback.stop()` → `stopSpeech()`。页面自己 `pause()` 不会清模块级 `activeAudio`，下一次 toggle 会判成「还在播」。

**不要绕过 hook 直接调 `playAudioUrl`**：快照（`loading`/`playing`）与按钮高亮都来自同一份订阅，绕过它会让按钮状态与真实播放分叉。
---

### Q26: 改了源码，浏览器里跑的还是旧代码

**问题描述:**
`src/` 已经改完、类型检查也过了，页面上却看不到变化；更麻烦的是**部分功能生效、部分不生效**，看起来像「这次改动只对了一半」。

**根因:** dev 服的 `.next` 缓存与实际编译产物脱节。本仓库实测遇到过一次持续数十分钟的情况：页面能开、接口能通，但 `/_next/static/chunks/app/scene/%5BsceneId%5D/learn/%5BsubSceneId%5D/page.js` 一直是几十分钟前的旧产物，grep 任何新加的标识都零命中。这时靠「看页面像不像」判断是否生效一定会误判。

**判断方法（不靠肉眼）:**

```js
// 浏览器控制台：直接把 chunk 拉下来看有没有新标识
const u = [...document.querySelectorAll('script')].map(s => s.src).find(s => /learn.*page/.test(s))
fetch(u, { cache: 'no-store' }).then(r => r.text()).then(t => console.log(t.includes('useAudioPlayback')))
// false = 新代码根本没下发
```

**处理:**

```powershell
# 1) 杀 3000 端口（MSYS 的 taskkill //F //PID 不生效，必须用 PowerShell）
Get-NetTCPConnection -LocalPort 3000 -State Listen |
  Select-ExpandProperty OwningProcess -Unique |
  ForEach-Object { Stop-Process -Id $_ -Force }

# 2) 清编译产物
Remove-Item -Recurse -Force .next

# 3) 重启
pnpm dev
```

**不要做的事:** 不要在别的端口再起一个 dev。两个实例共用同一个 `.next`，会互相覆盖产物，报出来的错长这样：

```
Cannot find module './vendor-chunks/@opentelemetry+api@1.9.0.js'
```

那看起来像依赖装坏了（于是有人去重装 `node_modules`），实际只是两个 dev 在抢同一个目录。

---

## 多语言问题

> 2026-12-28 新增：v4 分支已落地 zh / en 界面多语言。先分清三件事：**界面/支持语言**（zh 或 en）、**目标语**（永远是英语，不随界面变）、**内容存储**（英文 canonical + `content_localizations` 的 zh overlay）。下面每条先给判定依据，再给修复方向。

### Q28: 页面语言不对 / 根路径跳到别的语言？先确认 `/zh`、`/en` 前缀与 `NEXT_LOCALE`

**问题描述：** 访问 `http://localhost:3000/` 后没有落在期望的界面语言；或切换语言后，页面文案与部分请求的语言不一致。

**判定与排查：**

1. **页面 URL 必须带 locale 前缀。** 页面全部位于 `src/app/[locale]/**`，`src/i18n/routing.ts` 为 `locales: ['zh', 'en']`、`defaultLocale: 'en'`、`localePrefix: 'always'`；不带前缀的页面路径先被 `src/middleware.ts`（`next-intl/middleware` 的 `createMiddleware(routing)`）重定向到 `/zh/...` 或 `/en/...`。middleware 的 matcher 只拦页面（排除 `api`、`_next`、`_vercel` 和带扩展名的文件），`/api/**` 不进这套页面路由，API 语言见 Q31。
2. **根路径目标 locale 的优先级固定：** `NEXT_LOCALE` cookie → `Accept-Language` → 默认 `en`。例如旧会话带着 `NEXT_LOCALE=zh`，直接访问 `/` 仍会被带回 `/zh`；显式访问 `/en/...` 以路径为准，不被旧 cookie 覆盖。
3. **窥探 `NEXT_LOCALE`：**
   - 浏览器 Console：`document.cookie.split('; ').find((c) => c.startsWith('NEXT_LOCALE=')) ?? 'NEXT_LOCALE is not set'`（next-intl 默认 `sameSite: 'lax'`，本仓库未设 `HttpOnly`）；也可看 DevTools → Application → Cookies。
   - 看网络：DevTools → Network → 文档请求的 `Set-Cookie` 与后续请求的 `Cookie`；命令行可试 `curl -sI http://localhost:3000/ -H 'Accept-Language: en-US' | grep -i '^set-cookie'`（本地 dev 需已启动）。
   - 隔离复现：用无痕窗口或无 cookie 的 curl 对比，或显式带 `-H 'Cookie: NEXT_LOCALE=en'`；先清 cookie 再测根路径，避免把旧偏好当 bug。
4. **页面语言与客户端请求语言不一致时：** `getClientLocale()`（`src/lib/i18n/client-locale.ts`）优先取显式参数，其次读 `document.documentElement.lang`，再默认 `en`。`src/app/[locale]/layout.tsx` 把 zh 输出为 `<html lang="zh-CN">`、en 输出为 `<html lang="en">`，`matchSupportedLocale` 把 `zh-CN` / `en-US` 归一成 `zh` / `en`。所以先看 `<html lang>` 是否与 URL 前缀一致（应分别为 `zh-CN` / `en`），以及 next-intl 导航在带 `locale` 跳转时是否同步写入了 `NEXT_LOCALE`。

---

### Q29: 页面报缺词或 `Message namespace collision`（缺词 / 命名空间冲突）

**判定：** `src/i18n/messages.ts` 的 `loadMessages(locale)` 在服务端按当前 locale 合并：基础文件 `messages/<locale>.json` + 功能组 `messages/<locale>/{learn,catalog,open}.json` + 生成文案 `messages/<locale>/auto.json`。缺词时 next-intl 报 `MISSING_MESSAGE`（如 `MISSING_MESSAGE: auto`）；命名空间冲突时加载直接抛出 `Message namespace collision for "<key>" in locale <locale>`。

**排查顺序：**

1. 先用 Q28 确认当前 locale。同一 key 要同时存在于 zh 与 en 的对应目录。2026-12-28 实测基线：zh / en 的 `auto.json` 各 464 个 key 且集合一致；`learn.json` 各只有 1 个顶层 `learn` 组；`catalog.json`、`open.json` 均为空；基础文件含 `meta` / `common` / `nav` / `home` / `language` / `error` / `profile` 7 个顶层组。
2. 手写组 `learn` / `catalog` / `open` 的顶层 key 不能与基础文件或已合并的组**同名但值不同**：检查逻辑是 `if (key in merged && JSON.stringify(merged[key]) !== JSON.stringify(value)) throw ...`。同名且 JSON 完全一致不会抛错，但会被后合并的组覆盖；新增功能文案优先放对应功能的组文件，不要往共享基础文件塞同名顶层组。
3. `auto` 是保留命名空间：合并结果里只要已有顶层 `auto`（基础文件或功能组里手写了 `"auto"`），loader 直接抛碰撞。不要在 base / learn / catalog / open 里定义 `auto`。
4. 修完重启 dev 或重新请求页面，并看服务端日志与浏览器 Console；只补目标语言文字，不要用中文兜底英文界面（见 Q32）。

---

### Q30: `auto` 文案为什么是扁平 namespace？改完仍报 `MISSING_MESSAGE: auto`

**结论：** `messages/<locale>/auto.json` 不是按页面分组的嵌套 JSON，而是一张**扁平的 `key → 文案` 表**：自动抽取给每个中文模板生成稳定 key `a_<hash>`（当前 zh / en 各 464 条、key 集合一致），值里用位置参数 `{v0}`、`{v1}`…。`loadMessages` 不会把它摊到根上，而是**整体挂到 `merged.auto = auto`**；客户端统一通过 `useTranslations('auto')` 或 `src/i18n/use-auto-t.ts` 的 `useAutoT()` 读取：

```typescript
const t = useTranslations('auto')
// useAutoT()(key, ...values)：values 按位置变成 ICU 参数 v0、v1、…
const vars: Record<string, string | number> = {}
values.forEach((value, index) => { vars[`v${index}`] = typeof value === 'number' ? value : String(value ?? '') })
return t(key as never, vars as never)
```

**常见错误：**

- 以为它是顶层键而用 `useTranslations()` 直接查 `a_xxx`，或把扁平文件摊到根：根上不应该有 `auto` 组（loader 会自己挂 `merged.auto = auto`），否则查 `auto` 命名空间会落空并可能报 `MISSING_MESSAGE`。
- 在 `auto.json` 里再套一层 `{ "auto": { ... } }`：查 `auto.a_xxx` 会找不到。`auto.json` 文件本身必须保持扁平。
- 只给 zh 加了 `a_<hash>`，或 en 漏了模板占位符：两种语言 key 集合应一致，en 的 `{v0}`、`{v1}`… 数量与位置必须和调用方传参一致，否则会残留占位符或参数错位。
- 手工可编辑或属于产品流程的文案（如 `home`、`profile`、`learn` 等）优先放手写功能命名空间，不要和生成的 `auto` 混放。

---

### Q31: API 返回的语言不对，或共享缓存把 zh / en 串了

**解析顺序（`src/i18n/request-locale.ts` 的 `resolveRequestLocale(request, bodyLocale?)`）：** 取第一个命中的来源：

1. `?locale=` query；
2. 请求体 `body.locale`（仅显式传入时）；
3. `x-app-locale` 请求头；
4. `NEXT_LOCALE` cookie；
5. `Accept-Language`（支持 q 值、跳过 `*` 与 q=0，`zh-CN` / `en-US` 归一成 `zh` / `en`）；
6. 默认 `en`。

显式来源取值非法（如 `?locale=fr`、`body.locale='fr'`、非法 `x-app-locale`）时不会静默改用 cookie：带校验的端点（调用 `invalidLocaleResponse` 的路由）直接返回 HTTP 400，`code` 为 `UNSUPPORTED_LOCALE`，`error` 文案按解析到的回退语言给 `不支持的语言：fr` 或 `Unsupported locale: fr`。只有隐式来源无匹配时才落到默认 `en`。

**客户端实际带了什么：** 多数客户端请求用 `getClientLocale()` 从 `<html lang>` 取当前页面 locale，再放进 query、body 或请求头——例如 `transports.ts`、查词/词书/短语等把 locale 放 query 或 body；学习页 `PracticeStage` / `ReviewStage` 发请求带 `x-app-locale: <locale>`。排查时先看本次请求 URL / body / header 里的 locale，再看 cookie；不要只删 cookie 就断言 API 语言错了。

**缓存头规则（调用 `applyLocaleCacheHeaders` 的目录/查询路由）：**

| 解析来源 | `explicitPublic` | 响应 `Cache-Control` |
|---|---|---|
| 合法 `?locale=zh` 或 `?locale=en` | true | 路由声明的公共头，如 `/api/topics`、`/api/scenes` 的 `public, s-maxage=60, stale-while-revalidate=30`；`/api/dictionaries` 的 `public, max-age=0, s-maxage=300, stale-while-revalidate=86400` |
| `body.locale` / `x-app-locale` / `NEXT_LOCALE` / `Accept-Language` / 默认值 | false | `private, no-store` |

只有合法 `?locale=` 才把语言作为 URL 的一部分进入公共缓存键；其余来源哪怕值是 `en` 也一律私有。补充：`/api/dictionaries?fresh=1` 走 `no-store, no-cache, must-revalidate`（告警条重试绕开旧 CDN 条目）；`/api/scenes/[id]` 等个别路由本身返回 `no-store` 系列。**复现串语言：**

```bash
# 显式 query：应返回 public 头，正文语言与 locale 一致
curl -s -D - 'http://localhost:3000/api/topics?locale=en' -o /dev/null | grep -i cache-control
# 仅靠请求头/cookie 解析：应返回 private, no-store
curl -s -D - http://localhost:3000/api/topics -H 'x-app-locale: en' -o /dev/null | grep -i cache-control
```

---

### Q32: 英文界面里出现了中文译文 / 英文句子自带「翻译」——是预期还是泄漏？

**预期行为（不是缺翻译）：** `en` 只是界面与支持语言，英语始终是唯一目标语，英文界面不显示英语目标句的译文或中文注释：

- **读路径**：`loadUsableOverlays` 对 `locale === 'en'` 直接返回空 Map（英文永不读 overlay）；`src/lib/i18n/merge.ts` 的 `localize*` 在 `en` 时把 `translation`、`triggerTranslation`、例句 / 短语译文字段置 `undefined`，不会返回 zh 译文，释义/标题等回退英文 canonical。
- **生成路径**：`src/i18n/prompts.ts` 的 `feedbackLanguageInstruction('en')` 要求解释、提示、反馈用清楚易懂的英文，并明确 `Do NOT generate English translations of English target sentences or examples`；英语目标句、目标短语、可接受回答、英文例句与 JSON keys 保持原样。
- **翻译接口**：`/api/translate` 在解析到 `en` 时直接返回 `{ "translation": "", "skipped": true }`，不调用 LLM 做英译英；`zh` 才生成中文释义。

**如果英文界面真的渲染了中文：** 先抓对应 API 原始响应（带 `?locale=en`、`body.locale='en'` 或 `x-app-locale: en`），看 `translation` 等字段是否已省略、目标句/释义是否为英文。API 正确而页面仍显示中文时，问题在消费端组件无视 `en` 渲染了译文或翻译入口（或用了旧的缓存响应）：按 `useLocale()` 与字段是否为空加守卫，**不要**为了让它「看起来有内容」而恢复 en 译文或开放英译英。若 API 原始响应本身带中文，再按 Q31 查实际解析到的 locale，以及 canonical 是否残留中文（本地 v4 审计残留全为 0，见 Q33）。

---

### Q33: 中文界面某些条目显示英文 —— canonical 回退，不是「中文 canonical 没了」

**机制：** 0010 之后 canonical 列只存英文，中文只来自 `content_localizations` 的 `zh` overlay。运行时 `loadUsableOverlays` 只认同时满足以下条件的行（`src/lib/db/localizations.ts` 的 `isUsableOverlay`）：

- `status = 'published'`（`draft` / `stale` 都不读）；
- `hash_version = 'v1'` 且 `source_hash` 非空；
- `source_hash` 等于当前 canonical 按 `computeContentSourceHash(entityType, canonical, 'v1')` 重算的值——canonical 的语义字段改动后，旧 overlay 的哈希即失效。

`src/lib/i18n/merge.ts` 的 `localize*` 对缺失或空白的 overlay 字段回退到 canonical 英文；**绝不回退中文**（其他语言同样以英文为安全回退）；`en` 根本不读 overlay。字典同一套语义：`dictionaries.label` 是英文 canonical，中文标签来自 `entity_type = 'dictionary'`、`locale = 'zh'`、`status = 'published'` 且哈希匹配的 overlay `payload.label`。

**中文界面出现英文条目时的排查：**

1. 这不是旧中文列「没迁完」：0010 已删 `dictionaries.zh` 等旧列，查不到是正常的；本地 v4 审计显示 canonical 的 CJK / 空值残留全部为 0。
2. 查该实体在 `content_localizations` 是否有 zh 行、状态是否 `published`、`hash_version` 是否为 `v1`、`source_hash` 是否与当前 canonical 重算值一致。只读 SQL：

   ```sql
   SELECT entity_type, entity_id, locale, status, hash_version, source, source_hash
   FROM content_localizations
   WHERE entity_type = 'topic' AND entity_id = 'travel.airport' AND locale = 'zh';
   ```

   按实际实体替换 `entity_type` / `entity_id`；dictionary 的 `entity_id` 形如 `scene-category:travel`。
3. 若是 canonical 内容后来被改写、overlay 仍是旧哈希：运行时会丢弃该 overlay 并回退英文。应为该条重新生成/复核 zh overlay，让 `source_hash` 与当前 canonical 匹配并保持 `published`；不要把英文 canonical 改回中文，也不要在读路径塞回中文兜底。
4. 本地 v4 当前基线（`.temp/i18n-run/final-data-audit.json`）：8702 条 `zh/legacy_zh` overlay 全部 `published`，`hashMatch` 8702、`hashMismatch` 0、`bad` 0；zh overlay 中不含汉字的仅 `vocabulary` 2 条（其余 8 类为 0，这 2 条属于已发布 overlay 本身不含汉字，不是缺行或哈希不匹配）。若页面出现 `DICTIONARY_LOAD_FAILED` 告警条，那是 layout 字典预取超时/失败落到了 `staticFallbackSnapshot(locale)`（内置 9 条字典，zh 用中文标签、en 用英文标签），按 Q14 查字典查询与重试 `?fresh=1`。

---

### Q34: `/api/open-test/speech` 报 500，别先当成多语言回归

**现象：** 多语言上线后的页面审计里，`/zh/.../dialogue` 加载时出现 `500 /api/open-test/speech`，容易被误判为 zh overlay 或 locale 路由导致。

**判定：这是外部 TTS 合成链路的问题，不归多语言层。**

- v4 对 `/api/open-test/speech` 的多语言相关改动只有音色解析：`src/i18n/target-speech.ts` 规定目标语音固定英语（`language: 'en-US'`、默认音色 `en-US-AriaNeural`，白名单 6 个 en-US Neural 音色）；路由用 `resolveTargetVoice(body.voice)`，只接受白名单或匹配 `en-XX-*Neural` 的英文目标音色，其余回退默认。`speechGenerator.ts` 内部再解析一次，送给合成器的 `text` 仍是英语目标句。
- **整条 speech 链路不读取界面 locale、zh overlay 或消息目录**，界面是 zh 还是 en 都不会改变 TTS 的目标语言。合成时外部 Azure Speech WebSocket 的连接/鉴权/网络失败会被 SDK 抛错，经 `generateSpeech` 冒泡到路由 catch：服务端 `console.log('语音处理API错误:', errorMessage)`，HTTP 返回 `{ "error": errorMessage }`、状态 500。这是 TTS 供应商/出网链路异常。

**排查：** 看 dev / Vercel 服务端日志里 `语音处理API错误:` 后的原始错误，按 Q13（Azure 配置、额度、网络）与 Q25（录音 404 与 TTS 兜底口径、`data-state`）核对 `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION` 与出网。**不要**为此放宽 `resolveTargetVoice`、把 TTS 改成跟随界面语言，或把这个 500 计作缺 en / zh 翻译；多语言回归应拿 Q28–Q33 的页面文案、API locale 响应与 overlay 证据说话。

---

## 部署问题

### Q14: Vercel 构建失败

**问题描述:**
```
Error: Build failed
```

**解决方案:**

1. **本地验证构建**
   ```bash
   pnpm build
   ```

2. **检查构建日志**
   - 在 Vercel 控制台查看详细错误
   - 检查 TypeScript 错误
   - 若日志出现 `digest === 'DYNAMIC_SERVER_USAGE'`，那是 Next.js 构建期动态渲染 bailout（控制流），**不是数据库故障**：`src/lib/db/dictionary.ts` 与 `src/lib/db/scenes.ts` 已不再把它包装成数据库错误日志；按用户隔离的路由（如 `/scene/[sceneId]/overview`）不得同时声明 `generateStaticParams` 与 `force-dynamic`
   - 若首屏字典预取超时/失败，页面会用构建期静态中文快照（`staticFallbackSnapshot()`）顶上并展示可重试告警条 `DICTIONARY_LOAD_FAILED`；字典查询超时上界 4000ms（drizzle/neon-http 不支持逐请求 signal，超时仅让首帧尽快兜底、不取消底层 fetch，后续真实错误会单独记日志），字典变更最长延迟到下次构建生效

3. **常见修复**
   ```bash
   # 清除缓存重新部署
   vercel --force
   
   # 或重新安装依赖
   rm -rf node_modules pnpm-lock.yaml
   pnpm install
   ```

---

### Q15: 环境变量未生效

**问题描述:**
生产环境缺少环境变量

**解决方案:**

1. **检查 Vercel 配置**
   - 进入 Project Settings → Environment Variables
   - 确认变量已添加
   - 重新部署以生效

2. **检查变量前缀**
   ```bash
   # 客户端需要 NEXT_PUBLIC_ 前缀
   NEXT_PUBLIC_COS_BASE_URL=https://...
   ```

---

## 性能问题

### Q16: 页面加载缓慢

**问题描述:**
首屏加载时间超过 3 秒

**解决方案:**

1. **启用静态生成**
   ```typescript
   // 对不常变化的页面使用 SSG
   export const dynamic = 'force-static'
   ```

2. **优化图片**
   ```typescript
   import Image from 'next/image'
   
   <Image
     src="/image.jpg"
     width={800}
     height={600}
     priority  // 首屏图片优先加载
   />
   ```

3. **代码分割**
   ```typescript
   import dynamic from 'next/dynamic'
   
   const HeavyComponent = dynamic(() => import('./HeavyComponent'), {
     loading: () => <p>Loading...</p>,
   })
   ```

---

### Q17: API 响应慢

**问题描述:**
API 响应时间超过 1 秒

**解决方案:**

1. **添加缓存**
   ```typescript
   export const revalidate = 60 // 60秒缓存
   ```

2. **优化数据库查询**
   ```typescript
   // 添加索引
   CREATE INDEX idx_scenes_category ON scenes(category);
   ```

3. **使用连接池**
   ```typescript
   // Neon 自动处理连接池
   import { neon } from '@neondatabase/serverless'
   ```

---

## 调试技巧

### 开启详细日志

```typescript
// 在 API 路由中添加日志
export async function GET() {
  console.log('[API] 开始处理请求')
  const startTime = Date.now()
  
  try {
    const data = await fetchData()
    console.log(`[API] 处理完成: ${Date.now() - startTime}ms`)
    return NextResponse.json(data)
  } catch (error) {
    console.error('[API] 处理错误:', error)
    throw error
  }
}
```

### 使用 React DevTools

```bash
# 安装 React DevTools 浏览器扩展
# Chrome: https://chrome.google.com/webstore/detail/react-developer-tools

# 检查组件渲染性能
# 检查 Props 和 State
```

### 网络调试

```bash
# 使用 curl 测试 API
curl -v http://localhost:3000/api/scenes

# 检查响应头
curl -I http://localhost:3000/api/scenes
```

---

## 获取帮助

### 内部资源

- [项目概述](../00-core/core-project-overview-v1.0.md)
- [快速开始](../00-core/core-quickstart-v1.0.md)
- [API接口文档](../03-api/api-endpoints-v1.0.md)

### 外部资源

- [Next.js 文档](https://nextjs.org/docs)
- [Drizzle ORM 文档](https://orm.drizzle.team)
- [Neon 文档](https://neon.tech/docs)
- [智谱AI 文档](https://open.bigmodel.cn/dev/howuse/glm-4-flash)

---

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v1.16 | 2026-12-29 | Q28/Q31 纠正默认 locale：路由 `defaultLocale`、根路径协商回退、`getClientLocale()` 与 API `resolveRequestLocale` 的默认均为 `en`（显式非法值仍 400，不静默回退） | AI |
| v1.18 | 2027-01-01 | 排查项补 `scene-list` 预设（`/scene` 分类标题 + 横向封面轨）；对应 `ui-shared-components` v1.149 | AI |
| v1.17 | 2027-01-01 | 「点击导航后先看到骨架」排查项同步 `[locale]` 前缀路径、五套骨架预设与真实页几何对齐口径（`index`/`topbar`/`topic`/`overview`/`immersive`）；对应 `ui-shared-components` v1.148 | AI |
| v1.15 | 2026-12-28 | 新增「多语言问题」章（Q28–Q34）：Q28 `/zh` `/en` 前缀与 `NEXT_LOCALE` cookie 的查看/隔离及 `<html lang>`；Q29 缺词与 `Message namespace collision`（`learn`/`catalog`/`open` 与基础文件同名冲突）；Q30 `auto` 扁平 key 表、`merged.auto = auto` 与 `useAutoT` ICU 位置参数；Q31 API `resolveRequestLocale` 解析顺序、`UNSUPPORTED_LOCALE` 与 `applyLocaleCacheHeaders` 的 public/private 规则；Q32 英文界面不出现译文（en 不读 overlay、生成指令禁止英译英、`/api/translate` 返回 skipped）；Q33 zh overlay 的 published + hash v1 校验与 canonical 英文回退（本地 8702 条全部匹配、vocab 2 条不含汉字）；Q34 `/api/open-test/speech` 外部 TTS WebSocket 500 不当作多语言回归 | AI |
| v1.14 | 2026-12-27 | Q14 补字典超时边界（drizzle/neon-http 不支持逐请求 signal，超时不取消底层 fetch，后续真实错误单独记日志）与告警重试 `?fresh=1` 绕开 CDN 旧条目口径 | AI |
| v1.13 | 2026-12-26 | Q14 构建日志补 `DYNAMIC_SERVER_USAGE` 不是数据库故障的排查口径（及 `force-dynamic` 与 `generateStaticParams` 互斥）与字典 4000ms 超时 / 静态中文兜底告警说明 | AI |
| v1.12 | 2026-12-26 | Q24 同步学习页页头统一后的槽位位置：触发器仍 portal 进 `#sub-scene-header-slot`，但该容器现位于 `AIDialogueStage.tsx` 的 `headerSlot` 右栏（绝对定位，不撑高与大纲页同款的 `TopBar`）；可见文案「目标 0 / N」 | AI |
| v1.11 | 2026-12-26 | 按评审整改更新两条排查口径：`cachedCatalog` 补同 key 跨请求在途去重（取消 `React.cache` 依赖）；骨架与目标页视觉契约收敛到 L0 `src/lib/route/visual.ts` | AI |
| v1.10 | 2026-12-26 | 补全「点击导航后先看到骨架」项的 `resolveRouteLoading()` 顶层页 glow 映射（`scene`/`phrase-library` g2、`vocab-book` g3、`profile` g4） | AI |
| v1.9 | 2026-12-26 | Q27 扩面：`scene-overview-scene` / `language-resource-counts` / `scene-basic-info` 纳入 `cachedCatalog`，补 `React.cache` 请求内去重说明；新增「点击导航后先看到骨架」排查项（根 `loading.tsx` 与 `error.tsx` 契约） | AI |
| v1.8 | 2026-12-18 | Q20 与组件路径同步子场景路由收敛：旧 `/scene/{id}` 已由 `next.config.js` 重定向到 `overview`，示范对话/逐句学习/练习与开放练习分别迁到 `sub/[subSceneId]/*`、`open-practice/*` | AI |
| v1.7 | 2026-12-18 | Q27 补「目录数据 TTL 缓存」：DB 层 no-store 不变，目录读取走 `cachedCatalog`（默认 60s、tag `catalog`），数据更新后自动过期刷新 | AI |
| v1.6 | 2026-12-18 | 新增 Q27：页面数据比库/接口旧（Next.js fetch Data Cache 缓存了 SQL 查询，且跨部署保留）；修复是 `src/lib/db` 唯一客户端加 `fetchOptions.cache='no-store'`，页面/路由不得裸写 `neon()` | AI |
| v1.5 | 2026-12-14 | Q25 改写：音频层重构后**不再自动用 TTS 兜底录音 404**（有录音只播录音，坏掉显示 `error` 可重试；无录音才合成）；排查改为看按钮 `data-state`，并补「页面已无 `<audio>`/`audioRef`」「不要绕过 `useAudioPlayback` 直调 `playAudioUrl`」 | AI |
| v1.4 | 2026-12-14 | 新增 Q25（听力题/跟读屏无声音与「按钮点了不灭」：`qa_pairs.audio_url` 750 条全 404，改由 `useSceneAudio` 走 TTS 兜底；附「`<audio ref>` 漏挂则静默无声」与「停掉后再点没反应」两个衍生坑）与 Q26（dev 的 `.next` 缓存陈旧导致改了不生效：用 fetch+no-store 验 chunk、PowerShell 杀端口、禁止双 dev 抢目录） | AI |
| v1.3 | 2026-12-10 | 新增 Q24：AI 对话页「本次目标」移入页头右栏（portal 进 `#sub-scene-header-slot`），收起态只有 `aria-label` 可读，展开为浮层不推挤消息区；记录三种典型误判（按可见文字找 / 期待遮罩 / 以为会撑开页头） | AI |
| v1.2 | 2026-12-10 | 新增 Q22（窄屏圆钮被压成椭圆：`flex-1` + 固定宽 + 缺 `shrink-0`）、Q23（AI 回复气泡没有翻译/重听：构建落后，或页面漏传回调时组件安静地不画按钮）；两条都附了「桌面看不出来 / 不报错」的验收与排查口径 | AI |
| v1.1 | 2026-12-09 | 新增「音频与交互问题」章（Q18–Q21）：整段朗读无声（`INVALID_DIFFICULTY` 被 catch 吞成 null）、两段声音叠加（页面绕过 speech-player）、完成学习跳 404、底部按钮被导航遮住（底部带两个真源）。四条都来自本轮重构中实际发生并已修复的缺陷 | AI |
| v1.0 | 2026-02-24 | 初始版本 | AI |
