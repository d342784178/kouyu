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
 * 页头只保留中文：面包屑为「场景 x/y / qapair 中文标题」两级，英文标题若仍需语境
 * 应放正文；四阶段轨道下方是只读二级点阵，不铺满屏、不占点击热区。
 */

export type StudyFlowStep = 'demo' | 'learn' | 'practice' | 'dialogue'

export type StudySegmentState = 'done' | 'current' | 'upcoming'

export interface StudyFlowDots {
  states: StudySegmentState[]
  /** 二级点阵下方的一行计数，例如「第 3 / 8 句」或「目标 2 / 4」。 */
  label: string
}

const STEPS: { id: StudyFlowStep; label: string }[] = [
  { id: 'demo', label: '示范对话' },
  { id: 'learn', label: '逐句精学' },
  { id: 'practice', label: '练习' },
  { id: 'dialogue', label: 'AI 对话' },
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
                  'mx-1 h-[1.5px] min-w-[16px] flex-1 rounded-full ' +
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
              {state === 'done' && <StepCheck />}
              {step.label}
            </span>
          </Fragment>
        )
      })}
    </nav>
  )
}

/**
 * 二级点阵：只读位置指示，不绑定任何点击。
 * 完成点变深、当前点拉长、未开始点浅灰；点宽固定，总数增加时也不铺满屏。
 */
export function StageDots({ states, label, className = '' }: StudyFlowDots & { className?: string }) {
  return (
    <div data-stage-dots className={`flex flex-col items-center gap-[5px] ${className}`}>
      <div aria-hidden="true" className="flex h-2 items-center justify-center gap-[9px]">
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
      <span className="text-[10.5px] font-medium leading-none tracking-[0.03em] text-[#8B97AA]">{label}</span>
    </div>
  )
}

export interface StudyFlowHeaderProps {
  current: StudyFlowStep
  /** 子场景完整名称（「中文 / English」），页头只展示中文部分。 */
  name: string
  currentIndex: number
  totalSubScenes: number
  dots?: StudyFlowDots
  onBack?: () => void
  className?: string
}

export function StudyFlowHeader({
  current,
  name,
  currentIndex,
  totalSubScenes,
  dots,
  onBack,
  className = '',
}: StudyFlowHeaderProps) {
  const [titleZh] = name.split(' / ')
  return (
    <header className={`flex-none px-5 pt-2.5 ${className}`} data-study-flow-header data-flow-current={current}>
      <div className="flex items-center gap-2.5">
        {onBack && (
          <BackButton
            onClick={onBack}
            className="!h-10 !w-10 !rounded-[13px] !border !border-[#E3E9F2] !bg-white !text-[#3A475B] !shadow-[0_2px_6px_rgba(22,35,58,0.04)] hover:!bg-[#FAFBFD]"
          />
        )}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className="shrink-0 whitespace-nowrap text-[11px] font-medium leading-none text-[#8A93A4]"
            data-flow-scene-index
          >
            场景 {currentIndex}/{totalSubScenes}
          </span>
          <span aria-hidden="true" className="shrink-0 text-[11px] leading-none text-[#C2CAD6]">
            /
          </span>
          <h1
            aria-label={titleZh}
            title={name}
            data-flow-title
            className="min-w-0 truncate text-[13.5px] font-semibold leading-[1.35] tracking-[0.005em] text-[#16233A]"
          >
            {titleZh}
          </h1>
        </div>
      </div>
      <FlowSteps current={current} className="mt-2.5" />
      <div className="relative mt-1.5 flex min-h-[22px] items-center justify-center">
        {dots && dots.states.length > 0 && <StageDots states={dots.states} label={dots.label} />}
        {/*
          AI 对话阶段把「本次目标」触发器 portal 到二级行右侧的空位。
          放在这里而不是面包屑右上：右侧触发器会压掉 qapair 中文标题；点阵居中，
          右侧 76px 的触发器与点阵互不重叠。其他阶段这块就是空位，不额外占行。
        */}
        <div
          id="sub-scene-header-slot"
          className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center"
        />
      </div>
    </header>
  )
}
