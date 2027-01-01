# 场景数据 V5 工具（prepare/scene-v4）

> 更新时间：2026-12-30。当前 active 入口是**纯自动**英文 canonical 先行、zh overlay 后行；无人参与，不提供教师签核 CLI，也不调用运行时判分 API。

## 两阶段自动内容生产

- 输入：`scenes/scenes.json` + `scenes/sub-scenes/{sceneId}.json`；旧中文标签只作素材。canonical 生成前读取数据库已入库英文场景名/描述与 category key，未就绪即失败。
- `regenerate-sub-scene-content-v5.cjs` 是薄启动包装；当前实现位于 `prepare/scene-v6/{cli,pipeline,providers,overlay}.ts`，规则与物化位于 `prepare/scene-v6/`。旧中文优先生成/入库脚本已退役且从文件删除，不再保留旧整文件回归。
- 可选环境：`V5_MAX_ATTEMPTS=1..5`；`V5_CAPTURE_DIR` 仅保存 ignored 诊断响应；默认原子资源/逐题模式，`V5_RESOURCE_MODE=whole` / `V5_PRACTICE_MODE=whole` 只作诊断回退。生产默认仍走原子路径和语义复核。

| 阶段 | 命令 | 输出 / 写库边界 |
|---|---|---|
| canonical 预览 | `node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs canonical --scene <sceneId> [--only <subSceneId>] [--limit N] --dry-run` | 只列待办，不调模型、不连库 |
| canonical 自动生成 | 去掉 `--dry-run`；可加 `--apply` | 英文 metadata → QA → 逐 QA 资源 → 原子练习题 → 独立语义复核；默认只写指定的 ignored 输出目录，`--apply` 才尝试入库 |
| canonical 仅入库 | `canonical --apply-only --only <subSceneId>` | 不调模型；入库存量 canonical artifact。占用 ID、归属/稳定 ID/计数不符均拒写，不覆盖现有行 |
| canonical 离线检查 | `canonical --validate-only` | 检查英文、稳定嵌套 ID、无旧语种键、生成/复核模型不同名；不是语义质量认证 |
| zh overlay | `overlay --type sub_scene|qa_pair --id <canonical DB id> --locale zh` | 读取现有 canonical；默认写 `data/overlays-v5/zh/...` 诊断文件，`--apply` 才写 draft/llm，不发布 |
| 发布已有 draft | 同上命令加 `--publish`（不可与 `--apply` 同用） | 只重验并发布数据库已有 draft；当前仅 `zh` overlay |

产物契约：canonical artifact 为 `content-v5-canonical.1`（sceneId/subSceneId/generatedAt/model/reviewerModel/promptVersion/subScene 内 metadata、qaPairs、questions）；overlay artifact 含 canonicalId/locale/payload/sourceHash/model/promptVersion。运行时只服务 DB 中哈希/ID/语义校验通过的 published overlay，磁盘文件不是运行时真源。

### 生成与复核环境

统一读仓库根目录 `.env.local`（已有进程环境优先）。生成与复核模型不得同名；缺凭据/未知 provider 直接失败，不跳过语义复核。当前本机配置值只在 ignored 文件，不写入本文档。

| 角色 | 优先整组变量 | V5 兼容变量 |
|---|---|---|
| 生成 | `CONTENT_LLM_PROVIDER/API_BASE/API_KEY/MODEL` 四项齐全 | `V5_PROVIDER`（anthropic 默认或 openai）、`V5_API_BASE`、`V5_API_TOKEN`、`V5_MODEL` |
| 独立复核 | `CONTENT_REVIEW_PROVIDER/API_BASE/API_KEY/MODEL` 四项齐全 | `V5_REVIEW_PROVIDER/API_BASE/API_KEY/MODEL`，未设时默认 GLM + `GLM_API_KEY` + `glm-4-flash` |
| 数据库 | `DATABASE_URL` | canonical 前需目标场景英文 canonical；overlay 仅用库中 canonical |

## 当前代码边界与真实验收状态

- 自动路径：`resources-atomic.ts` 逐 QA 请求并在回复中定位目标 QA；`practice-atomic.ts` 单题请求（不继承整批提示词），CO 由模型提议同词类/同框架候选、由 `practice-atomic-grammar.ts` 保守分类后编译模板；FREE_OUTPUT 为功能实现演练（可选 taskKind，运行时仍 FREE_OUTPUT，隐藏 roleFacts）；n=3 可配一道纯文本 LISTENING（无音频，audioUrl=null）。
- 复核：`quality-rubric.ts` C1–C9 闭集与局部确定性守卫，`reviewCanonicalWithClient` 严格检验审计证据。守卫是有界启发式，不是完整语法/语义认证；GLM 已发生泛泛放行，新复核也漏检。
- 传输：`lib/llm.ts` 的 `parseModelJson` 提取首个平衡对象并忽略尾随内容，截断/坏 JSON 明示失败。中转端点响应标签不是官方 Claude 身份认证。
- **真实 v19**：中转标签 sonnet-5-5 生成、reviewer 实际 qwenwork-deepseek-flash。metadata/QA 后资源全保留，四道题均通过机械门并完成内存物化；独立语义复核报 6 blocker（询句混淆、受控题 situation 未给路段、left 错释成 west、循环释义、vocab_chunk 空泛槽命名），未产出 artifact、未写库/正式目录/发布。人工另见释义偏窄和 followUps 近似重复。
- 现有库只读盘点 16 子场景/57 QA/64 题/8,702 旧 zh 发布行；ID 占用导致 canonical `--apply` 拒写。备份在 ignored `.temp/backups/v5-before-regeneration-20261230/`，正式数据未改。历史 `.temp/canonical-atomic-batch` 三份是旧架构缺陷草稿，仅对照；当前新产物 0/16。免费 overlay 试验是历史 24/24 契约合法、零成本、只宜草稿，未发布。
- 详细证据和未完成项见多语言架构 v1.25 §八及 `.temp/v5-regeneration-and-overlay-evaluation-20261230.md`。

## 历史退役

- 旧中文优先脚本/产物形状/`*_cn` importer 不参与当前产线；`data/sub-scenes/`、`data/practice-questions/`、`data/language-resources/` 是历史数据，不可用于新 canonical/overlay 导入。
- 教师审阅编译命令与 curated 模块已删除；运行时判分是另一条产品能力的独立小样本评估，不属于内容生成验收。

## 相关文档

- [多语言架构](../../docs/01-architecture/arch-multilingual-i18n-v1.0.md)
- [项目结构](../../docs/01-architecture/arch-project-structure-v1.0.md)
- [数据库结构](../../docs/01-architecture/arch-database-schema-v1.0.md)

## 纯自动 plan-first 定稿（2026-12-31）

- 脚本集中在 `prepare/scene-v6/`，模块职责与入口见 [INDEX.md](./v6/INDEX.md)；本文件仅为薄启动包装。
- 默认启用 plan-first：internal dialogue-plan → QA → 单 QA 原子资源 → 条件练习题（1–4 题）→ 独立逐项取证复核；全程无人工参与，prompt 保持原则化。
- 默认只输出 `.temp/` 草稿；写正式库需显式 `--apply`，本次定稿未写正式库。
