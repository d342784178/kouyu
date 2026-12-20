/**
 * 自动滚动的跟随判定。
 *
 * 这条规则没有可见的 UI 表现：它只决定"新消息到达时要不要把用户拽回底部"。
 * 所以在 node 环境直接验纯函数，比挂载组件去量像素可靠得多。
 */
import { describe, it, expect } from 'vitest'
import {
  resolveObserveTarget,
  shouldFollowBottom,
  STICK_THRESHOLD_PX,
} from '@/lib/chat/useAutoScroll'

describe('shouldFollowBottom', () => {
  it('贴底时跟随', () => {
    expect(shouldFollowBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true)
  })

  it('用户上翻查看历史时不跟随（新消息不该把他拽回底部）', () => {
    expect(shouldFollowBottom({ scrollHeight: 2000, scrollTop: 200, clientHeight: 400 })).toBe(false)
  })

  it('阈值内视为跟随：像素级相等在移动端几乎测不出来', () => {
    const distance = STICK_THRESHOLD_PX - 1
    expect(
      shouldFollowBottom({ scrollHeight: 1000, scrollTop: 600 - distance, clientHeight: 400 }),
    ).toBe(true)
  })

  it('超出阈值即不跟随', () => {
    const distance = STICK_THRESHOLD_PX + 1
    expect(
      shouldFollowBottom({ scrollHeight: 1000, scrollTop: 600 - distance, clientHeight: 400 }),
    ).toBe(false)
  })

  it('内容比视口短时永远跟随：没有可滚的空间就不存在"在看历史"', () => {
    expect(shouldFollowBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 400 })).toBe(true)
  })
})

describe('resolveObserveTarget', () => {
  const fake = (name: string) => ({ name }) as unknown as Element

  it('非容器滚动（窗口滚动）观测 body：窗口 resize 不触发，文档高度变化才触发', () => {
    const body = fake('body')
    const container = fake('window')
    expect(resolveObserveTarget({
      container: false,
      containerElement: container,
      documentBody: body,
    })).toBe(body)
  })

  it('容器内部滚动优先观测稳定包装元素 observeRef，而不是随消息数量变高的滚动容器', () => {
    const observe = fake('content-wrapper')
    expect(resolveObserveTarget({
      container: true,
      observeElement: observe,
      containerElement: fake('scroll-container'),
      documentBody: fake('body'),
    })).toBe(observe)
  })

  it('没有 observeRef 时保持旧行为：首个子元素，否则滚动容器本身；不回退到 body', () => {
    const firstChild = fake('first-child')
    const container = {
      name: 'scroll-container',
      firstElementChild: firstChild,
    } as unknown as Element
    expect(resolveObserveTarget({
      container: true,
      observeElement: null,
      containerElement: container,
      documentBody: fake('body'),
    })).toBe(firstChild)
    const emptyContainer = {
      name: 'empty-container',
      firstElementChild: null,
    } as unknown as Element
    expect(resolveObserveTarget({
      container: true,
      observeElement: null,
      containerElement: emptyContainer,
      documentBody: fake('body'),
    })).toBe(emptyContainer)
  })
})
