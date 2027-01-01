# 语习集 - 交互风格说明文档

> 版本: v5.12
> 最后更新: 2027-01-01
> 优先级: P1
> 阅读时间: 12分钟
> 视觉基线：Dawn Chapter（暖纸晨光） · 实现真源：`src/styles/globals.css`、`tailwind.config.js`、`src/components/ui/` · 组件契约：`./ui-shared-components-v1.0.md` v1.149

---

## 文档简介

本文档是语习集全站视觉与交互风格的工程约定：定义 Dawn Chapter 暖纸晨光的色彩 token、字族与字号、布局与底栏几何、共享原语规格、动效与九条硬约束，以及 16 屏的晨光映射。实现真源在 `src/styles/globals.css` 与 `src/components/ui/`，组件分层契约见 [公共组件与共享能力清单](./ui-shared-components-v1.0.md)，编码约定见 [编码规范](../02-development/dev-coding-standards-v1.0.md)。文中以 `docs/`、`src/`、`.temp/` 开头的路径均相对仓库根目录。

---

## 目录

- [1. 设计概述](#1-设计概述)
- [2. 色彩系统](#2-色彩系统)
- [3. 字体规范](#3-字体规范)
- [4. 布局规范](#4-布局规范)
- [5. 组件规范](#5-组件规范)
- [6. 动效规范](#6-动效规范)
- [7. 页面风格映射（16 屏）](#7-页面风格映射16-屏)
- [8. 交互模式](#8-交互模式)
- [9. 硬约束（改版必守）](#9-硬约束改版必守)
- [10. 文件位置与维护](#10-文件位置与维护)
- [变更日志](#变更日志)

---

## 1. 设计概述

### 1.1 产品定位

语习集是一款英语口语学习应用，采用场景化学习方式，帮助用户在真实对话场景中掌握实用口语表达。界面以「一页纸」的安静感承载口语练习，避免用高饱和色、重阴影与复杂装饰抢走对句子本身的注意力。

### 1.2 设计理念（Dawn Chapter 四条视觉语法）

1. **纸面与墨**：画布暖白、卡片纸白、主行动墨黑，层级靠发丝线与留白，不靠彩色浅底与投影。
2. **一屏一个主行动**：每个区域最多一枚墨色胶囊（`.ink-pill`），其余动作是纸面圆钮 / 奶油 chip / 文字链；「下一步」始终有唯一指向。
3. **余烬只标「现在」**：`--ember` 只用于当前环节、正在播的那一句、今日点、刻度指针；不做大面积填色，否则就标不动「此刻」。
4. **字族分工**：中文标题 / 数字 / 英文句子用衬线（`.serif`），界面标签与按钮用无衬线；句子本体与标签永远正体。

### 1.3 真源与原型坐标

| 类型 | 位置 | 说明 |
|------|------|------|
| 设计 token（唯一真源） | `src/styles/globals.css` 的 `:root` | 颜色、投影、字族、底部让位、晨光四档、雾团五档 |
| Tailwind 别名与过渡层 | `tailwind.config.js` | 颜色映射为 `rgb(var(--x-rgb) / <alpha-value>)`；旧色阶 `gray-*`/`blue-*` 等重定向到语义 token，只减不增 |
| 视觉原语与页面外壳 | `src/components/ui/` | 页面只装配，不内联样式串 |
| 原型（视觉基准） | `.temp/design-demos/style-refresh/dawn/dawn.css`、`dawn-all.html` | 16 屏 HTML 原型；字号、固定高度、margin/padding、图标 `<symbol>` 以它为准 |
| 逐屏对照图 | `.temp/compare/latest-pair-*.png`、`latest-grid-*.png` | 左原型 / 右实现，390×844@2x；仅保留最新一轮 |
| 组件契约与硬约束 | `./ui-shared-components-v1.0.md`、`../02-development/dev-coding-standards-v1.0.md` | 共享件签名、接入状态、九条视觉硬约束 |

---

## 2. 色彩系统

### 2.1 纸面与墨

| Token | 色值 | 用途 |
|-------|------|------|
| `--canvas` | `#FAF8F5` | 页面画布、渐隐带终点 |
| `--card` | `#FFFDFA` | 卡片、纸面圆钮、气泡、dock |
| `--chip` | `#F1EEE9` | chip、搜索框底、次级浅底 |
| `--hairline` | `#EBE6DF` | 发丝线、分隔线、圆钮描边 |
| `--line-strong` | `#DCD5CA` | 需要更强边界的描边 |
| `--cover-holder` | `#E6DED2` | 封面图未加载时的衬底 |
| `--ink` | `#1C1A17` | 墨色主行动、强调标题、刻度指针色 |
| `--on-ink` | `#FFFDFA` | 压在墨色上的字 / 图标（语义与 `--card` 不同，勿互换） |
| `--text-body`（原型 `--text`） | `#3A3631` | 正文文字、dock 内圆钮图标 |
| `--muted`（原型 `--secondary`） | `#857E75` | 次级说明、气泡动作钮图标 |
| `--faint` / `--tertiary` | `#ADA69C` | 三级字、占位符、句首等级标签 |
| `--tick` / `--tick-read` | `#C9C2B8` / `#F2A77A` | 刻度主刻度 / 已读刻度 |

### 2.2 强调色与结果色

| Token | 色值 | 用途 |
|-------|------|------|
| `--ember` | `#F07A3B` | 当前环节、正在播、今日点、刻度指针、跟读入口 |
| `--ember-ink` | `#B4552A` | 暖底上的余烬文字、完成徽标文字 |
| `--peach-soft` → `--peach-tint` | `#FBE3D0` → `#FDEEE2` | 学习者气泡、暖底引用、`.chip--ember` 的渐变 |
| `--peach-ink` | `#8A6448` | 暖底上的中文译文与说明文字 |
| `--ok` / `--ok-tint` | `#4F7A63` / `#EAF2EC` | 苔绿：通过、完成（低饱和，不刺眼） |
| `--err` / `--err-tint` | `#B4472A` / `#FBEAE3` | 陶土红：错误、录音危险语义 |

### 2.3 透明度的双写法（不可只写一半）

每个用在透明度修饰上的基础色都在 `:root` 里成对定义：`--card-rgb: 255 253 250` 与 `--card: rgb(var(--card-rgb))`。`tailwind.config.js` 统一映射成 `rgb(var(--card-rgb) / <alpha-value>)`。

- 写 `bg-card/90`、`bg-card/20` 或 `bg-card/[0.92]`。
- **不要**写 `bg-[var(--card)]/20`、`bg-card/92`：Tailwind v3 对 `var(--x)` 形式生成不了 `/NN` 修饰符，92 也不在默认 opacity 刻度上——不报错、不出样式（历史上曾有 52 处零产出，导致导航胶囊底、封面遮罩全部透明）。
- 新增基础色时，`--x-rgb`、`--x`、`tailwind.config.js` 三处一起加，并由 `tests/unit/styles/palette-sync.test.ts` 守住两边同值。

### 2.4 投影三档与状态环

| 档位 | 值 | 用途 |
|------|-----|------|
| `--shadow-paper` | `0 6px 18px rgba(90,70,50,.06)` | 纸卡、对话双方气泡、纸面圆钮 |
| `--shadow-float` | `0 10px 24px rgba(90,70,50,.10)` | 抽屉、弹层、toast 等通用悬浮层 |
| `--shadow-dock` | `0 2px 5px rgba(90,70,50,.12), 0 14px 30px -8px rgba(90,70,50,.20), inset 0 1px 0 rgba(255,255,255,.72)` | 仅底部悬浮胶囊：接触影离开渐隐层 + 抬升影造高度 + 顶边内高光显玻璃厚度 |
| `--shadow-pill` | `0 8px 18px rgba(28,26,23,.13)` | 仅墨色主行动（墨在纸上的一点厚度，不是光晕） |

页面里裸露的 `shadow-[…]` 为 0 处。**状态环不是投影**：`0 0 0 Npx` 的 `.ring-recording` / `.ring-complete` / `.mic-orb-glow*` 表达「正在录音」「已完成」「麦克风光晕」等正在发生的信号，不要按投影收口，也不要混用三档值。

### 2.5 背景：晨光四档 + 雾团

原型每屏有**两层**底色：`position: fixed` 的 `.page-glow`（线性/径向渐变，钉视口不随文档拉长）与其上的 `.haze`（三颗 310–350px / blur 62px 的模糊彩圆：`hp` 桃 `#F6C9A8`、`hm` 雾蓝 `#DCE6EE`、`hn` 薄荷 `#D9EBE1`）。只有渐变没有雾团时页面会「干净但平」，尤其底部缺那点薄荷绿。

四档晨光固定枚举，不允许每页一个随机渐变：

| 档 | 色温 | 页面 |
|----|------|------|
| `g1` 晨桃 | 顶部桃橙 + 右上雾蓝 + 左下暖褐 | 首页、场景大纲、练习、短语详情、过渡态 |
| `g2` 雾青 | 158° 雾青 + 右上桃 + 左下薄荷 | 场景学习、示范对话、AI 对话、短语库 |
| `g3` 暮蓝 | 顶部暮蓝 + 右上雾蓝 + 底部桃 | 逐句精学、角色选择、复习册 |
| `g4` 麦金 | 顶部麦金 + 右上薄荷 + 左中桃 | 主题详情、复盘、开放对话、我的 |

雾团五档由 `<Haze variant>` 提供：`base`（home / profile 等大屏）、`home`（仅上 600px 向下淡出）、`hero`（220px / blur38 / .48，场景大纲 hero）、`detail`（200px / blur34 / .5 两团，短语详情）、`reader`（贴底 340px 向上淡出，精学等阅读屏）。

**为什么 `.page-glow--g*` 与 `.haze--*` 写在 `@layer components` 之外**：类名是 `page-glow--${glow}` / `haze--${variant}` 模板字符串拼出来的，Tailwind 按源码字面量裁剪层内组件类，只会留下恰好被某文件写死的那一档（实测曾只剩 g2，其余页面退回纯画布色）。写在原生 CSS 里四档永远都在。

---

## 3. 字体规范

### 3.1 两套字族

| Token | 字体栈 | 用途 |
|-------|--------|------|
| `--font-display`（`.serif`） | `'New York', 'Iowan Old Style', 'Palatino Linotype', Palatino, 'STSong', 'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', SimSun, Georgia, serif` | 中文标题、大数字读数、英文句子本体、推荐句（斜体） |
| `--font-ui`（sans） | `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif` | 界面标签、按钮、说明文字、句首等级标签、导航 |

### 3.2 字号与字重档位（按原型计算样式）

| 用途 | 字号 / 行高 / 字重 | 字族 |
|------|-------------------|------|
| 首页日期标题 | 29px | serif |
| 读数大数字（`.stat-trio`、首页统计） | 32px / 29px | serif |
| 短语详情标题 | 32px | serif |
| 首页章节标题 / 我的页头名称 / 区段标题 | 24px / 400、22px、22px / 400、21px / 400 | serif |
| 精学屏三级主句 | 24px / 1.24 / −0.35px（`focus`「我该怎么说」主句，唯一 `.paper-tray` 纸白托盘 + 墨字）、18px / 1.30 / −0.2px（`focus` 并列组「我可以怎么答」）、15px / 1.36（`reference` 对方句 / 可能回答，`--text-body` 裸纸面）、13px / 1.40（`support`「换一种说法」，`--muted` 裸纸面） | serif，**正体** |
| 页头标题、场景分类标题 | 17px / 1.15、17px / 650 | 前者 serif，后者 sans |
| 气泡英文、副标题 | 15.5px / 1.32 / −0.1px | serif |
| 主行动胶囊 | 15px / 600（`.reader-dock .ink-pill` 为 13px / 600） | sans |
| 正文与对话译文 | 12.5px / 1.55、10.5px / 1.45 | sans |
| 读数标签、次级说明 | 11.5px、11px、10.5px / 600 | sans |
| 句首等级标签 `.alt-tag` | 9.5px / 500 / letter-spacing .04em，**正体无底色** | sans |
| 说话人、chip / tag | 9.5px、11px / 9px | sans |

层级靠字号、字族、发丝线建立，不靠「加粗 + 彩色浅底 + 投影」叠加。`<button>` 默认会重置 `font-style`，可点词句必须带 `[font:inherit]`，否则句子点词后字族/字重会跳变。

### 3.3 图标

- 统一用 `src/components/ui/Icon.tsx`（线性、`viewBox 0 0 24 24`、`stroke-width 1.55`、`stroke-linecap/linejoin round`、`fill none`），尺寸 12 / 14 / 16 / 19 / 20px。
- `play` / `speaker` 等语义图标的路径照抄原型 `<symbol id="i-play">` / `#i-volume`，不要换成「差不多」的自绘三角/喇叭。
- 气泡下方音频圆钮固定 26×26，图标 `#i-volume` 12px；底栏播放圆钮 44×44，图标 `#i-play` 20px。
- 不再引入第二套图标库；存量 emoji 属待收口内容，不要新增。

---

## 4. 布局规范

### 4.1 画布与栅格

- 设计基准 390×844 移动视口，内容最大宽 `max-w-[430px]` 居中；原型 `.screen` 宽 374px（390 机身含 8px 边框），同一句在原型折两行、我们一行属**可用宽度多 16px 的正常差异**，不要为了凑折行改字号。
- 内容水平留白分档：逐句精学（阅读屏）22px（`.reader-body`）、练习 / 对话 / 开放对话 20px（`.body`）、索引与列表 16px；贴底条同步用 `-mx-4` / `-mx-5` 抵消外层留白。

### 4.2 页面外壳

| 组件 | 职责 |
|------|------|
| `AppShell` | 全局底部导航、`.nav-fade` 渐隐带、`--bottom-reserve` 与 `data-chrome='immersive'` |
| `PageShell` | 画布、晨光 `glow`、雾团 `haze`、内容列；光层 `z-0`、内容 `z-[1]`，不用 `isolate` + 负 z-index |
| `PageHead` / `TopBar` | 页头：返回钮 + 标题 + 右槽；索引页 `pt 14`、右上按钮 `top 20` |
| `StudyFlowHeader` | 学习流程面包屑 `34px 1fr` + 四阶段刻度（示范对话 → 逐句精学 → 练习 → AI 对话） |
| `RouteLoading` | 路由切换骨架：点击后即刻显示与目标页同 `glow`、同高度、同版式的静态占位，由唯一根 `app/[locale]/loading.tsx` 经 `resolveRouteVisual()` 派生；六套预设按真实页头/容器分流（`index` 左对齐大标题、`scene-list` 左对齐大标题 + 分类标题 + 横向 248×158 封面轨、`topbar` 44px 返回圆钮、`topic` 240px 封面 + 序号场景行、`overview` 24px hero + 单墨胶囊 + 发丝线路线、`immersive` 示范对话气泡 + `.dock.reader-dock`）；失败态由根 `app/[locale]/error.tsx` 给出可重试入口 |

### 4.3 底部让位与层叠顺序

- `--bottom-nav-h: 3.875rem`（62px）、`--bottom-nav-safe: env(safe-area-inset-bottom, 0px)`、`--float-gap: 14px`、`--bottom-reserve: calc(导航高度 + 14px 悬浮缝 + 8px 呼吸留白 + 安全区)`；固定悬浮动作栏读 `--bottom-dock-bottom`（有导航时 = `62 + 2×14 + 安全区`，与导航胶囊隔开 14px；沉浸页无导航时 = `14 + 安全区`）。让位只由 `main` 给一次，页面不再重复 `pb-[var(--bottom-reserve)]`。
- 层叠是硬约定：**滚动内容 < `.nav-fade` 渐隐带（z-40）< `ActionDock`（z-45）< 底部导航（z-50）**。渐隐带挂在 `<nav>` 里会把墨胶囊洗成灰色（实测 `rgb(86,84,81)`，纯墨为 `rgb(28,26,23)`）；`ActionDock` 的任何祖先都不能加 `isolate`。
- `.bottom-fade` 是导航渐隐与动作区遮罩的唯一真源：`height 136px`，三段轻薄渐隐（最底悬浮缝 0.42、30% 处 0.25、顶端归 0；最大 alpha ≤ 0.5，胶囊背后保持透明，滚动内容只被柔化而不被洗成白底）。

### 4.4 底部导航与悬浮 dock

| 件 | 固定几何 |
|----|----------|
| 底部导航胶囊 | 外壳 `left/right 16`、`bottom 14`（`.nav-float` = 安全区 + 14px）；`h 62`、`p 6`、`radius 999`、`background transparent`（零填充玻璃）、`border 1px rgba(255,255,255,.65)`、`backdrop-filter blur(16px)`、`shadow-dock`；页面底色与滚动内容直接从胶囊后透出 |
| 导航项 | `h 50`、`min-w 50`、`px 11`、`gap 6`、图标 19px / 10.5px·500；**仅激活项显示文字**，未激活项纯图标（`sr-only` 保留名称） |
| `.dock` / `.reader-dock` | 导航与各页悬浮底栏共用的唯一几何与玻璃真源：`h 62`、`p 6`、`background transparent`、`border 1px rgba(255,255,255,.65)`、`blur(16px)`、`shadow-dock`；`.reader-dock` `gap 6` + `justify-content: flex-start`；左侧 44px 播放圆钮、右侧 `flex:1` 墨胶囊 |
| `.dock .circle-btn` | 压平玻璃层：`border-color: var(--hairline)`、`background: var(--card)`、`color: var(--text-body)`、`box-shadow: none` |

**全站悬浮覆盖**：`BottomNav`、`ActionDock`（复盘 / 角色选择 / 测试报告）、`test` 页底部按钮、示范 / 精学 / 练习 / 对话页底栏、输入区 `InputDock` 全部使用同一枚 `.dock` 悬浮玻璃胶囊与 `.bottom-fade` 渐隐，不再有贴底白底条。滚动内容统一由 `--bottom-reserve` 让位，实测滚到底最后一行距胶囊上沿仍有 8px 留白，不会被遮挡。

---

## 5. 组件规范

页面只组合 `src/components/ui/` 下的原语，不自行编写纸卡、胶囊、圆钮、返回键与空态。

### 5.1 主行动胶囊 `InkPill`

- 默认 `h 50`、`px 22`、`gap 8`、`font 15/600`、`bg var(--ink)`、`color var(--canvas)`、`shadow-pill`。
- 小档 `--sm` 42px / 13px；`--xs` 42px / 11.5px（场景大纲 hero 长文案）；`.reader-dock .ink-pill` 为 `flex:1; h 50; px 12; gap 9; font 13/600; white-space: nowrap`。
- 一屏最多一个墨色胶囊；`href` 分支同样遵守 `disabled`。

### 5.2 纸面圆钮 `CircleButton`

- `md 44×44`、`sm 34×34`、`xs 28×28`；玻璃质感 `border 1px rgb(255 255 255/.9)`、`background rgb(var(--card-rgb)/.86)`、`box-shadow 0 4px 12px rgb(90 70 50/.08)`、`backdrop-filter blur(6px)`；`tone='ink'` 为墨色实心。
- 在 `.dock` 内由 `.dock .circle-btn` 压平为发丝边实心纸白；`ariaLabel` 必填。

### 5.3 标签 `Chip` / `.tag`

| 档 | 几何 | 用途 |
|----|------|------|
| `.chip` | `h 28`、`px 11`、`gap 5`、11px/500、999px 圆 | 列表筛选、词 chip |
| `.chip--sm` | `h 24`、`px 9`、10px | 场景大纲 hero 的分类 / 难度 / 环节数 |
| `.chip--done` | `h 22`、`px 8`、10px/600、暖桃底 + `--ember-ink` | 「题目分析完成」等既成状态 |
| `.tag` | `h 18`、`px 6`、9px/500、圆角 5px | 行内场景类别、难度、数量 |

### 5.4 对话气泡 `BubbleShell`

- 最大宽 84%，内边距 `10px 13px`、圆角 18px；两侧气泡统一带 `shadow-paper` 三层暖灰投影：对方气泡纸白 + 左下收角 7px；「我」的气泡奶油渐变 `linear-gradient(180deg, --peach-soft, --peach-tint)` + 右下收角 7px，**不用墨色**。
- 说话人标签 9.5px `--tertiary`、英文 15.5px/1.32 serif、中文译文 `mt 5 / pt 5` + 发丝线分隔 + 10.5px/1.45；「我」的译文分隔线 `rgba(107,74,52,.14)`、文字 `--peach-ink`。
- 音频入口走 `actions` 插槽，挂在气泡下方（26px 纸白圆钮 + `#i-volume` 12px），播放前后气泡高度不变；缺录音时保留禁用态（仍在无障碍树里），不让行距忽长忽短。

### 5.5 教学语义块

| 类 | 外观 | 语义 |
|----|------|------|
| `.paper-tray` | 纸白 `var(--card)`、圆角 22px、`--shadow-paper` 三层纸影 | 精学屏**唯一视觉重心层**：你问「我该怎么说」主句（24px 墨字，听 + 跟读）、你答「我可以怎么答」并列组（18px 墨字，听 + 跟读）；「对方可能这样答」与「换一种说法」一律裸纸面，按 15px → 13px、`--text-body` → `--muted` 依次递减，绝不再给第二、三档任何带底色的卡片 |
| `.alt-note` | 桃雾底 `rgb(var(--peach-tint-rgb) / 0.66)`、圆角 18px；无渐变、无余烬书脊；标题与译文 `--peach-ink`，暖色发丝线 `--peach-line` | 第三档「换一种说法」整组暖色旁注：14.5px `--text-body` 衬线正体，组内全部并列、无推荐句；只做有温度的轻脚注，不抢前两档 |
| `.alt-tag` | 9.5px/500、`--faint`、正体无底色 | 并列句行首等级标注，与句子并排；精学屏我方句全部并列同级，不再有暖底斜体的「唯一推荐句」 |

### 5.6 刻度、进度条与表单

- `TimeScale`（`.tl-scale`）：细刻度 `repeating-linear-gradient` + 每 1/sections 主刻度（`--tick`）+ 余烬指针 `.tl-mark`（1.5×25px 竖线 + 顶部 7px 倒三角，`.ruler-caret`）；进度刻度代替进度环。
- `.bar`：3px 高、圆角 2px、`--chip` 底 + `--ember` 进度（今日进度等）。
- `.field`：搜索 / 输入框 `h 42`、`px 14`、`gap 8`、999px 圆、`border 1px var(--hairline)`、`bg var(--card)`、13px，placeholder `--faint`。

### 5.7 共享外壳与状态

- `BottomSheet` / `BottomToast` / `EmptyState` / `PreparingPractice` / `PreparingState` / `Haze`：同一外观只定义一次；抽屉保留各自进出动画但共用遮罩与圆角常量。
- 状态环（`.ring-recording` / `.ring-complete` / `.mic-orb-glow*`）与 `.loading-orb`（62px 三色柔光球 + 余烬投影）属视觉基线，放 `globals.css`，不放页面内联样式。

---

## 6. 动效规范

- 只用 `transform` / `opacity`，时长 0.16–0.3s：`circle-btn:active scale(.94)`、`ink-pill:active scale(.98)`、卡片/抽屉 `fadeIn` / `slideIn` 0.3s ease-out。
- 循环动效：`audio-eq-bar`（0.9s 声波）、`recording-animation`（1.5s `pulse-ring` 1→1.1 / opacity 1→.7）、`animate-caret`（1.3s 方块呼吸，opacity .25→.85）。
- `prefers-reduced-motion: reduce` 下全部 `animation: none`，`.animate-caret` 显式 `opacity: .55`（Tailwind 的 `motion-reduce:` 生成在 utilities 层，优先级不足以覆盖放在后面的规则）。

---

## 7. 页面风格映射（16 屏）

| 屏 | 页面 | 晨光 | 雾团 / 说明 |
|----|------|------|-------------|
| 01 | 首页 | `g1` | `home`（上 600px 向下淡出）+ 封面四段渐变与涟漪 |
| 02 | 场景学习 | `g2` | `base` |
| 03 | 主题详情 | `g4` | `base` + 照片封面 |
| 04 | 场景大纲 | `g1` | `hero`（仅 hero 背后三团） |
| 05 | 示范对话 | `g2` | 无雾团，气泡直接铺在画布洗色上 |
| 06 | 逐句精学 | `g3` | `reader`（贴底 340px 向上淡出） |
| 07 | 练习 | `g1` | 无雾团 |
| 08 | AI 对话 | `g2` | 对话流不自铺底色，洗色可见 |
| 09 | 复盘 | `g4` | `ActionDock` + 唯一墨胶囊 |
| 10 | 角色选择 | `g3` | `base` |
| 11 | 开放对话 | `g4` | 对话流不加自铺底色 |
| 12 | 短语库 | `g2` | 独立纸卡 + 发丝线行，`base` |
| 13 | 短语详情 | `g1` | `detail`（两团贴左柔光） |
| 14 | 复习册 | `g3` | `base` |
| 15 | 我的 | `g4` | `home` |
| 16 | 过渡态 | `g1` | `home` + `.loading-orb` 三色柔光球 |

---

## 8. 交互模式

- **点击反馈**：按钮 `scale(.94/.98)` 后恢复；Card 不叠悬停上浮阴影（暖纸体系靠发丝线分层）。
- **选中语义**：导航仅激活项展开文字 + 墨底；角色卡暖染渐变 + 余烬描边 + 常驻 chevron；筛选 chip 用 `--chip` 或暖桃底，不新增第三套蓝紫色。
- **录音交互**：录音球余烬光环（`.ring-recording` / `.mic-orb-glow--recording`）+ 声波 `audio-eq`，危险语义由红色本身承担，不在深色蒙层上叠红光。
- **抽屉交互**：筛选 / 分析 / 提示共用 `BottomSheet` 遮罩与圆角，底部滑入，内容各自特化。

---

## 9. 硬约束（改版必守）

1. 颜色只能来自 `:root` 语义 token，组件与页面不得新增裸 `#hex` / `rgba(...)`；`tailwind.config.js` 旧色阶只减不增（由 `palette-sync.test.ts` 钉住同值）。
2. 写 `var(--x)` 前先确认它已定义；透明度必须配 `--x-rgb` 三元组与刻度内 / 方括号任意值。
3. 一屏一个墨色胶囊；余烬橙只标「现在」。
4. 「我」的气泡用奶油渐变，不用墨色；暖底引用与白纸辅助卡语义不可混用。
5. 层级靠字号 / 字族 / 发丝线，投影只有三档；`0 0 0 Npx` 是状态环不是投影。
6. 页面装配 `src/components/ui/` 原语，不内联样式串、不自定义返回按钮、不手写贴底 fixed 动作区。
7. 晨光与雾团是两层，均写在 `@layer` 外；光层 `z-0`、内容 `z-[1]`，不要让不透明容器盖住，也不要给 `ActionDock` 祖先加 `isolate`。
8. 与原型核对用**计算样式与固定数值**（`dawn.css` 的 margin/padding/height、浏览器 `getComputedStyle`），不凭肉眼判断；390 与 374 的折行差异不算样式偏差。
9. 改文件不得整份重排：本仓库混用 LF / CRLF，整份改写会让 diff 变成全文改动；改完用 `git diff --stat` 自查。

---

## 10. 文件位置与维护

### 样式与组件

- 全局 token 与视觉基线：`/src/styles/globals.css`
- Tailwind 别名：`/tailwind.config.js`
- 共享原语：`/src/components/ui/`（详见 `./ui-shared-components-v1.0.md`）
- 底部导航：`/src/components/BottomNav.tsx`；场景卡片：`/src/app/SceneCard.tsx`
- 视觉硬约束与测试：`../02-development/dev-coding-standards-v1.0.md`、`tests/unit/styles/palette-sync.test.ts`

### 原型与验证

- 原型与视觉基准：`.temp/design-demos/style-refresh/dawn/`（`dawn.css` / `dawn-all.html`）
- 逐屏对照：`.temp/compare/`（仅保留最新一轮 `latest-*`）
- 验证命令：`pnpm verify`、`pnpm check:boundary`、`node docs/tests/scripts/run-structure-tests.js`、`pnpm check:contract`、`pnpm check:review`

### 维护约定

视觉 token 与共享原语变动时，本规范与 `./ui-shared-components-v1.0.md`、`../02-development/dev-coding-standards-v1.0.md` 同批更新、同一次提交；`docs/` 只收架构与工程约定，原型稿与过程性对比图留 `.temp/`。

---

## 变更日志

| 版本 | 日期 | 说明 |
|------|------|------|
| Dawn v1（2026-12-25） | 2026-12-25 | 由蓝紫扁平 / Font Awesome / 进度环体系整体切换为 Dawn Chapter 暖纸晨光：语义 token 唯一真源、两套字族、晨光四档 + 雾团两层、共享原语与九条硬约束；按原型 15 屏计算样式逐项对齐，示例与数值全部取自 `globals.css`、`tailwind.config.js` 与 `docs/05-components` v1.109 |
| Dawn v2（2026-12-25） | 2026-12-25 | 底部导航改为真悬浮半透明玻璃：`.nav-float` 离底 14px + 安全区、`.dock` 统一 `bg rgba(255,253,250,.45)` / `blur(16px)` / `border rgba(255,255,255,.65)`、`--bottom-reserve` 纳入 14px 悬浮缝，`.bottom-fade` 改四段渐隐（底部 14px 收实遮字、胶囊区透出晨光与雾团） |
| Dawn v3（2026-12-25） | 2026-12-25 | 全站导航与操作栏统一悬浮：`ActionDock`、`test` 底栏、`InputDock`、练习页 sticky 操作栏、示范页底栏全部收口到 `.dock` + `.bottom-fade`；新增 `--bottom-dock-bottom` 管理固定悬浮栏与导航的 14px 间距，`.bottom-fade` 收进 `--float-gap`；`--bottom-reserve` 再加 8px 呼吸留白避免正文最后一行被胶囊遮挡 |
| Dawn v4（2026-12-26） | 2026-12-26 | 导航反馈：点击后即刻呈现与目标页同色温、同高度的骨架，等待结束不跳帧；服务端读失败上抛至根 `error.tsx` 的可重试失败态，不把故障翻译成「场景不存在」或空列表 |
| Dawn v4（2026-12-25） | 2026-12-25 | 悬浮胶囊新增专属 `--shadow-dock` 双层暖灰投影 + 玻璃顶边内高光，替换单层 `shadow-float`；解决离底 14px 的胶囊压在四段渐隐层上时高度感被洗白的问题，全站 `.dock` 共用 |
| Dawn v5（2026-12-26） | 2026-12-26 | 悬浮胶囊改为真正透明背景（`background: transparent` + `blur(16px)`，边界由白边与 `--shadow-dock` 定义），`.bottom-fade` 最大 alpha 从 0.96 降到 0.42；示范对话底栏改绝对定位覆盖滚动区（原型 `.dock-row`）+ 滚动内容 `pb-[104px]`，让内容从透明胶囊后穿过并淡出 |
| 文档迁址（2026-12-27） | 2026-12-27 | 由 `demands/交互风格说明文档.md` 迁至 `docs/05-components/ui-interaction-style-v1.0.md`，纳入文档中心索引；补齐元信息、文档简介与目录，修正对内文档相对路径；视觉内容不变 | AI |
| v5.2（2026-12-27） | 2026-12-27 | 逐句精学屏改为**并列同级 + 按角色分跟读资格**（用户 m02381）：移除 `.pullquote` / `.pullquote-label` 暖底斜体推荐句；「对方可能这样答」「换一种说法」「我可以怎么答」统一走发丝线并列行，每行右侧按角色渲染「只听」或「听 + 跟读」；词区改为自适应换行的圆角小卡，容纳不定数量的单词与短语；对应 `ui-shared-components` v1.133 | AI |
| v5.3（2026-12-27） | 2026-12-27 | 修正精学屏视觉重心：按「谁要说」分两档，我方要开口说的话（主句 / 换一种说法 / 我可以怎么答）统一进 `.focus-paper` 纸白发丝线层 + 17px 衬线墨字，组内仍全部并列无推荐句；对方句（对方可能这样答 / 对方说）褪为裸纸面 14px 次级字 + 小喇叭只听；`.assist-card` 与「对方说」桃色竖线停用，角色 pill 两种模式同档不作优先级暗示；对应 `ui-shared-components` v1.134 | AI |
| v5.4（2026-12-27） | 2026-12-27 | 你问屏改三级主次：`focus` 主句「我该怎么说」独占 `.focus-paper`（22px 墨字）→ `reference`「对方可能这样答」裸纸面 15px `--text-body` → `support`「换一种说法」裸纸面 13px `--muted` + 24px 轻喇叭，组内仍全部并列无推荐句；你答屏的对方句统一到 15px `reference`，「我可以怎么答」仍为唯一 `focus-paper`；对应 `ui-shared-components` v1.135 | AI |
| v5.5（2026-12-27） | 2026-12-27 | 精学屏「材质三分」回补美感、保持三级主次（用户反馈「感觉没有原来的好看」）：主句「我该怎么说」从白卡回到晨光画布（裸纸 24px / 1.24 / −0.35px 墨字）；「对方可能这样答」恢复纸白托盘 `.paper-tray`（22px 圆角 + `--shadow-paper`、15.5px 墨字、只听）；「换一种说法」整组收进 `.alt-note` 桃雾旁注（0.66 桃雾底、18px 圆角、无渐变无书脊、14.5px `--text-body`）；角色 pill 统一墨色胶囊；你答屏「对方说」恢复浅桃竖线引文（16px），「我可以怎么答」为 `.paper-tray` 18px 墨字；删除 `.focus-paper`，新增 `--peach-line` / `.paper-tray` / `.alt-note`；对应 `ui-shared-components` v1.136 | AI |
| v5.6（2026-12-27） | 2026-12-27 | 去掉精学屏左上「你问 / 你答」角色胶囊（用户 m03491）：模式由句区标题「我该怎么说 / 对方说」直接表达，顶栏只保留右上「第 x / N 句」（`justify-end`），把视觉重心完全留给主句；材质三分与三级主次不变；对应 `ui-shared-components` v1.137 | AI |
| v5.7（2026-12-27） | 2026-12-27 | 应用户要求把左上「你问 / 你答」墨色胶囊加回（用户「还是把你问跟你答加回去吧，然后还是黑色的背景」）：两种模式统一 `bg-[var(--ink)] text-[var(--on-ink)]`，右上保留「第 x / N 句」进度；材质三分与三级主次不变；对应 `ui-shared-components` v1.138 | AI |
| v5.9（2026-12-27） | 2026-12-27 | 练习页识别结果按「最近一次录音」覆盖而非追加；底部导航补「上一题」圆钮（与精学页「上一句」同款，首题禁用），移除底栏「已答对 / 已达成这一题的目标」状态文字（结论已在题内反馈卡中）；AI 对话页「目标 0 / N」触发器去底边细线 | AI |
| v5.8（2026-12-27） | 2026-12-27 | 重排你问屏三档主次为严格单调递减（用户「重点是你需说什么；然后是用户可能怎么回答；最后才是你还可以怎么回答」）：唯一 `.paper-tray` 纸白托盘 + 三层纸影挪给「我该怎么说」（24px 墨字）；「对方可能这样答」改裸纸面 15px `--text-body`；「换一种说法」改裸纸面 13px `--muted` + 轻喇叭与淡色跟读，删除 `.alt-note` 桃雾卡与 `--peach-line`；黑底「你问 / 你答」胶囊保留；对应 `ui-shared-components` v1.139 | AI |
| v5.12（2027-01-01） | 2027-01-01 | `/scene` 拆出 `scene-list` 骨架预设：分类标题（17/650）+ 横向 248×158 `bg-cover-holder` 主题封面轨，与真实 `TopicCard` 的文字/场景数/箭头坐标同源；页内骨架同步；对应 `ui-shared-components` v1.149 | AI |
| v5.11（2027-01-01） | 2027-01-01 | 修正骨架与目标页版式错位：`RouteLoading` 预设拆为 `index` / `topbar` / `topic` / `overview` / `immersive`，按真实 `PageHead` / `TopBar` / `PaperList` / `SectionHead` / `.dock.reader-dock` 与 7px 气泡收角逐项对齐；页内骨架修 `SubSceneLearnShell`、`scene/page.tsx`、`ReviewStage`；对应 `ui-shared-components` v1.148 | AI |
| v5.10（2026-12-31） | 2026-12-31 | 应用户反馈「右侧我发言的对话框也加一下阴影」：`BubbleShell` 对 `surface=user` 的学习者气泡同样输出 `shadow-paper`，示范对话右侧桃色气泡与 AI 对话页用户气泡同步获得三层纸影；对方气泡仍保留左下收角，`bubble-me` 右下收角不变；对应 `ui-shared-components` v1.147 | AI |
