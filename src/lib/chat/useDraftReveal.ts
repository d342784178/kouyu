'use client'

/**
 * 草稿文本的推进节奏（L1）。
 *
 * 为什么不在组件里直接写定时器：
 * 1. 分层：`ChatBubble` 是 L2 语义组件，只该接"算好的数据"；30fps 的调度、可见性、动效偏好
 *    都是运行时机制，属于 L1。
 * 2. 可测：把"什么时候推进几个字"交给纯函数 `nextDraftFrame`，这里只负责时钟与生命周期。
 * 3. 正确性：后台标签页的 `setTimeout` 会被节流到 ≥1s，早晚要追几十秒；而 `requestAnimationFrame`
 *    在隐藏时本来就暂停，回到前台按积压量追赶（每帧最多 `maxStep` 个字符），不会积债。
 *
 * 输入是"目标文本"（ASR 最新局部结果），输出是"这一帧该显示的文本"。
 */
import { useEffect, useRef, useState } from 'react'
import { nextDraftFrame } from './draft-reveal'

export interface UseDraftRevealOptions {
  /** 是否启用动画；关闭时直接显示目标文本。 */
  enabled?: boolean
  /** 每帧最多推进几个字符（默认 8）。 */
  maxStep?: number
  /** 积压时希望几帧内追上（默认 6）。 */
  catchupTicks?: number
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
  const { enabled = true, maxStep = 8, catchupTicks = 6 } = options
  const reduce = usePrefersReducedMotion()
  const [shown, setShown] = useState(target)
  const shownRef = useRef(target)
  const animated = enabled && !reduce

  useEffect(() => {
    // 不做动画：首帧就显示真实文本（不要在 effect 里"迟一帧"回填）
    if (!animated) {
      shownRef.current = target
      setShown(target)
      return
    }
    if (shownRef.current === target) return

    let raf = 0
    let last = 0
    const flush = () => {
      shownRef.current = target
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

    const tick = (now: number) => {
      if (!last) last = now
      if (now - last < FRAME_MS) {
        raf = requestAnimationFrame(tick)
        return
      }
      last = now
      const frame = nextDraftFrame(shownRef.current, target, { maxStep, catchupTicks })
      shownRef.current = frame.text
      setShown(frame.text)
      if (frame.done) return
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [target, animated, maxStep, catchupTicks])

  // reduce / 关闭动画时以目标为准：避免一帧旧值
  return animated ? shown : target
}
