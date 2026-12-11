'use client'

/**
 * 草稿文本的推进节奏（L1）。
 *
 * 为什么不在组件里直接写定时器：
 * 1. 分层：`ChatBubble` 是 L2 语义组件，只该接"算好的数据"；30fps 的调度、可见性、动效偏好
 *    都是运行时机制，属于 L1。
 * 2. 可测：把"这一帧推进几个字"交给纯函数 `advanceDraft`，这里只负责时钟与生命周期。
 * 3. 正确性：后台标签页的 `setTimeout` 会被节流到 ≥1s；`requestAnimationFrame` 在隐藏时
 *    本来就暂停，这里在 visibilitychange 时直接落到目标，回来不补课。
 *
 * 输入是"目标文本"（ASR 最新局部结果）与"已定稿前缀"，输出是"这一帧该显示的文本"。
 * 时钟状态（shown / carry / last）全部放在 ref：target 每来一次事件都换新字符串，
 * effect 会重跑，放进 effect 里就会被清零、每事件白弹一个字。
 */
import { useEffect, useRef, useState } from 'react'
import { advanceDraft, utf16ToCodePoints } from './draft-reveal'

export interface UseDraftRevealOptions {
  /** 是否启用动画；关闭时直接显示目标文本。 */
  enabled?: boolean
  /** 一阶时间常数（ms），默认 350。 */
  maxLatencyMs?: number
  /** 每帧最多新增几个码点，默认 6。 */
  maxStepPerFrame?: number
  /** 已定稿前缀长度（UTF-16，与 confirmedChars 同口径）。这部分直接落屏。 */
  confirmedChars?: number
}

/** 两帧之间的最小间隔：rAF 在 120Hz 屏上会跑 120 次/秒，没必要。 */
const FRAME_MS = 32

/** 系统是否要求减少动效。订阅变化，而不是只在挂载时读一次。 */
export function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduce(mq.matches)
    const onChange = (event: MediaQueryListEvent) => setReduce(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduce
}

export function useDraftReveal(target: string, options: UseDraftRevealOptions = {}): string {
  const { enabled = true, maxLatencyMs, maxStepPerFrame, confirmedChars } = options
  const reduce = usePrefersReducedMotion()
  const [shown, setShown] = useState(target)
  const shownRef = useRef(target)
  const carryRef = useRef(0)
  const lastRef = useRef(0)
  const animated = enabled && !reduce
  const settled = confirmedChars === undefined ? 0 : utf16ToCodePoints(target, confirmedChars)

  useEffect(() => {
    // 不做动画：首帧就显示真实文本（不要在 effect 里"迟一帧"回填）
    if (!animated) {
      shownRef.current = target
      carryRef.current = 0
      setShown(target)
      return
    }
    if (shownRef.current === target) return

    let raf = 0
    const flush = () => {
      shownRef.current = target
      carryRef.current = 0
      setShown(target)
    }
    // 切到后台：rAF 会停，直接落到目标，回来时不追赶
    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf)
        flush()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    lastRef.current = 0
    const tick = (now: number) => {
      if (!lastRef.current) lastRef.current = now
      const dt = now - lastRef.current
      if (dt < FRAME_MS) {
        raf = requestAnimationFrame(tick)
        return
      }
      lastRef.current = now
      const frame = advanceDraft(shownRef.current, target, dt, {
        maxLatencyMs,
        maxStepPerFrame,
        settled,
        carry: carryRef.current,
      })
      shownRef.current = frame.text
      carryRef.current = frame.carry
      setShown(frame.text)
      if (frame.done) return
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [target, animated, maxLatencyMs, maxStepPerFrame, settled])

  // reduce / 关闭动画时以目标为准：避免一帧旧值
  return animated ? shown : target
}
