# 口语学习四阶段流程优化 · 原型设计 Spec（v2 · 锚定项目现有风格）

## 项目
kouyu（语习集，Next.js 14）。本轮为「AI 对话 + 复盘」相关前端改造出交互原型，供用户确认方向后再落代码。

## 风格来源（必须遵守，来自项目真实文件）
- `demands/交互风格说明文档.md` —— 色彩/字体/布局/组件/动效规范
- `tailwind.config.js` + `src/styles/globals.css` —— 实际生效的 token

| Token | 值 |
|---|---|
| Primary | #4F7CF0 |
| Primary-light | #EEF2FF |
| Secondary | #7B5FE8 |
| Tertiary | #FF7043 |
| Success | #34D399 |
| Danger | #EF4444 |
| Warning | #F59E0B |
| Info | #3B82F6 |
| Text primary / secondary / tertiary | #1F2937 / #6B7280 / #9CA3AF |
| BG secondary / card | #F5F6FA / #FFFFFF |
| Border light | #E5E7EB |
| 圆角 | 16px（rounded-card） |
| 阴影 | 0 2px 8px rgba(0,0,0,.06)（shadow-card） |
| 字体 | -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif |
| 对话气泡 | AI 左 #f3f4f6 / 用户右 #2563eb，圆角 18px，max-w 80% |
| 进度环 | 80×80，底 #e5e7eb，进度 #4F7CF0，线宽 4 |
| 底部导航 | fixed，h-16，白底，激活 text-primary |

**三方向共用以上设计系统，不引入深色底 / 暖纸底 / 杂志排版等外来风格家族。**方向差异只体现在信息架构与交互骨架。

## 受众与场景
- 口语学习者，手机端完成「逐句学习 → 练习题 → AI 对话 → 对话后复盘」四阶段。
- 核心问题：学完一段对话，学生看不懂「我哪里好、哪里要改、接下来练什么」。

## 核心信息（4 屏，三方向都要覆盖）
1. P0-2 评分展示：表现分口径 = 一次通过 fluent(1) / 提示后通过 prompted(0.6) / 未通过 failed(0) 加权；显示一次通过率与提示后通过率；发音质量不进总分。
2. P0-1 复盘反馈优先：无论分数高低，先给可操作建议（高分 polish / 低分 issue），都能看到建议内容，再决定是否重练。
3. P1-2 单句分析统一口径：每个 utterance 统一三维（表意 / 表达 / 发音）+ 来源标注（AI / 语音 / 混合），给出 betterExpression 与 alternatives。
4. P2 目标驱动对话：围绕 sceneGoal 多回合推进，QA 降级为评分量规，复盘按功能点覆盖度展示。

## 情感基调
简洁现代、场景沉浸、友好引导、即时反馈（来自风格文档 1.2）。鼓励但不虚，反馈具体到句子。

## 输出格式（三版统一）
- 单文件 HTML，React 18.3.1 + Babel 7.29.0 inline（pinned script tags + integrity）。
- 展示板：4 台手机（393×852，IosFrame 外壳）对应 4 屏；每台底部导航可切换四屏。
- Mock 数据用真实场景「酒店入住 Check-in」，不写 Lorem。
- 无装饰性配图（反馈信息本身即内容）。

## 已知约束
- P1-1「阶段1门禁」用户明确不动，原型不涉及。
- 三方向骨架/信息层级必须彼此不同，但外观同属项目设计系统。
