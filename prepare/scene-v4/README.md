# 场景数据 V5 工具（prepare/scene-v4）

> V5 内容模型的离线生成、校验与导入链路，与 [`prepare/scene/`](../scene/README.md)（V9 旧数据）物理隔离：
> 旧目录的 `scenes_final.json` 与 `sub-scenes/*.json` 只读输入，本目录只写 V5 产物。

## 文件结构

```
prepare/scene-v4/
├── data/
│   ├── language-resources/       # vocabulary / patterns（daily_001 / daily_002，线上在用）
│   ├── practice-questions/       # 旧子场景 + 语言资源生成的 V5 练习题（daily_001 / daily_002，线上在用）
│   └── sub-scenes-v4/specs/      # V4 任务式子场景生成规格（daily_001 / travel_055）
├── scripts/
│   ├── generate-language-resources.js
│   ├── generate-practice-questions.js
│   ├── validate-practice-questions.js
│   ├── import-scene-content.js
│   ├── generate-sub-scenes-v4.cjs
│   └── regenerate-sub-scene-content-v5.cjs
└── README.md
```

> `sub-scenes-v5/`、`practice-questions-v5/`、`*-failures.json` 与 `regenerate-v5-progress.json` 都是按需生成的运行态产物，默认不长期保留；2026-12-16 生成但未上线的 v5 候选已清理，需要时重跑 `regenerate-sub-scene-content-v5.cjs`。

> 两个 `generate-practice-questions.js` 同名不同目录，含义不同：
> - `prepare/scene/scripts/generate-practice-questions.js`：V9 原版（762 行），输出 `{sub_scene_id}_{type}.json`，服务旧导入链；
> - `prepare/scene-v4/scripts/generate-practice-questions.js`：V5 版（368 行），输出 scene 级 `{sceneId}.json`，每题 1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT。

## 数据流

```
prepare/scene/data/scenes_final.json（旧，只读）
prepare/scene/data/sub-scenes/*.json（旧，只读，每子场景 3 个 qa_pair）
        │
        ├─ ① generate-language-resources.js
        │     → data/language-resources/{sceneId}.json
        │
        ├─ ② generate-practice-questions.js
        │     → data/practice-questions/{sceneId}.json
        │
        ├─ ③ validate-practice-questions.js（9 条结构事实）
        │
        └─ ④ import-scene-content.js（幂等写库）
              → sub_scenes.vocabulary / patterns + practice_questions

另两条独立链路（按需生成，当前未保留 v5 产物）：
  regenerate-sub-scene-content-v5.cjs → data/sub-scenes-v5/ + data/practice-questions-v5/
  generate-sub-scenes-v4.cjs --spec   → data/sub-scenes-v4/{subSceneKey}.json
```

结构性事实由脚本写死：`speakerText` / `speakerTextCn` / `audioUrl` 从 qa_pair 逐字抄写，id / order / sceneId 由脚本编号；LLM 只负责语义内容，因此「speakerText 等于 triggerText」「LISTENING 音频非空」不会被模型写坏。

## 脚本说明

| 脚本 | 输入 | 输出 | 说明 |
|------|------|------|------|
| `generate-language-resources.js` | 旧 `sub-scenes/*.json` | `data/language-resources/` | 每子场景 3–5 词汇、≥3 句型；校验词必在原文、占位与 slots 一致 |
| `generate-practice-questions.js` | 旧 `sub-scenes/` + `language-resources/` | `data/practice-questions/` | scene 级 4 题/子场景；三题落在不同 qa_pair |
| `validate-practice-questions.js` | 上述新产物 | 终端报告 | 9 条结构事实，含候选词必须覆盖 slotTruth、FREE_OUTPUT 不复用 LISTENING 的 qaId |
| `import-scene-content.js` | `data/practice-questions/` + 语言资源 | 数据库 | 幂等导入；`--dry-run` 只打印差异 |
| `generate-sub-scenes-v4.cjs` | `data/sub-scenes-v4/specs/*.spec.json` | `data/sub-scenes-v4/`（默认） | spec 驱动 + 教师视角检查器 + 并发 |
| `regenerate-sub-scene-content-v5.cjs` | 旧 `scenes_final.json` + `sub-scenes/` | `data/sub-scenes-v5/` + `data/practice-questions-v5/` | 忽略旧 qaPairs，三段式重出；`--only` 合并写回 |

## 快速使用

```bash
# 1) 生成语言资源与练习题（只处理 daily_001）
node prepare/scene-v4/scripts/generate-language-resources.js --scene daily_001
node prepare/scene-v4/scripts/generate-practice-questions.js --scene daily_001

# 2) 导入前结构校验
node prepare/scene-v4/scripts/validate-practice-questions.js --scene daily_001

# 3) 幂等导入（先 dry-run 看差异）
node prepare/scene-v4/scripts/import-scene-content.js --scene daily_001 --dry-run
node prepare/scene-v4/scripts/import-scene-content.js --scene daily_001
```

```bash
# V5 子场景全量重制（先用 --dry-run / --validate-only 检查）
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene daily_001 --limit 5
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene daily_001 --validate-only

# V4 spec 驱动的子场景生成
node prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs \
  --spec prepare/scene-v4/data/sub-scenes-v4/specs/travel_055.spec.json

# 只校验已有产物，不请求模型
node prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs \
  --check prepare/scene-v4/data/sub-scenes-v4 --spec prepare/scene-v4/data/sub-scenes-v4/specs/travel_055.spec.json
```

## 环境变量

统一从仓库根目录 `.env.local` 读取，已在各脚本内加载。

| 变量 | 用途 | 默认 |
|------|------|------|
| `NVIDIA_API_KEY` | `generate-language-resources.js` / `generate-practice-questions.js` | 必填 |
| `LANG_RES_MODEL` | 语言资源模型 | `nvidia/nemotron-3-ultra-550b-a55b` |
| `PRACTICE_MODEL` | 出题模型 | `nvidia/nemotron-3-ultra-550b-a55b` |
| `V5_PROVIDER` | `regenerate-sub-scene-content-v5.cjs`：anthropic / openai | `anthropic` |
| `V5_API_BASE` / `V5_API_TOKEN` / `V5_MODEL` | 全量重制所用模型 | codekey / 必填 / `claude-sonnet-5-5` |
| `V4_API_BASE` / `V4_API_TOKEN` / `V4_MODEL` | V4 子场景生成 | ai.lfree.org / 必填 / `claude-opus-5` |
| `DATABASE_URL` | `import-scene-content.js` | 必填 |

## 当前数据状态（2026-12-16）

运行时只读数据库；`data/` 下的文件只有经过 `import-scene-content.js` 导入后才生效。

| 数据 | 生成时间 | 是否线上 | 说明 |
|---|---|---|---|
| `data/practice-questions/daily_001.json`、`daily_002.json` | 2026-12-13 | ✅ 已导入 | 线上 `practice_questions` 共 40 题（每场景 20），最后写入 2026-12-13；与文件内容逐字段一致（JSON 键顺序不同） |
| `data/language-resources/daily_001.json`、`daily_002.json` | 2026-12-13 | ✅ 已导入 | 线上对应 10 个子场景的 `vocabulary` / `patterns` 与文件一致 |
| `data/sub-scenes-v4/specs/*.json` | 2026-12-15 | — | 生成输入，不是数据产物 |

**结论：目录当前只保留线上在用的 2026-12-13 数据（`practice-questions/` + `language-resources/`）与 V4 规格输入；2026-12-16 生成但未上线的 `sub-scenes-v5/`、`practice-questions-v5/` 已清理，需要时用 `regenerate-sub-scene-content-v5.cjs` 重跑。**

## 与文档的关系

- 数据表、字段与判定归属：[`docs/01-architecture/arch-database-schema-v1.0.md`](../../docs/01-architecture/arch-database-schema-v1.0.md)
- 练习判定与作答明细接口：[`docs/03-api/api-endpoints-v1.0.md`](../../docs/03-api/api-endpoints-v1.0.md)
- 目录职责与新旧边界：[`docs/01-architecture/arch-project-structure-v1.0.md`](../../docs/01-architecture/arch-project-structure-v1.0.md)
- 生成失败样本与进度文件是运行态，不入库；需要复现时保留对应 `*-failures.json`。
