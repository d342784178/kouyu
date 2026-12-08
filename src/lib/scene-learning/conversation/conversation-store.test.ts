import { describe, expect, it, vi } from 'vitest'
import { createConversationStore } from './conversation-store'

describe('createConversationStore', () => {
  it('appendUser / appendAssistant 生成稳定 id 与时间戳并保持顺序', () => {
    const store = createConversationStore()
    const user = store.appendUser({ role: 'user', content: '你好' })
    const assistant = store.appendAssistant({ role: 'assistant', content: '你好呀' })

    expect(user.id).toBeTruthy()
    expect(user.timestamp).toBeGreaterThan(0)
    expect(assistant.role).toBe('assistant')
    expect(store.snapshot().messages.map((m) => m.content)).toEqual(['你好', '你好呀'])
    // 不变量：round ≡ 用户发言条数（assistant 不计轮）
    expect(store.snapshot().round).toBe(1)
  })

  it('append 尊重调用方传入的 id/timestamp', () => {
    const store = createConversationStore()
    const message = store.appendUser({ id: 'fixed-id', timestamp: 42, role: 'user', content: 'x' })
    expect(message.id).toBe('fixed-id')
    expect(message.timestamp).toBe(42)
  })

  it('historyForLLM 过滤空内容并裁剪为 role/content', () => {
    const store = createConversationStore({
      messages: [
        { id: '1', role: 'assistant', content: '开场' },
        { id: '2', role: 'user', content: '   ' },
        { id: '3', role: 'assistant', content: '' },
        { id: '4', role: 'user', content: ' 提问 ', timestamp: 1 },
      ].map((m, index) => ({ timestamp: m.timestamp ?? index + 1, ...m })) as never,
    })

    expect(store.historyForLLM()).toEqual([
      { role: 'assistant', content: '开场' },
      { role: 'user', content: ' 提问 ' },
    ])
  })

  it('patch 只改目标消息，旧快照保持不变', () => {
    const store = createConversationStore()
    const user = store.appendUser({ role: 'user', content: '原话' })
    const before = store.snapshot()

    store.patch(user.id, { content: '分析后', isAnalyzing: false, utteranceAnalysis: { score: 1 } as never })

    const after = store.snapshot()
    expect(after).not.toBe(before)
    expect(after.messages).not.toBe(before.messages)
    expect(before.messages[0].content).toBe('原话')
    expect(after.messages[0]).toMatchObject({ id: user.id, content: '分析后', isAnalyzing: false })
  })

  it('patch 不存在的 id 不改变快照也不通知', () => {
    const store = createConversationStore()
    const before = store.snapshot()
    const listener = vi.fn()
    store.subscribe(listener)

    store.patch('missing', { content: 'x' })

    expect(store.snapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  it('round 与用户发言数恒等，且被夹在 [0, maxRounds]', () => {
    const store = createConversationStore({ maxRounds: 3 })
    // appendUser 内部计轮：不需要调用方手动 incrementRound
    store.appendUser({ role: 'user', content: 'a' })
    expect(store.snapshot().round).toBe(1)
    expect(store.roundForRequest()).toBe(1)
    store.appendUser({ role: 'user', content: 'b' })
    expect(store.roundForRequest()).toBe(2)
    store.appendUser({ role: 'user', content: 'c' })
    expect(store.snapshot().round).toBe(3)
    // 上限是写入侧硬约束：第 4 条直接抛错，不会写进会话
    expect(() => store.appendUser({ role: 'user', content: 'd' })).toThrow(/轮次上限/)

    // assistant 不推进轮次
    store.appendAssistant({ role: 'assistant', content: 'x' })
    expect(store.snapshot().round).toBe(3)

    // round 是 user 消息条数的派生量，没有任何写入口可以绕过。
    expect(store.snapshot().round).toBe(3)
  })

  it('超过 maxRounds 的 appendUser 抛错，会话里不会多出第 8 条', () => {
    const store = createConversationStore({ maxRounds: 7 })
    for (let i = 0; i < 7; i++) store.appendUser({ role: 'user', content: 'u' + i })
    expect(store.snapshot().round).toBe(7)
    expect(() => store.appendUser({ role: 'user', content: 'eighth' })).toThrow(/轮次上限/)
    expect(store.snapshot().messages).toHaveLength(7)
    expect(store.snapshot().round).toBe(7)
  })

  it('round 不可绕过：patch 不能改 role，reset 从消息派生 round', () => {
    const store = createConversationStore({ maxRounds: 7 })
    const user = store.appendUser({ role: 'user', content: 'a' })
    // patch({role}) 必须被忽略（否则 round ≡ 用户发言数会被绕过）
    store.patch(user.id, { role: 'assistant' } as never)
    expect(store.snapshot().messages[0].role).toBe('user')
    expect(store.snapshot().round).toBe(1)

    // reset 传入 round:0 但消息里有两条 user → round 必须是 2
    store.reset({
      messages: [
        { id: 'a', role: 'user', content: 'x', timestamp: 1 },
        { id: 'b', role: 'user', content: 'y', timestamp: 2 },
      ],
      round: 0,
    } as never)
    expect(store.snapshot().round).toBe(2)
  })

  it('subscribe 在每次变更后通知，取消订阅后不再通知', () => {
    const store = createConversationStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.appendUser({ role: 'user', content: 'a' })
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    store.appendUser({ role: 'user', content: 'b' })
    // 取消订阅后不再通知：round 是派生量，不能靠 setRound 制造额外通知
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('快照在变更前保持同一引用，变更后换新引用', () => {
    const store = createConversationStore()
    const first = store.snapshot()
    expect(store.snapshot()).toBe(first)

    store.appendUser({ role: 'user', content: 'a' })
    const second = store.snapshot()
    expect(second).not.toBe(first)
    expect(store.snapshot()).toBe(second)
  })

  it('reset 恢复初始消息与轮次，默认保留 maxRounds', () => {
    const store = createConversationStore({ maxRounds: 5 })
    store.appendUser({ role: 'user', content: 'a' })

    store.reset({ messages: [] })

    expect(store.snapshot()).toEqual({ messages: [], round: 0, maxRounds: 5 })
  })
})
