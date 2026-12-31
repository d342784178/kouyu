# prepare/scene-v6 脚本索引

> 数据生成脚本唯一实现目录。所有英文 canonical 与免费中文 overlay 的脚本集中在此；与运行时代码解耦，仅由命令行调用。

## 入口与命令

- 薄包装：`prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs`，委托 `prepare/scene-v6/cli.ts`。
- `package.json`：`content:canonical` / `content:overlay` / `test:content-v6`。
- Overlay 翻译默认使用 Claude Haiku 5.5（`V5_API_TOKEN` + codekey Anthropic 协议），仅在无该 token 时回退 GLM-4-flash；可用 `V5_OVERLAY_MODEL` / `V5_OVERLAY_API_BASE` / `V5_OVERLAY_API_KEY` / `V5_OVERLAY_PROVIDER` 覆盖。
- 常用参数：`V5_CAPTURE_DIR`（逐阶段模型响应捕获）、`V5_MAX_ATTEMPTS`、`V5_DATA_DIR`、`--apply`（显式写库，默认只出 `.temp/` 草稿）。

## 模块索引（11 个文件）

| 文件 | 职责 | 关键导出 |
|---|---|---|
| `cli.ts` | 命令入口、模型客户端环境适配、子场景循环与事件输出 | `runCli`、`generationClientFromV5Env`、`overlayClientFromV5Env`、`reviewClientFromV5Env` |
| `pipeline.ts` | canonical 编排（plan-first、全局预算、两级重试、QA 级跳过、重索引）与 DB 产物机械门 | `generateCanonicalBundle`、`generateMetadata`、`validateCanonicalArtifact`、`insertCanonicalArtifact` |
| `dialogue-plan.ts` | 内部对话计划、场景账本、角色契约、分支与计划一致性 | `DIALOGUE_PLAN_SYSTEM`、`validateDialoguePlan`、`buildPlanContextForStage`、`roleContractForQa`、`checkPlanConsistency` |
| `prompts.ts` | 全部生成/复核提示词（canonical、functional 政策、overlay） | `QA_SYSTEM`、`RESOURCE_SYSTEM`、`PRACTICE_SYSTEM`、`REVIEW_CANONICAL_SYSTEM`、`overlaySystem` |
| `resources.ts` | 单 QA 原子资源生成与基于复核证据的有界局部修复 | `generateAtomicResources`、`ATOMIC_RESOURCE_SYSTEM`、`repairTargetedIssues` |
| `practice.ts` | 条件练习题编排、受控题编译器（语义槽名/同语法干扰项/同义排除） | `generateConditionalPractice`、`compileControlledQuestion`、`semanticSlotName`、`buildAtomicPracticeSystem` |
| `validate.ts` | 英语规则、QA/资源/练习题机械门、计数归一化、规范物化 | `validateQaProposal`、`validateResourceProposal`、`validatePracticeProposal`、`materializeQaPairs`、`materializePractice` |
| `quality-rubric.ts` | 独立逐项取证复核、角色不变量、证据形状修复 | `reviewTargetedEvidenceWithClient`、`detectDeterministicRubricIssues`、`buildTargetedEvidenceChecklist` |
| `overlay.ts` | 免费中文 overlay 草稿生成、校验与 DB 仓库 | `generateOverlayFromDatabase`、`createOverlayRepository`、`isV5OverlayType` |
| `llm.ts` | 传输边界、首个平衡对象 JSON 解析、环境加载、共享格式修复 | `createLlmClient`、`parseModelJson`、`requireEnv`、`isShapeError`、`SHAPE_HINT` |
| `types.ts` | canonical / overlay / 计划 / 复核的类型定义 | `SubSceneContext`、`CanonicalSubSceneBundle`、`ModelReviewIssue`、`OverlayGenerationResult` |

## 数据流

```text
cli.ts → pipeline.ts
  ├─ dialogue-plan.ts（sceneFacts + roleContract + branchOutcomes）
  ├─ prompts.ts + resources.ts（逐 QA 原子资源；失败 QA 跳过并重索引）
  ├─ practice.ts + validate.ts（1–4 题；编译器派生语义槽名与干扰项）
  ├─ quality-rubric.ts（逐项逐字取证复核）
  └─ resources.ts repairTargetedIssues（最多 2 QA 一次定向重写，再复核）
overlay.ts ← canonical DB 身份（只译可译层，复用运行时发布契约）
```

## 测试与维护

- 单元测试：`tests/unit/content-v6/`（15 个测试文件，170 条用例）与 `tests/unit/scene-learning/regenerate-content-v5-multilingual.test.ts`。
- 脚本类型检查：`.temp/tsconfig-v5-content.json`（`include: ../prepare/scene-v6/**/*.ts`）。
- 全自动、无人工参与；prompt 以角色与事实连贯为原则，不堆禁用词表。默认只产出 `.temp/` 草稿，正式库/overlay 需显式 `--apply`。
- 真实复跑过程与验收边界见 `.temp/v5-regeneration-and-overlay-evaluation-20261230.md`。
