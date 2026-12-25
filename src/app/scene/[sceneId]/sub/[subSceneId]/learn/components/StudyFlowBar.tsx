'use client'

import { Fragment } from 'react'
import BackButton from '@/components/ui/BackButton'

/**
 * 学习流程的统一页头（纯呈现件）。
 *
 * 第一性原理：四个阶段（示范对话 → 逐句精学 → 练习 → AI 对话）讲的是同一条
 * 学习路线，页头只能有一份视觉与语义。进度状态归各阶段所有，由调用方按真实游标
 * 算好传进来；本文件不持业务状态、不发请求、不绑定二级点阵的点击。
 *
 * 页头只保留中文：面包屑为「子场景中文 / qapair 中文」两级，英文名只留在 title
 * 属性里，不进入可见文案；四阶段轨道右端是同行的只读点阵，没有计数副标题。
 *
 * 返回键的去向由调用方注入 `onBack`（各页面 / 阶段统一用 L1 `useHistoryBack()`
 * 取回浏览器回退）：一级导航（阶段跳转）本来就压在浏览器历史里，二级导航
 * （句 / 题 / 轮 / 段）不进历史，二级不在第一页时由 `useBackGuard` 拦截并弹确认框。
 * 本文件是 L2 纯呈现件，不直接触碰 `window.history`。
 */

export type StudyFlowStep = 'demo' | 'learn' | 'practice' | 'dialogue'

export type StudySegmentState = 'done' | 'current' | 'upcoming'

export interface StudyFlowDots {
  states: StudySegmentState[]
}

/**
 * `short` 是窄屏档位的标签：页头第二行要同时放「四阶段 + 右端点阵/覆盖触发器」，
 * 320–390 宽下全称放不进去（对话阶段需要 267 + 76 + 48 = 391px）。阶段名比
 * 触发器更重要——触发器只是入口，阶段名是导航——所以窄屏先缩标签、再收勾选，
 * 而不是让触发器压在标签上。断点写在类名里（`max-[389px]` / `max-[359px]`），
 * 不引入 JS 测量，SSR 与首帧一致。
 */
const STEPS: { id: StudyFlowStep; label: string; short: string }[] = [
  { id: 'demo', label: '示范对话', short: '示范' },
  { id: 'learn', label: '逐句精学', short: '精学' },
  { id: 'practice', label: '练习', short: '练习' },
  { id: 'dialogue', label: 'AI 对话', short: 'AI 对话' },
]

const STEP_ORDER: Record<StudyFlowStep, number> = { demo: 0, learn: 1, practice: 2, dialogue: 3 }

function StepCheck() {
  return (
    <span aria-hidden="true" className="text-ok">
      <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="m2 6.2 2.5 2.4L10 3" />
      </svg>
    </span>
  )
}

export function FlowSteps({ current, className = '' }: { current: StudyFlowStep; className?: string }) {
  const currentIndex = STEP_ORDER[current]
  return (
    <nav aria-label="学习流程" className={`flex h-7 w-full items-center ${className}`} data-study-flow-steps>
      {STEPS.map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming'
        // 当前阶段 = 奶油 chip（原型 .rail-stages .stage.current：chip 底 + 墨字 + 650 字重 + 7px 圆角）。
        // 这里刻意不用墨色胶囊：页头与正文里的墨色胶囊是「主行动」，阶段标签只是位置指示，
        // 两处都用墨胶囊会让「现在在哪」和「现在该做什么」看起来同级。
        const tone =
          state === 'current'
            ? 'rounded-[7px] bg-[var(--chip)] px-[7px] py-1 text-[var(--ink)] [font-weight:650]'
            : state === 'done'
              ? 'gap-1 px-0 text-[var(--muted)] [font-weight:550]'
              : 'px-0 text-[var(--faint)] [font-weight:550]'
        return (
          <Fragment key={step.id}>
            {index > 0 && (
              <span
                aria-hidden="true"
                className={
                  'h-px min-w-[5px] flex-1 ' +
                  (index <= currentIndex ? 'bg-[var(--tick)]' : 'bg-[var(--hairline)]')
                }
              />
            )}
            <span
              aria-current={state === 'current' ? 'step' : undefined}
              data-step={step.id}
              data-step-state={state}
              className={`inline-flex h-[24px] shrink-0 items-center justify-center whitespace-nowrap text-[10.5px] leading-none transition-colors ${tone}`}
            >
              {/* 最窄档位（≤359px）连勾选一起收：320 下点阵/触发器仍要完整可见 */}
              {state === 'done' && (
                <span className="max-[359px]:hidden">
                  <StepCheck />
                </span>
              )}
              <span className="max-[389px]:hidden">{step.label}</span>
              <span className="hidden max-[389px]:inline">{step.short}</span>
            </span>
          </Fragment>
        )
      })}
    </nav>
  )
}

/**
 * 二级点阵：只读位置指示，不绑定任何点击，也不显示计数副标题。
 * 完成点变浅蓝、当前点拉长、未开始点浅灰；点宽固定，总数增加时也不铺满屏。
 */
export function StageDots({ states, className = '' }: StudyFlowDots & { className?: string }) {
  return (
    /* 原型 `.mini-dots`：4px 圆点、间距 3px、左距 7px；未到 `.tick` 半透明，当前余烬色。
       早前做成 6px 胶囊 + 16px 长条，等于把「装饰点阵」画成了第二种进度条。 */
    <div aria-hidden="true" data-stage-dots className={`ml-[7px] flex items-center justify-center gap-[3px] ${className}`}>
      {states.map((state, index) => (
        <i
          key={index}
          data-dot-state={state}
          className={
            'block h-1 w-1 shrink-0 rounded-full transition-colors duration-200 ' +
            (state === 'current' ? 'bg-[var(--ember)]' : 'bg-[var(--tick)] opacity-50')
          }
        />
      ))}
    </div>
  )
}

export interface StudyFlowHeaderProps {
  current: StudyFlowStep
  /** 子场景完整名称（「中文 / English」），页头只展示中文部分。 */
  subSceneName: string
  /** 当前问答对的中文标题（`qa_pairs.trigger_text_cn`）；空串时只显示子场景。 */
  qapairTitle: string
  dots?: StudyFlowDots
  /** 返回键的导航回调；由页面 / 阶段从 L1 `useHistoryBack()` 取回后注入。 */
  onBack: () => void
  className?: string
}

export function StudyFlowHeader({
  current,
  subSceneName,
  qapairTitle,
  dots,
  onBack,
  className = '',
}: StudyFlowHeaderProps) {
  const [subSceneZh] = subSceneName.split(' / ')
  const qapairZh = qapairTitle.trim()
  const breadcrumbLabel = qapairZh ? `${subSceneZh} / ${qapairZh}` : subSceneZh
  return (
    <header className={`flex-none px-4 pt-[10px] pb-1 ${className}`} data-study-flow-header data-flow-current={current}>
      {/*
        层级改造：两行面包屑（子场景 11.5px 灰 + qapair 13.5px 粗黑）在 390 宽下
        会互相抢行，同名内容在正文里还会再出现一次，视觉上头重脚轻。
        现在借 TopBar 的语法——子场景降为一行 kicker（10px muted），
        qapair 升为衬线标题（15px）——两者不再竞争，正文里的大字仍是主角。
        分隔斜杠保留在无障碍文本里（读屏仍读成「子场景 / 句子」）。
      */}
      {/* 两列而不是三列：原型 `.rail-crumb` 是 `34px 1fr`，中间那一列要能把
          「子场景 / 当前句子」一整行放下（实测占 306px）。留一个空的 44px 右列会
          把它压到 254px，两段都被截成省略号——那正是原型没有的形态。 */}
      <div className="grid grid-cols-[44px_1fr] items-center gap-2">
        <div className="flex items-center">
          <BackButton onClick={onBack} size="sm" />
        </div>
        {/*
          原型 06 屏（精学）的页头是一行「子场景 / 当前句子」，两段都是 10pt：
          子场景 `--secondary`（.rail-crumb span）、句子 10.5/600 墨色（.rail-crumb b）。
          我们早前把它做成了「10px 灰 kicker + 17px 衬线标题」两行，字号大一档半、
          还占掉 17px 纵向空间——正文的 22px 主句才是主角，页头不该和它抢。
        */}
        <h1 aria-label={breadcrumbLabel} data-flow-breadcrumb className="min-w-0 text-center">
          <span className="flex min-w-0 items-baseline justify-center gap-1">
            <span title={subSceneZh} data-flow-subscene className="min-w-0 truncate text-[10px] leading-[1.4] text-[var(--muted)]">
              {subSceneZh}
            </span>
            {qapairZh ? (
              <>
                <i aria-hidden className="not-italic text-[10px] text-[var(--faint)]">
                  /
                </i>
                <b
                  title={qapairZh}
                  data-flow-qapair
                  className="min-w-0 truncate text-[10.5px] font-semibold leading-[1.4] text-[var(--ink)]"
                >
                  {qapairZh}
                </b>
              </>
            ) : null}
          </span>
        </h1>
      </div>
      {/*
        四阶段轨与二级点阵合成一行（v1.82）：页头从三行压到两行，纵向省 30px，
        信息一条没少——点阵只是从「居中独占一行」挪到「轨道右端」，仍然是只读装饰。
        行高固定 30px（badge 本身 28px）：点阵传不传都不塌陷，各阶段页头等高，
        开关阶段时正文不会跳一帧。
      */}
      <div className="relative mt-[3px] flex h-[30px] items-center gap-1">
        <FlowSteps current={current} className="min-w-0 flex-1" />
        {dots && dots.states.length > 0 && <StageDots states={dots.states} className="shrink-0" />}
        {/*
          AI 对话阶段把「本次目标」触发器 portal 到这一行最右端。
          它是**流内**元素而不是绝对定位：绝对定位会盖住最后一个阶段名（实测「AI 对话」
          被 76px 的触发器压掉），流内则让 `FlowSteps` 自然让位——该阶段不传 dots，
          点阵那一份空间正好换给它，390 宽下四个阶段名与触发器仍能同排。
        */}
        <div id="sub-scene-header-slot" className="flex shrink-0 items-center" />
      </div>
    </header>
  )
}
