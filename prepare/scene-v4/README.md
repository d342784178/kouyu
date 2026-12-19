# 场景数据 V5 工具（prepare/scene-v4）

> V5 内容模型的离线生成、校验与导入链路，与 [`prepare/scene/`](../scene/README.md)（V9 旧数据）物理隔离：
> 旧目录的 `scenes_final.json` 与 `sub-scenes/*.json` 只读输入，本目录只写 V5 产物。
>
> **2026-12-19 起内容模型变更**：`sub_scenes.vocabulary/patterns` 已废弃并删除；`vocabulary`、`alternatives` 下沉到每条 `qa_pairs` 记录（逐句资源），`user_responds` 的 `follow_ups` 语义改为「对方听到学习者回答后的反应」。

## 文件结构

```
prepare/scene-v4/
├── data/
│   ├── language-resources/       # 历史：子场景级 vocabulary / patterns（daily_001 / daily_002，已不参与导入）
│   ├── sub-scenes/               # regenerate-sub-scene-content-v5.cjs 产物：子场景 + qaPairs（内联逐句资源）
│   └── practice-questions/       # regenerate-sub-scene-content-v5.cjs 产物：{sceneId}.json（扁平 questions[]）
├── scripts/
│   ├── generate-language-resources.js   # 历史脚本（旧契约）
│   ├── generate-practice-questions.js   # 历史脚本（旧契约）
│   ├── validate-practice-questions.js   # 历史脚本（旧契约）
│   ├── import-scene-content.js          # 新契约：sub_scenes + qa_pairs + practice_questions
│   └── regenerate-sub-scene-content-v5.cjs
└── README.md
```

> `sub-scenes/{sceneId}.json`、`practice-questions/{sceneId}.json` 由 `regenerate-sub-scene-content-v5.cjs` 按 sceneId 生成；`*-failures.json`、`regenerate-progress.json` 与 `.temp/v5-failures/` 是运行态产物，不入库。

> 两个 `generate-practice-questions.js` 同名不同目录，含义不同：
> - `prepare/scene/scripts/generate-practice-questions.js`：V9 原版（762 行），输出 `{sub_scene_id}_{type}.json`，服务旧导入链；
> - `prepare/scene-v4/scripts/generate-practice-questions.js`：V5 版（368 行），输出 scene 级 `{sceneId}.json`，每题 1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT。

## 数据流

```
prepare/scene/data/scenes_final.json（旧，只读）
prepare/scene/data/sub-scenes/*.json（旧，只读，仅提供子场景名称/描述）
        │
        └─ regenerate-sub-scene-content-v5.cjs（忽略旧 qaPairs，三段式重出）
             ① qa_pairs：对话段数与触发台词、followUps、usageNote
             ② 逐句资源（qa 生成后，一次调用批量返回所有 qa；失败按 qaIndex 定位重试）：
                  qa.vocabulary   VocabularyItem[]  2-3 条 {word, meaning, level}
                  qa.alternatives QAAlternative[]  1-2 条完整句 {text, text_cn, level}
                  qa.followUps    user_responds 用资源段新产出的 3 条对方反应替换旧 followUps；
                                  user_asks 保留 qa 段原结果（对方可能回答）
             ③ practice questions：scaffold 从某条 alternative 抽 slot；
                  targets 用 Q<qaIndex>A<n> / Q<qaIndex>V<n> 复合编号指向逐句资源，物化时剥离
        │
        ▼
data/sub-scenes/{sceneId}.json      { subScenes: [{ id, sceneId, name, description, order, estimatedMinutes, qaPairs }] }
data/practice-questions/{sceneId}.json  { questions: [{ id, subSceneId, type, qaId, order, level, content }] }
        │
        ├─ --validate-only：离线校验产物（逐 qa 资源 + 子场景/qa 结构 + 题目结构/scaffold 来源）
        │
        └─ import-scene-content.js（按 scene 先删后插，同一事务幂等写库）
              sub_scenes（不含 vocabulary/patterns）→ qa_pairs（含 vocabulary/alternatives/follow_ups）→ practice_questions
```

### 逐句资源语义（契约）

- `type LanguageLevel = 'basic' | 'natural' | 'polite'`；`VocabularyItem { word, meaning, level }`；`QAAlternative { text, text_cn, level }`。
- `user_asks`（学习者先开口）：`trigger` 是学习者主句；`alternatives` 是 1-2 条换一种说法的完整句；`followUps` 是对方可能的回答。
- `user_responds`（对方先开口）：`trigger` 是对方台词；`alternatives` 是学习者 1-2 条可回应的完整句；新数据 `followUps` 是对方听到回答后的 3 条反应（替换旧的学习者应答）。旧数据暂不迁移语义，消费方需回退（`user_responds` 回退 followUps，`user_asks` 隐藏 alternatives 区块）。
- 学习卡不展示 `user_responds` 的 followUps 区块；`user_asks` 最多展示 3 条「对方可能这样答」。

### 生成校验规则（regenerate-sub-scene-content-v5.cjs）

| 对象 | 规则 |
|---|---|
| qa_pairs（既有） | 2-5 段；followUps 恰好 3 条；trigger ≤14 词、followUp ≤18 词；B1+ 禁词；至少 1 段 user_responds |
| vocabulary | 每条 qa 2-3 条、同一 qa 内不重复、level ∈ basic/natural/polite、meaning 非空；词必须逐字出现在该 qa 的学习者台词中（user_asks=triggerText；user_responds=alternatives 文本） |
| alternatives | 每条 qa 1-2 条完整句（大写开头、.?! 结尾、≥3 词、≤18 词）；禁止花括号占位；B1+ 禁词；禁止与原句仅换地名/同骨架的「假替换」（见下方阈值）；同一 qa 内 alternatives 彼此也不得同句 |
| user_responds followUps | 恰好 3 条、text/text_cn 非空、≤18 词、B1+ 禁词、彼此不重复、不得与 alternatives 重复 |
| practice（既有） | 4 题 = 1 LISTENING + 2 CONTROLLED_OUTPUT + 1 FREE_OUTPUT；LISTENING 必须用 user_responds 的 qaId；FREE_OUTPUT 不复用听力 qaId；acceptedResponses ≥2 且含全部 slotTruth 真值、≤18 词、B1+ 禁词；题目覆盖至少 min(3, qa 数) 个 qaId |
| practice.scaffold | `template` 的占位与 `slots[].name`、`requiredSlots` 一致且至少 1 个占位；候选值 ≥2 且包含 slotTruth；**slotTruth 填回 template 后与该 qa 某条 alternative 的内容词 Jaccard ≥ 0.70**（否则视为不是从 alternative 抽出） |
| practice.targets | 生成阶段用 `Q<qaIndex>A<n>` / `Q<qaIndex>V<n>`；编号必须存在（qaIndex 在 1..qa 数、n 不越界）；每道 CONTROLLED_OUTPUT 至少 1 个本 qa 的 A 编号（且指向其 scaffold 来源的 alternative）+ 至少 1 个本 qa 的 V 编号；FREE_OUTPUT 至少 1 个 A 或 V；全部题目合计至少覆盖 2 条不同的 alternatives 与 2 个不同的词汇；物化时剥掉，validate-only 发现产物残留 targets 会报错 |

**同句/换词判据与阈值依据**（`validateResourceItem` / `isDuplicatePhrasing`）：

- 全 token 序列（小写、去标点；含功能词）的 LCS / 较长句长 ≥ **0.80** 判为同骨架：5 词句只换 1 个词时比例为 4/5 = 0.80，更长句换 1 个词比例更高；真正改句式通常低于 0.70。
- 内容词（去停用词）集合 Jaccard ≥ **0.85** 判为同句换词：内容词几乎完全一致（含仅调语序）；阈值 0.85 放行「只加礼貌框架」的合法改写（如 `How do I get to X?` → `Could you tell me how to get to X?` 内容词 Jaccard = 5/6 ≈ 0.83）。
- 两个条件取 OR。原句按「整段 + 逐句」分别比较：user_asks 的原句是 `triggerText`；user_responds 的原句是生成阶段看到的旧 `followUps`（学习者原应答）。产物里旧应答已被替换，validate-only 只比较 alternatives 彼此。
- scaffold 重合度阈值 **0.70**：`slotTruth` 填回 `template` 后与最接近的 alternative 比内容词 Jaccard；同一句仅替换 slot 值接近 1（冠词/缩写差异约 0.8），换句型/语义通常跌破 0.5，0.7 留余量。

结构性事实由脚本写死：`speakerText` / `speakerTextCn` 从 qa_pair 逐字抄写，id / order / sceneId 由脚本编号；LLM 只负责语义内容。

## 脚本说明

| 脚本 | 输入 | 输出 | 说明 |
|------|------|------|------|
| `regenerate-sub-scene-content-v5.cjs` | 旧 `scenes_final.json` + `sub-scenes/` | `data/sub-scenes/{sceneId}.json` + `data/practice-questions/{sceneId}.json` | 忽略旧 qaPairs，三段式重出（qa → 逐句资源 → practice）；逐句资源一次批量调用，失败按 qaIndex 定位只重试未通过的 qa（最多 3 次）；`--only` 合并写回，`--force` 覆盖已有环节 |
| `import-scene-content.js` | `data/sub-scenes/{sceneId}.json` + `data/practice-questions/{sceneId}.json` | 数据库 | 按 scene 事务内先删后插：practice_questions → qa_pairs → sub_scenes(scene_id) → 插 sub_scenes（不含 vocabulary/patterns）→ qa_pairs（含 vocabulary/alternatives/follow_ups）→ practice_questions；支持 `--scene` / `--dry-run`；不再读取 `language-resources/` |
| `validate-practice-questions.js` | 旧 `data/practice-questions/` + 语言资源 | 终端报告 | 历史脚本（旧契约，daily_001/daily_002 旧产物）；不覆盖逐句资源 |
| `generate-language-resources.js` / `generate-practice-questions.js` | 旧 `sub-scenes/` | `language-resources/` / 旧 `practice-questions/` | 历史脚本（旧契约） |

## 快速使用

```bash
# 1) V5 子场景重制（先用 --dry-run 看提示词或 --validate-only 检查已有产物）
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel_055 --only travel_055_sub_4 --force
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel_055 --limit 5
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel_055 --validate-only

# 2) 离线验证：指向 mock data 目录（含 sub-scenes/ 与 practice-questions/）
#    V5_DATA_DIR=.temp/v5-mock-data node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --validate-only --scene travel_055

# 3) 幂等导入（先 dry-run；dry-run 不连库、不写库，仍会校验逐句资源是否存在）
node prepare/scene-v4/scripts/import-scene-content.js --scene travel_055 --dry-run
node prepare/scene-v4/scripts/import-scene-content.js --scene travel_055
```

## 环境变量

统一从仓库根目录 `.env.local` 读取，已在各脚本内加载。

| 变量 | 用途 | 默认 |
|------|------|------|
| `V5_PROVIDER` | `regenerate-sub-scene-content-v5.cjs`：anthropic / openai | `anthropic` |
| `V5_API_BASE` / `V5_API_TOKEN` / `V5_MODEL` | 全量重制所用模型 | codekey / 必填 / `claude-sonnet-5-5` |
| `V5_DATA_DIR` | 可选：覆盖 `prepare/scene-v4/data`（validate-only / import 指向 mock 目录时用） | 脚本内 `../data` |
| `DATABASE_URL` | `import-scene-content.js`（非 dry-run） | 必填 |
| `NVIDIA_API_KEY` / `LANG_RES_MODEL` / `PRACTICE_MODEL` | 历史脚本 `generate-language-resources.js` / `generate-practice-questions.js` | 必填 / nvidia 模型 |

## 当前数据状态

运行时只读数据库；`data/` 下的文件只有经过 `import-scene-content.js` 导入后才生效。

- 旧契约产物（`data/language-resources/daily_*.json`、旧格式 `data/practice-questions/daily_*.json`）保留为历史文件，不再被新导入脚本消费；
- 新契约产物（`data/sub-scenes/{sceneId}.json` 携带逐句资源）才可被 `import-scene-content.js` 导入，缺少逐句资源会直接报错（提示先跑 `--validate-only`）；
- 旧 `travel_055` 产物（子场景级 vocabulary/patterns、qa 无 vocabulary/alternatives）跑 `--validate-only` 会被判为不合格，需要重跑生成脚本。

## 与文档的关系

- 数据表、字段与判定归属：[`docs/01-architecture/arch-database-schema-v1.0.md`](../../docs/01-architecture/arch-database-schema-v1.0.md)
- 练习判定与作答明细接口：[`docs/03-api/api-endpoints-v1.0.md`](../../docs/03-api/api-endpoints-v1.0.md)
- 目录职责与新旧边界：[`docs/01-architecture/arch-project-structure-v1.0.md`](../../docs/01-architecture/arch-project-structure-v1.0.md)
- 生成失败样本与进度文件是运行态，不入库；逐句资源重试失败原文落 `.temp/v5-failures/`。
