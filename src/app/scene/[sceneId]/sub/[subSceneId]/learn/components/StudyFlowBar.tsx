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
    <span aria-hidden="true" className="grid h-3 w-3 shrink-0 place-items-center rounded-full bg-[#D9E5FF] text-[#3563E9]">
      <svg width="8" height="8" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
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
        const tone =
          state === 'current'
            ? 'bg-[#E9EEFF] px-2 font-bold text-[#3563E9]'
            : state === 'done'
              ? 'gap-1 px-0.5 font-semibold text-[#4A5B74]'
              : 'px-0.5 font-medium text-[#98A3B4]'
        return (
          <Fragment key={step.id}>
            {index > 0 && (
              <span
                aria-hidden="true"
                className={
                  'mx-0.5 h-[1.5px] min-w-[6px] flex-1 rounded-full ' +
                  (index <= currentIndex ? 'bg-[#A9C0F5]' : 'bg-[#D9E2EF]')
                }
              />
            )}
            <span
              aria-current={state === 'current' ? 'step' : undefined}
              data-step={step.id}
              data-step-state={state}
              className={`inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full text-[12px] leading-none tracking-[0.01em] ${tone}`}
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
    <div aria-hidden="true" data-stage-dots className={`flex h-2 items-center justify-center gap-[9px] ${className}`}>
      {states.map((state, index) => (
        <i
          key={index}
          data-dot-state={state}
          className={
            'block h-[6px] shrink-0 rounded-full transition-[width,background-color] duration-200 ' +
            (state === 'current'
              ? 'w-4 bg-[#3563E9] shadow-[0_0_0_3px_rgba(53,99,233,0.12)]'
              : state === 'done'
                ? 'w-[6px] bg-[#A9BDF0]'
                : 'w-[6px] bg-[#D7E0EE]')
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
    <header className={`flex-none px-5 pt-2.5 ${className}`} data-study-flow-header data-flow-current={current}>
      <div className="flex items-center gap-2.5">
        <BackButton
          onClick={onBack}
          className="!h-10 !w-10 !rounded-[13px] !border !border-[#E3E9F2] !bg-white !text-[#3A475B] !shadow-[0_2px_6px_rgba(22,35,58,0.04)] hover:!bg-[#FAFBFD]"
        />
        <h1
          aria-label={breadcrumbLabel}
          data-flow-breadcrumb
          className="flex min-w-0 flex-1 items-center gap-1.5"
        >
          <span
            title={subSceneZh}
            data-flow-subscene
            className={
              'min-w-0 truncate text-[11.5px] font-medium leading-none text-[#8A93A4] ' +
              (qapairZh ? 'max-w-[45%] shrink' : 'flex-1')
            }
          >
            {subSceneZh}
          </span>
          {qapairZh && (
            <>
              <span aria-hidden="true" className="shrink-0 text-[11px] leading-none text-[#C2CAD6]">
                /
              </span>
              <span
                title={qapairZh}
                data-flow-qapair
                className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-[1.35] tracking-[0.005em] text-[#16233A]"
              >
                {qapairZh}
              </span>
            </>
          )}
        </h1>
      </div>
      {/*
        四阶段轨与二级点阵合成一行（v1.82）：页头从三行压到两行，纵向省 30px，
        信息一条没少——点阵只是从「居中独占一行」挪到「轨道右端」，仍然是只读装饰。
        行高固定 30px（badge 本身 28px）：点阵传不传都不塌陷，各阶段页头等高，
        开关阶段时正文不会跳一帧。
      */}
      <div className="relative mt-1.5 flex h-[30px] items-center gap-2">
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
