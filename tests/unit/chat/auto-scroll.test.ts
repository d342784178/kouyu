/**
 * 自动滚动的跟随判定。
 *
 * 这条规则没有可见的 UI 表现：它只决定"新消息到达时要不要把用户拽回底部"。
 * 所以在 node 环境直接验纯函数，比挂载组件去量像素可靠得多。
 */
import { describe, it, expect } from 'vitest'
import { shouldFollowBottom, STICK_THRESHOLD_PX } from '@/lib/chat/useAutoScroll'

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
