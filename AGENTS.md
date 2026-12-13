# 语习集 · AI 助手工作指南（根目录）

> 本文件与 `docs/` 同级，是进入本仓库的第一入口。**动手改代码之前先读它**。
> 深度规范在 `.trae/rules/project_rules.md`（项目约束、文档索引、维护流程），本文件只讲
> 「文档在哪、什么时候必须读、改完必须做什么」。

---

## 一、两句话规则

1. **改造系统之前，先读对应文档**。文档是这套代码的既有结论（分层边界、契约、反例），
   不读就会把已经踩过的坑再踩一遍，或者把已经收敛的重复实现又写回去。
2. **改造系统之后，同步更新文档**。代码变了而文档没变，文档就变成"第二个错误真源"——
   下一个人照着它做，会比没有文档更糟。

这两条不是建议，是提交前检查项。文档更新与代码改动**放在同一个提交里**，不要留成 TODO。

---

## 二、docs 目录说明

```
docs/
├── README.md                                   # 文档中心导航（索引，含全部文档清单与维护约定）
├── 00-core/                                    # 项目是什么、怎么跑起来
│   ├── core-project-overview-v1.0.md            # 项目背景、核心功能、技术架构图、AI 对话流程
│   ├── core-quickstart-v1.0.md                  # 环境要求、安装、环境变量、常见问题
│   ├── prod-subscene-learning-v1.0.md           # 子场景学习过程产品方案（原理与依据，教师/学习者双视角）
│   ├── prod-subscene-learning-onepage-v1.0.md   # 子场景学习一页看懂（产品形态，配 11 屏原型）
│   └── prod-subscene-learning-final-v1.0.md     # 子场景学习通用流程最终方案（v3.0：五步 × 四道关卡、判定模型、账与验证）
├── 01-architecture/                            # 系统怎么搭的
│   ├── arch-tech-stack-v1.0.md                  # 技术栈、依赖版本、选型理由
│   ├── arch-project-structure-v1.0.md           # 目录结构、文件组织、关键文件索引
│   └── arch-database-schema-v1.0.md             # 表结构、字段、ER 图、查询示例
├── 02-development/                             # 写代码要守的规矩
│   └── dev-coding-standards-v1.0.md             # 命名、组件规范、TypeScript、导入顺序
├── 03-api/                                     # 对外契约
│   └── api-endpoints-v1.0.md                    # 全部 API 端点、请求/响应、错误码
├── 04-operations/                              # 上线与救火
│   ├── ops-deployment-v1.0.md                   # 部署架构、环境配置、迁移与回滚
│   └── ops-troubleshooting-v1.0.md              # 常见故障、调试技巧、性能问题
├── 05-components/                              # 复用清单（写 UI 前必读）
│   └── ui-shared-components-v1.0.md             # 分层 L0–L4、每个共享件的真实签名、
│                                                # 何时复用 / 反例 / 已知重复与迁移目标
├── 06-review/                                  # 评审基线（评审/让 AI 评审前必读）
│   ├── arch-review-contract.md                  # 21 条 P-xx 架构原则（分层/职责/组件/维护性）
│   ├── arch-review-checklist.md                 # 37 条 ARCH-xxx 违规实例（挂靠 P-xx，判据/校验/失效条件）
│   ├── human-confirmations.md                   # 判不出来的项：人工确认记录与回填去向
│   └── review-prompt.md                         # 先原则后清单、取证执行纪律（回合成本）、判不了转人工、收尾三选一
└── tests/
    └── README.md                                # 文档质量测试的运行方法与报告说明
```

### 各目录什么时候必读

| 你要做的事 | 先读 | 说明 |
|---|---|---|
| 加/改一个 API 路由 | `03-api/api-endpoints-v1.0.md` | 请求/响应形状、错误码（含 `code` 字段的机器可读约定）已有定义，别自创 |
| 改数据库表 | `01-architecture/arch-database-schema-v1.0.md` | 字段语义与既有迁移口径 |
| **写对话/语音类 UI** | `05-components/ui-shared-components-v1.0.md` | **最容易踩坑的一类**。分层边界、四条硬性禁止、每个 Hook 的不变量都在这里；页面里已有内联实现，不要照着抄 |
| 新增/移动目录或文件 | `01-architecture/arch-project-structure-v1.0.md` | 目录职责划分与命名规范 |
| 换依赖、换模型、换语音服务 | `01-architecture/arch-tech-stack-v1.0.md` | 选型理由与版本约束 |
| 页面点不动 / 遮住 / 404 / 音频不响 | `04-operations/ops-troubleshooting-v1.0.md` | 先看是不是已记录过的形态 |
| **做代码评审 / 让 AI 审架构** | `06-review/arch-review-contract.md` + `arch-review-checklist.md` + `review-prompt.md` | 只引用 `P-xx` / `ARCH-xxx` 编号；判不了转人工确认（`human-confirmations.md`），不硬判、不写模糊建议；结论不落代码 |
| 一开始不知道读哪篇 | `docs/README.md` | 按角色与任务的入口表 |

> `05-components/ui-shared-components-v1.0.md` 有几条**能直接救命的硬性禁止**：
> 页面不得直接 `new Audio`、不得直接消费 SSE、不得直接 `scrollIntoView`、不得直接调翻译接口。
> 这些不是风格偏好——每一条背后都有一个已经发生过的线上缺陷。它们现在由
> `scripts/boundary-check.sh` 强制检查（见下）。

---

## 三、改完代码必须做的事

### 3.1 同步文档（与代码同一个提交）

| 你改了什么 | 必须更新 |
|---|---|
| API 请求/响应/错误码 | `03-api/api-endpoints-v1.0.md`（含变更日志） |
| 数据表结构 | `01-architecture/arch-database-schema-v1.0.md` |
| 目录/文件增删或职责变化 | `01-architecture/arch-project-structure-v1.0.md` |
| 共享件的签名、不变量、接入状态 | `05-components/ui-shared-components-v1.0.md`（含「已接入 / 已落地待接入 / 待落地」三档状态与变更日志） |
| 编码约定、新增禁令 | `02-development/dev-coding-standards-v1.0.md` |
| **新增/重命名/删除文档** | `docs/README.md` 的「文档清单」+ `.trae/rules/project_rules.md` 第 2.1 节（两处都要，结构测试会校验三者一致） |

更新时保持文档既有格式：头部四行元信息（版本 / 最后更新 / 优先级 / 阅读时间）、
文末「变更日志」追加一行。版本号小版本 +1。

### 3.2 跑验证（不能只看「我觉得对了」）

```bash
pnpm verify          # tsc（仅 src）+ vitest 全量；等价于 bash scripts/verify.sh
pnpm check:boundary  # 分层边界硬规则，必须 0 FAIL；等价于 bash scripts/boundary-check.sh
node docs/tests/scripts/run-structure-tests.js   # 文档结构/索引/链接，通过率需 ≥ 95%
pnpm check:contract  # 评审契约自检（改契约后必跑）
pnpm check:review    # 评审链路冒烟（改契约或 boundary-check 后必跑）
```

三个脚本都在 `scripts/` 与 `docs/tests/scripts/` 下、随仓库入库——不是某台机器上的私有脚本。

- `verify.sh` 只对 `src/` 做类型检查——`prepare/` 与 `temp/` 下的历史脚本有独立类型错误，
  不属于改造范围。看到它们报错不要顺手去改。
- `boundary-check.sh` 命中任何一条都是**分层被破坏**，要在实现层修掉，
  **不要**在脚本里加白名单。它当前检查：页面不得直接 `new Audio` / 消费 SSE /
  `scrollIntoView` / 调翻译接口；语义组件不得发网络请求或持有播放实现；
  页面不得自定义 `BackButton`；共享件不得反向 import `@/app/**`；chat 内核不得
  import `@/components/**`；页面不得直接请求句子分析 / 意图 / 替代表达接口；消息模型只允许
  `src/lib/chat/types.ts` 与 `conversation-store.ts` 两处；页面不得自持消息数组真源
  （`useState<UiMessage` / `setMessages(`）、不得直接渲染气泡（走 `MessageList`）、消息面板只在
  `src/app/_shared/chat/MessagePanels.tsx` 挂载、`src/components/**` 不得自带缓存（`new Map<` /
  `useRef<Map<`）。
- `contract-lint.mjs` 校验评审基线自身：原则文件 `P-xx` 编号递增且字段齐全；人工确认记录每条必须有触发条件、是非题、两个方向的结论与回填去向；清单文件每条都有判据/校验/失效条件，且「原则」字段必须指向真实原则；脚本绑定双向对齐（脚本有而清单无 = 记忆没覆盖；清单有而脚本无 = 假权威）。标「待纳管」的条目是已知可脚本化、但还没进 `boundary-check.sh` 的部分。
- `review-smoke.mjs` 用 `docs/06-review/fixtures/` 的 diff 验证「契约编号 ↔ 边界正则 ↔ 实际命中」链路，含一份应 0 命中的干净样本。
- 涉及交互的改动（点击、布局、播放、滚动）还要在浏览器里实测，不能只靠单测。

### 3.3 临时文件

脚本、抓包、截图、一次性验证代码一律放 `temp/`（已在 `.gitignore`）。
`.agent-teams/` 是协作运行态，同样不入库。

---

## 四、常见误判（先看这里再动手）

- **「这个 Hook 没人用，删了吧」**：先 grep 调用点，再看 `05-components` 的状态档。
  有些件是「已落地待接入」的迁移目标，删了会把迁移路径断掉。
- **「页面里这段实现看着挺好，复制过去」**：页面是**装配范例**，只该抄接线方式
  （哪个 Hook 接哪个插槽），不该抄机制代码。机制属于 L1/L0。
- **「文档说的和代码不一致，按代码为准」**：先确认是不是文档落后。是则更新文档；
  若代码是回退（例如页面里又出现了 `new Audio`），那是缺陷，不是新标准。
- **「顺手重构一下」**：本仓库对分层敏感，重构要有明确收益并同步边界检查；
  纯风格改动不要混进功能提交。
