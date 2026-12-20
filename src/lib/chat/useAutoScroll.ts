'use client'

/**
 * 依赖变化时把对话滚到底。
 *
 * 第一性原理："滚到底"只有一种正确行为，但它有两种宿主：
 * 自主练习把列表放在一个 overflow-y-auto 的容器里（改 scrollTop），
 * AI 对话把整页交给 window（scrollIntoView 一个底部哨兵）。
 * 两页各写一种，于是"到底了吗"没有统一答案，也各自漏掉同一个边界：
 * 用户往上翻历史时，新消息不该把他拽回底部。
 *
 * 所以这里统一成一个 Hook：宿主由参数决定，行为只有一份。
 *
 * 为什么不直接在 deps 变化时无脑滚：
 * 阅读中的用户被你强行拽到底部，比"没自动滚"更烦人。判据用"是否已贴近底部"
 * （阈值内视为跟随），而不是"是否精确在底部"——像素级相等在移动端几乎测不出来。
 */
import { useEffect, useRef, type RefObject } from 'react'

/** 距底部多少像素内算"跟随中"。 */
export const STICK_THRESHOLD_PX = 64

/**
 * 是否应当跟随到底部。
 *
 * 抽成纯函数是为了让"用户正在上翻历史时不要拽他回底部"这条规则可以被单测钉死：
 * 它没有可见的 UI 表现，只能靠逻辑验证。距离用阈值而不是相等——
 * 移动端浏览器缩放、惯性滚动会让"精确在底部"几乎测不出来。
 */
export function shouldFollowBottom(input: {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
  threshold?: number
}): boolean {
  const threshold = input.threshold ?? STICK_THRESHOLD_PX
  const distance = input.scrollHeight - input.scrollTop - input.clientHeight
  // 内容比视口短时永远跟随：没有可滚的空间，就不存在"用户在看历史"。
  return distance <= threshold
}

export interface UseAutoScrollOptions {
  /**
   * 滚动宿主：默认 window（整页滚动）。
   * 传 true 等价于 window；传 false 表示把 ref 当容器自己滚。
   */
  container?: boolean
  /** 是否启用；关闭时不动滚动位置（例如录音面板展开期间）。 */
  enabled?: boolean
  /** 滚动行为；'auto' 用于首帧（无动画），'smooth' 用于新消息。 */
  behavior?: ScrollBehavior
  /**
   * 内容观察目标（仅 container 宿主）：消息、贡献卡、footer 的共同包裹层。
   * 缺省仍观察容器的 firstElementChild，再退回容器本身。
   */
  observeRef?: RefObject<HTMLElement | null>
}

/**
 * ResizeObserver 应该观察谁：优先显式内容包裹层，其次旧启发式（容器首子元素），
 * window 宿主观察 document.body。抽成纯函数，node 单测无需 DOM。
 */
export function resolveObserveTarget(input: {
  container: boolean
  observeElement: Element | null
  containerElement: Element | null
  documentBody: Element | null
}): Element | null {
  if (!input.container) return input.documentBody
  return input.observeElement
    ?? input.containerElement?.firstElementChild
    ?? input.containerElement
    ?? null
}

/**
 * @param ref 底部哨兵元素（window 宿主）或滚动容器本身（container 宿主）
 * @param deps 触发滚动的依赖，通常是 [messages, isTyping, interimText]
 */
export function useAutoScroll(
  ref: RefObject<HTMLElement | null>,
  deps: readonly unknown[],
  options: UseAutoScrollOptions = {},
): void {
  const { container = false, enabled = true, behavior = 'smooth', observeRef } = options
  /** 上一次滚动后的位置判断结果：用户是否还在跟随底部。 */
  const stickRef = useRef(true)

  // 订阅滚动：由用户行为决定下一轮要不要跟随。
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el) return
    const isContainer = container
    const target: HTMLElement | Window = isContainer ? el : window

    const compute = (): boolean => {
      if (!isContainer) {
        const doc = document.documentElement
        // window 宿主：scrollTop 由 window.scrollY 表达，clientHeight 由视口高度表达。
        return shouldFollowBottom({
          scrollHeight: doc.scrollHeight,
          scrollTop: window.scrollY,
          clientHeight: window.innerHeight,
        })
      }
      return shouldFollowBottom({
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
      })
    }

    stickRef.current = compute()
    const onScroll = (): void => {
      stickRef.current = compute()
    }
    target.addEventListener('scroll', onScroll, { passive: true })
    return () => target.removeEventListener('scroll', onScroll)
  }, [ref, container, enabled])

  useEffect(() => {
    if (!enabled) return
    const el = ref.current
    if (!el) return
    // 用户正在看历史：不打扰。等他滚回底部，下一次依赖变化才会继续跟随。
    if (!stickRef.current) return
    if (container) {
      el.scrollTo({ top: el.scrollHeight, behavior })
      return
    }
    // window 宿主：哨兵元素代表"列表末尾"，滚它等价于滚到底。
    el.scrollIntoView({ behavior, block: 'end' })
    // deps 由调用方给：Hook 无法推断"哪些状态意味着新内容"。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  // 内容在两次 deps 变化之间还会继续长高（草稿逐字出字就是这种）：只靠 deps 会等到下一个
  // chunk 才滚，最新一行先掉出视口再被"猛"拽回来。ResizeObserver 在内容高度变化时静默跟随，
  // 用 auto 而不是 smooth——每帧 smooth 会互相打断，看起来像抖动。
  useEffect(() => {
    if (!enabled) return
    const el = ref.current
    if (!el) return
    const content = resolveObserveTarget({
      container,
      observeElement: observeRef?.current ?? null,
      containerElement: el,
      documentBody: document.body,
    })
    if (!content) return
    const ro = new ResizeObserver(() => {
      if (!stickRef.current) return
      if (container) {
        el.scrollTop = el.scrollHeight
        return
      }
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' })
    })
    ro.observe(content)
    return () => ro.disconnect()
  }, [ref, container, enabled, observeRef])
}
