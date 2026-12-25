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
   * 状态行右侧的入口（如语音通话）。
   * 用插槽而不是布尔开关：这一行只允许"多一个入口"，不允许改变布局。
   */
  voiceEntry?: ReactNode
  /**
   * 贴在输入栏左侧的圆钮（如「进通话」）。
   *
   * 与 voiceEntry 的分工：voiceEntry 是**状态行右上角**的轻入口，属于这一行文字；
   * leadingAction 是**输入栏内部**的一枚 44px 圆钮，与右侧那颗「改用打字」同规格，
   * 组成原型里 [通话][麦克风胶囊][键盘] 的三段式 dock。
   * 两者不能合并：一个是"这一屏还能做什么"，另一个是"怎么说话"。
   */
  leadingAction?: ReactNode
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
  leadingAction,
  notice,
  inputBarProps,
  className = '',
}: InputDockProps) {
  return (
    <div className={'px-4 pb-[14px] pt-2 ' + className}>
      {(leading || voiceEntry) && (
        // 状态行居中：轮次是「整屏的进度」，不是左对齐的标签。右侧入口用绝对定位，
        // 这样它不会挤占居中位置——一旦改成 flex 两列，轮次就被推到左边去了。
        <div className="relative mb-3 text-center text-[11.5px] text-[var(--muted)]">
          <div className="min-w-0 truncate">{leading}</div>
          {voiceEntry && <div className="absolute -top-2 right-0">{voiceEntry}</div>}
        </div>
      )}

      {/* dock 是原型里那条 62px 高的悬浮胶囊：6px 内边距 + 50px 内芯，
          一层半透明白边 + 12px 背景模糊。收束态（notice）不套这个壳——
          提交评测那块要放两段文字和按钮，塞进 62px 会把说明挤没。 */}
      <div
        className={
          notice
            ? 'rounded-[24px] bg-[var(--card)] p-1.5 shadow-float'
            : 'dock relative flex h-[62px] items-center gap-1.5 rounded-full border border-white/[.92] bg-[rgba(255,253,250,.92)] p-1.5 shadow-float backdrop-blur-[12px]'
        }
      >
        {!notice && leadingAction && <div className="shrink-0">{leadingAction}</div>}
        <div className={notice ? '' : 'min-w-0 flex-1'}>
          {notice ?? input ?? (inputBarProps ? <AudioInputBar {...inputBarProps} /> : null)}
        </div>
      </div>
    </div>
  )
}
