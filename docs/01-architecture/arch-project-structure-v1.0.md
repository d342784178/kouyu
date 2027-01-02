# 语习集 - 项目结构

> 版本: v4.10
> 最后更新: 2027-01-02
> 优先级: P1  
> 阅读时间: 15分钟

---

## 文档简介

本文档详细说明语习集项目的目录结构、文件组织规范及关键文件说明，帮助开发者快速定位代码和理解项目组织方式。

---

## 目录

- [目录结构总览](#目录结构总览)
- [详细目录说明](#详细目录说明)
- [文件命名规范](#文件命名规范)
- [组件类型规范](#组件类型规范)
- [关键文件索引](#关键文件索引)

---

## 目录结构总览

```
kouyu/
├── src/                          # 源代码目录
│   ├── app/                      # Next.js App Router
│   │   ├── api/                  # API 路由（50 个 route.ts，含 0012-0014 的 6 个 /api/admin/*）
│   │   ├── _shared/              # 页面层共享装配（不可被 components/ 反向 import）
│   │   │   ├── audio/            # GlobalAudioController（全局音频互斥，持有播放实现）
│   │   │   ├── chat/             # MessagePanels（两个消息抽屉的唯一挂载）
│   │   │   ├── dict/             # DictionaryProvider（字典快照唯一挂载 + 加载失败告警条，零 fetch）
│   │   │   └── scene-test/       # 开放测试视图组件库（TestAnalysis + components/open-test/）
│   │   ├── scene/                # 场景：page（列表）/ [sceneId]/overview（详情）
│   │   │   │                     #   / [sceneId]/sub/[subSceneId]/demo|learn|train|dialogue（示范对话/逐句精学/练习题/AI对话+复盘）
│   │   │   │                     #   / [sceneId]/open-practice（场景级开放练习：入口/role-selection/chat）
│   │   │   │                     #   train/ 下 page.tsx（RSC 调 getTrainData）+ TrainClient.tsx（展示与交互）
│   │   ├── phrase-library/       # 短语库页
│   │   ├── phrase-detail/        # 短语详情页（?id= 查询参数，非动态段）
│   │   ├── profile/              # 个人中心
│   │   ├── topic/[topicId]/      # 话题详情页
│   │   ├── test/                 # 测试入口页（含 role-play 模型自测）
│   │   ├── test-speech/          # 语音能力自测页
│   │   ├── layout.tsx            # 根布局
│   │   ├── loading.tsx           # 唯一根加载骨架（pathname → RouteLoading 预设）
│   │   ├── error.tsx             # 全局路由错误边界（可重试失败态）
│   │   ├── page.tsx              # 首页（Server Component，调 getHomeData 随首屏下发）
│   │   ├── HomeClient.tsx        # 首页纯展示客户端件（本机日期 + 问候 + 场景卡）
│   │   └── SceneCard.tsx         # 首页场景卡片（仅首页使用）
│   ├── components/               # 公共组件
│   │   ├── chat/                 # 对话 UI：ChatBubble 基础件 + message/（L2 语义）+ stage/（L3 容器）+ ReplyIntentSheet（意图分析抽屉）
│   │   ├── dict/                 # dictionary-context（字典 context + useDict()，未挂载即抛错）
│   │   ├── practice/             # 语音能力 UI：CallOverlay（通话全屏层）、SpeakingPracticeSheet（公共跟读面板 L2）
│   │   └── ui/                   # 无业务语义的原子件（BackButton、PageShell、RouteLoading 骨架）
│   ├── hooks/                    # 自定义 Hooks
│   ├── lib/                      # 工具库
│   │   ├── auth/                 # L0 登录认证：Better Auth 服务端/客户端实例、发信、401 包装、回跳路径策略
│   │   ├── db/                   # L0 数据层：唯一 DB 客户端、目录缓存 cachedCatalog、home / topics / scenes / sub-scene-detail / dictionary 取数
│   │   ├── route/                # 路由视觉契约 L0（glow / 沉浸态 / 骨架预设单一真源 visual.ts）
│   │   ├── chat/                 # 对话能力层 L0/L1（类型、协议适配、流式回合、分析、重听、译文、滚动、语音轮次、意图分析）
│   │   ├── dictionary/           # 枚举字典 L0（类型白名单、translate 回退链、snapshot 分组与 staticFallbackSnapshot、分类/难度样式）
│   │   ├── conversation/         # 难度归一与语速档位（difficulty-classifier）
│   │   └── scene-learning/       # 场景模块的 L0：底层语音与练习能力（播放、队列、SSE、会话真源…）
│   │                             #   + 纯派生/映射逻辑（进度派生、示范对话、词回链、主题封面 topic-cover）
│   ├── types.ts                  # 全局类型定义
│   └── styles/                   # 全局样式
├── public/                       # 静态资源
│   └── images/scene-topics/      # 场景主题封面（15 张 WebP）+ CREDITS.md / credits.html 授权页
├── prepare/                      # 数据准备脚本（详见下方说明）
├── demands/                      # 需求与设计资料：需求/设计文档、原型工程、竞品分析报告
├── tests/                        # 测试文件（unit = vitest；e2e = Playwright，
│                                 # 页面级 spec 在 tests/e2e/tests/，撤销链路见 dialogue-undo-turn.spec.ts）
├── docs/tests/                   # 文档质量测试（结构/索引/链接校验）
└── package.json
```

---

## 详细目录说明

### src/app/ - 应用路由

#### API 路由 (`src/app/api/`)

| 路径 | 说明 | 关键文件 |
|------|------|----------|
| `api/scenes/` | 场景相关 | `route.ts`, `[id]/route.ts`, `[id]/sub-scenes/route.ts`, `[id]/practice-content/route.ts`（原 `categories/route.ts` 已删除，分类改由字典提供） |
| `api/dictionaries/` | 枚举字典 | `route.ts`（`GET /api/dictionaries?type=`，`scene-category` / `scene-difficulty` 白名单，失败不返回空表） |
| `api/sub-scenes/` | 子场景相关 | `[subSceneId]/{route,practice,ai-dialogue,review,speaking-practice}`, `evaluate-speaking/route.ts` |
| `api/topics/` | 话题相关 | `route.ts`, `[id]/route.ts` |
| `api/phrases/` | 短语相关 | `route.ts`, `[id]/route.ts` |
| `api/open-test/` | 开放式测试 | `initiate/`, `continue/`（SSE 流式）, `chat/`, `analyze/`, `speech/`（含 `warmup/`）, `conversation-analysis/`, `audio/[id]/`（Range） |
| `api/fill-blank/` | 填空测试 | `evaluate/route.ts`, `evaluate-pattern/route.ts` |
| `api/shadowing/` | 跟读评测 | `evaluate/route.ts` |
| `api/guided-roleplay/` | 情景再现评测 | `evaluate/route.ts` |
| `api/audio/` | 音频代理 | `route.ts`, `proxy/route.ts` |
| `api/utterance-analysis/` | 单句即时分析 | `route.ts`（语义/表达纠错；alternatives 恒为空） |
| `api/expression-alternatives/` | 按需生成地道表达 | `route.ts`（"学习更多地道表达"卡片唯一数据源，含失败/空结果三态） |
| `api/reply-intent/` | AI 回复意图分析 | `route.ts`（解析失败回 502，不回空壳） |
| `api/auth/` | 登录认证（Better Auth 1.3.34） | `[...all]/route.ts`（`toNextJsHandler(auth)`：邮箱 OTP、Google OAuth 回调、get-session、sign-out） |
| `api/vocab/` | 单词查词与复习册 | `lookup/route.ts`（批量查词，公开）、`explain/route.ts`（AI 现场释义+回写，需登录）、`book/route.ts`（列表+幂等收藏，需登录）、`book/keys/route.ts`（全量收藏键，需登录）、`book/[sw]/route.ts`（移出，需登录）；个人数据路由统一 `withAuth` |
| `api/translate/` | 对话翻译 | `route.ts`（英译中） |
| `api/speech/` | 语音识别 / 发音评估 | `recognize/route.ts`（会话式分片 + duplex + 整段识别三形态）, `pronunciation-assessment/route.ts` |
| `api/test/role-play/` | 角色扮演模型自测台 | `route.ts`（仅在 `/test` 页使用） |

#### 页面路由

| 路径 | 说明 | 组件类型 |
|------|------|----------|
| `/` | 首页：场景卡片列表（`SceneCard`）+ 底部导航。`page.tsx` 为 Server Component，调 L0 `getHomeData`（`cachedCatalog(['home-data'])`，一条带 `sub_scene_count` 的 SQL 选 hero + 一条查 hero 环节）随首屏下发，替代原客户端 `/api/scenes?pageSize=20` + 20 个 `/api/scenes/[id]/sub-scenes` 探测（21 个 HTTP → 2 次 SQL）；`HomeClient.tsx` 只做展示与本机日期 | Server + Client Component |
| `/login` | 独立登录页（0011）：`page.tsx` 服务端校验 locale/`next`（`sanitizeNextPath` 防开放重定向）并已登录回跳；`LoginClient.tsx` 装配 `useAuthLogin`（邮箱 OTP 两段式：发码→6 位验证码；Google 按环境变量显示），不显示底部导航（`visual.ts` 沉浸路由） | Server + Client Component |
| `/admin` | 管理后台（0012，纯中文、面向 PC）：`layout.tsx` 走 `requireLoginOrRedirect` + `user.role === 'admin'`（非管理员 notFound）；`page.tsx` 首屏并行取 `getAdminOverview` / `getAdminUsers`，`AdminClient.tsx` 做搜索/筛选/排序/分页/禁用恢复；无子目录 `loading.tsx`，沉浸路由（`visual.ts`）、`PageShell wide` | Server + Client Component |
| `/scene` | 场景列表：按分类分区展示，主题以 268×174 真实封面卡横向滑动；封面来自 `public/images/scene-topics/`（WebP，附授权页），分区顺序来自字典（页面不再置顶分类筛选） | Client Component |
| `/scene/[sceneId]/overview` | 场景详情：学习路线以单白卡连续列表展示子场景简介（点开展示对话已移除），行点击进入示范对话；进度按用户隔离故 `export const dynamic = 'force-dynamic'`，已删除与之互斥的 `generateStaticParams`（避免构建期 `DYNAMIC_SERVER_USAGE` 被误记成数据库故障） | Server + Client Component |
| `/scene/[sceneId]` | 兼容入口：308 跳转至 `/scene/[sceneId]/overview` | Redirect |
| `/scene/[sceneId]/sub/[subSceneId]/demo` | 子场景示范对话：整段台词全量可见，气泡复用公共 `BubbleShell`（与 AI 对话页 `ChatBubble` 同一外壳，无头像，标签「对方」/「我」，左白底 / 右蓝紫渐变），不再淡化或发光；每句有预生成 `audioUrl` 的句子音频入口挂在气泡下方 `actions` 插槽（`MessageAction tone="audio"`，播放中显示暂停图标），气泡内不再有「播放中」状态条或三点打字指示（v1.87）；**只播预生成音频、不做实时 TTS**，没有 `audioUrl` 的句子按阅读节奏停留后跳过、不渲染音频按钮（v1.88，缺失录音走数据回填）；顶部统一页头 `StudyFlowHeader`（与场景大纲页 `TopBar` 完全一致，`scene` 来自服务端 `getSceneOverviewScene`）；返回键与浏览器后退走同一条路径：第一轮未播完直接回上一阶段，已进入后续轮次由 `useBackGuard` 弹「退出示范对话？」确认 | Server + Client Component |
| `/scene/[sceneId]/sub/[subSceneId]/learn` | 子场景逐句精学：每句一张卡；v1.133 起跟读资格按角色分（`isPracticeSentence`：我方句 `ask` / `alternative` 可听可跟读，对方句 `utterance` / `reply` 只听），v1.139 起视觉按教学主次严格单调递减（`TIER_STYLE` / `data-emphasis`：唯一 `.paper-tray` 纸白托盘 + 三层纸影给「学习者要开口说的话」，其余两组一律裸纸面按字号与字色递减）：`user_asks` 为「我该怎么说」（唯一 `.paper-tray` 24px 墨字，听 + 跟读）→「对方可能这样答」（裸纸 `reference` 15px `--text-body`，只听）→「换一种说法」（裸纸 `support` 13px `--muted` + 轻控件，听 + 跟读）；`user_responds` 为「对方说」（浅桃竖线引文 16px，只听）→「我可以怎么答」（唯一 `.paper-tray` 18px 全并列，听 + 跟读）；组内仍全部并列发丝线行、无暖底斜体推荐句（`ParallelSentenceList` / `SentenceControls`）；，不随通过态变形，并与全局 `BottomNav` 分层共存；完成态「去练习」进入同子场景 `train`；`?retry=<qaIds>` 从复盘定向重练；纯逻辑在 `learning-stage-model.ts`、结果口径在 `lib/scene-learning/practice-result.ts`；统一页头由 `LearningStage` 自画，外壳只提供高度与加载态 | Client Component |
| `/scene/[sceneId]/sub/[subSceneId]/train` | 子场景**练习题页**（v3.58 拆页）：只承载 `PracticeStage`（`data-train-panel="practice"`）；`train/page.tsx` 为 Server Component，调 L0 `getTrainData`（`getSubSceneDetail` 与 `getSubScenePractice` 并行）把详情与题目随首屏注入 `TrainClient.tsx`，后者经 `useSubSceneDetail(subSceneId, initial?.detail)` 与 `PracticeStage.initialQuestions` 跳过客户端「详情 → 题目」串行瀑布；词提示仍由 `TrainClient` 用 `collectVocabularyHints(qaPairs)` 汇总；页头由 `PracticeStage` 自画（`current="practice"`，面包屑第二级回查当前题 `triggerTextCn`）；页头返回键经 `useHistoryBack()` 注入的 `onBack` 触发浏览器回退，练习题内按题推进是二级导航：第 1 题直接回上一阶段，已推进（`index > 0`）弹「返回上一阶段？」；点「跳过练习」确认或完成后的 `onProceed` 用 `router.push` 进入同子场景 `dialogue`（一级导航，由浏览器压历史）；`PracticeStage` 以 `key={subSceneId}` 隔离换子场景；深链 / 新标签直达（无上一页）时返回 / 确认离开走 `useBackGuard` 的 `fallback` → `window.location.replace('/scene/[sceneId]/overview')` | Server + Client Component |
| `/scene/[sceneId]/sub/[subSceneId]/dialogue` | 子场景 **AI 对话 + 复盘页**（v3.58 新增）：同页两个视图 `view: 'dialogue' \| 'review'`，不压历史条目、只切显隐；`dialogue` 视图挂 `AIDialogueStage`（`active={view === 'dialogue'}`、二级单位「轮」、`armed = userTurnCount > 0`，`active=false` 时 `stopSpeech`），页头经 `ConversationStage.headerSlot` 由 `AIDialogueStage` 画（与大纲页同款 `TopBar`，目标触发器 portal 到页头右栏 `#sub-scene-header-slot`）；对话达标点「查看详细反馈」触发 `onProceed`，写入学习结果/失败题/对话历史/utterance 分析后 `setView('review')`；`review` 视图由 `dialogue/page.tsx` 渲染 `StudyFlowHeader`（`scene={data.scene}`）+ `ReviewStage`，并挂同页复盘守卫 `useBackGuard({ active: view === 'review', armed: true })`：后退弹「退出复盘？/留在复盘/退出」（与对话守卫互斥共用同一条同 URL 哨兵），确认退回练习题页 `/train`；复盘「完成学习」→ `/scene/[sceneId]/overview`，「重新练习」→ `learn?retry=<failedQaIds>`；页面以 `key={subSceneId}` 重置会话状态；返回键经 `useHistoryBack()` 注入 `onBack`；深链 / 新标签直达时对话守卫与复盘守卫的 `fallback` 均指向 `/scene/[sceneId]/overview` | Client Component |
| `/scene/[sceneId]/open-practice` | 场景级开放练习入口（跳转角色选择） | Client Component |
| `/scene/[sceneId]/open-practice/chat` | 开放式对话练习（`TestAnalysis` + open-test 视图） | Client Component |
| `/scene/[sceneId]/open-practice/role-selection` | 角色选择（`RoleSelectionView`） | Client Component |
| `/vocab-book` | 复习册：收藏的单词列表、搜索/筛选、移出+撤销 | Client Component（`page.tsx` + `VocabBookClient.tsx`） |
| `/phrase-library` | 短语库 | Server + Client Component |
| `/phrase-detail` | 短语详情（id 走查询参数） | Server + Client Component |
| `/profile` | 个人中心 | Client Component |
| `/topic/[topicId]` | 话题详情 | Server + Client Component |
| `/test` | 测试入口（含 role-play 模型自测台）；FontAwesome CSS 从根 `layout.tsx` 局部化到 `src/app/test/ClientComponent.tsx`，不再全站加载 | Server + Client Component |
| `/test-speech` | 语音能力自测页 | Client Component |

> `src/app/scene-test/` **不是路由**（没有 `page.tsx`），已迁至 `src/app/_shared/scene-test/`：
> 它是一组被 `practice/chat` 与 `practice/role-selection` 复用的视图组件，不是页面。

### src/components/ - 公共组件

| 组件 | 说明 | 文件 |
|------|------|------|
| BottomNav | 底部导航栏（底部带高度由 `--bottom-nav-reserve` 单一 token 表达） | `BottomNav.tsx` |
| CircularProgress | 圆形进度条 | `CircularProgress.tsx` |
| UtteranceAnalysisSheet | 单句分析底部抽屉（表达/发音 tab，含"学习更多地道表达"三态卡片） | `scene/[sceneId]/sub/[subSceneId]/learn/components/UtteranceAnalysisSheet.tsx` |
| CoverageMenu | 目标清单：收起态是页头右栏触发器，展开为浮层（createPortal 注入 #sub-scene-header-slot，不占消息区高度） | scene/[sceneId]/sub/[subSceneId]/learn/components/CoverageMenu.tsx |
| GoalGuidanceCard / GoalGuidanceLiveRegion / GoalGuidanceContribution | 目标引导卡（L2 纯展示，无业务状态）、常驻 `aria-live` 播报、AI 对话页的 L3 贡献常量（`id: goal-guidance`，只在最新已提交目标存在时渲染） | scene/[sceneId]/sub/[subSceneId]/learn/components/{GoalGuidanceCard,GoalGuidanceLiveRegion,GoalGuidanceContribution}.tsx |
| SubSceneLearnShell | 子场景学习流程共用壳：只负责数据加载/重试、加载/错误态、`h-[calc(100dvh-var(--bottom-reserve))]` 高度约束与 `max-w-[430px]` 画布；不再画 `StageProgressBar` / `SubSceneHeader`，也不再接收 `variant` / `showHeader` / `currentStage`。页头由各阶段自画共享 `StudyFlowHeader`。导出 `useSubSceneDetail(subSceneId, initialData?)`：带请求代际守卫（`requestIdRef`，P-21 / ARCH-035），`initialData` 由 Server Component 注入时跳过首帧请求、仅显式重试走 HTTP | scene/[sceneId]/sub/[subSceneId]/learn/components/SubSceneLearnShell.tsx |
| StudyFlowBar | L2 纯呈现件（不直接触碰 `window.history`）：`StudyFlowHeader({ scene, onBack, className? })` 直接包装公共 `TopBar`（44px 返回圆钮 + 眉标「分类 / 主题」+ 衬线场景名，与大纲页逐像素一致），`scene: SceneHeaderInfo` 来自 `GET /api/sub-scenes/[subSceneId]` 的 `scene` 字段；返回键调用必填 `onBack`，由调用方注入 `useHistoryBack()` 的 `goBack` | scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar.tsx |
| SpeakingPracticeSheet | L2 公共跟读面板：`SpeakingPracticeSheet`（portal 底部抽屉，打开即自动录音，结束展示评分 / 逐词反馈 / 下一句；`onPassed` 可选，学习页不传、不保存结果），结论口径走 L0 `buildPracticeVerdict`；波形条高度统一走外层 `transform: scaleY` 合成层，不逐帧触发重排。`SpeakingPracticeTrigger` 为 v1.68 句内胶囊导出，学习页改由 `LearningStage` 内 `SentenceControls` 触发，该导出仅兼容保留、无生产消费者 | `practice/SpeakingPracticeSheet.tsx` |
| ChatBubble | 对话气泡**基础件**（含 Typing/Interim 气泡；四色 tone）。不承载业务，也不导出动作按钮 | `chat/ChatBubble.tsx` |
| MessageAction | 动作按钮原子件（一个名字 + 一种色调 + 三态）；`chat/message/MessageAction.tsx` 只是 re-export 垫片 | `chat/MessageAction.tsx` |
| AiMessage / UserMessage | L2 语义组件：AI 分支（翻译 / 重听 / 译文展开 / tone / 💡 意图分析入口）与用户分支（分析四态 / 播放录音） | `chat/message/{AiMessage,UserMessage}.tsx` |
| ReplyIntentSheet | 意图分析底部抽屉（一句话说清「这条回复在等什么」+ 四个固定角度的可借鉴英文句，点击复制） | `chat/ReplyIntentSheet.tsx` |
| MessageList / ChatSurface / InputDock / ConversationStage | L3 组合容器：消息列表装配（角色分派 + 重听状态 + 动作属性包 + 额外动作）；滚动容器 + 空态 + 列表；输入栏插槽；整屏骨架 | `chat/stage/index.ts` 具名导出 |
| flow-contributions | L3 对话流界面贡献协议：`resolveFlowContributions` 按 order/when 解析、稳定空数组；`ChatSurface` 用稳定内容包装渲染贡献并作为 `observeRef` | `chat/stage/flow-contributions.ts` |
| CallOverlay | 语音通话全屏沉浸层（纯展示，不持有会话）；去掉全屏 `backdrop-blur-2xl`，波形统一 `transform: scaleY`，字幕跟随新消息只改容器 `scrollTop`（不 `scrollIntoView` 拽动整页） | `practice/CallOverlay.tsx` |
| BackButton | 页面返回按钮（无业务语义，只收 `onClick`） | `ui/BackButton.tsx` |
| ClickableText / ClickableSentence | 全站唯一「可点词的句子」入口：tokenize + 下划线（active/booked）+ 禁用态，12 个渲染点共用 | `vocab/ClickableText.tsx`, `vocab/ClickableSentence.tsx` |
| WordSheet / WordCard | 词卡底部抽屉外壳 + 词卡本体（四态判别联合：loading/ready/notfound/error） | `vocab/WordSheet.tsx`, `vocab/WordCard.tsx` |
| vocab-context | 词卡的跨页通道：`openWord` / `closeWord` / `bookedKeys` / 复习册数据；未挂载时抛错，不静默降级 | `vocab/vocab-context.ts` |
| dictionary-context | 字典的跨页通道：`snapshot` / `t(type, key, lang?)` / `status` / `retry`；未挂载时抛错；刻意不 import hooks（类型由 Provider 侧断言对齐） | `dict/dictionary-context.ts` |

### src/app/_shared/ - 页面层共享装配

> `components/` 不能反向 import `app/`，但有些装配件天然依赖页面域的 sheet（sheet 自带播放实现）。这类件放 app 层，两页共用，不进共享组件目录。

| 装配件 | 说明 | 文件 |
|------|------|------|
| chat/MessagePanels | 两个消息抽屉（句子分析 / 💡 意图）的统一挂载：外层 `AnimatePresence` + 按 id 建实例 + 关闭回调透传；只装配，不持状态、不发请求、不碰播放 | `app/_shared/chat/MessagePanels.tsx` |
| audio/GlobalAudioController | 全局音频互斥：拦截 `HTMLMediaElement.prototype.play`，任何媒体开始播放时暂停其他媒体。**持有播放实现**，因此不能在 `components/`（L2 语义组件不得持有播放实现），只能作装配件挂根布局 | `app/_shared/audio/GlobalAudioController.tsx` |
| vocab/VocabHost | 词卡唯一挂载点：调一次 `useVocabHost`，Provider 包住 children 并渲染唯一的 `WordSheet`/`WordCard`；跨页共享同一份收藏集合（复习册页也读它，不自己再调 `useVocabBook`） | `app/_shared/vocab/VocabHost.tsx` |
| dict/DictionaryProvider | 枚举字典唯一挂载点：接 layout 服务端预取的 `initialSnapshot` / `initialError`，零 fetch；预取超时/失败时以 `staticFallbackSnapshot()` 顶上中文快照，`status !== 'ready'` 全程渲染顶部告警条「当前显示的是静态兜底文案」+ 重试按钮；所有 `useDict()` 消费方都在其内 | `app/_shared/dict/DictionaryProvider.tsx` |

| shell/AppShell | 页面外壳：挂全局 `BottomNav` + 按路由前缀判定沉浸页（`/sub/**`、`/test**`），沉浸页把 `--bottom-reserve` 覆盖为 `0px` 并写 `data-chrome="immersive"`。它读 `usePathname()`，天然是页面域装配件，所以放 app 层而不是 `components/` | `app/_shared/shell/AppShell.tsx` |
> 对话类 UI 的分层与复用约定见 [公共组件与共享能力清单](../05-components/ui-shared-components-v1.0.md)。改造对话/语音相关页面**先读那份**，不要照抄页面里的内联实现。

### src/hooks/ - 自定义 Hooks

| Hook | 说明 | 文件 |
|------|------|------|
| useAudioPlayback | 全局唯一音频播放逻辑层：两种来源（录音地址 / 文本合成）、跨组件互斥、`loading`/`playing` 阶段、失败可重试；配套 `useAudioProgress` 提供进度 | `useAudioPlayback.ts` |
| usePrefetchOnIntent | 用户表达跳转意图（hover / touchstart / focus）时预热目标路由，不触碰历史栈协议；配合根 `loading.tsx` 只预取骨架 | `usePrefetchOnIntent.ts` |
| useSheetDrag | 底部抽屉抓手条下拉关闭手势（pointer capture、只向下、88px 或 0.6px/ms 阈值、未过阈值回弹），四个带抓手条的抽屉共用；判定纯函数与阈值在 L0 `src/lib/sheet/drag.ts` | `useSheetDrag.ts` |
| useSpeechRecognition | 语音识别管理。三条引擎路径由「本次是否需要音频 / 是否需要 hook 出分」决定：整段评估录音、服务端流式、浏览器原生（原生给不出 PCM，只在不收音频时使用）。支持 onAudioCaptured 同步回传 PCM；`audioLevel` 发布节流到 ~15Hz（60ms），不新增 `AudioContext` / `getUserMedia` | `useSpeechRecognition.ts` |
| useTeacherSpeech | 老师 TTS 语音播放（模块级 urlCache 缓存；按 message id 标记加载态） | `lib/scene-learning/useTeacherSpeech.ts` |
| useVoiceCall | 语音通话会话（`practice/chat` 的 `CallOverlay` 数据来源；`suspend` 保持会话存活） | `hooks/useVoiceCall.ts` |
| useConversationStore | 订阅 `conversation-store` 的 `useSyncExternalStore` 适配 | `lib/scene-learning/conversation/use-conversation-store.ts` |
| useWordLookup | 查词缓存（命中不发请求 / 在途合并 / 查无负缓存 / 失败不写缓存 / locale 代次隔离 / LRU 500）；返回对象带 `version` 版本信号；默认解释请求把 locale 同时放 `?locale=` 与请求体，保证限流/非法 JSON 等解析体之前的错误也能本地化；机制委托纯 L0 `createLookupSession`，Hook 在 render 同步 locale、保留最新请求实现引用并订阅通知 | `hooks/useWordLookup.ts` |
| useVocabBook | 复习册数据（keys 与 items 同一次 refresh、乐观增删 + 代数守卫 + 失败回滚） | `hooks/useVocabBook.ts` |
| useVocabHost | 组合 useWordLookup + useVocabBook + 当前打开的词；VocabHost 的唯一数据源 | `hooks/useVocabHost.ts` |
| useUndoNotice | 底部撤销提示（5s 自动消失，连续调用先清定时器） | `hooks/useUndoNotice.ts` |
| useDictionary | 字典快照与翻译（`status`/`error`/`snapshot`/`t`/`retry`）；重试调 `/api/dictionaries` + `groupEntries`，在途去重 | `hooks/useDictionary.ts` |
| useAuthLogin | 登录页交互编排：邮箱发码/验码、60s 重发倒计时、Google 跳转、错误 key、generation 防晚到写回；文案由页面翻译 | `hooks/useAuthLogin.ts` |
| useWheelHorizontalScroll | PC 端横滑列表滚轮转发（L1，`{ passive: false }` 委托 listener）：把纵向滚轮转成带 `data-hscroll` 轨道的 `scrollLeft`；到边界/ctrlKey/横向手势时放行，不锁死页面纵向滚动 | `hooks/useWheelHorizontalScroll.ts` |
| （已删除）useVocabSpeech | 发音并入 `useAudioPlayback` 的 `{ kind: 'tts' }` 来源；L0 仍为 `lib/vocab/speech.ts` | — |

### src/lib/ - 工具库

| 模块 | 说明 | 文件 |
|------|------|------|
| db/index.ts | 数据库连接 | `db/index.ts` |
| db/schema.ts | 数据库表结构 | `db/schema.ts` |
| db/cache.ts | 目录数据 TTL 读缓存 `cachedCatalog`（`unstable_cache`，默认 60s / `CATALOG_CACHE_TTL_SECONDS`，tag `catalog`，同 key 在途去重；DB 客户端仍 no-store） | `db/cache.ts` |
| db/home.ts | 首页 L0 取数：`getHomeData = cachedCatalog(['home-data'], loadHomeData)`；一条带 `sub_scene_count` 的 SQL 选 hero + 一条查 hero 环节，首页 21 个 HTTP → 2 次 SQL，随 SSR 首屏到达 | `db/home.ts` |
| db/topics.ts | 主题 L0 取数：`getTopicsPage`（count + rows 并行）、`getTopicData`（3 条 SQL 并行），`/api/topics`、`/api/topics/[id]` 与 `app/topic/[topicId]/page.tsx` 共用，消除双份 SQL（P-15） | `db/topics.ts` |
| db/scenes.ts | 场景数据获取：`getScenesPage`（count + rows 并行 + `cachedCatalog`）、`getSceneOverviewScene`、`getAllSceneIds`；`getAllSceneIds` 对 `digest === 'DYNAMIC_SERVER_USAGE'` 不再包装成数据库故障日志 | `db/scenes.ts` |
| db/sub-scene-detail.ts | 子场景详情与练习题 L0 取数：`getSubSceneDetail`、`getSubScenePractice`、`getTrainData`（详情与题目并行）；`/api/sub-scenes/[subSceneId]`、`/api/sub-scenes/[subSceneId]/practice` 与 `/train` SSR 共用 | `db/sub-scene-detail.ts` |
| db/dictionary.ts | 字典数据访问（60s 进程内缓存，只缓存成功、并发共享在途 Promise 去重、失败下次重试；查询加 4000ms 超时上界，Neon 冷连接可到 2–3s 不误判健康 DB；`listDictionaryEntriesByType` 复用全量缓存；`resolveDictionaryText` 缺项/空文案告警后回退 null；`digest === 'DYNAMIC_SERVER_USAGE'` 不包装成数据库故障日志） | `db/dictionary.ts` |
| dictionary/types.ts | 字典 L0 类型与白名单（`DICTIONARY_TYPES` / `CATEGORY_KEYS` / `SCENE_DIFFICULTY_KEYS`）及对外契约 `DictionaryValue`，不含中文文案 | `dictionary/types.ts` |
| dictionary/filter.ts | `parseCategoryFilter(raw)`：列表接口 `category` 参数解析（省略/空串/`all` 不过滤、合法 key 通过、其余 ok:false 由路由返回 400 `INVALID_CATEGORY`）；`/api/topics` 与 `/api/scenes` 共用 | `dictionary/filter.ts` |
| dictionary/translate.ts | `translate(snapshot, type, key, lang)` 回退链 目标语言→zh→key；缺 key 告警（生产每 key 一次） | `dictionary/translate.ts` |
| dictionary/snapshot.ts | `emptySnapshot()`、`groupEntries(entries)`（按 type 分组并保序）与 `staticFallbackSnapshot()`（迁移 0006 的 9 行构建期静态中文种子；仅 layout 预取超时/失败兜底，DB 仍是唯一真源，HC-002） | `dictionary/snapshot.ts` |
| dictionary/presentation.ts | 分类/难度的展示样式 `categoryStyle(key)` / `difficultyStyle(key)`（emoji、渐变、颜色），文案不在此处 | `dictionary/presentation.ts` |
| llm.ts | LLM 调用封装（多场景模型 + EOL 自动迁移）；`callLLMStream` 用 `decoder.decode(value, { stream: true })` + 跨 chunk 行缓冲 + 尾部 flush + 解析失败日志，首字节 15s / 读取空闲 30s 超时并入 fetch signal；`callLLM` / `callLLMForScene` 支持可选 `AbortSignal` | `llm.ts` |
| chat/types.ts | 界面消息唯一真源 `UiMessage` + `TurnResult`；只在此做来源字段映射，不 import `src/app/**` | `chat/types.ts` |
| chat/transports.ts | 对话协议适配器（`openTestTransport` / `goalDialogueTransport`）；`isEnd` 与 `isComplete` 语义不同，不可合并 | `chat/transports.ts` |
| chat/flow/* | 对话流内核（L0，无 React/组件依赖）：`types` 契约、`registry` 注册表、`runtime` 回合事务/撤销/插件隔离、`goal-turn-data` done 归一化；`flow/plugins/{coverage,goal-guidance}` 两个同步 reducer 插件 | `chat/flow/` |
| chat/useDialogueFlow.ts + useGoalDialogueTurn.ts | L1：前者 `useSyncExternalStore` 绑定内核；后者驱动一轮 transport/流式草稿/成功失败中止提交，语音 I/O 仍由页面宿主 | `chat/useDialogueFlow.ts`, `chat/useGoalDialogueTurn.ts` |
| chat/message.ts | 消息 id 生成（`newMessageId()`，React key 用身份id而非下标） | `chat/message.ts` |
| chat/useChatStreamTurn.ts | 单轮流式回合（一轮一条流、卸载必 abort、只 delta 无 done 视为失败） | `chat/useChatStreamTurn.ts` |
| chat/useTurnAnalysis.ts | 单句分析编排（`decideAnalysis` 幂等闸门 + inflight 去重 + 失败不写回） | `chat/useTurnAnalysis.ts` |
| chat/useMessageReplay.ts | 重听来源选择：`audioUrls` → `audioUrl` → `text`（空数组表示现合成） | `chat/useMessageReplay.ts` |
| chat/message-session.ts | 会话内核（L0）：消息序列 + 轮次（round ≡ 用户发言条数）+ `appendUser/appendAssistant/patch/removeFromTurn`；消息形状是泛型 `M`，不依赖 React；`conversation-store` 是其 content 模型特化，AI 对话页自 v1.71 起经 `dialogue-flow` 内核复用其纯写入原语 | `chat/message-session.ts` |
| chat/message-resource.ts | 消息级异步资源的通用宿主（按 id 缓存 / 在途去重 / 失败不写缓存 / epoch 作废 / `forget` 摘在途）；不依赖 React，时序可在 node 单测钉住 | `chat/message-resource.ts` |
| chat/translation-store.ts | 翻译状态机（建立在 `message-resource` 上，另维护 `shown` 可见集合；收起不删缓存） | `chat/translation-store.ts` |
| chat/useTranslation.ts | 按 id 缓存的译文（失败不写缓存、收起不删缓存）；只做 store 的 React 绑定 | `chat/useTranslation.ts` |
| chat/expression-alternatives.ts | 替代表达请求（L1）：按请求体去重的模块级缓存 + 失败即删 + 响应形状闸门；`UtteranceAnalysisSheet` 只调用它，不自带请求与缓存 | `chat/expression-alternatives.ts` |
| chat/useMessageActions.ts | 一条消息的动作控制器（翻译 / 💡 意图 / 句子分析 / 听录音）：面板选择 + 最后一次点击守卫 + 失败态 + 消息移除自动 `forget`；消息真源仍在页面 | `chat/useMessageActions.ts` |
| chat/useAutoScroll.ts | 贴底跟随滚动（宿主由 `container` 决定；deps 变化 + `ResizeObserver` 内容变高两条触发；页面不要另挂第二个） | `chat/useAutoScroll.ts` |
| chat/draft-reveal.ts | 草稿出字与切分的纯函数：`commonPrefixLen` / `nextDraftFrame`（追加才逐字推进，修正一次落屏）、`composeDraft`（已定稿句 + 半句 → `{ text, confirmedChars }`）、`splitDraftTail`（有定稿长度精确切、保护代理对；无信号退回启发式） | `chat/draft-reveal.ts` |
| chat/useDraftReveal.ts | 草稿出字节奏（rAF + 帧预算 + 后台 flush + reduce-motion；组件只拿 `string`） | `chat/useDraftReveal.ts` |
| chat/useVoiceTurn.ts | 语音轮次（采集缓冲 → 单次发音评估 → 取用即删）；`captureKey` 必填 | `chat/useVoiceTurn.ts` |
| chat/reply-intent.ts | 意图分析 L0：`buildReplyIntentRequest`（target 非 assistant/空内容 → null，历史窗口在此截）+ `buildReplyIntentSystemPrompt/JsonShape`（稳定英文指令框架，支持语言名/是否译文取注册表）+ `parseReplyIntent(raw, t)`（summary 空或角度 <2 → null，未知 key 丢弃；`angles.<key>.title/hint` 由注入的 `replyIntent` 目录 translator 回填，默认英文 canonical） | `chat/reply-intent.ts` |
| chat/useReplyIntent.ts | 意图分析 L1：按消息 id 缓存 + inflight 去重 + 失败不写缓存 + `forget` 后 fail-closed；幂等判断只在 `decideReplyIntent`；v1.33 起 store 是 `message-resource` 的薄包装 | `chat/useReplyIntent.ts` |
| conversation/difficulty-classifier.ts | 难度归一单一真源（`normalizeDifficultyLevel`）与语速档位；非法值不得用 `as` 强转 | `conversation/difficulty-classifier.ts` |
| scene-learning/scene-progress.ts | 大纲页进度派生（环节状态、继续上次目标；读 practice_attempts 投影，不存完成标记） | `scene-learning/scene-progress.ts` |
| scene-learning/demo-dialogue.ts | scene 级示范对话与环节目标（由 `qa_pairs` 派生的只读视图：顺序串联、视角转换、脚本不编台词；`user_responds` 的学习者第二句取 `alternatives[0]`，空回退 `followUps[0]`，新数据该句无预生成音频则 `audioUrl=null`） | `scene-learning/demo-dialogue.ts` |
| scene-learning/word-hint.ts | 练习题 → 本节词表的回链（按词边界/短语包含匹配，见 `findVocabularyHints`）；不做词形还原；词表来源是 `train/page.tsx` 用 `collectVocabularyHints(qaPairs)` 从各 `qa.vocabulary` 汇总去重后的结果 | `scene-learning/word-hint.ts` |
| scene-learning/topic-cover.ts | 主题封面解析（唯一真源）：`resolveTopicCover({ id, category, coverImage })` 按「DB `cover_image` → 主题策展图 → 分类兜底图 → 默认图」返回一个一定能显示的地址；场景列表页与主题详情页共用，不要再在页面里复制兜底链 | `scene-learning/topic-cover.ts` |
| scene-learning/dialogue.ts | 目标驱动对话引擎（纯函数，按 dialogueMode 判定话语归属）；`buildRubric` 的 `user_responds` 参考表达取 `alternatives[].text`（空回退 `followUps[].text`），`aiResponseHints` 两种模式都取 `followUps[].text`（`user_asks`=对方回答、`user_responds`=对方听到回答后的反应） | `scene-learning/dialogue.ts` |
| scene-learning/evaluation.ts | 统一评估契约（单一归一化规则，三套 API 共用） | `scene-learning/evaluation.ts` |
| scene-learning/outcome.ts | 学习结果模型（必说环节状态为原始事实，反馈与分数解耦） | `scene-learning/outcome.ts` |
| scene-learning/utterance.ts | 表达归一化 / 发音参考对齐 / JSON 提取 | `scene-learning/utterance.ts` |
| scene-learning/utterance-analysis-client.ts | 单句分析 + 发音评估客户端 | `scene-learning/utterance-analysis-client.ts` |
| scene-learning/tts-client.ts | 老师 TTS 客户端 | `scene-learning/tts-client.ts` |
| scene-learning/audio-bytes.ts | 音频字节预取（同源 /api/ → blob；LRU + 双限额 + 活动保护） | `scene-learning/audio-bytes.ts` |
| audio-range.ts | HTTP Range 单区间解析（纯函数，音频路由使用） | `audio-range.ts` |
| scene-learning/audio-trim.ts | 首尾静音检测（能量阈值）与 Web Audio 解码，供预取计算裁切区间 | `scene-learning/audio-trim.ts` |
| scene-learning/useVoicePractice.ts | 语音练习共享 hook（单条播放 / 句子级流式朗读 / 发音评估） | `scene-learning/useVoicePractice.ts` |
| scene-learning/sentence-segmenter.ts | 句子切分器（缩写/引号/跨 chunk 边界处理，纯逻辑） | `scene-learning/sentence-segmenter.ts` |
| scene-learning/speech-queue.ts | 顺序播放队列（generation 代数防止旧回调乱入，纯逻辑） | `scene-learning/speech-queue.ts` |
| scene-learning/sse-client.ts | SSE 文本流解析（有状态 buffer + 多字节 flush，纯逻辑） | `scene-learning/sse-client.ts` |
| scene-learning/sse-server.ts | SSE 响应构造器（带心跳，统一事件编码） | `scene-learning/sse-server.ts` |
| scene-learning/streaming-narration.ts | 朗读流水线编排（切句 → 串行合成 → 按序播放；依赖注入） | `scene-learning/streaming-narration.ts` |
| scene-learning/streaming-narration-client.ts | 流式朗读客户端（读 SSE → 驱动流水线，支持 AbortSignal） | `scene-learning/streaming-narration-client.ts` |
| scene-learning/asr-capability.ts | 识别能力判定单一真源（原生 API 可用性、脏 UA 黑名单、引擎选择） | `scene-learning/asr-capability.ts` |
| scene-learning/streaming-asr.ts | 流式识别客户端（PCM 采集 → 分片上传 → SSE 收结果；按句切分 PCM 供评估） | `scene-learning/streaming-asr.ts` |
| audioUrl.ts | 音频 URL 构建 | `audioUrl.ts` |
| vocab/tokenize.ts | 分词器（L0）：单遍状态机切 word/contraction/hyphenated/number/punctuation/space；`normalizeKey` 与 ECDICT `sw` 同构 | `vocab/tokenize.ts` |
| vocab/types.ts | 词条与查词契约：`CanonicalWordEntry`（存储）/ `LocalizedWordEntry`（读取，`meaning` + 例句 `translation`）/ `WordLookup` / `VocabBookItem`（`meaning`）；`WordEntry` 仅为废弃别名 | `vocab/types.ts` |
| vocab/speech.ts | 单词发音走有道 CDN：`playWord`（直连播放、无 TTS 兜底，带 `onDone`），例句 `playSentence` 仍走服务器 TTS；有道 URL 由 `lib/audioUrl.ts` 的 `buildYoudaoAudioUrl` 收口。**owner 必须按要播的那一条区分**——固定 owner 会让第二个词被当成「同一条 toggle 暂停」直接返回 false | `vocab/speech.ts` |
| vocab/senses.ts | 义项拆分（ECDICT 分隔符「真实换行 + 字面量反斜杠 n」两种并存） | `vocab/senses.ts` |
| vocab/book-filter.ts | 复习册筛选纯函数（all/ielts/recent + 关键词） | `vocab/book-filter.ts` |
| vocab/view.ts | 词卡视图解析：回退链（命中 > 在途 > 失败 > 全空） | `vocab/view.ts` |
| vocab/add-outcome.ts | 收藏失败码 → 三态（`UNKNOWN_WORD` 判 skipped，其余抛错） | `vocab/add-outcome.ts` |
| vocab/book-guard.ts | 代数守卫（晚到响应不覆盖新状态） | `vocab/book-guard.ts` |
| vocab/lookup-session.ts | 查词会话纯状态机（不依赖 React）：缓存三分/LRU/在途合并；locale 切换或 clear 换代，旧代响应、异常、finally 清理与分片循环一律不能污染新代；延迟 Promise 单测入口 | `vocab/lookup-session.ts` |
| auth/server.ts | Better Auth 服务端实例（L0，仅服务端）：drizzle adapter（显式映射 `users/auth_sessions/auth_accounts/auth_verifications`）、`emailOTP`（仅 `sign-in`，hashed OTP）、Google（按 env 注册）、`databaseHooks` 补空 name、限流（发码 60s/5）；不启用 cookieCache | `auth/server.ts` |
| auth/client.ts | Better Auth 浏览器客户端（L0，唯一实例）：`createAuthClient({ plugins: [emailOTPClient()] })`，不传 baseURL（浏览器自动取 origin） | `auth/client.ts` |
| auth/email.ts | Resend 发 OTP 邮件（失败显式抛错）；从 `NEXT_LOCALE`/`Accept-Language` 解析邮件语言；换供应商只改这里 | `auth/email.ts` |
| auth/errors.ts | `UnauthorizedError` 与 `unauthorizedResponse`（401 `UNAUTHORIZED` + `private, no-store`，本地化 `server.api.auth.unauthorized`） | `auth/errors.ts` |
| auth/api-guard.ts | `withAuth(handler)`：个人数据 API 统一鉴权包装，未登录 401，handler 只读 `user`；非鉴权异常继续上抛 | `auth/api-guard.ts` |
| auth/next-path.ts | 回跳路径纯策略：`isSafeNextPath` / `sanitizeNextPath` / `loginPath`（防开放重定向） | `auth/next-path.ts` |
| auth/require-login.ts | 学习路由 server layout 闸门 `requireLoginOrRedirect(locale, next)` | `auth/require-login.ts` |
| auth/client-guard.ts | 客户端 401 兜底：`isUnauthorizedResponse` / `redirectToLogin`（带当前路径跳登录页） | `auth/client-guard.ts` |
| vocab/server/identity.ts | 当前用户解析（0011 起解析 Better Auth 会话）：`getOptionalCurrentUser` / `getCurrentUser`（未登录抛 `UnauthorizedError`，不回退 `local-default`）；`CurrentUser` 契约不变 | `vocab/server/identity.ts` |
| vocab/server/device.ts | 来源设备：httpOnly cookie `deviceId` 的签发/读取（仅归因，不参与鉴权） | `vocab/server/device.ts` |
| vocab/server/repo.ts | 词库与复习册 SQL（neon 原始 SQL + 手工映射；复习册按 `user_id` 取数）；`mapCanonicalVocabRow` 保留 canonical，`extractCanonicalExamples` 对旧例句缺/空 id 统一只读合成 `legacy_<原位置>`（不写回），`toLocalizedEntry` 复用同一投影并合并经哈希校验的 overlay 产出 `LocalizedWordEntry.meaning`/例句 `translation`；runtime `saveAiWord` 只写 runtime overlay 并返回是否实际写入该层的布尔值（被守卫拦下或英语界面无需写 overlay 时为 false），不覆盖人工/LLM，canonical 只更新英文 | `vocab/server/repo.ts` |

---

## 文件命名规范

### 组件文件

- **React 组件**: PascalCase，如 `SceneDetailClient.tsx`
- **页面组件**: 使用 `page.tsx`（Next.js 约定）
- **布局组件**: 使用 `layout.tsx`（Next.js 约定）
- **错误页面**: 使用 `error.tsx`, `not-found.tsx`, `loading.tsx`

### 工具文件

- **Hooks**: camelCase，以 `use` 开头，如 `useAudioPlayback.ts`
- **工具函数**: camelCase，如 `audioUrl.ts`
- **类型定义**: camelCase，如 `types.ts`

### API 路由

- 使用 kebab-case 命名文件夹，如 `open-test/`, `fill-blank/`
- 每个端点必须包含 `route.ts` 文件

---

## 组件类型规范

### Server Component（服务端组件）

```typescript
// 默认即为 Server Component
// 用于数据获取、SEO、首屏渲染

import { getSceneById } from '@/lib/db/scenes'

export default async function SceneDetailPage({ params }: { params: { id: string } }) {
  const scene = await getSceneById(params.id)
  return <div>{scene.name}</div>
}
```

### Client Component（客户端组件）

```typescript
'use client'

// 用于交互逻辑、浏览器 API、状态管理

import { useState } from 'react'

export default function SceneDetailClient({ scene }: { scene: Scene }) {
  const [isPlaying, setIsPlaying] = useState(false)
  // ...
}
```

### 选择指南

| 场景 | 推荐类型 | 原因 |
|------|----------|------|
| 数据获取 | Server | 减少客户端 JS，SEO 友好 |
| 表单交互 | Client | 需要状态管理 |
| 音频播放 | Client | 需要浏览器 API |
| 动画效果 | Client | 需要 DOM 操作 |
| SEO 页面 | Server | 搜索引擎可索引 |

---

## 关键文件索引

### 配置文件

| 文件 | 说明 |
|------|------|
| `package.json` | 依赖管理、脚本定义（字典：`db:migrate:file`、`check:dictionary`；v6 内容：`content:canonical`、`content:overlay`、`test:content-v6`） |
| `scripts/apply-migration.mjs` | 通用手写迁移执行器：`pnpm db:migrate:file drizzle/0006_dictionaries.sql`；读进程环境或 `.env.local`，按 `--> statement-breakpoint` 逐条执行，失败退出 1（neon-http 无事务，失败不自动回滚） |
| `scripts/check-dictionary-consistency.mjs` | 字典一致性校验（`pnpm check:dictionary`）：scenes/topics 的 category 与 scenes.difficulty 必须命中 `dictionaries` 且中文非空；无 `DATABASE_URL` 时 SKIP |
| `prepare/scene-v6/` | v6 内容生成流水线（与运行时解耦，不在页面/API 调用）：`lib/{types,env,llm,rules}.ts` 为类型、参数/环境、传输及规则；`canonical/{prompts,validate,materialize,generate,resources-atomic,practice-atomic,practice-atomic-grammar,functional-practice-policy,quality-rubric}.ts` 产英文 QA/资源/题库并独立复核（整组默认保留）；`canonical/resources-atomic.ts` 逐 QA 请求资源；`canonical/practice-atomic.ts` 逐题编排、归一 FO 标签并派生原子提示词，`canonical/practice-atomic-grammar.ts` 为模型提议的替换项做保守词类/框架校验与 CO 模板、槽名、hint 编译；`canonical/quality-rubric.ts` 定义 C1–C9/闭集代码、确定性取证守卫与严格 `reviewCanonicalWithClient`；`overlay/{prompts,generate,repo}.ts` 生成 zh overlay 并受保护写 draft/发布；根目录两个 CLI。入口、环境、状态机与写库边界见多语言架构 §八 |
| `prepare/scene-v6/tests/` | v6 离线测试：`fixtures.ts` 提供纯假响应与可记录调用的脚本客户端；`rules/generate-canonical/generate-overlay/llm` 覆盖规则、质量重试/失败闭合、overlay 契约、模型传输与独立复核；`overlay-repo` 仍覆盖条件写与保护；旧 canonical-repo 与退役中文优先整文件回归已删除，入库断言由 pipeline.ts 与多语言 V5 回归覆盖。原子资源/逐题编排、语法编译器与质量 rubric/守卫均有专用离线测试（假客户端/已知缺陷样本），不发真实模型请求、不写库 |
| `drizzle/0007_qa_language_resources.sql` / `drizzle/0008_drop_subscene_language_resources.sql` | 语言资源迁移（手写 SQL，journal `idx: 7` / `idx: 8`，无 `.down.sql`）：0007 给 `qa_pairs` 加 `vocabulary` / `alternatives`（`jsonb NOT NULL DEFAULT '[]'::jsonb`）；旧数据由不入库的 `.temp/backfill-qa-resources.cjs` 在两步之间回填（仅预览库、幂等）；0008 用 `DROP COLUMN IF EXISTS` 删 `sub_scenes.vocabulary` / `patterns` |
| `tsconfig.json` | TypeScript 配置 |
| `tailwind.config.ts` | Tailwind CSS 配置 |
| `next.config.js` | Next.js 配置 |
| `.env.local` | 环境变量（不提交） |

### 核心类型

| 文件 | 说明 |
|------|------|
| `src/types.ts` | 全局类型定义（Scene, Phrase, Message 等） |
| `src/lib/db/schema.ts` | 数据库表结构定义 |
| `src/lib/db/index.ts` | 唯一 DB 客户端（`sql`，含 `fetchOptions.cache='no-store'` 防 Next 数据缓存）与 Drizzle 实例 `db` |
| `src/lib/db/cache.ts` | 目录数据 TTL 读缓存：`cachedCatalog`（`unstable_cache`，默认 60s / `CATALOG_CACHE_TTL_SECONDS`，tag `catalog`） |

### 核心工具

| 文件 | 说明 |
|------|------|
| `src/lib/llm.ts` | GLM-4 API 调用封装 |
| `src/lib/db/home.ts` | 首页 L0 取数 `getHomeData`（`cachedCatalog(['home-data'])`）：带 `sub_scene_count` 的目录 SQL 选 hero + 单条 hero 环节查询；与 `src/app/HomeClient.tsx` 配合消除首页 21 个 HTTP 请求 |
| `src/lib/db/topics.ts` | 主题 L0 取数 `getTopicsPage` / `getTopicData`（count+rows / 3 条 SQL 并行，统一 `cachedCatalog`）；API 与 `app/topic/[topicId]/page.tsx` 共用单一真源 |
| `src/lib/db/sub-scene-detail.ts` | 子场景详情与练习 L0 取数 `getSubSceneDetail` / `getSubScenePractice` / `getTrainData`，供详情与练习 API 及 `/train` Server Component 共用 |
| `src/lib/dictionary/snapshot.ts` | `staticFallbackSnapshot()` 构建期静态中文快照（迁移 0006 的 9 行种子，仅 layout 预取失败兜底，DB 仍唯一真源） |
| `src/app/scene/[sceneId]/sub/[subSceneId]/train/TrainClient.tsx` | `/train` 客户端装配：接 `page.tsx`（Server Component）注入的 `initial.detail` / `initial.questions`，经 `useSubSceneDetail(subSceneId, initial?.detail)` 与 `PracticeStage.initialQuestions` 跳过首屏取数瀑布 |
| `src/lib/audioUrl.ts` | 音频 URL 构建工具 |
| `src/hooks/useAudioPlayback.ts` | 音频播放逻辑层（全局互斥 + 阶段 + 失败重试） |
| `src/hooks/useBackGuard.ts` | L1 浏览器后退守卫（v1.79，v3.58 修订，v3.59 兜底）：`useBackGuard({ active, armed, onLeave?, fallback? })` 压同 URL 哨兵后以 `history.length - 1` 记录 `base`（哨兵下方历史条目数）、`popstate` 时按 `armed` 拦截或放行、取消补压哨兵（沿用首次 `base`）、确认先清理再离开；`base <= 1`（深链 / 新标签直达）且有 `fallback` 时 `window.location.replace(fallback)` 到子场景列表页，否则 `history.back()`；当前 URL（`at`）进 effect 依赖，同实例 query 变化时重挂哨兵；示范对话 / 精学 / 练习 / AI 对话 / 复盘（dialogue 页）共用 |
| `src/hooks/useHistoryBack.ts` | L1 返回键导航策略（v1.80）：`useHistoryBack() → () => void`，唯一一处 `window.history.back()`；页面 / 阶段取回 `goBack` 以必填 `onBack` 注入 `StudyFlowHeader`（L2 不再直接触碰 `window.history`） |
| `src/lib/scene-learning/study-back-guard.ts` | L0 历史 state 协议（v1.80，v3.59 增 `base`，替代 `study-history.ts`）：`__studyBackGuard`（`{ at, base? }` 哨兵，`base` = 哨兵下方历史条目数（压栈后 `history.length - 1`））的 `readBackGuardMark` / `hasBackGuard` / `withBackGuard`，以当前 state 浅拷贝为底保留 Next.js 内部字段；`__studyView` 三视图协议随拆页删除；纯函数、配套单测 `study-back-guard.test.ts` |
| `src/components/ui/BackGuardDialog.tsx` | L2 后退确认框（v1.79）：`open/onCancel/onConfirm/title?/description?/cancelLabel?/confirmLabel?`，`role="dialog"` + `data-back-guard-*`；只有按钮/遮罩关闭，未实现 Esc 关闭 |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/learning-stage-model.ts` | 逐句精学纯数据层（无 React/DOM）：`buildLearningCard` / `buildLearningCards`（按 order 排序、按 `failedQaIds` 过滤；每张卡输出 `sentences: StudySentence[]` 与 `practiceKey`，由 `studySentenceKey(cardId, role, index?)` 生成句级 key；v1.133 新增 `isPracticeSentence(role)` 作为跟读资格唯一真源：我方 `ask` / `alternative` 可跟读、对方 `utterance` / `reply` 只听；页面读 `sentences` 渲染 `SentenceControls`，**不保存跟读结果**；`practiceKey` / `practice` 仅兼容保留，页面当前不读，将来持久化时可用其稳定键）、`collectVocabularyHints`（从各 `qa.vocabulary` 汇总按 word 去重，供 `train/page.tsx` 词提示）、`advanceSentence`（末句再点进入完成态并停在末句）、`buildCompletionView`（完成态 N 个勾与下一步文案）；只 `import type` 引 `@/lib/db/schema` 的 `LanguageLevel` / `VocabularyItem`，不把 drizzle 带进客户端包。配套单测 `tests/unit/scene-learning/learning-stage-model.test.ts` 与 `learning-stage-render.test.ts` |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/StudyFlowBar.tsx` | L2 纯呈现件（无状态、不发请求、不触碰 `window.history`）：`StudyFlowHeader({ scene, onBack, className? })` 直接复用公共 `TopBar`（`grid-cols-[44px_1fr_44px]`、默认 44px `BackButton`、眉标「分类 / 主题」`text-[10px]`、衬线场景名 `17px`），打 `data-study-flow-header` 标记；`scene: SceneHeaderInfo = { name, category, topicName }` 与场景大纲页同源（服务端 `getSceneOverviewScene` / `GET /api/sub-scenes/[subSceneId]` 的 `scene`），眉标由 `useDict().t('scene-category', scene.category)` 拼主题名（主题为空时只留分类），标题取 `scene.name`。`onBack` 必填，由页面 / 阶段注入 `useHistoryBack()` 的回退回调（L2 不触碰 `window.history`）；阶段间跳转由各页 `router.push` 进历史，二级导航由 `useBackGuard` 拦截，深链无上一页时由守卫 `fallback` 兜底到子场景列表页 |
| `src/components/practice/SpeakingPracticeSheet.tsx` | L2 公共跟读面板（v1.67，取代已删除的 `learn/components/SpeakingPracticeEmpty.tsx`）：`SpeakingPracticeTrigger` 只负责叫出面板（v1.68 为句内轻量描边胶囊；逐句精学页改用页面内 `SentenceControls`，不再使用该 trigger）；`SpeakingPracticeSheet` portal 到底部抽屉、打开 320ms 后自动录音、结束展示 `ScoreRing` + 三维度 + 弱词，通过回调 `onPassed`、主按钮 `onNext`；卸载即归还麦克风与音频 |
| `src/lib/scene-learning/practice-result.ts` | L0 结果口径（v1.67）：`PRACTICE_PASS_THRESHOLD` / `WEAK_WORD_THRESHOLD` 与 `buildPracticeVerdict(result, threshold)`，把评估分数翻成 `{score, passed, title, comment, weakWords}`；面板与单测共用，不在组件里写阈值 |
| `src/lib/scene-learning/practice-guidance.ts` | 练习题的学习者可读文案：槽位中文名 `slotLabel`、按真值过滤候选词 `legalCandidates`、角色卡 `roleFacts`、判定理由去内部词 `humanizeJudgeText` |
| `src/lib/chat/undo-turn.ts` | 撤销 L0 纯函数（唯一切分原语 splitAtTurn + findTurnAt + buildTurnIndex + countUserTurns，末轮 = turnIndex 取满；预览、可撤销性、提交原子性 swapMessagesWithRollback、TurnRunOutcome） |
| `src/lib/chat/coverage-ledger.ts` | 覆盖证据逐轮账本（success/failed/aborted 重建，唯一截断原语 truncateCoverageTo） |
| `src/lib/chat/flow/runtime.ts` | 对话流内核（L0）：单活跃回合、`turnId+epoch` 晚到拒绝、`commitTurn` 一次发布、`undoFromTurn` 原子截断、插件顺序/健康隔离、`diagnoseFlowAlignment` |
| `src/lib/chat/flow/plugins/coverage.ts` + `goal-guidance.ts` | flow 插件：order 10 覆盖账本、order 20 引导派生（最新 success 决定卡片，null/缺失/畸形不回退，完成态不出卡） |
| `src/lib/chat/useDialogueFlow.ts` + `useGoalDialogueTurn.ts` | L1 对话流绑定与一轮异步驱动；AI 对话页的唯一回合编排入口，页面不再直接写消息/覆盖账本 |
| `src/components/chat/stage/flow-contributions.ts` | L3 界面贡献协议与稳定空数组；`ChatSurface` 稳定内容包装、`MessageList` 透传 `flowSnapshot/flowContributions` |
| `src/app/scene/[sceneId]/sub/[subSceneId]/learn/components/GoalGuidanceCard.tsx` 等 | 引导卡 L2 纯展示 + 常驻 live region + AI 页贡献常量；卡片不进入消息模型/朗读/分析 |
| `src/lib/chat/useCoverageLedger.ts` | 旧覆盖账本 React 接入口（Slice 1 起 AI 页已改用 flow 内核，文件暂留待 Slice 2 评估） |
| `src/lib/chat/useUndoLastTurn.ts` | 撤销单飞协调器（二次校验 + 三阶段适配器） |
| `src/lib/chat/useUndoToast.ts` | 撤销提示的唯一所有者：按删除轮数生成文案 + 4 秒寿命（两页共用；不带动作） |
| `src/components/chat/UndoLastTurnControl.tsx` | 撤销入口与确认弹层（inline/notice/summary） |
| `src/components/chat/ReplyIntentSheet.tsx` | AI 回复意图分析抽屉（portal + `z-[100]`，三通道关闭，复制芯片） |
| `src/lib/chat/reply-intent.ts` | 意图分析 L0 纯函数与类型（请求组装 / 解析闸门 / 四角度 key，`title/hint` 由注入 translator 从 `replyIntent` 目录回填） |
| `src/lib/chat/useReplyIntent.ts` | 意图分析缓存与在途去重（React 接入口，失败不写缓存、撤销后晚到响应不写回） |
| `src/app/api/reply-intent/route.ts` | `POST /api/reply-intent`：解析显式/请求 locale，按注册表构造提示词并注入 `replyIntent` 目录 translator；调模型分析 AI 回复的意图，解析失败回 502 而非空壳，错误取 `server` 目录 |

---

## 数据准备目录 (prepare/)

`prepare/` 文件夹包含项目的数据准备脚本、原始数据和音频资源，用于初始化和管理场景数据、短语数据及其相关音频文件。该目录是项目数据资产的核心存储区域。

### 目录结构

```
prepare/
├── phrases/                      # 短语数据
│   ├── data/
│   │   ├── phrases_100_quality.json    # 100 个高质量短语
│   │   ├── phrases_100_quality.sql     # PostgreSQL 插入脚本
│   │   └── audio/              # 短语音频（*.mp3 不入库，见 .gitignore）
│   ├── scripts/
│   │   └── generate_audio_edge_tts.py  # edge-tts 生成音频
│   ├── docs/                   # 交付文档
│   ├── requirements.txt
│   └── README.md
│
├── scene/                        # 场景数据（入库主体）
│   ├── data/
│   │   ├── scenes_final.json           # 场景总表
│   │   ├── sub-scenes/                 # 50 个子场景 JSON
│   │   ├── practice-questions/         # 636 个练习题 JSON
│   │   └── audio/              # 对话音频（*.mp3 不入库）
│   ├── scripts/
│   │   ├── export-database.ts          # 从数据库导出场景数据
│   │   ├── import-sub-scenes.ts        # 导入子场景
│   │   ├── import-practice-questions.js # 导入练习题（pnpm import:practice）
│   │   ├── regenerate-all-v9.ts        # 全量重生成（v9 数据口径）
│   │   ├── generate-practice-questions.js # 生成练习题（2026-12-12 恢复）
│   │   ├── generate_qa_audio.py        # 生成问答音频
│   │   ├── upload_audio_to_cos.py      # 上传音频到腾讯云 COS
│   │   ├── generate-sub-scenes.js      # 历史归档（v9 之前的子场景生成）
│   │   ├── generate_scenes_110.js      # 历史归档（110 场景生成）
│   │   └── scene-manager.ts            # 历史归档（reset/verify 等子命令）
│   └── README.md
│
├── scene-v4/                     # V5 内容模型离线链路（输入 scenes/，产物 data/；旧 scene/ 只读保留）
│   ├── scenes/                   # 生成输入：场景清单 + 子场景大纲
│   │   ├── scenes.json           # 场景：id / name / category / description / difficulty / topicId / priority / type
│   │   └── sub-scenes/{sceneId}.json  # 子场景大纲：id / name / description / order / estimatedMinutes
│   ├── data/
│   │   ├── sub-scenes/           # {sceneId}.json：子场景 + qaPairs（内联 vocabulary/alternatives）
│   │   ├── practice-questions/   # {sceneId}.json：扁平 questions[]（新契约 + 历史 daily 旧产物）
│   │   ├── language-resources/   # 历史：子场景级 vocabulary/patterns，不参与新导入
│   │   └── regenerate-progress.json  # 运行态，不入库
│   ├── scripts/
│   │   ├── regenerate-sub-scene-content-v5.cjs # V5 active CLI 委托 v5-content/；顶部旧中文优先函数退役仅留回归
│   │   ├── import-scene-content.js   # 新契约单事务先删后插
│   │   ├── validate-practice-questions.js      # 历史脚本（旧契约）
│   │   ├── generate-language-resources.js      # 历史脚本（旧契约）
│   │   └── generate-practice-questions.js      # 历史脚本（旧契约）
│   └── README.md
│
├── qa_audio/                     # 问答音频流水线
│   ├── 1_generate_audio.py
│   └── 2_upload_to_cos.py
│
└── vocab/                        # 词汇数据（单词功能词库）
    ├── data/
    │   └── vocab_ielts_bnc3000.jsonl    # 8201 条（项目语料 ∪ ielts 标签 ∪ BNC 前 3000）
    └── scripts/
        ├── import_vocab.py              # 生成 jsonl（口径见数据库文档 vocabulary 节）
        └── import-vocab-db.mjs          # jsonb_to_recordset 批量 250 条 upsert，幂等
```

> 音频（`prepare/**/audio/**/*.mp3`，约 2900 个）不入库，只入库 JSON 与脚本。
> 需要音频时从 COS / Blob 拉取，或用上面的生成脚本重建。

### 短语数据 (prepare/phrases/)

包含 **100个高质量英语连读短语** 的完整数据包，每个短语配有2个真实场景示例句和对应的音频文件。

| 资源类型 | 数量 | 说明 |
|----------|------|------|
| 短语 | 100个 | 含连读说明、音标、场景分类 |
| 示例句 | 200个 | 真实场景对话，无模板化内容 |
| 音频文件 | 300个 | 短语音频100个 + 示例音频200个 |

**核心脚本说明**:

| 脚本 | 功能 | 使用场景 |
|------|------|----------|
| `generate_audio_edge_tts.py` | 使用 edge-tts 生成音频 | 首次生成或更新音频 |

**快速使用**:
```bash
# 生成短语音频（输出到 prepare/phrases/data/audio/，不入库）
python prepare/phrases/scripts/generate_audio_edge_tts.py

# 导入短语数据到数据库
psql "$DATABASE_URL" -f prepare/phrases/data/phrases_100_quality.sql
```

### 场景数据 (prepare/scene/)

包含 **111个英语口语场景** 的完整数据包（日常30个、职场25个、留学20个、旅行15个、社交20个），每个场景包含多轮对话、词汇学习和测试题目。

| 资源类型 | 数量 | 说明 |
|----------|------|------|
| 场景 | 50 个子场景 | `sub-scenes/*.json`，挂在 `scenes_final.json` 的场景下 |
| 测试题 | 486 个 JSON | 旧 V9 格式（`{sub_scene_id}_{type}.json`）；原 636 个，`82756dd` 已删除 150 个不合格题 |
| 音频文件 | 2900+ | 对话与问答音频，存储于腾讯云 COS（mp3 不入库） |

**核心脚本说明**:

| 脚本 | 功能 | 使用场景 |
|------|------|----------|
| `import-sub-scenes.ts` | 导入 `sub-scenes/*.json` 到数据库 | 子场景数据更新后 |
| `import-practice-questions.js` | 导入 `practice-questions/*.json`；支持 `--subScene` / `--type` / `--dialogueMode` / `--force` | 练习题更新后 |
| `export-database.ts` | 从数据库反向导出场景数据（备份） | 线上数据回写 JSON |
| `regenerate-all-v9.ts` | 按 v9 口径全量重生成 | 数据模型升级 |
| `generate-practice-questions.js` | 按子场景问答对生成练习题 JSON（2026-12-12 从 `723a1dd^` 恢复） | 练习题需要重新生成时 |
| `generate-sub-scenes.js` / `generate_scenes_110.js` / `scene-manager.ts` | 历史脚本，仅归档留痕，**不作为真源运行** | 追溯旧数据口径 |
| `generate_qa_audio.py` | 使用 edge-tts 生成问答音频 | 音频缺失时补齐 |
| `upload_audio_to_cos.py` | 上传音频到腾讯云 COS 并回写 URL | 音频生成后 |

**快速使用**:
```bash
# 导入练习题（等价于 pnpm import:practice）
node prepare/scene/scripts/import-practice-questions.js --force

# 只导入指定题型
node prepare/scene/scripts/import-practice-questions.js --type fill_blank

# 从数据库导出当前数据（备份）
npx ts-node prepare/scene/scripts/export-database.ts
```

### 场景数据 V5（prepare/scene-v4/）

V5 内容模型的离线生成 / 导入链路，与上一节的旧 V9 数据隔离：生成输入在 `prepare/scene-v4/scenes/`（`scenes.json` + `sub-scenes/*.json`），产物在 `prepare/scene-v4/data/`（目录与形状和 `import-scene-content.js` / 数据库一致），脚本在 `prepare/scene-v4/scripts/`；旧 `prepare/scene/` 只读保留，不参与 V5 生成。**运行时只读数据库**；`data/` 是离线产物，未导入前不生效。目录与规则详见 [prepare/scene-v4/README.md](../../prepare/scene-v4/README.md)。

2026-12-19 起内容模型变更：`sub_scenes.vocabulary` / `patterns` 已废弃并删除；`vocabulary`（`VocabularyItem[]`：`{word,meaning,level}`）与 `alternatives`（`QAAlternative[]`：`{text,text_cn,level}`）下沉到每条 `qa_pairs`；`user_responds` 的 `follow_ups` 新语义是对方听到回答后的反应。

| 资源类型 | 路径 | 说明 |
|----------|------|------|
| canonical 子场景（V5，按需） | `data/canonical-v5/{subSceneId}.json` | 当前 active CLI 产物：`CanonicalArtifact`，英文 canonical 名称/描述/QA/嵌套资源/4 题 + 模型/评审/提示词版本与哈希；默认仅本地，`--apply` 才入 DB |
| zh overlay（V5，按需） | `data/overlays-v5/zh/{type}/{id}.json` | 按 DB 唯一键生成，产物含 payload/sourceHash/model/promptVersion；是否 draft/published 由 DB 状态决定 |
| 旧中文优先产物（退役） | `data/sub-scenes/{sceneId}.json`、`data/practice-questions/{sceneId}.json` | 旧 V5 三段链路的磁盘历史产物，含已废弃 `*_cn` 形状；active CLI 不读不写、旧 importer 不应用于生产 |
| 练习题（V5，按需） | `data/practice-questions/{sceneId}.json` | `{ questions: [{ id, subSceneId, type, qaId, order, level, content }] }`；新产物 `scaffold` 从某条 `alternative` 抽槽，生成阶段 `targets` 用 `Q<qaIndex>A<n>` / `Q<qaIndex>V<n>` 并在物化时剥离 |
| 历史语言资源 | `data/language-resources/{sceneId}.json` | 旧子场景级 `vocabulary` / `patterns`（daily_001 / daily_002），仅保留为历史文件，不参与新导入 |
| 运行态 | `data/*-failures.json`、`data/regenerate-progress.json`、`.temp/v5-failures/` | 生成时产生、不入库 |

**核心脚本说明**:

| 脚本 | 功能 | 使用场景 |
|------|------|----------|
| `regenerate-sub-scene-content-v5.cjs` + `prepare/scene-v6/` | **当前 active：**`canonical` 先从旧大纲写英文元数据并复用 v6 引擎生成英文 canonical QA/资源/4题，逐子场景落 artifact、`--apply` 单语句 CTE 仅写空子场景；`overlay` 只接受 canonical DB id + zh，保存 draft；`--publish` 只发布已审 draft。原 cjs 已收敛为薄包装，旧中文优先函数与历史回归已删除，不再接受已退役的旧用法。新多语言测试见 `regenerate-content-v5-multilingual.test.ts`；细节/命令/边界见多语言架构 §8.5 | V5 多语言入口 |
| `import-scene-content.js` | 单事务按 scene 先删后插（`practice_questions` → `qa_pairs` → `sub_scenes` → 依次插回），写 `qa_pairs.vocabulary` / `alternatives` / `follow_ups`；不再写 `sub_scenes.vocabulary` / `patterns`，不再读取 `language-resources/`；缺逐句资源的旧产物直接报错。支持 `--scene` / `--dry-run`（dry-run 不连库、仍校验资源是否存在） | 历史中文优先导入，不用于新 canonical/overlay 链路 |
| `validate-practice-questions.js` | 历史脚本（旧契约：校验旧 `data/practice-questions/` + 子场景级语言资源的 9 条结构事实）；不覆盖逐句资源 | 追溯旧产物 |
| `generate-language-resources.js` / `generate-practice-questions.js` | 历史脚本（旧契约：从旧 `sub-scenes/*.json` 生成子场景级 `vocabulary` / `patterns` 与旧练习题） | 追溯旧产物 |

**快速使用**:
```bash
# 1) V5 当前两阶段产线（默认只出本地产物；旧 data/ 产物与 importer 已退役，勿混用）
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --scene travel.airport.1 --limit 5 --dry-run
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --scene travel.airport.1 --apply
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --validate-only
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs overlay --type qa_pair --id travel.airport.1_sub_1_qa_1 --locale zh --apply
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs overlay --type qa_pair --id travel.airport.1_sub_1_qa_1 --locale zh --publish

# 2) 幂等导入（先 --dry-run；单事务先删后插）
node prepare/scene-v4/scripts/import-scene-content.js --scene travel.airport.1 --dry-run
node prepare/scene-v4/scripts/import-scene-content.js --scene travel.airport.1
```

> 数据现状：旧契约产物（`data/language-resources/daily_*.json`、旧格式 `data/practice-questions/daily_*.json`）保留为历史文件，不再被新导入脚本消费；`data/sub-scenes/` 下的新契约产物才可被导入（缺少逐句资源会直接报错），当前已落 `food.restaurant.1` / `transit.city.1` / `travel.airport.1` 三个场景共 16 个环节，默认路径 `--validate-only` 全量通过。`validate-practice-questions.js` 与 `--validate-only` 是两条不同口径：前者只认旧语言资源契约，后者校验逐句资源 + 题目结构。

### 音频存储说明

| 数据类型 | 存储平台 | URL协议 | 说明 |
|----------|----------|---------|------|
| 短语音频 | Vercel Blob | `https://` | 全球CDN分发 |
| 场景音频 | 腾讯云COS | `COS:/` | 国内访问优化 |

**COS:/ 协议解析**: 场景音频URL使用 `COS:/` 前缀，由 `buildAudioUrl` 函数解析为完整URL：
- 格式: `COS:/scene/dialogues/{scene_id}_round{n}_speaker{x}.mp3`
- 示例: `COS:/scene/dialogues/daily_001_round1_speaker1.mp3`

---

## 需求文档目录 (demands/)

`demands/` 文件夹包含产品需求文档、技术设计文档和交互原型，是了解产品功能和设计规范的重要入口。

### 文档清单

| 文档路径 | 内容说明 | 适用读者 |
|----------|----------|----------|
| `demands/需求文档.md` | v1 全量需求文档 | 产品经理、开发 |
| `demands/v2/需求文档.md` | v2 增量需求（场景学习、AI对话） | 产品经理、开发 |
| `demands/设计文档.md` | v1 技术设计 | 开发 |
| `demands/v2/设计文档/技术设计文档.md` | 增量技术架构设计 | 开发 |
| `demands/v2/设计文档/英语口语场景数据模型设计.md` | 场景数据模型详细设计 | 后端开发 |
| `demands/交互风格说明文档.md` | 项目UI/UX 设计规范 | 设计师、前端开发 |
| `demands/原型图/yuxiji/` | 高保真交互原型（React+Vite 独立工程，含自身 package.json，不参与主仓构建） | 设计师、开发 |
| `demands/comparison-report/` | TalkMe 竞品分析与 V3 优化报告（HTML + 截图资源 + 四层信息架构改造方案） | 产品、设计 |

### 快速导航

- **产品经理** → 阅读 `需求文档.md` 和 `v2/需求文档.md`
- **UI/UX设计师** → 阅读 `交互风格说明文档.md` 和查看原型图
- **前端开发** → 阅读 `v2/设计文档/技术设计文档.md` 的组件设计章节
- **后端开发** → 阅读 `v2/设计文档/技术设计文档.md` 的数据模型和API章节

---

## 相关文档

- [技术栈详解](./arch-tech-stack-v1.0.md) - 技术选型说明
- [数据库设计](./arch-database-schema-v1.0.md) - 数据模型说明
- [编码规范](../02-development/dev-coding-standards-v1.0.md) - 代码规范

---

---

## 多语言目录与文件边界（已落地）

- `src/app/[locale]/**`：全部产品页面与 `layout/generateMetadata/not-found/error/loading` 所在动态片段；`src/app/api/**` 仍为不移动的 Route Handler；`/test*` 为非产品调试面。
- `src/i18n/`：`locales.ts`（唯一语言注册表 `LOCALES`：`code/bcp47/label/dir/promptName/translatesTarget`，默认 `en`；`matchSupportedLocale`、`translatesTarget`、`localeFromAcceptLanguage`）、`routing.ts`、`navigation.ts`、`request.ts`（next-intl 请求配置）、`src/middleware.ts`、`messages.ts`（英文为布局与逐叶回退目录；基础 json + 功能组，`practice/runtime/replyIntent/auto` 为独立命名空间，盘上 `reply-intent.json` 对应内存 `replyIntent`；`getServerT`）、`request-locale.ts`（API 解析/私有缓存/非法 locale 响应）、`translator.ts`（纯函数 `TextTranslator` 接口）、`runtime-messages.ts`（已知浏览器/Hook 运行时消息→语义 key，未知诊断透传）、`prompts.ts`（注册表驱动的支持语言指令）、`target-speech.ts`（目标英语与音色白名单）、`use-auto-t.ts`。
- `src/lib/i18n/`：`observability.ts`（低基数结构化 i18n 指标：消息 bundle/功能组回退、overlay 不可用、词表解释 runtime overlay 构建；首次每键 warn，进程内累加，不记录用户文本）、`merge.ts`（各类 canonical + overlay 纯合并，`translatesTarget=false` 忽略 overlay）、`content-hash.ts`（canonical 投影与 SHA-256 v1）、`client-locale.ts`（从 `<html lang>`/显式参数取支持 locale）。英文 canonical 兜底 translator 独立在 `default-runtime-translator.ts`（nested JSON 查找与插值）、`default-practice-translator.ts`、`default-reply-intent-translator.ts`；纯函数只接受注入 translator，不在内部按 `zh/en` 分支。
- `src/lib/scene-learning/{practice-guidance,practice-judge,attempt-view}.ts` 与相关结果投影：学习者可见槽位标签、题型/判定/复盘模板走注入的 `practice` 目录 translator；`SLOT_KEY` 是内部标识→稳定语义键映射（78 键，未知槽位数量兜底），不是按语言分表的文案。
- `src/lib/db/`：`localizations.ts`（published + 源哈希校验读取，输出保留原始业务键如 `phraseId`）、`phrases.ts`（按 locale 缓存的短语/例句视图）；其它目录 reader（topics/scenes/sub-scenes/dictionary/home/repo）显式接受 locale 并将 locale 放入缓存 key；`scenes.ts` 的 `buildSceneSearchHaystack` 合并 canonical 英文与当前 locale 视图用于搜索。`src/lib/vocab/server/repo.ts` 负责词卡 canonical 与 runtime overlay 写回、`findWordForExplain` 的内部来源判断；`src/lib/vocab/server/explain.ts` 是 explain 的可注入服务（生成/复用判断、canonical 例句按文本对齐、错误文案）；`src/lib/vocab/server/search.ts` 是个人词书 canonical∪overlay 搜索纯函数。`scripts/apply-migration.mjs` 仅用于非破坏性迁移，硬拒绝 0010；0010 只经 `pnpm db:migrate` 的事务 runner 执行。
- `src/app/[locale]/profile/LocaleSwitcher.tsx`：「我的」私有的语言切换设置行（客户端组件，不是通用原语）；用 `language.switch/zh/en` 消息并通过 next-intl 导航切换。
- 登录一期（0011）：`src/lib/auth/*`（服务端/客户端/发信/401/闸门/回跳策略）、`src/hooks/useAuthLogin.ts`、`src/app/[locale]/login/{page,LoginClient}.tsx`、`src/app/api/auth/[...all]/route.ts`、`src/app/[locale]/scene/[sceneId]/sub/[subSceneId]/{learn,train,dialogue}/layout.tsx`、`src/app/[locale]/scene/[sceneId]/open-practice/layout.tsx`（学习路由 server layout 登录闸门）；`drizzle/0011_auth.sql` + `0011_auth.down.sql`；`messages/{en,zh}/auth.json`（`FEATURE_GROUPS` 新增 `auth`，其余 locale 英文回退）；个人数据与全部学习/LLM/语音 API 改用 `withAuth`（除公开目录/查词/翻译/音频与 `/api/auth/*` 外全覆盖，见 `tests/unit/auth/auth-contract.test.ts` 静态守卫）。
- `src/lib/scene-learning/attempt-view.ts`：练习作答展示投影。作答存储保留原始事实，展示按当前 locale 重渲染；非 en 错题解释只采用 DB 读取层从已校验 overlay 显式传入的 `feedbackExplanation`，不把 `localizePracticeContent` 的英文 canonical 展示回退当成本地反馈，缺失走确定性兜底。`GET /api/sub-scenes/[subSceneId]/practice/attempts` 在路由出站前剥离该内部来源字段。
- `messages/{zh,en}.json` 与 `messages/{zh,en}/{learn,practice,runtime,reply-intent,catalog,open,auto,server,auth}.json`：基础 + 功能组完整命名空间（`practice/runtime/replyIntent/auto` 必须 nested JSON，不能平铺点号 key）；非默认 locale 可只覆盖部分叶子，余下回退英文；`drizzle/0009_i18n_expand.sql`、`drizzle/0010_i18n_contract.sql`、`drizzle/0011_auth.sql`：三段迁移，0010 含四组只读守卫，0011 为登录期增量（users 加列 + 四张 auth 表含 `auth_rate_limits` + is_default 退位）。`tests/unit/i18n/` 放消息与本地化契约、消息命名空间与回退（`message-catalogs.test.ts`）、整行哈希、反馈语言、迁移守卫、场景/词书搜索与 explain 服务测试，`tests/helpers/catalog-translator.ts` 为测试提供按命名空间查找/插值的 translator，`tests/unit/api/vocab-explain-i18n.test.ts` 放 explain 路由错误与缓存契约；`tests/unit/auth/auth-contract.test.ts` 覆盖回跳路径策略、`withAuth` 401 与 `auth` 目录回退；一次性迁移/生成/审计脚本只在 `.temp/i18n-run/`，不入库、不是运行时依赖。

## 变更日志

| 版本 | 日期 | 变更内容 | 作者 |
|------|------|----------|------|
| v4.10 | 2027-01-02 | 用量额度 P0+P1（0014）：`src/lib/usage/{quota,grants,quota-notice}.ts` 重写三维额度/临时额度/提示通道；新增 `src/app/api/admin/users/[id]/{quota,grants}/route.ts`、`src/app/api/admin/grants/[grantId]/void/route.ts`、`src/app/_shared/quota/QuotaNoticeHost.tsx`、`drizzle/0014_quota_v2.{sql,down.sql}`；`callLLMStream` 补 usage 帧 | AI |
| v4.9 | 2027-01-02 | 用户额度控制（0013）：新增 `src/lib/usage/quota.ts`、`src/app/api/admin/users/[id]/quota/route.ts`、`drizzle/0013_user_quota.{sql,down.sql}`；`withAuth` 对付费路由统一拦截 `QUOTA_EXCEEDED`；后台表格增「本月 / 额度」列与设额度弹窗 | AI |
| v4.8 | 2027-01-02 | 管理后台与付费用量统计（0012）：新增 `src/app/[locale]/admin/{layout,page,AdminClient}.tsx`、`src/app/api/admin/{overview,users,users/[id]/status}/route.ts`、`src/lib/admin/queries.ts`、`src/lib/usage/{context,sampling}.ts`、`drizzle/0012_usage_admin.{sql,down.sql}`；`src/lib/auth/{server,errors,api-guard}.ts` 启用 admin 插件 + `DisabledUserError`/`ADMIN_FORBIDDEN`/`requireAdmin`，`/api/auth/[...all]` 阻断外部 admin 插件端点；`PageShell` 增 `wide` 宽度变体、`visual.ts` 登记 `/admin` 沉浸路由；`POST /api/translate` 补 `withAuth` | AI |
| v4.7 | 2027-01-02 | 场景学习页 `/scene` 的 PC 端滚轮横滑支持：新增 L1 `src/hooks/useWheelHorizontalScroll.ts`（事件委托 + `data-hscroll` 标记，边界放行、不拦截 ctrlKey/横向手势），页面只挂 ref 与标记；对应 `ui-shared-components` v1.151 | AI |
| v4.6 | 2027-01-01 | 登录一期（0011）：新增 `src/lib/auth/{server,client,email,errors,api-guard,next-path,require-login,client-guard}.ts`、`src/hooks/useAuthLogin.ts`、`src/app/[locale]/login/*`、`src/app/api/auth/[...all]/route.ts`、学习路由 4 个 server `layout.tsx` 登录闸门、`messages/{en,zh}/auth.json` 与 `tests/unit/auth/auth-contract.test.ts`；更新 `vocab/server/identity.ts` 为会话解析（`getCurrentUser` 未登录抛 401，不回退默认用户）；`visual.ts` 把 `/login` 列为沉浸路由；`drizzle/0011_auth.sql` | AI |
| v4.5 | 2027-01-01 | `RouteLoadingPreset` 新增 `scene-list`，`/scene` 路由骨架与页内骨架按 `SectionHead size="sm"` + 248×158 `TopicCard` 封面轨对齐；对应 `ui-shared-components` v1.149 | AI |
| v4.4 | 2027-01-01 | 骨架版式对齐目标页：`src/lib/route/visual.ts` 的 `RouteLoadingPreset` 拆为 `index` / `topbar` / `topic` / `overview` / `immersive`（`immersive` 收窄到示范对话），`RouteLoading` 按真实页头 / `PaperList` / `SectionHead` / `.dock.reader-dock` 重画；页内骨架修 `SubSceneLearnShell`、`scene/page.tsx`、`ReviewStage`；`tests/unit/components/route-loading.test.ts` 补几何守卫；对应 `ui-shared-components` v1.148 | AI |
| v3.86 | 2026-12-29 | 登记 v6 内容生成脚本与单测职责：`prepare/scene-v6/{lib,canonical,overlay}` 与两个 CLI、`prepare/scene-v6/tests`；新增 `pnpm content:canonical/content:overlay/test:content-v6` 入口；多语言架构同步 v1.15（生成约束、环境、严格复核协议与发布/入库并发保护，未切库） | AI |
| v3.84 | 2026-12-29 | 词表 v1.9 评审修补同步：新增纯状态机 `lib/vocab/lookup-session.ts`；`useWordLookup` 职责改为代次隔离、render 同步 locale 与通知订阅；repo 的缺 id 例句全链沿用只读投影、saveAiWord 返回写入结果；观察指标 attempt/failed/build 口径同步 | AI |
| v3.85 | 2026-12-29 | 统一 `saveAiWord` 返回语义为是否写入 runtime overlay（英语无需译文返回 false 不代表 canonical 未写入）；同步第二轮复审核对 | AI |
| v3.83 | 2026-12-29 | 收口中性词表与可观测性目录：`vocab/types.ts` 职责更新为 canonical/localized 分型与 `meaning`；`vocab/server/repo.ts` 记录 canonical/overlay 映射和 runtime 只更新自身来源；新增 `lib/i18n/observability.ts` 低基数指标适配器 | AI |
| v3.82 | 2026-12-29 | 多语言可扩展性收尾同步：reply-intent L0/路由改目录注入与注册表提示；新增 `request-locale/translator/runtime-messages/default-*` 模块职责；practice 纯函数 translator 注入与 nested runtime 目录；消息功能组/测试 helper 说明 | AI |
| v3.81 | 2026-12-29 | 二轮评审收尾：补记 `scene-learning/attempt-view.ts` 反馈来源边界、`useWordLookup` 预解析错误也带 locale；新增 GET 重放中文解释来源与 route 剥离内部字段的测试 | AI（复核第二轮独立评审） |
| v3.80 | 2026-12-29 | 同步评审修复后的文件职责：`vocab/server/{repo,explain,search}.ts`、`scenes.ts` 搜索并集与 hash 原始键、0010 只读守卫与 `apply-migration.mjs` 拒绝范围、新增 i18n/API 测试文件 | AI（复核独立评审修复） |
| v3.79 | 2026-12-28 | 补记 `src/app/[locale]/profile/LocaleSwitcher.tsx`：页面私有的语言切换设置行，固定接入「我的」列表 | AI |
| v3.78 | 2026-12-28 | 新增多语言目录与职责边界：`src/app/[locale]/**`、`src/i18n/*`、`src/lib/i18n/{merge,content-hash,client-locale,runtime-messages}.ts`、`src/lib/db/localizations.ts`、`messages/*`、`drizzle/0009–0010` 与 `.temp` 一次性脚本边界 | AI |
| v3.71 | 2026-12-27 | 逐句精学页三项优化（用户 m02381，对应 `ui-shared-components` v1.133 / `ui-interaction-style` v5.2）：`learning-stage-model.ts` 新增 `isPracticeSentence(role)`；`LearningStage.tsx` 删 `PracticeControls` / `PrimaryReply` / `PhraseRow` / `PossibleReplies` / `LevelTag`，改 `SentenceControls` + `ParallelSentenceList` + `ParallelSentenceRow` 渲染并列同级句，对方句只听、我方句听+跟读，词区「这句的词与短语」自适应换行；`globals.css` 删 `.pullquote` / `.pullquote-label`；路由说明、组件表、关键文件索引与单测同步 | AI |
| v3.72 | 2026-12-27 | 修正逐句精学页视觉重心（对应 `ui-shared-components` v1.134 / `ui-interaction-style` v5.3）：`globals.css` 以 `.focus-paper` 替代 `.assist-card`；我方要开口说的话进纸白发丝线 focus 层、对方句退为 14px 裸纸面参考，角色 pill 统一浅底；路由说明与渲染契约单测同步 | AI |
| v3.73 | 2026-12-27 | 你问屏视觉改三级主次（对应 `ui-shared-components` v1.135 / `ui-interaction-style` v5.4）：`LearningStage.tsx` 以 `EmphasisTier` + `TIER_STYLE` 收敛 `focus` / `reference` / `support` 三档；主句独占 `.focus-paper`，「对方可能这样答」15px 次之，「换一种说法」13px 再次之；你答屏「对方说」统一 15px；路由说明与渲染契约单测同步 | AI |
| v3.74 | 2026-12-27 | 精学屏改「材质三分」保持三级主次（对应 `ui-shared-components` v1.136 / `ui-interaction-style` v5.5）：主句裸纸面 24px；`.paper-tray` 承托「对方可能这样答」15.5px 与你答「我可以怎么答」18px；`.alt-note` 桃雾旁注承托「换一种说法」14.5px；删除 `.focus-paper`，新增 `--peach-line`；路由说明同步 | AI |
| v3.75 | 2026-12-27 | 精学屏去掉左上「你问 / 你答」角色胶囊（对应 `ui-shared-components` v1.137 / `ui-interaction-style` v5.6）：`StudyHead` 只保留右上「第 x / N 句」，材质三分与三级主次不变；路由说明与渲染契约单测同步 | AI |
| v3.76 | 2026-12-27 | 精学屏恢复左上墨色「你问 / 你答」角色胶囊（对应 `ui-shared-components` v1.138 / `ui-interaction-style` v5.7）：`RolePill` 回归、`StudyHead` 恢复 `mode` 与 `justify-between`，右上保留「第 x / N 句」；材质三分与三级主次不变；渲染契约单测同步 | AI |
| v3.77 | 2026-12-27 | 你问屏三档主次重排为严格单调递减（对应 `ui-shared-components` v1.139 / `ui-interaction-style` v5.8）：唯一 `.paper-tray` 纸白托盘挪给「我该怎么说」24px 墨字，「对方可能这样答」裸纸 15px、「换一种说法」裸纸 13px + 轻控件，删 `.alt-note` 与 `--peach-line`；黑底角色胶囊保留；路由说明与渲染契约单测同步 | AI |
| v3.69 | 2026-12-26 | 学习页页头与场景大纲页完全统一（对应 `ui-shared-components` v1.121 / API v2.25）：`GET /api/sub-scenes/[subSceneId]` 新增 `scene` 字段，`StudyFlowBar.tsx` 收敛为 `TopBar` 包装（删除 `FlowSteps` / `StageDots` / 子场景与 qapair 面包屑），`demo/page.tsx` 改 `getSceneOverviewScene`，`learn` / `train` / `dialogue` 透传 `data.scene`，AI 目标槽位移入 `AIDialogueStage.headerSlot` 右栏绝对定位容器；同步 `study-flow-header.test.ts` / `demo-dialogue-render.test.ts` / `learning-stage-render.test.ts` | AI |
| v3.70 | 2026-12-26 | 同步本轮性能/体验优化：新增 L0 `src/lib/db/{home,topics,sub-scene-detail}.ts` 与 `src/lib/dictionary/snapshot.ts` 的 `staticFallbackSnapshot()`；首页 `/` 与 `/train` 改为 Server Component 取数 + `HomeClient.tsx` / `TrainClient.tsx` 展示，首页 21 HTTP → 2 SQL、详情与题目并行首屏注入；`getScenesPage` / `getTopicsPage` / `getTopicData` 统一 `cachedCatalog` 与并行查询；`layout.tsx` 移除全站 FontAwesome CSS（局部化到 `/test`）、字典超时 4000ms 与静态中文兜底；`overview/page.tsx` 删除与 `force-dynamic` 互斥的 `generateStaticParams` 且 `DYNAMIC_SERVER_USAGE` 不再记数据库故障；`llm.ts` 流式行缓冲/超时/取消信号、波形 `scaleY` 与 `audioLevel` 节流；目录树、页面路由表、组件表、hooks 表、核心工具与关键文件索引同步 | AI |
| v3.60 | 2026-12-22 | 移动端纵向空间落地（用户 m08442→m08542）：新增 `src/lib/scene-learning/topic-cover.ts`（`resolveTopicCover`，主题封面兜底链唯一真源；`app/scene/page.tsx` 删除本地副本改复用，`topic/[topicId]/page.tsx` 下发 `coverImage`）；`StudyFlowHeader` 四阶段轨与点阵合并为一行（`#sub-scene-header-slot` 由绝对定位改为行内流式）、`FlowSteps` 连线可压缩；精学页 `footer` 与 `BottomNav` 合成一块面板（`globals.css` 增 `:has([data-merged-dock])` 让位规则 + 白底板补 3px 口径差）；对应 `ui-shared-components` v1.82 | AI |
| v3.63 | 2026-12-22 | 示范对话音频只播预生成：`DialogueClient` 撤销 v1.87 的实时 TTS 兜底（删除 `ensureSpeechUrl` / `preparing` / 下一句预热），无 `audioUrl` 的句子按 `SILENT_READ_MS` 停留后跳过且不渲染音频按钮；`/demo` 路由说明同步，对应 `ui-shared-components` v1.88；无新增文件 | AI |
| v3.62 | 2026-12-22 | 示范对话页音频轮播去噪（对应 `ui-shared-components` v1.87）：`DialogueClient` 删除气泡内「播放中」状态条与三点打字指示，音频入口改走 `BubbleShell` 的 `actions` 插槽（`MessageAction tone="audio"`，与 AI 对话页重听同款），无预生成录音的句子按文本 `ensureSpeechUrl` 现合成；`/demo` 路由说明同步，无新增文件 | AI |
| v3.61 | 2026-12-22 | 评审修复：`src/lib/scene-learning/` 的目录职责补上「纯派生/映射逻辑（进度派生、示范对话、词回链、主题封面）」——v3.60 只加了 `topic-cover.ts` 的文件行，目录树注释仍把该目录定性为「底层语音与练习能力」，同一文件内自相矛盾；`BottomNav` 盒高改由 `--bottom-nav-h` 决定；精学页 footer 撤销「与导航合成白面板」（`data-merged-dock` 与 `:has()` 规则一并删除，回到页面底色 + 导航自身投影分层），对应 `ui-shared-components` v1.83 / v1.84 | AI |
| v3.59 | 2026-12-21 | 深链 / 新标签直达返回兜底（用户 m07719）：`useBackGuard` 增 `fallback`，`__studyBackGuard` 哨兵增 `base`（哨兵下方历史条目数，压栈后 `history.length - 1`），`base <= 1` 时页头返回 / 确认离开 `window.location.replace('/scene/[sceneId]/overview')` 到子场景列表页；五个调用点传 `fallback`；`study-back-guard.test.ts` 增 `base` 协议用例；同步修正 `StudyFlowBar` 行「v1.79 起不再接收 onBack」的过期描述；对应 `ui-shared-components` v1.81 | AI |
| v3.58 | 2026-12-21 | 练习与对话拆页（用户 m07413）+ 架构评审收口：`/train` 改为只承载 `PracticeStage` 的练习题页，新增 `/dialogue` 承载 `AIDialogueStage` + `ReviewStage`（同页 `dialogue`/`review` 视图、不压历史，复盘守卫「退出复盘？」确认回 `/train`）；练习 `onProceed` 改 `router.push(.../dialogue)`、跳过练习后进入新页 URL；`AIDialogueStage` 的 `armed` 改 `userTurnCount > 0`、`active=false` 时 `stopSpeech`，`PracticeStage` 去掉 `active` prop；删除 `lib/scene-learning/study-history.ts`（`__studyView`）→ `study-back-guard.ts`，新增 `hooks/useHistoryBack.ts` 并把 `StudyFlowHeader` 恢复必填 `onBack` 注入（L2 不碰 `window.history`），`useBackGuard` 的 `at` 进依赖，`/dialogue` 与练习题以 `subSceneId` 作 key；单测 `study-history.test.ts` → `study-back-guard.test.ts`，更新 `study-flow-header.test.ts` / `sub-scene-learn-shell.test.ts`；对应 `ui-shared-components` v1.80 | AI |
| v3.57 | 2026-12-21 | 返回键改为浏览器回退、二级导航后退拦截：`StudyFlowHeader` 删除 `onBack`；新增 `hooks/useBackGuard.ts`、`lib/scene-learning/study-history.ts`、`components/ui/BackGuardDialog.tsx`；`/train` 改为 practice → dialogue → review 三视图各压一条历史条目、面板常驻；示范对话删掉 `history.go(-2)` 兜底；对应 `ui-shared-components` v1.79 | AI |
| v3.56 | 2026-12-20 | 页头面包屑/点阵/返回链修正：`StudyFlowHeader` 入参改为 `{ current, subSceneName, qapairTitle, dots?, onBack?, className? }`，面包屑为「子场景中文 / 当前 qapair 中文标题」，不再显示「场景 x/y」；`StageDots` 无可见计数、`aria-hidden`；`DemoDialogueAudioLine` 新增 `qaTitleCn`；返回链逆序退一步（精学→`/demo`、练习→`/learn`、AI/复盘→`/train`）；对应 `ui-shared-components` v1.78 | AI |
| v3.55 | 2026-12-20 | 示范对话页去掉二级导航：`DialogueClient` 不再向 `StudyFlowHeader` 传 `dots`，二级行保留占位；点阵只保留在逐句精学与练习；对应 `ui-shared-components` v1.77 | AI |
| v3.54 | 2026-12-20 | 目标页去掉二级导航：`AIDialogueStage` 与复盘页不再传 `dots`，`#sub-scene-header-slot` 仍保留在二级行右侧，二级行高度不塌；点阵只用于示范轮/精学句/练习题；对应 `ui-shared-components` v1.76 | AI |
| v3.53 | 2026-12-20 | 学习流程导航统一为 D3：新增 L2 `StudyFlowHeader`（中文两级面包屑 + 四阶段轨 + 只读点阵），`SubSceneLearnShell` 删除 `variant` / `showHeader` / `currentStage` 与 `StageProgressBar` / `SubSceneHeader`，只保留数据加载/错误态、高度与画布；页头分别由 `DialogueClient`、`LearningStage`、`PracticeStage`、`AIDialogueStage` 的 `headerSlot` 与 `train/page.tsx`（复盘）自画，点阵单位依次为轮/句/题/目标；`#sub-scene-header-slot` 移到点阵行右侧；对应 `ui-shared-components` v1.75 | AI |
| v3.52 | 2026-12-20 | 练习答题阶段隐藏重复的场景页头：`SubSceneLearnShell` 新增 `showHeader?: boolean`（默认 true），`/train` 传 `showHeader={stage !== 2}`；练习阶段只保留顶部三段步骤条与题卡题号，AI 对话阶段恢复页头以承载「本次目标」触发器；对应 `ui-shared-components` v1.74 | AI |
| v3.51 | 2026-12-20 | 示范对话气泡改为复用公共 `BubbleShell`（与 AI 对话页 `ChatBubble` 同一外壳）：`DialogueClient` 移除自写气泡样式、圆形头像「对」/「你」、非对称圆角与发光/淡化态，改为标签「对方」/「我」+ 左白底细边 / 右蓝紫渐变、统一 20px 间距；对应 `ui-shared-components` v1.73 | AI |
| v3.50 | 2026-12-20 | 对话流 Slice 0/1 评审加固同步：`useCoverageLedger.ts` 标注为旧覆盖账本 React 接入口（AI 页已改用 flow 内核，文件暂留待 Slice 2 评估）；对应设计文档 v1.2、`ui-shared-components` v1.72 | AI |
| v3.49 | 2026-12-20 | 新增对话流内核与引导卡贡献目录/文件（Slice 0/1 已实施）：① `src/lib/chat/flow/`（`types` / `registry` / `runtime` / `goal-turn-data` + `plugins/coverage` / `plugins/goal-guidance`）负责回合事务、原子撤销、插件顺序与隔离；② `chat/useDialogueFlow.ts` / `useGoalDialogueTurn.ts` 为 L1 绑定与一轮异步驱动，AI 对话页不再直接持 `createMessageSessionStore` 或 `useCoverageLedger`；③ `components/chat/stage/flow-contributions.ts` 与 `ChatSurface` 稳定内容包装/`observeRef`、`MessageList` 透传；④ 学习页新增 `GoalGuidanceCard` / `GoalGuidanceLiveRegion` / `GoalGuidanceContribution`；关键文件索引与组件表同步，对应 `ui-shared-components` v1.71 | AI |
| v3.48 | 2026-12-20 | 逐句精学页按选定 B 方向落地每句跟读入口与新底栏：`LearningStage` 新增句内 `PracticeControls`（无底色喇叭 icon + 麦克风「跟读」文字按钮）覆盖主句 / 对方说 / 对方可能这样答 / 换一种说法，撤掉句尾圆喇叭、`SpeakingPracticeTrigger`、`PassedBanner` 与 `passedResults`；底栏固定 48px 圆形返回 + 蓝色主按钮（下一句 / 完成本节），跟读结果不保存、每次重开面板；与全局 80px `BottomNav` 分层共存；关键文件索引同步，对应 `ui-shared-components` v1.70 | AI |
| v3.47 | 2026-12-20 | 逐句精学页补句级跟读数据层（三方向共用前置，界面未改）：`learning-stage-model.ts` 新增 `StudySentence` / `studySentenceKey` 与 `LearningCard.sentences` / `practiceKey`（主句、对方说、对方可能这样答、换一种说法/也可以这样说各一条可跟读目标，各带自己的示范音）；`LearningStage.passedResults` 由按 qaId 改为按句子 key 记录、完成态取主目标 `practiceKey`；关键文件索引同步，对应 `ui-shared-components` v1.69 | AI |
| v3.46 | 2026-12-20 | 逐句精学页跟读入口改为句内触发（用户反馈：不要在底部放跟读大按钮、中间卡片右侧圆角缺失）：① `SpeakingPracticeTrigger` 从吸底主按钮改为句内轻量描边胶囊（`h-9 rounded-full`），`user_asks` 放在「我该怎么说」标题行右端、`user_responds` 放在首选回应 `PrimaryReply` 浅蓝卡顶部左端，文案「跟读这句」；② `LearningStage` 吸底栏只做翻句导航，未通过时可跟读时右侧为轻量文字「下一句」/「跳过」，通过或无跟读内容时才出现蓝色主按钮「下一句」；③ 卡片 `section` 加 `scrollbar-hide` 与 `overflow-x-hidden` 修复右侧上下圆角被裁；路由说明、组件表、关键文件索引同步；对应 `ui-shared-components` v1.68 | AI |
| v3.45 | 2026-12-20 | 逐句精学页内容重排（用户需求：重点突出、词表降噪、跟读收口）：① 新增 L2 公共跟读面板 `src/components/practice/SpeakingPracticeSheet.tsx`（`SpeakingPracticeTrigger` + `SpeakingPracticeSheet`）与 L0 结果口径 `src/lib/scene-learning/practice-result.ts`（`buildPracticeVerdict`，阈值 60），删除已被取代的 `learn/components/SpeakingPracticeEmpty.tsx` 与无引用的 `learn/components/SpeakingPractice.tsx`；② `LearningStage` 移除卡内录音与 `ResultCard`，`passedResults` 作为完成态与分数单一真源，通过后卡片保留 `PassedBanner`、吸底主按钮转「下一句」，底部条件挂载面板；③ 词表两种题型统一收成圆角胶囊（点词弹 `WordSheet`，独立喇叭按钮），`user_asks` 以「我该怎么说」为主、`user_responds` 先「对方说」再「我可以怎么答」；目录树、组件表、关键文件索引与路由说明同步 | AI |
| v3.44 | 2026-12-20 | V5 生成链路输入/产物归位到 `prepare/scene-v4/`：新增 `scenes/`（`scenes.json` + `sub-scenes/*.json`，作为脚本默认输入，取代对旧 `prepare/scene/data/` 的默认读取），产物默认写 `data/`（与 `import-scene-content.js` / 数据库形状一致）；脚本表行同步校验边界改为「机械规则 + GLM-4-flash 语义复核层」，删除同句/换词相似度、实体锚、槽位名语义对齐等启发式；快速使用示例改用新场景 id | AI |
|------|------|----------|------|
| v3.43 | 2026-12-19 | V5 脚本表行同步 Claude 三轮评审追加的两条校验：alternatives 禁互斥意图（GOAL_WORDS 目标实体无交集）与 user_asks 禁回答口吻（ANSWER_OPENERS）；填空禁泛化槽位名（thing/landmark）与地点类槽位真值错配（place=phone card）。单测增至 39 条 | AI |
| v3.42 | 2026-12-19 | V5 脚本 prompt 缓存优化（脚本表行同步）：三段 `*System()` 收全部静态规则+输出格式（跨调用逐字节一致，2.3k–3.3k token），`*User()` 只留动态数据；`callLLM` 把 system 改为带 `cache_control:{type:'ephemeral'}` 的 block 数组作稳定前缀，`V5_PROMPT_CACHE=0` 可降级；角色值（peer/customer/staff）单一真源只在 user；单测新增 6 条缓存断言（system 跨场景一致、动态不入 system、feedback 只追加 user、规则不丢、JSON 模板合法），共 30 条 | AI |
| v3.41 | 2026-12-19 | V5 生成脚本质量校验 4 条根因改造（脚本表行同步，无目录/文件增删）：alternatives 加实体语义锚（换说法不换目的地 + 同 qa 各替代共享锚）；vocabulary 改词形还原后内容词交集、user_asks 台词含 trigger + alternatives、禁句子片段与同句碎片；练习题 slotTruth 限定可替换实参（CONTROLLED/FREE 都禁形容词/副词/出题术语）。单测扩充到 24 条 | AI |
| v3.40 | 2026-12-19 | v10 视觉实现的文件索引与呈现差异：① 关键文件索引 / 组件表新增 `learn/components/StudyFlowBar.tsx`（`FlowSteps` 三步骤条 + `SegmentProgress` 4px 分段进度条，示范对话与逐句精学共用），两页路由说明同步；② `SubSceneLearnShell` 新增 `variant?: 'classic' \| 'v10'`（默认 classic）：`/learn` 传 v10（纯色画布、外壳进度条与页头让位给页面自画），`/train` 仍走 classic 旧壳；③ `SpeakingPracticeEmpty` 新增可选 `onResult` 上抛评测结果换结果卡、录音面板 `scrollTop` 自动滚入父级滚动区；④ `DialogueClient` 整段台词进入页面即全量可见（未播 `opacity-[0.86]`、已播 `opacity-[0.68]`、播放中发光 + 「播放中」动态条），idle 底栏主按钮「开始播放这段对话」替代旧中央播放圆钮。无新增目录，不新增文档 | AI |
| v3.39 | 2026-12-19 | 语言资源下沉到 `qa_pairs` 与学习页逐句精学：① 新增 `src/app/scene/[sceneId]/sub/[subSceneId]/learn/learning-stage-model.ts`（逐句精学纯数据层：`buildLearningCard` / `buildLearningCards` / `collectVocabularyHints` / `advanceSentence` / `buildCompletionView`，type-only 引 schema 类型）及单测 `learning-stage-model.test.ts`；`LearningStage` 改为每句一卡、吸底跟读→下一句→完成态去练习，`SpeakingPracticeEmpty` 增加 `startLabel` / `startSignal` / `hideStartButton` 并修复二次失败无声；`train/page.tsx` 词提示改从 `qaPairs` 汇总；② 迁移 `0007_qa_language_resources.sql` / `0008_drop_subscene_language_resources.sql`（journal idx 7/8，回填脚本 `.temp/backfill-qa-resources.cjs` 不入库，现状 53 条 qa 中 52 条有词汇、53 条有替代），`db/sub-scenes.ts` 新增 `getLanguageResourceCountsBySceneId` 聚合计数；③ V5 脚本：`regenerate-sub-scene-content-v5.cjs` 删除子场景级语言资源段、新增 qa 之后的「逐句资源」段（每 qa 2–3 词 + 1–2 条完整句替代，`user_responds` 另生成 3 条对方反应；同句 LCS≥0.80 / 内容词 Jaccard≥0.85 拦截；scaffold 从 alternative 抽槽，targets 改 `Q<qaIndex>A<n>` / `Q<qaIndex>V<n>` 物化剥离；`--validate-only` 校验每条 qa 资源），`import-scene-content.js` 改单事务删后插并写新字段，新增单测 `regenerate-content-v5.test.ts`；④ `demo-dialogue.ts`（`user_responds` 学习者句取 `alternatives[0]`，空回退 `followUps[0]`，替代句无预生成音频为 `null`）、`dialogue.ts` 的 `buildRubric`（参考表达取 `alternatives`、`aiResponseHints` 取 `followUps`）同步；旧 V9 目录 `prepare/scene/scripts/` 中误列的 `regenerate-sub-scene-content-v5.cjs` 条目已移回 `prepare/scene-v4/` | AI |
| v3.38 | 2026-12-18 | 子场景页面路由完整收敛：`dialogue/[subSceneId]` → `sub/[subSceneId]/demo`，`learn/[subSceneId]` → `sub/[subSceneId]/learn`，`learn/[subSceneId]/practice` → `sub/[subSceneId]/train`；场景级开放练习 `practice/*` → `open-practice/*`；`/scene/[sceneId]` 与全部旧路径由 `next.config.js` 308 重定向，query 原样透传 | AI |
| v3.37 | 2026-12-18 | 学习流程拆分路由：`/scene/[sceneId]/learn/[subSceneId]` 改为独立逐句学习页（支持 `?retry=` 定向重练）；新增 `/scene/[sceneId]/learn/[subSceneId]/practice` 承载练习题与 AI 对话两阶段，复盘并入 AI 对话结果态；新增 `SubSceneLearnShell` 统一数据加载、三段进度与子场景页头 | AI |
| v3.36 | 2026-12-18 | `/scene` 移除顶部分类筛选栏：页面始终展示全部主题，分类只作为分区标题与顺序来源；删除前端分类筛选状态与请求参数，保留按字典 `sort_order` 的分区能力 | AI |
| v3.35 | 2026-12-18 | `/scene` 场景列表封面改为 15 张本地策展真实场景图（WebP，Wikimedia Commons，附 `CREDITS.md` / `credits.html` 授权说明）；分类筛选改为文字 tab + 渐变下划线；主题卡改为 268×174 沉浸式封面卡（底部压暗、玻璃信息胶囊、滑动吸附）；单分类筛选继续省略分区标题；新增 `public/images/scene-topics/` 静态资源目录 | AI |
| v3.34 | 2026-12-18 | `/scene` 场景列表排版重做：按分类分区 + 横向滑动主题卡，封面使用分类色面与统一线性分类图标；单分类筛选时省略重复分区标题；小字统一到 12px 级别 | AI |
| v3.33 | 2026-12-18 | 核心类型表补 `src/lib/db/cache.ts`：目录数据 TTL 读缓存 `cachedCatalog`（`unstable_cache`，默认 60s，tag `catalog`） | AI |
| v3.32 | 2026-12-18 | 大纲页学习路线行去掉英文副标题与「下一节」徽章：当前环节只由品牌渐变序号 + 浅蓝底承载，行内信息收敛为中文标题 + 一行目标 | AI |
| v3.31 | 2026-12-18 | 核心类型表补 `src/lib/db/index.ts`：唯一 DB 客户端 `sql`（`fetchOptions.cache='no-store'` 防 Next 数据缓存）与 Drizzle 实例 `db` | AI |
| v3.30 | 2026-12-18 | 大纲页视觉层级重排：场景信息与学习进度合并为一张头卡，只保留一个主 CTA；学习路线加入连续轨迹线，当前行改为品牌渐变序号；综合演练降为次级白卡入口；辅助字号统一到 12px 级别 | AI |
| v3.29 | 2026-12-18 | 大纲页学习路线由独立卡片改为单白卡 + 分隔线的连续列表：当前行浅蓝底左边条、其余行 hover 浅灰，减少卡片堆叠感 | AI |
| v3.28 | 2026-12-17 | 大纲页学习路线排版优化（保持既有蓝紫渐变/白卡风格）：双语子场景名称拆为「中文主标题 + 英文副标题」两行，避免单行 truncate 把中英一起截断；状态由序号圆承载（完成=绿勾/当前=蓝底数字/未开始=灰底数字），去掉三个并列状态徽章；继续学习按钮文案去掉英文，改为「开始第 N 节 · 中文名」单行 | AI |
| v3.27 | 2026-12-17 | 修正复审 G1/G2：`pnpm db:migrate:file` 示例去掉多余的 `--`（`scripts/apply-migration.mjs` 也已兼容开头的 `--`）；执行器失败分支可正确报告「第 N 条失败 + 前序不回滚」；`drizzle/0006_dictionaries.down.sql` 注释与回滚机制对齐（备份表不参与还原、执行前自行导出） | AI |
| v3.26 | 2026-12-17 | 评审修复补齐结构索引：新增 `src/lib/dictionary/filter.ts`（`parseCategoryFilter`，topics/scenes 路由共用）、`dictionary/types.ts` 承载 `DictionaryValue` 契约；`db/dictionary.ts` 说明补在途去重/byType 复用缓存/缺失告警；配置文件索引新增随仓库入库的 `scripts/apply-migration.mjs`（`db:migrate:file`）与 `scripts/check-dictionary-consistency.mjs`（`check:dictionary`） | AI |
| v3.67 | 2026-12-26 | 抽屉交互与遮罩收口：新增 L0 `src/lib/sheet/drag.ts`（88px / 0.6px/ms 判定）与 L1 `src/hooks/useSheetDrag.ts`，`WordSheet` / `SpeakingPracticeSheet` / `UtteranceAnalysisSheet` / `ReplyIntentSheet` 全部接入下拉关闭（抓手条不再只是装饰）；`BottomSheet` 导出 `BOTTOM_SHEET_SCRIM_CLASS = 'bg-black/40'` 作为遮罩唯一真源，替换跟读页橙褐色 `bg-ember-ink/45` 与词卡冷蓝模糊底；新增 `tests/unit/lib/sheet-drag.test.ts` 与 `tests/unit/components/sheet-drag.test.ts`；对应 `ui-shared-components` v1.119 | AI |
| v3.66 | 2026-12-26 | 架构评审整改（P-15 / P-05）：新增 `src/lib/route/visual.ts`（L0 路由视觉契约，glow / 沉浸态 / 骨架预设单一真源），`AppShell`、`PageShell`、`SubSceneLearnShell`、`loading.tsx`、`RouteLoading`、`DialogueClient` 全部派生，删除各页与骨架里的第二份映射；`src/lib/db/cache.ts` 的 `cachedCatalog` 补同 key 跨请求在途 Promise 去重并移除 `scenes.ts` 的 `React.cache`；修场景页横向轨 wrapper 回归与 `error.tsx` 只记 digest；新增 `catalog-cache.test.ts`；对应 `ui-shared-components` v1.118 | AI |
| v3.65 | 2026-12-26 | 页面跳转流畅度优化：新增 `src/app/loading.tsx`（唯一根加载边界，pathname 驱动）、`src/app/error.tsx`（可重试失败态）、`src/components/ui/RouteLoading.tsx`（L2 纯呈现骨架）与 `src/hooks/usePrefetchOnIntent.ts`；`lib/db/scenes.ts` 用 `getSceneOverviewScene` 取代 `getSceneMetadata` 并新增 `getSceneBasicInfo`，`lib/db/sub-scenes.ts` 的语言资源计数纳入 `cachedCatalog`；取消 `/topic/[topicId]` 与 `/demo` 的 `force-dynamic`；对应 `ui-shared-components` v1.116 | AI |
| v3.64 | 2026-12-23 | 视觉层收敛：新增 `src/app/_shared/shell/AppShell.tsx`（页面外壳 + 沉浸页判定，唯一 `BottomNav` 挂载点从 layout 移入它）与 `src/components/ui/` 的 15 个视觉原语（PageShell/PageHead/TopBar/BackButton/InkPill/CircleButton/Chip/Paper/PaperList/SectionHead/StatBlock/TimeScale/ActionDock/EmptyState/Icon）；`src/styles/globals.css` 的 `:root` 成为颜色唯一真源，`tailwind.config.js` 旧色阶降为过渡层；44 个文件的 771 处硬编码 hex 已改为 token 引用 | AI |
| v3.25 | 2026-12-17 | 枚举字典化：新增 `src/lib/dictionary/*`（L0 类型/翻译/快照/样式）、`src/lib/db/dictionary.ts`（60s 缓存，失败上抛）、`src/hooks/useDictionary.ts`（L1）、`src/components/dict/dictionary-context.ts`（L2）、`src/app/_shared/dict/DictionaryProvider.tsx`（L4 装配件，零 fetch）、`src/app/api/dictionaries/route.ts`；根 layout 变 async 预取字典快照；删除 `api/scenes/categories/route.ts`；新增校验脚本 `scripts/check-dictionary-consistency.mjs` | AI |
| v3.24 | 2026-12-16 | 新增示范对话路由 `/scene/[sceneId]/dialogue/[subSceneId]`：由 qa_pair 派生带现成音频路径的台词（buildSubSceneAudioDialogue），播放时逐句展开、检测回退弹窗确认；大纲页学习路线简化为「序号+名称+状态+一行简介」，点击进对话页而非展开对话 | AI |
| v3.23 | 2026-12-16 | 产物目录去掉冗余 `-v5` 后缀：`data/sub-scenes-v5/` → `data/sub-scenes/`、`data/practice-questions-v5/` → `data/practice-questions/`（与线上 daily_001/daily_002 同目录、按 sceneId 区分），`regenerate-v5-progress.json` → `regenerate-progress.json`；同步脚本输出路径与文档 | AI |
| v3.22 | 2026-12-16 | V5 生成脚本优化：qa 2-5 段/词汇 3-6 由 LLM 在脚本边界内自适应，followUps=3/句型三档/题目 1+2+1 保持教学骨架；段间确定性锚定（词汇逐字锚定对话、题目 V#/P# 短编号 targets + 覆盖矩阵，锚点物化时剥掉保持 DB 结构）；acceptedResponse 增 18 词/B1+ 门槛 | AI |
| v3.21 | 2026-12-16 | 移除废弃的 V4 子场景生成线：`generate-sub-scenes-v4.cjs` 及其专属单测、fixture、spec 一并删除（V5 已判定 communicationMoves 层不存在）；同步删去文档中的脚本表行、V4 规格资源行与变更记录 | AI |
| v3.20 | 2026-12-16 | 清理 `prepare/scene-v4/data/` 下未上线的 2026-12-16 v5 候选（`sub-scenes-v5/`、`practice-questions-v5/`）与失败/进度文件；数据表改为「按需生成、当前未保留」，目录只留线上在用的 `language-resources/`、`practice-questions/` 与 V4 规格 | AI |
| v3.19 | 2026-12-16 | 场景数据按内容模型拆为两套目录：旧 V9 链路留在 `prepare/scene/`（只读 `scenes_final.json` + `sub-scenes/` + 486 个旧练习题 + 音频）；V5 语言资源、出题、导入、V4/V5 子场景生成脚本与产物迁至 `prepare/scene-v4/`，旧输入统一经 `../../scene/data/` 读取；`generate-practice-questions.js` 在旧目录恢复 762 行原版、新版 368 行移入 scene-v4，两者同名不同目录；新增 `prepare/scene-v4/README.md` | AI |
| v3.18 | 2026-12-16 | 新增 `prepare/scene/scripts/regenerate-sub-scene-content-v5.cjs`：按 V5 模型重出子场景全部学习材料（忽略旧 qaPairs，生成 qa_pairs + vocabulary + patterns + 4 道练习题），三段式生成 + 逐段校验 + 失败重试，输出 `sub-scenes-v5/` 与 `practice-questions-v5/` 独立目录不覆盖生产数据；`--only` 重生成合并写回不丢数据 | AI |
| v3.17 | 2026-12-16 | 新增 `prepare/scene/scripts/generate-sub-scenes-v4.cjs`：把已验证的 V4 prompt 与检查器落成正式脚本（spec 驱动 + 并发 + `--dry-run`），配 `prepare/scene/data/sub-scenes-v4/specs/` 与检查器单测；输出独立目录，不触碰 V5 数据 | AI |
| v3.16 | 2026-12-14 | `lib/audioUrl.ts` 的 `getAudioUrl` 按来源分流：外部完整 http(s) URL（有道 CDN）浏览器直连，自有相对路径（COS:）才走 `/api/audio/proxy`；学习页词汇按钮改走直连，与词卡/复习册一致 | AI |
| v3.15 | 2026-12-14 | 单词发音改走有道词典 CDN：`lib/audioUrl.ts` 新增 `buildYoudaoAudioUrl`（拼链接逻辑收口），`vocab/speech.ts` 的 `playWord` 直连播放、删除 TTS 与兜底，例句 `playSentence` 保留 TTS | AI |
| v3.14 | 2026-12-14 | 词表音频字段调查：确认 `vocabulary` 表与 ECDICT 源数据 `audio` 列均无音频（官方标注「待添加」），音频从未进过词表，不是导入遗漏（补记遗漏的版本行） | AI |
| v3.13 | 2026-12-14 | 音频层重构：删除 `useAudio` / `useSceneAudio` / `useVocabSpeech`，新增 `useAudioPlayback`（两种来源 + 全局互斥 + 阶段）；L2 新增 `components/ui/AudioButton`；页面不再渲染 `<audio>` 或持有 `audioRef` | AI |
| v3.12 | 2026-12-14 | 新增 `hooks/useSceneAudio.ts`（录音 404 时的 TTS 兜底层，`PracticeStage` / `LearningStage` 已接入）；`useAudio` 一行补「`audioRef` 必须挂到真实 `<audio>`」的约束 | AI |
| v3.11 | 2026-12-12 | `prepare/scene/scripts/` 恢复被 `723a1dd` 删除的练习题生成脚本 `generate-practice-questions.js`（导入脚本的上游链路重新闭合）；`generate-sub-scenes.js` / `generate_scenes_110.js` / `scene-manager.ts` 按删除前版本归档恢复并在文件头标注「历史脚本，勿作为真源」，v3.7 中「删除已不存在的脚本」的表述随之修正为「归档」| AI |
| v3.10 | 2026-12-12 | 新增 `lib/vocab/server/identity.ts`（当前用户解析）；`device.ts` 职责收窄为「来源设备归因」，不再承担鉴权 | AI |
| v3.9 | 2026-12-12 | 补 `lib/vocab/view.ts`（回退链解析）与 `lib/vocab/add-outcome.ts`（收藏失败码判定）；两者都是评审整改抽出的 L0 纯函数 | AI |
| v3.8 | 2026-12-12 | 补入单词功能：API 路由 `api/vocab/**`（lookup / explain / book / book/keys / book/[sw]）、页面路由 `/vocab-book`、`components/vocab/**`（ClickableText / ClickableSentence / WordSheet / WordCard / vocab-context）、`app/_shared/vocab/VocabHost`（词卡唯一挂载点）、`hooks/`（useWordLookup / useVocabBook / useVocabHost / useUndoNotice）、`lib/vocab/**`（tokenize / types / speech / senses / book-filter / book-guard / server/{device,repo}）；`prepare/vocab/` 补导入脚本 | AI |
| v3.7 | 2026-12-12 | 工程结构整理：目录树与路由表按真实路由重写（删除不存在的 `scene-list/`、`scene-detail/[id]/`、`/scene-test/[id]`）；`src/app/scene-test/` 迁至 `src/app/_shared/scene-test/`（它不是路由，是复用组件库）；`GlobalAudioController` 迁至 `src/app/_shared/audio/`；删除 `src/app/PhraseCard.tsx`（无引用）；`prepare/` 脚本表与快速使用改为真实存在的 6 个脚本，删除已不存在的 `scene-manager.ts` / `generate-scene-tests.ts` / `generate_scenes_110.js`；`demands/` 补 `comparison-report/`；场景与测试题数量改为实际值（50 子场景 / 636 题）| AI |
| v3.6 | 2026-12-12 | 架构优化第五阶段（P5 后半）：新增 app 层装配件 `app/_shared/chat/MessagePanels.tsx`，两页面板挂载收敛为一份（AI 页补回缺失的 `exit` 动画）；删除 `UtteranceAnalysisSheet` 的 `subSceneId` 死参数 | AI |
| v3.5 | 2026-12-12 | 架构优化第五阶段（P5 前半）：新增 `lib/chat/expression-alternatives.ts`（替代表达 L1 请求与去重缓存），`UtteranceAnalysisSheet` 删除组件内 cache/fetch。单测 `tests/unit/chat/expression-alternatives.test.ts`。目录结构无变化 | AI |
| v3.4 | 2026-12-12 | 架构优化第三阶段（P2 渲染装配统一）：新增 `components/chat/stage/MessageList.tsx`（L3），两页不再各写 renderMessage；`ReplayState` 迁到 `lib/chat/types.ts`，新增 `resolveReplayState`；`components/` 表补 MessageList。目录结构无变化 | AI |
| v3.3 | 2026-12-12 | 架构优化第二阶段（P1 会话内核统一）：新增 `chat/message-session.ts`（L0 通用会话内核），`conversation-store.ts` 降为其 content 特化（对外 API 不变）；AI 对话页改为直接用 `UiMessage` 建会话并删除 `messagesRef`。对应单测 `tests/unit/chat/message-session.test.ts`。目录结构无变化 | AI |
| v3.2 | 2026-12-12 | 架构优化第一阶段的新文件入索引：`chat/message-resource.ts`（L0 消息级异步资源宿主）、`chat/translation-store.ts`（L0 翻译状态机）、`chat/useMessageActions.ts`（L1 消息动作控制器）；`useTranslation` / `useReplyIntent` 两条改为「绑定 / 薄包装」描述；对应单测在 `tests/unit/chat/`（新增 `message-resource.test.ts`、`translation-store.test.ts`）。目录结构无变化 | AI |
| v2.7 | 2026-12-11 | 关键文件索引补 `chat/useUndoToast.ts`（撤销 Toast 快照与 5 秒寿命，两页共用） | AI |
| v3.1 | 2026-12-11 | 新增 AI 回复「意图分析」能力文件：`components/chat/ReplyIntentSheet.tsx`（L2 抽屉）、`lib/chat/reply-intent.ts`（L0 请求组装/解析闸门/四角度标签）、`lib/chat/useReplyIntent.ts`（L1 缓存与在途去重）、`api/reply-intent/route.ts`（新路由）；`components/` 表补 ReplyIntentSheet 行、`AiMessage / UserMessage` 职责补 💡 入口；目录树两处注释同步；无新增目录 | AI |
| v3.0 | 2026-12-11 | 交互简化带来的索引修正：`chat/useUndoToast.ts` 不再是「快照 + 5 秒寿命 + 直接重新生成」，只负责按删除轮数出文案并 4 秒收起；`conversation-store.ts` 的 `peekLastTurn / removeLastTurn` 已删除，`removeFromTurn` 是唯一截断入口（末轮 = `removeFromTurn(round)`）| AI |
| v2.9 | 2026-12-11 | 撤销原语归一：`chat/undo-turn.ts` 删除 `findLastTurn/splitLastTurn`（末轮 = `splitAtTurn(messages, countUserTurns(messages))`），`SplitLastTurn` 改名 `SplitTurn`；`coverage-ledger.ts` 条目删掉已删除的 `pop` | AI |
| v2.8 | 2026-12-11 | 撤销能力扩到任意轮次：`chat/undo-turn.ts` 职责补 `splitAtTurn / findTurnAt / buildTurnIndex / countUserTurns`（按「第几条 user 消息」定位，供两页共用同一轮次口径），`chat/coverage-ledger.ts` 补 `truncateCoverageTo`；`conversation-store.ts` 新增 `removeFromTurn`。目录结构无变化 | AI |
| v2.6 | 2026-12-11 | 目录树补注 `tests/` 的两套测试口径：单元（vitest）与页面级（Playwright，spec 位于 `tests/e2e/tests/`）；「撤销上一轮」的页面级验收落在 `tests/e2e/tests/dialogue-undo-turn.spec.ts`（18 例，chromium + Mobile Chrome） | AI |
| v2.5 | 2026-12-11 | 关键文件索引补「撤销上一轮」能力文件：`chat/undo-turn.ts`、`chat/coverage-ledger.ts`、`chat/useCoverageLedger.ts`、`chat/useUndoLastTurn.ts`、`components/chat/UndoLastTurnControl.tsx`；无新增目录 | AI |
| v2.4 | 2026-12-11 | `chat/draft-reveal.ts` 增补草稿组合与切分的纯函数：`composeDraft`（已定稿句子 + 半句 → `{ text, confirmedChars }`，两个值同源产生）与 `splitDraftTail`（有定稿长度时精确切分并保护代理对，无信号时保留标点/尾部 18 字启发式） | AI |
| v2.3 | 2026-12-11 | `src/lib/` 表新增三个纯能力模块：`scene-learning/audio-bytes.ts`（同源 `/api/` → blob 预取，LRU + 双限额 + 活动保护）、`audio-range.ts`（HTTP Range 单区间解析）、`scene-learning/audio-trim.ts`（首尾静音检测 + Web Audio 解码）；对应 `api/open-test/audio/[id]` 的 Range 与缓存头改造（API 文档 v2.6）。实测确认句间空档来自 TTS 每段自带的首尾静音（约 0.95s/段）而非带宽：预取前后接缝均为 14–28ms | AI |
| v2.2 | 2026-12-11 | 补记草稿出字层：`src/lib/chat/draft-reveal.ts`（纯函数，追加/修正两种语义）与 `src/lib/chat/useDraftReveal.ts`（L1 节奏，rAF + 后台 flush + reduce-motion）；`chat/useAutoScroll.ts` 职责补 `ResizeObserver` 内容跟随 | AI |
| v2.1 | 2026-12-10 | `src/components/` 表新增 `CoverageMenu`（目标清单移入页头右栏的触发器 + 浮层）；`ConversationStage` 的 `goalSlot` 删除，骨架只剩 `headerSlot/inputSlot/overlaySlot` | AI |
| v2.0 | 2026-12-09 | 补记对话能力分层：`src/lib/chat/`（types / transports / message / 6 个 L1 Hook）与 `src/components/chat/{message,stage}/` 落地；`src/components/` 表补 MessageAction / AiMessage / UserMessage / 三容器 / CallOverlay / BackButton，并删除已不存在的 OpenTestDialog 行；`src/lib/` 表补 chat 层 9 个模块与 `conversation/difficulty-classifier`；hooks 表补 useVoiceCall 与 useConversationStore；目录树展开 components 与 lib 的二级结构；新增指向公共组件文档的入口说明 | AI |
| v1.9 | 2026-12-08 | 修正 `api/speech/` 路由文件名（`recognition/` → `recognize/`）；新增 asr-capability / streaming-asr 两个模块；useSpeechRecognition 补充「引擎由是否需要音频决定」的说明 | AI |
| v1.8 | 2026-12-07 | 新增 6 个流式朗读能力层模块（切句/队列/SSE 编解码/编排）、useVoicePractice hook 与 open-test/continue SSE 路由；开放测试路由表补充 continue/speech/conversation-analysis | AI |
| v1.7 | 2026-12-07 | 新增 expression-alternatives 路由、ChatBubble 公共件、chat/message 与 scene-learning 三个纯函数模块；更新 useTeacherSpeech 缓存说明 | AI |
| v1.6 | 2026-12-06 | 新增单句分析、翻译、语音识别路由说明 | AI |
| v1.5 | 2026-03-07 | 新增 useSpeechRecognition hook 说明 | AI |
| v1.4 | 2026-03-01 | 新增 api/guided-roleplay/ 和 api/shadowing/ 路由；补全 api/fill-blank/ 和 api/sub-scenes/ 路由说明 | AI |
| v1.3 | 2026-02-28 | 更新场景脚本说明：generate-scene-tests.ts 合并为统一版，修正脚本文件名和测试题数量 | AI |
| v1.2 | 2026-02-25 | 新增 prepare/ 目录详细说明 | AI |
| v1.1 | 2026-02-24 | 新增 demands/ 目录详细说明 | AI |
| v1.0 | 2026-02-24 | 初始版本 | - |
| v3.90 | 2026-12-30 | 登记 `practice-atomic-grammar.ts` 与 `quality-rubric.ts` 的编译/取证职责及离线测试；多语言架构升 v1.20，补记主代理修正、真实集成仍无新整套，脚本改动未提交 | AI |
| v3.91 | 2026-12-30 | 主代理补齐真实误收回归与方位语义干扰项规则；prepare/scene-v6/tests/fixtures/atomic-drafts/ 固化旧真实草稿夹具，单测不依赖 .temp；同步架构 v1.21 的两次真实失败证据与全量验证 131 文件/1,317 用例 | AI |
| v3.88 | 2026-12-30 | 同步生成侧网关兼容与诊断：v6 `lib/llm.ts` Anthropic 稳定子集，V5 providers 默认官方中转域名，CLI 可配尝试上限/原始响应捕获；离线事件测试同步新增诊断事件；多语言架构升 v1.17，未改运行时分层 | AI |
| v3.87 | 2026-12-30 | 登记 V5 active 入口 `prepare/scene-v6/` 与 canonical-v5/overlays-v5 产物；旧中文优先三段函数/磁盘产物/importer 标记退役，保留 v6 为题门禁与共享内容引擎 | AI |

## 纯自动内容生成脚本定稿（v4.3）

- 所有数据生成脚本集中在 `prepare/scene-v6/`（11 个模块 + `INDEX.md` 维护索引），由薄包装 `prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs` 委托 `cli.ts`。
- 模块：`cli.ts`（入口与客户端）、`pipeline.ts`（canonical 编排与 DB 机械门）、`dialogue-plan.ts`、`prompts.ts`、`resources.ts`（原子资源与局部修复）、`practice.ts`（条件练习题与编译器）、`validate.ts`（规则、机械门、物化）、`quality-rubric.ts`（逐项取证复核）、`overlay.ts`、`llm.ts`、`types.ts`。
- 回归集中在 `prepare/scene-v6/tests/`（17 文件 / 186 用例）；全量 `pnpm verify` 134 文件 / 1315 用例、boundary、docs 结构全绿。
