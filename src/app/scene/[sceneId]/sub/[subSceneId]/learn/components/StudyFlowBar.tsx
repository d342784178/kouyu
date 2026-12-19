'use client'

import { Fragment } from 'react'

/**
 * 学习页 v10 顶部流程条（纯呈现件）。
 *
 * 只画流程步骤与分段进度，不持有任何进度状态：逐句精学的当前句、示范对话的
 * 当前段都由各自页面按真实游标算好传进来。示范对话 / 逐句精学共用同一份
 * 字号、配色与 4px 分段样式，避免两页各写一套而漂移。
 */

export type StudyFlowStep = 'demo' | 'learn' | 'practice'

export type StudySegmentState = 'done' | 'current' | 'upcoming'

const STEPS: { id: StudyFlowStep; label: string }[] = [
  { id: 'demo', label: '示范对话' },
  { id: 'learn', label: '逐句精学' },
  { id: 'practice', label: '练习' },
]

const STEP_ORDER: Record<StudyFlowStep, number> = { demo: 0, learn: 1, practice: 2 }

export function FlowSteps({ current, className = '' }: { current: StudyFlowStep; className?: string }) {
  const currentIndex = STEP_ORDER[current]
  return (
    <nav aria-label="学习流程" className={`flex h-7 w-full items-center ${className}`}>
      {STEPS.map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming'
        const tone =
          state === 'current'
            ? 'bg-[#E9EEFF] px-3 font-bold text-[#3563E9]'
            : state === 'done'
              ? 'px-1 font-semibold text-[#5A6474]'
              : 'px-1 font-medium text-[#98A3B4]'
        return (
          <Fragment key={step.id}>
            {index > 0 && (
              <span aria-hidden="true" className="mx-[7px] h-px min-w-[14px] flex-1 rounded-full bg-[#DCE3EE]" />
            )}
            <span
              aria-current={state === 'current' ? 'step' : undefined}
              data-step-state={state}
              className={`inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full text-[13px] leading-none tracking-[0.01em] ${tone}`}
            >
              {step.label}
            </span>
          </Fragment>
        )
      })}
    </nav>
  )
}

export function SegmentProgress({
  states,
  label,
  valueNow,
  valueMax,
  className = '',
}: {
  states: StudySegmentState[]
  /** 无障碍说明：正在播放第几段 / 第几句，由页面按真实语义提供。 */
  label: string
  valueNow: number
  valueMax: number
  className?: string
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={valueMax}
      aria-valuenow={valueNow}
      className={`flex h-1 w-full items-center gap-1.5 ${className}`}
    >
      {states.map((state, index) => (
        <i
          key={index}
          aria-hidden="true"
          data-segment-state={state}
          className={
            'block h-1 flex-1 rounded-full ' +
            (state === 'done'
              ? 'bg-[#4F7CF0]'
              : state === 'current'
                ? 'bg-[#4F7CF0] shadow-[0_0_0_3px_rgba(79,124,240,0.10),0_0_9px_rgba(79,124,240,0.34)]'
                : 'bg-[#E4E9F2]')
          }
        />
      ))}
    </div>
  )
}
