# call/ports —— 语音通话端口契约（P0 冻结）

本目录只放跨层契约，不放实现。编排层 `CallSession`（P2）只依赖这里；适配器（P4）实现这里。
依赖方向严格向下：场景/呈现 → 编排 → 端口；端口不知道 React、不知道 Azure、不知道提示词。

## 1. 每层职责与禁止事项

| 层 | 模块 | 职责 | 禁止 |
|---|---|---|---|
| 采集 | `AudioSource` | 麦克风生命周期、16k 重采样、定长帧、`rms`/`tMs` | VAD、断句、网络、识别状态 |
| 处理 | `Vad` | `start`/`level` 判定、自适应底噪 | 断句、停播、调用 ASR |
| 处理 | `PreRoll`（P3 内部，非端口） | 最近 `PRE_ROLL_MS` 的 PCM 环形缓冲 | 决定何时补发；它只负责 `snapshot()/clear()` |
| 传输 | `AsrSession` | 会话、分片、SSE、重连、`seedPcm` 注入 | 采集、VAD、LLM、播放 |
| 传输 | `TtsSink` / `TtsHandle` | 增量文本 → 分句 → 合成 → 队列 → 播放；`onStart`/`onEnd` | 生成本身、轮次判定 |
| 传输 | `TurnRunner` | 一次 LLM 回合的流式文本、abort、结束标记 | 播放、ASR、状态机仲裁 |
| 编排 | `CallSession`（P2） | 状态机、`epoch`/`asrGen`、打断仲裁、seed 注入 | DOM、React、提示词 |
| 业务 | `PracticeTurn`（P4） | 提交文本、取本轮 PCM、评估、轮次与报告素材 | 音频细节 |
| 基础设施 | `Clock` / `Telemetry` | 可注入时间、只读观测 | 参与业务决策 |

硬约束：
- 断句唯一权威是 `AsrEvent.type === 'final'`。VAD 的 `start` 只触发状态迁移或打断，不产生句子。
- 所有订阅都返回 `Unsub`；解绑后不得再回调。`onEnd` 恰好一次。
- `abort()` 之后不得再触发 `onStart`；TTS 未播内容必须丢弃。
- `TurnRunner.run` 必须响应 `AbortSignal`，否则挂断后上游继续计费。

## 2. epoch / asrGen 不变量

两个单调计数器解决的是两类不同竞态，不能合并：

1. **`asrGen`（识别代次，由 `AsrSession` 产生）**
   - 每次成功 `open()` 递增；`reconnecting` 后重新 `open({ seedPcm })` 也必须递增。
   - `AsrEvent.asrGen` 必须等于当前代次，否则编排层直接丢弃（含迟到的 partial/final/error）。
   - 同一段 PCM 只能进入一个 `asrGen`：`seedPcm` 在 `open()` 时一次性注入，注入成功后 PreRoll 立即 `clear()`。
   - `utteranceId` 在句内稳定、跨句变化；代次 + utteranceId 才唯一标识一句话。

2. **`epoch`（回合代次，由 `CallSession` 维护，不在本文件类型里）**
   - 每次提交用户 final、每次 barge-in、每次挂断都 `bumpEpoch`。
   - LLM delta、TTS `onStart/onEnd`、定时器回调在入口处比对 `epoch`；不等即丢弃，且不触发状态迁移。
   - 典型：speaking 时播放自然结束与 barge-in 同帧，barge-in 先 `bumpEpoch`，随后到达的 `onEnd('ended')` 因 epoch 过期被丢弃。
   - `closing` 之后的任何迟到事件都按 epoch 丢弃，禁止悬挂 promise。

方向：`epoch` 包住 `asrGen`。ASR 事件先按 `asrGen` 过滤，再按当前 `epoch` 决定是否进入业务；两者都匹配才有效。

## 3. 四个端口为何这样切

| 端口 | 切的边界 | 替代的 v1 错误设计 |
|---|---|---|
| `AudioSource` | 采集与传输彻底分开，采集只有一个所有者 | v1 适配器包住 `startStreamAsr`，而它内部自建 `AudioContext`/采集/重发节奏，外部推帧接不上，最终出现两套采集。现在帧从唯一 `AudioSource` 出来，ASR 只收`push(pcm)`。 |
| `AsrSession` | 会话生命周期与“一句话何时结束”分离；`seedPcm` 是参数不是首帧 | v1 同时存在 VAD 与 Azure segmentation 两个断句时钟（两份真相）；PreRoll 用“第一次 push”表达导致同一段 PCM 二次识别；`open()` 传 `silenceTimeoutMs` 把断句权泄漏给编排层。现在：唯一 final、`seedPcm` 一次性注入、代次隔离。 |
| `TtsSink`/`TtsHandle` | 流式句柄而非 `text → Promise`，显式区分 ended/aborted/failed | v1 只有 Promise，无法区分播完、被打断、失败；无法流式开口；没有 `onStart` 测首响；也无法在播放侧提供 AEC 参考。现在同一句柄承载增量文本、打断与结束原因。 |
| `TurnRunner` | 一次 LLM 回合成为可 abort 的异步迭代器 | v1 由页面/路由直接消费 SSE，`sse-server` 不处理 `request.signal`，客户端断开后上游继续跑并计费；也没有统一的“本轮是否结束”出口。现在 `run(input, signal)` 是唯一 LLM 边界，abort 必须传导。 |

补充：`Clock`/`Telemetry` 不是业务端口，是为了让 P2 的 18 条竞态能用假时钟确定性复现，并让首响/打断时延可观测（D5-A 只观测，不预先改流式音频）。`PreRoll` 刻意不做端口：它没有跨层调用者，只有编排层在 `reconnecting` 时读取，做成端口只会增加一个可被绕过的真相源。
