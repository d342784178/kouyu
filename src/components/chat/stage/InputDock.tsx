'use client'

import type { ReactNode } from 'react'
import AudioInputBar, { type AudioInputBarProps } from '@/components/AudioInputBar'

/**
 * 输入区（L3 组合容器）。
 *
 * 第一性原理：贴底那一条在两条链路上是同一个结构——上面一行状态，下面一个输入栏。
 * 差异只有"这一行里放什么"和"输入栏要不要被替换成收束按钮"：
 *   · 自主练习：状态行是「第 N / 7 轮」+ 右侧语音通话入口；到轮次上限时输入栏
 *     整块换成「提交评测」；
 *   · AI 对话：状态行可以不传（没有轮次概念），输入栏沿用。
 *
 * 所以这里用插槽表达差异，而不是加 isPractice / showRound 之类的布尔开关：
 * 一个布尔开关今天表达"要不要显示轮次"，明天就会多出"要不要显示通话""要不要显示目标"，
 * 组件最后变成两张页面的并集，谁也说不清它到底负责什么。
 *
 * 边界：不持业务状态，不知道第几轮、不知道上限是多少——这些都算好了再传进来。
 */
export interface InputDockProps {
  /** 输入栏本体：按住说话 / 键盘输入 */
  input?: ReactNode
  /**
   * 状态行（居中）：如「第 3 / 7 轮」。
   * 不传则整行不渲染，输入区自然上移——AI 对话没有轮次概念时就是这样。
   */
  leading?: ReactNode
  /**
   * 状态行右侧的入口（如语音通话）：绝对定位在行右端。
   * 用插槽而不是布尔开关：这一行只允许"多一个入口"，不允许改变布局。
   */
  voiceEntry?: ReactNode
  /**
   * 收束提示：有值时替换输入栏本体。
   *
   * 为什么要替换而不是叠在输入栏下方：轮次到顶时输入已经不可能生效，
   * 留着输入栏等于让用户对着一个按不动的框说话。
   */
  notice?: ReactNode
  /** 直接透传给 AudioInputBar 的输入态与回调（不传 input 时生效） */
  inputBarProps?: Omit<AudioInputBarProps, 'className'>
  className?: string
}

export default function InputDock({
  input,
  leading,
  voiceEntry,
  notice,
  inputBarProps,
  className = '',
}: InputDockProps) {
  return (
    <div className={'border-t border-gray-100 px-2 py-3 pb-4 ' + className}>
      {(leading || voiceEntry) && (
        <div className="relative text-center text-xs text-gray-500 mb-3">
          {leading}
          {voiceEntry && (
            <div className="absolute right-0 -top-2">{voiceEntry}</div>
          )}
        </div>
      )}

      {notice ?? input ?? (inputBarProps ? <AudioInputBar {...inputBarProps} /> : null)}
    </div>
  )
}
