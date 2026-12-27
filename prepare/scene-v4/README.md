# 场景数据 V5 工具（prepare/scene-v4）

> V5 内容模型的离线生成、校验与导入链路，与 [`prepare/scene/`](../scene/README.md)（V9 旧数据）物理隔离：
> 生成输入（场景清单 + 子场景大纲）在 `prepare/scene-v4/scenes/`，产物在 `prepare/scene-v4/data/`（与 `import-scene-content.js` 读取的目录、数据库形状一致）；旧 `prepare/scene/` 只读保留，不参与 V5 生成。
>
> **2026-12-19 起内容模型变更**：`sub_scenes.vocabulary/patterns` 已废弃并删除；`vocabulary`、`alternatives` 下沉到每条 `qa_pairs` 记录（逐句资源），`user_responds` 的 `follow_ups` 语义改为「对方听到学习者回答后的反应」。

## 文件结构

```
prepare/scene-v4/
├── scenes/                        # 生成输入（默认路径，无需环境变量）
│   ├── scenes.json               # 场景清单：id / name / category / description / difficulty / topicId / priority / type
│   └── sub-scenes/{sceneId}.json # 子场景大纲：subScenes[{ id, name, description, order, estimatedMinutes }]
├── data/                          # 生成产物（默认路径），目录与形状和 import-scene-content.js / 数据库一致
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
prepare/scene-v4/scenes/scenes.json（场景清单）
prepare/scene-v4/scenes/sub-scenes/*.json（子场景大纲，仅提供名称/描述/顺序）
        │
        └─ regenerate-sub-scene-content-v5.cjs（忽略旧 qaPairs，三段式重出）
             ① qa_pairs：对话段数与触发台词、followUps、usageNote
             ② 逐句资源（qa 生成后，一次调用批量返回所有 qa；失败按 qaIndex 定位重试）：
                  qa.vocabulary   VocabularyItem[]  2-3 条 {word, meaning, level}
                  qa.alternatives QAAlternative[]  1-2 条完整句 {text, text_cn, level}
                  qa.followUps    user_responds 用资源段新产出的 2-3 条对方反应替换旧 followUps；
                                  user_asks 保留 qa 段原结果（对方可能回答）
             ③ practice questions（按交际动作出题）：每个 qa 各 1 道产出题（CO 或 FO，禁共用）；
                  题型按动作的学习目标选，至少 1 CO + 1 FO，其余自选，不硬凑 CO；
                  qa 数 N=3 → 3 产出 + 1 LISTENING（听力与同一 user_responds qa 的 CO 配对）；
                  N=4 → 4 产出，不设听力；scaffold 从某条 alternative 抽 slot；
                  targets 用 Q<qaIndex>A<n> / Q<qaIndex>V<n> 复合编号指向逐句资源，物化时剥离
        │
        ▼
data/sub-scenes/{sceneId}.json      { subScenes: [{ id, sceneId, name, description, order, estimatedMinutes, qaPairs }] }
data/practice-questions/{sceneId}.json  { questions: [{ id, subSceneId, type, qaId, dialogueMode, order, level, content }] }
  （content.speakerText 仅 user_responds 有；level 由脚本按来源 alternative 派生；候选词与听力选项顺序由脚本稳定打乱（候选词：FNV-1a 种子 + splitmix32 Fisher-Yates 全排列，真值位置在 0..n-1 均匀；听力：按子场景哈希轮换正确项位置））
        │
        ├─ --validate-only：离线校验产物（逐 qa 资源 + 子场景/qa 结构 + 题目结构/scaffold 来源）
        │
        └─ import-scene-content.js（按 scene 先删后插，同一事务幂等写库）
              sub_scenes（不含 vocabulary/patterns）→ qa_pairs（含 vocabulary/alternatives/follow_ups）→ practice_questions
```

### 逐句资源语义（契约）

- `type LanguageLevel = 'basic' | 'natural' | 'polite'`；`VocabularyItem { word, meaning, level }`；`QAAlternative { text, text_cn, level }`。
- `user_asks`（学习者先开口）：`trigger` 是学习者主句；`alternatives` 是 1-2 条换一种说法的完整句；`followUps` 是对方可能的回答。
- `user_responds`（对方先开口）：`trigger` 是对方台词；`alternatives` 是学习者 1-2 条可回应的完整句；新数据 `followUps` 是对方听到回答后的 2-3 条反应（替换旧的学习者应答）。旧数据暂不迁移语义，消费方需回退（`user_responds` 回退 followUps，`user_asks` 隐藏 alternatives 区块）。
- 学习卡不展示 `user_responds` 的 followUps 区块；`user_asks` 最多展示 3 条「对方可能这样答」。

### 生成校验规则（regenerate-sub-scene-content-v5.cjs）

| 对象 | 规则 |
|---|---|
| qa_pairs（既有） | 3-5 段（下限 3 与练习骨架对齐：练习要「每个交际动作一道产出题 + 空位补听力」，2 段凑不出可配对的 4 题骨架）；followUps 2-3 条（条数由真实走向决定，不为凑数造第三条）；trigger ≤14 词、followUp ≤18 词；B1+ 禁词；至少 1 段 user_responds |
| vocabulary | 每条 qa 2-3 条、同一 qa 内不重复、level ∈ basic/natural/polite、meaning 非空；**word 必须出自该 qa 的对话台词——双方都算**：学习者台词（user_asks = triggerText + alternatives；user_responds = alternatives）+ 对方台词（user_asks = followUps；user_responds = triggerText + 本轮新写的 followUps）。提问者/对方说的词同样要学。按「词形还原后连续匹配」判定（`containsWordLoose`：不规则动词/单复数/时态/冠词归一）；被替换掉的旧学习者应答不算台词；词条 ≤4 词；不得是含「情态动词 + 人称代词」的句子片段（≥4 词才判，放行 could you / can I 这类 A2 语块）；同一 qa 内词条不得共享 token（同句碎片） |
| alternatives | 每条 qa 1-2 条完整句（大写开头、.?! 结尾、≥3 词、≤18 词）；禁止花括号占位；B1+ 禁词；**逐字相同（归一化后相等）才算重复**——「仅换词 / 同骨架 / 换了目的地 / 换了说话人」属语义判断，代码不判（交语义层记录提示） |
| user_responds followUps | 2-3 条、text/text_cn 非空、≤18 词、B1+ 禁词、彼此不重复、与 alternatives 逐字相同才算重复 |
| practice（按交际动作） | 题型设计（T1–T5、出题骨架与判分口径）见 `docs/01-architecture/arch-database-schema-v1.0.md` 的「练习题型设计（T1–T5）」。4 题：每个 qa 各 1 道产出题（一题一 qa，禁共用；N≤4 时全部 qa 必须被覆盖）；题型按动作的学习目标选，至少 1 CO + 1 FO，其余自选，不硬凑 CO；N≥4 不设听力，N=3 补 1 道 LISTENING。产出题按对话顺序；LISTENING 必须用 user_responds 的 qaId，且必须与同一 qa 的 CONTROLLED_OUTPUT 配对；产出题按 `dialogueMode` 物化，`user_asks` 不携带 `speakerText`；FREE_OUTPUT 事实至少 1 个不在本环节任何 CO 真值里（换新事实）；`situation`/`hint` 不得包含填回后的英文答案整句，`situation` 不得包含英文参考说法（中文情境按设计要交代事实，不算泄漏）；`situation` 必须用中文写清每个必答事实（专名/号码保留原文），并自洽、不添加与事实矛盾的细节；acceptedResponses ≥2、≤18 词、B1+ 禁词、**每条都必须说出全部必填真值**（判定用「特征词集合覆盖」：词形还原后顺序无关、虚词不计，所以 near the window 覆盖 by the window；漏掉任一项就判错——acceptedResponses 同时是 judge 正例和答错后给学习者看的「可以这么说」）；FO 真值不得只出现在对方 followUps（只拦 ≥2 词或含 ≥7 字母的词，避免误杀 rice/left 这类基础词）、不得以指代词开头、不得等于槽位名、不得是礼貌语/顺序词；槽位名小写英文/下划线且不在元标签黑名单（item/action/purpose/reason/request_type/speed_request/seat_number_request/no_additional_order/query_focus 等）；CO 槽位名与真值语义对齐（`seat_number` 不得填 seat number、`charge_type` 近义候选判错）；听力选项长度差 >8 字或正确项比最长干扰项长 ≥7 字判错 |
| practice.scaffold 候选语义 | candidates 是「同一个句法槽的选项」：2-3 个里恰好 1 个能把这句话变成该情境要完成的动作，其余是同句法槽、但动作/措辞对不上的词块（`check in` → `check out` / `pick up`；`flight number` → `seat number` / `gate number`）。不要用同义或可并存的词凑数；hint 不得暗示哪个候选正确（含用中文释义暗示：「带上在这家里的意思」= here 判错）；界面会把候选并列成按钮，学习者选错后判定结果里明确指出「你选的 X 不是这里要做的动作」 |
| practice.scaffold | `template` 的占位与 `slots[].name` 一致且至少 1 个占位；`requiredSlots` 是**必答事实全集**，可以比占位名更大（号码/时间/专名等写死在 template 里的事实也在其中），占位名必须都在 `requiredSlots` 里；没被挖空的事实真值必须逐字出现在 template 里；空位只能挖语言形式（`check in` / `flight number` / `by the window`），不能挖 `London` / `CA839` / `two` / `3 pm` 这类没有语言点的实参，每道题至少有一个语言形式空位；候选值 ≥2 且包含 slotTruth（实现上为 2-3 个：彼此不重复、`two`/`2` 这类同值异写判错、与真值数值相同的候选恰好 1 个）；**slotTruth 填回 template 后归一化必须逐字等于该 qa 某条 alternative**（`norm(fillTemplate(template, truth)) === norm(alternative.text)`） |
| practice.scaffold 收敛 | 校验前先跑 `canonicalizePractice`：按 targets 找回来源 alternative，把被误挖的事实（`London` / `train station` / `CA839`）还原成字面量，其余语言形式按真值在 alternative 里的位置重新挖空，`action` / `request` 这类说法名改成 `language_form`。模型偶尔挖错句型时由这层机械修正，不靠人工改数据；修不动的才报错重试 |
| practice.targets | 生成阶段用 `Q<qaIndex>A<n>` / `Q<qaIndex>V<n>`；编号必须存在（qaIndex 在 1..qa 数、n 不越界）；每道 CONTROLLED_OUTPUT 至少 1 个本 qa 的 A 编号（且指向其 scaffold 来源的 alternative）+ 至少 1 个本 qa 的 V 编号；FREE_OUTPUT 至少 1 个 A 或 V；全部题目合计至少覆盖 2 条不同的 alternatives 与 2 个不同的词汇；物化时剥掉，validate-only 发现产物残留 targets 会报错 |

**机械校验与语义判断的分工**：

- **机械层（脚本内代码）只做能逐字判定的规则**：计数、字数、枚举、逐字包含（词形还原后连续匹配）、模板逐字还原、qaId 独占、编号引用。这些不会误判，报错即数据真的错了。
- **语义层（`judgeSemantics`，GLM-4-flash / 智谱开放平台）只做没有可靠形式判据的语义判断**，六个判断项：`same_intent`（同一 qa 的 alternatives 是否同一件事、同一意图）、`right_speech_act`（user_asks 是提问 / user_responds 是回应）、`vocab_is_chunk`（词条是词或固定搭配而非句子片段）、`slot_class`（槽位名与真值是否同类）、`slot_concrete`（真值是否为可替换实参）、`scaffold_from_alt`（template 填回真值后是否就是来源 alternative 的意思）。
- **为什么不放进代码**：词表必然漏——实测 `location="by the window"`、`place="self-check-in kiosks"` 被地点词表判成「不是地点」；相似度必然误伤——实测逐字相同的 alternatives 被判成「仅换词」、合法改写被判成「同骨架」。小模型也会判错，所以它的错了由「只提示不阻断」承担，而不是由词表承担。
- **默认只记录不阻断**：结论写入产物 `subScenes[].semanticWarnings`（字符串数组，仅在有提示时出现）；`--validate-only` 以 `△` 行打印、不计入不合格。设 `V5_SEMANTIC_STRICT=1` 才按提示重生成一轮（资源与题目一起重生成，避免 targets 指向已变动的说法）。语义服务失败（网络/额度/解析）或 `content` 为空一律降级跳过并打印「语义校验跳过」，不影响生成结果。
- **same_intent 的判准校准**：判官对「问位置 vs 问路线」这类同目的不同问法会过细拆分（实测 `Could you tell me how to get to the train station?` 与 `Do you know how to get to the train station from here?` 被判成两种意图）。`semanticSystem()` 的 ok=true 示例已写明「问路：Where is X / How do I get to X / Is there a bank near here / How can I find a bank」同属一件事；仍被拆细的提示先对照这一类，属实则视为判官噪声（只提示不阻断）。
- 模型用 `glm-4-flash`：实测 `glm-4.5-flash` 正文进 `reasoning_content`、`content` 为空，`glm-4-air` 额度不足。

结构性事实由脚本写死：`speakerText` / `speakerTextCn` 仅对 `user_responds` 从 qa_pair 逐字抄写（`user_asks` 的 triggerText 是学习者自己的话，不能当对方台词下发），`dialogueMode` 从 qa_pair 带出，`level` 按来源 alternative 派生（LISTENING 恒为 basic），听力正确项位置与 CO 候选词顺序由脚本稳定打乱，id / order / sceneId 由脚本编号；LLM 只负责语义内容。

新增 `--practice-only --scene <id> [--only <subId>] [--concurrency N]`：复用已有子场景 qa/alternatives/vocabulary 只重出题目，不调用前三段 LLM、不重写 `data/sub-scenes/*.json`。

## 脚本说明

| 脚本 | 输入 | 输出 | 说明 |
|------|------|------|------|
| `regenerate-sub-scene-content-v5.cjs` | `scenes/scenes.json` + `scenes/sub-scenes/` | `data/sub-scenes/{sceneId}.json` + `data/practice-questions/{sceneId}.json` | 忽略旧 qaPairs，三段式重出（qa → 逐句资源 → practice）；逐句资源一次批量调用，失败按 qaIndex 定位只重试未通过的 qa（最多 3 次）；`--only` 合并写回，`--force` 覆盖已有环节；`--practice-only --scene <id>` 只重出题目（复用已有子场景数据，不重写子场景文件） |
| `import-scene-content.js` | `data/sub-scenes/{sceneId}.json` + `data/practice-questions/{sceneId}.json` | 数据库 | 按 scene 事务内先删后插：practice_questions → qa_pairs → sub_scenes(scene_id) → 插 sub_scenes（不含 vocabulary/patterns）→ qa_pairs（含 vocabulary/alternatives/follow_ups）→ practice_questions；支持 `--scene` / `--dry-run`；不再读取 `language-resources/` |
| `validate-practice-questions.js` | 旧 `data/practice-questions/` + 语言资源 | 终端报告 | 历史脚本（旧契约，daily_001/daily_002 旧产物）；不覆盖逐句资源 |
| `generate-language-resources.js` / `generate-practice-questions.js` | 旧 `sub-scenes/` | `language-resources/` / 旧 `practice-questions/` | 历史脚本（旧契约） |

## 快速使用

```bash
# 1) V5 子场景重制（输入默认 scenes/，产物默认 data/；先用 --dry-run 看提示词或 --validate-only 检查已有产物）
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel.airport.1 --only travel.airport.1_sub_4 --force
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel.airport.1 --limit 5
node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --validate-only

# 2) 离线验证：指向 mock data 目录（含 sub-scenes/ 与 practice-questions/）
#    V5_DATA_DIR=.temp/v5-mock-data V5_SCENES_PATH=.temp/gen-taxonomy/scenes.json V5_SUB_SCENE_DIR=.temp/gen-taxonomy/sub-scenes node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --validate-only

# 3) 幂等导入（先 dry-run；dry-run 不连库、不写库，仍会校验逐句资源是否存在）
node prepare/scene-v4/scripts/import-scene-content.js --scene travel.airport.1 --dry-run
node prepare/scene-v4/scripts/import-scene-content.js --scene travel.airport.1
```

## 环境变量

统一从仓库根目录 `.env.local` 读取，已在各脚本内加载。

| 变量 | 用途 | 默认 |
|------|------|------|
| `V5_PROVIDER` | `regenerate-sub-scene-content-v5.cjs`：anthropic / openai | `anthropic` |
| `V5_API_BASE` / `V5_API_TOKEN` / `V5_MODEL` | 全量重制所用模型 | codekey / 必填 / `claude-sonnet-5-5` |
| `V5_DATA_DIR` | 可选：覆盖 `prepare/scene-v4/data`（validate-only / import 指向 mock 目录时用） | 脚本内 `../data` |
| `V5_SCENES_PATH` / `V5_SUB_SCENE_DIR` | 可选：覆盖场景清单与子场景大纲输入目录 | `../scenes/scenes.json` / `../scenes/sub-scenes` |
| `V5_SEMANTIC` | 语义复核层开关；`0` 关闭 | 有 token 时开启 |
| `V5_SEMANTIC_TOKEN` / `V5_SEMANTIC_MODEL` / `V5_SEMANTIC_BASE` | 语义复核所用模型凭据、模型名、端点 | `GLM_API_KEY` / `glm-4-flash` / `https://open.bigmodel.cn/api/paas/v4` |
| `V5_SEMANTIC_STRICT` | `1` 时把语义提示当作重生成依据（追加一轮） | 关（只记录 `semanticWarnings`） |
| `V5_PROMPT_CACHE` / `V5_CACHE_STATS` | 提示词缓存断点（默认开）/ `1` 时打印每次调用的 cache_creation·cache_read | 开 / 关 |
| `DATABASE_URL` | `import-scene-content.js`（非 dry-run） | 必填 |
| `NVIDIA_API_KEY` / `LANG_RES_MODEL` / `PRACTICE_MODEL` | 历史脚本 `generate-language-resources.js` / `generate-practice-questions.js` | 必填 / nvidia 模型 |

## 当前数据状态

运行时只读数据库；`data/` 下的文件只有经过 `import-scene-content.js` 导入后才生效。

- 旧契约产物（`data/language-resources/daily_*.json`、旧格式 `data/practice-questions/daily_*.json`）保留为历史文件，不再被新导入脚本消费；
- 新契约产物（`data/sub-scenes/{sceneId}.json` 携带逐句资源）才可被 `import-scene-content.js` 导入，缺少逐句资源会直接报错（提示先跑 `--validate-only`）；
- 当前仓库内的新契约产物：`food.restaurant.1`、`transit.city.1`、`travel.airport.1` 三个场景共 16 个环节，默认路径下 `--validate-only` 全量通过；
- 旧 `travel_055` 产物（子场景级 vocabulary/patterns、qa 无 vocabulary/alternatives）与当前契约不兼容，已从 `data/sub-scenes/`、`data/practice-questions/` 删除（库中也没有该场景）；需要时用生成脚本重跑新场景，而不是沿用旧产物。
- `data/regenerate-progress.json` 是生成脚本的运行态（`--validate-only` 只读），已删除，下次生成会自动重建。

## 与文档的关系

- 数据表、字段与判定归属：[`docs/01-architecture/arch-database-schema-v1.0.md`](../../docs/01-architecture/arch-database-schema-v1.0.md)
- 练习判定与作答明细接口：[`docs/03-api/api-endpoints-v1.0.md`](../../docs/03-api/api-endpoints-v1.0.md)
- 目录职责与新旧边界：[`docs/01-architecture/arch-project-structure-v1.0.md`](../../docs/01-architecture/arch-project-structure-v1.0.md)
- 生成失败样本与进度文件是运行态，不入库；逐句资源重试失败原文落 `.temp/v5-failures/`。
