# 语习集 - 英语口语学习APP

一个专注于场景化英语口语学习的AI驱动型Web应用，帮助用户在真实对话场景中掌握实用口语表达。

## 📱 项目概述

语习集是一款基于Next.js开发的英语口语学习应用，采用场景化学习方式，结合AI技术提供个性化对话练习和精准发音反馈。应用包含丰富的日常场景对话、高频短语库和智能测试系统。

### 核心功能

- **场景学习**: 5大类场景（日常、职场、留学、旅行、社交），每个场景包含完整对话、解析和高频单词
- **短语库**: 100+高频英语短语，覆盖日常高频场景，支持按场景筛选
- **AI对话练习**: 与AI进行开放式对话练习，支持多轮对话和实时评测
- **智能测试**: 支持选择题、填空题、问答题、开放式对话等多种题型
- **发音训练**: 支持语音输入，AI自动评测发音质量（音素级反馈、逐词教练）
- **单句即时纠错**: 每轮对话即时分析语义/语法/地道度，给出更地道表达与底部抽屉反馈
- **对话翻译**: AI 回复一键翻译成中文，对照学习
- **音频播放**: 每个短语和对话都配有标准发音音频；全局音频互斥，老师/自己录音不串音

## 🛠️ 技术栈

- **框架**: Next.js 14.2.15 (App Router)
- **语言**: TypeScript
- **样式**: Tailwind CSS + shadcn/ui
- **动画**: Framer Motion
- **数据库**: PostgreSQL (Neon) + Drizzle ORM
- **存储**: 腾讯云 COS (音频文件)
- **AI能力**: GLM-4-Flash (智谱AI) + NVIDIA 多场景模型（EOL 自动迁移）
- **语音服务**: Azure Speech SDK（发音评估、TTS）
- **部署**: Vercel

## 📁 项目结构

```
kouyu/
├── src/                          # 源代码
│   ├── app/                      # Next.js App Router
│   │   ├── api/                  # API路由
│   │   │   ├── scenes/           # 场景相关API
│   │   │   ├── phrases/          # 短语相关API
│   │   │   ├── open-test/        # 开放式测试API
│   │   │   ├── utterance-analysis/ # 单句分析API
│   │   │   ├── translate/        # 翻译API
│   │   │   └── fill-blank/       # 填空测试API
│   │   ├── _shared/              # 页面层共享装配（音频互斥 / 消息面板 / 开放测试视图）
│   │   ├── scene/                # 场景：列表 / 详情 / 学习 / 练习 / 开放对话
│   │   ├── phrase-library/       # 短语库页面
│   │   ├── phrase-detail/        # 短语详情页
│   │   ├── profile/              # 个人中心
│   │   ├── topic/                # 话题详情
│   │   ├── test/  test-speech/   # 测试入口 / 语音自测
│   ├── components/               # 公共组件
│   ├── lib/                      # 工具库
│   │   ├── db/                   # 数据库配置和schema
│   │   ├── audioUrl.ts           # 音频URL构建工具
│   │   └── llm.ts                # LLM调用封装
│   └── types.ts                  # 类型定义
├── prepare/                      # 数据准备脚本
│   ├── scene/                    # 场景数据
│   │   ├── data/                 # JSON数据文件
│   │   └── scripts/              # 管理脚本
│   └── phrases/                  # 短语数据
├── demands/                      # 需求文档
│   ├── v1/                       # v1版本
│   └── v2/                       # v2版本（当前）
└── docs/                         # 项目文档中心（索引见 docs/README.md）
```

## 🚀 快速开始

### 1. 安装依赖

```bash
pnpm install
```

### 2. 配置环境变量

创建 `.env.local` 文件：

```env
# 数据库连接
DATABASE_URL=postgresql://...

# AI API Key（智谱AI）
GLM_API_KEY=...

# 腾讯云COS
NEXT_PUBLIC_COS_BASE_URL=https://kouyu-scene-1300762139.cos.ap-guangzhou.myqcloud.com

# NVIDIA AI（可选，场景评测模型）
NVIDIA_API_KEY=...

# Azure 语音服务（发音评估 / TTS）
AZURE_SPEECH_KEY=...
AZURE_SPEECH_REGION=eastasia
```

### 3. 启动开发服务器

```bash
pnpm dev
```

访问 http://localhost:3000

## 📊 数据说明

### 场景数据

| 类别 | ID前缀 | 数量 | 说明 |
|------|--------|------|------|
| daily | daily_ | 30 | 日常场景 |
| workplace | workplace_ | 25 | 职场场景 |
| study_abroad | study_abroad_ | 20 | 留学场景 |
| travel | travel_ | 15 | 旅行场景 |
| social | social_ | 10 | 社交场景 |

- **对话内容**: 每个场景包含3-5轮对话
- **高频单词**: 每个场景提取核心单词和短语
- **音频**: 每句对话和词汇都有标准发音音频

### 短语数据

- **总数**: 100个高质量短语
- **分类**: 按场景分类
- **难度**: 入门/进阶/中级
- **音频**: 每个短语配有标准发音

### 数据库表结构

**scenes** - 场景表
| 字段 | 类型 | 说明 |
|------|------|------|
| id | text | 主键 |
| name | text | 场景名称 |
| category | text | 分类 |
| description | text | 场景描述 |
| difficulty | text | 难度 |
| duration | integer | 学习时长 |
| tags | jsonb | 关键词标签 |
| dialogue | jsonb | 对话内容 |
| vocabulary | jsonb | 高频词汇 |

**phrases** - 短语表
| 字段 | 类型 | 说明 |
|------|------|------|
| id | text | 主键 |
| english | text | 英文短语 |
| chinese | text | 中文翻译 |
| partOfSpeech | text | 词性 |
| scene | text | 适用场景 |
| difficulty | text | 难度 |
| audioUrl | text | 音频URL |

**scene_tests** - 场景测试表
| 字段 | 类型 | 说明 |
|------|------|------|
| id | text | 主键 |
| sceneId | text | 关联场景ID |
| type | text | 测试类型 |
| order | integer | 题目顺序 |
| content | jsonb | 题目内容 |

## 📝 主要页面

| 页面 | 路径 | 说明 |
|-----|------|------|
| 首页 | `/` | 场景卡片列表 + 底部导航 |
| 场景列表 | `/scene` | 浏览所有场景分类和场景 |
| 场景详情 | `/scene/[sceneId]/overview` | 子场景卡片、学习入口 |
| 学习流程 | `/scene/[sceneId]/learn/[subSceneId]` | 讲解 / 练习 / 复习三阶段 |
| 开放对话 | `/scene/[sceneId]/practice/chat` | 开放式 AI 对话练习 |
| 角色选择 | `/scene/[sceneId]/practice/role-selection` | 开放对话前的角色选择 |
| 短语库 | `/phrase-library` | 浏览所有短语 |
| 短语详情 | `/phrase-detail` | 查看短语详情（id 走查询参数） |
| 个人中心 | `/profile` | 学习数据与设置 |
| 话题详情 | `/topic/[topicId]` | 话题下的表达与场景 |

## 🔊 音频URL格式

音频使用 `COS:/` 协议前缀，由 `buildAudioUrl` 函数解析：

```
COS:/scene/dialogues/{scene_id}_round{n}_speaker{x}.mp3
COS:/scene/vocabulary/{scene_id}_vocab{n}_word.mp3
COS:/phrases/{phrase_id}.mp3
```

## 🧪 端到端测试

项目使用 Playwright 进行端到端测试，覆盖场景学习/测试的完整用户流程。

### 测试范围

- **场景列表 / 详情**: 分类筛选、搜索、无限滚动、子场景卡片、导航与缓存
- **学习流程**: 讲解 / 练习 / 复习三阶段与语音能力
- **开放对话**: 意图分析抽屉、撤销上一轮、UI 回归

### 运行测试

```bash
# 运行所有测试
pnpm test:e2e

# UI模式运行（可视化调试）
pnpm test:e2e:ui

# 调试模式
pnpm test:e2e:debug

# 查看测试报告
pnpm test:e2e:report

# 运行特定测试文件
npx playwright test tests/e2e/tests/scene-list.spec.ts
npx playwright test tests/e2e/tests/scene-detail.spec.ts
npx playwright test tests/e2e/tests/dialogue-reply-intent.spec.ts
```

### 测试配置

- **测试目录**: `tests/e2e/`（spec 在 `tests/e2e/tests/`）
- **报告输出**: `tests/e2e/report/`（运行产物不入库）
- **浏览器**: Chromium, Mobile Chrome
- **测试用例**: 10 个 spec / 192 例，覆盖场景列表、详情、学习流程、开放测试、对话（意图分析 / 撤销上一轮 / UI 回归）、语音能力

### 测试文件结构

```
tests/e2e/
├── fixtures/
│   └── test-data.ts          # 测试数据和选择器
├── tests/
│   ├── scene-list.spec.ts             # 场景列表页
│   ├── scene-detail.spec.ts           # 场景详情页
│   ├── dialogue-reply-intent.spec.ts  # 💡 意图分析抽屉
│   ├── dialogue-undo-turn.spec.ts     # 撤销上一轮
│   └── dialogue-ui-fixes.spec.ts      # 对话 UI 回归
└── utils/
    └── test-helpers.ts       # 测试工具函数
```

## 🛠️ 开发指南

### 数据管理命令

```bash
# 导入子场景 / 练习题（等价于 pnpm import:practice）
npx ts-node prepare/scene/scripts/import-sub-scenes.ts
node prepare/scene/scripts/import-practice-questions.js --force

# V5 内容模型（生成 → 校验 → 导入，脚本与产物在 prepare/scene-v4/）
node prepare/scene-v4/scripts/validate-practice-questions.js --scene daily_001
node prepare/scene-v4/scripts/import-scene-content.js --scene daily_001 --dry-run

# 从数据库反向导出（备份）
npx ts-node prepare/scene/scripts/export-database.ts

# 生成并上传问答音频
python prepare/scene/scripts/generate_qa_audio.py
python prepare/scene/scripts/upload_audio_to_cos.py
```

### 添加新场景

1. 准备场景 JSON 数据（`prepare/scene/data/sub-scenes/`）
2. 生成音频并上传到腾讯云 COS
3. `import-sub-scenes.ts` + `import-practice-questions.js` 导入数据库

## 📦 部署

项目已配置Vercel部署，推送代码到GitHub后自动部署：

```bash
vercel --prod
```

## 📄 相关文档

- [项目规则](/AGENTS.md) - 开发规范与文档索引
- [需求文档](/demands/v2/需求文档.md) - 产品需求
- [技术设计文档](/demands/v2/设计文档/技术设计文档.md) - 技术方案
- [数据模型设计](/demands/v2/设计文档/英语口语场景数据模型设计.md) - 数据库设计

## 🤝 贡献

欢迎提交Issue和PR！

## 📄 License

MIT License
