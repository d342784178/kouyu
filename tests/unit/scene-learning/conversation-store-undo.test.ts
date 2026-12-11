/** ConversationStore 撤销：原子删除最后一轮，round 派生自动回退。 */
import { describe, it, expect } from 'vitest'
import {
  createConversationStore,
  type ConversationMessage,
  type ConversationMessageInput,
} from '@/lib/scene-learning/conversation/conversation-store'

function msg(id: string, role: 'user' | 'assistant', content = 'text-' + id): ConversationMessage {
  return { id, role, content, timestamp: 1 }
}

function user(id: string): ConversationMessageInput {
  return { id, role: 'user', content: 'text-' + id }
}

function assistant(id: string): ConversationMessageInput {
  return { id, role: 'assistant', content: 'text-' + id }
}

describe('removeFromTurn（任意轮次截断）', () => {
  const seed = () =>
    createConversationStore({
      messages: [
        msg('a0', 'assistant', 'opening'),
        msg('u1', 'user'),
        msg('a1', 'assistant'),
        msg('u2', 'user'),
        msg('a2', 'assistant'),
        msg('u3', 'user'),
        msg('a3', 'assistant'),
      ],
    })

  it('从第 2 轮截断：保留开场白 + 第 1 轮，round 3→1', () => {
    const store = seed()
    expect(store.snapshot().round).toBe(3)
    const removed = store.removeFromTurn(2)!
    expect(store.snapshot().messages.map((m) => m.id)).toEqual(['a0', 'u1', 'a1'])
    expect(store.snapshot().round).toBe(1)
    expect(removed.user.id).toBe('u2')
    expect(removed.removed.map((m) => m.id)).toEqual(['u2', 'a2', 'u3', 'a3'])
    expect(removed.roundAfter).toBe(1)
  })

  it('从第 1 轮截断：只剩开场白，round→0', () => {
    const store = seed()
    store.removeFromTurn(1)
    expect(store.snapshot().messages.map((m) => m.id)).toEqual(['a0'])
    expect(store.snapshot().round).toBe(0)
  })

  it('越界不产生副作用也不通知', () => {
    const store = seed()
    let notified = 0
    const unsubscribe = store.subscribe(() => { notified += 1 })
    expect(store.removeFromTurn(4)).toBeNull()
    expect(store.removeFromTurn(0)).toBeNull()
    expect(notified).toBe(0)
    expect(store.snapshot().round).toBe(3)
    unsubscribe()
  })

  it('截断后可以继续追加新轮次，round 接着涨（不是回退后卡住）', () => {
    const store = seed()
    store.removeFromTurn(2)
    store.appendUser(user('u2b'))
    store.appendAssistant(assistant('a2b'))
    expect(store.snapshot().round).toBe(2)
    expect(store.snapshot().messages.map((m) => m.id).slice(-2)).toEqual(['u2b', 'a2b'])
  })

  it('removeLastTurn 等价于 removeFromTurn(round)', () => {
    const a = seed()
    const b = seed()
    const viaLast = a.removeLastTurn()!
    const viaIndex = b.removeFromTurn(b.snapshot().round)!
    expect(a.snapshot().messages.map((m) => m.id)).toEqual(b.snapshot().messages.map((m) => m.id))
    expect(viaLast.removed.map((m) => m.id)).toEqual(viaIndex.removed.map((m) => m.id))
  })
})

describe('removeLastTurn / peekLastTurn', () => {
  it('开场白 + 两轮：只删最后一轮，round 3→2（开场白不计轮）', () => {
    const store = createConversationStore({
      messages: [
        msg('a0', 'assistant', 'opening'),
        msg('u1', 'user'),
        msg('a1', 'assistant'),
        msg('u2', 'user'),
        msg('a2', 'assistant'),
      ],
    })
    expect(store.snapshot().round).toBe(2)
    const removed = store.removeLastTurn()!
    expect(removed.user.id).toBe('u2')
    expect(removed.assistant?.id).toBe('a2')
    expect(removed.removed.map((m) => m.id)).toEqual(['u2', 'a2'])
    expect(removed.roundBefore).toBe(2)
    expect(removed.roundAfter).toBe(1)
    expect(store.snapshot().messages.map((m) => m.id)).toEqual(['a0', 'u1', 'a1'])
    expect(store.snapshot().round).toBe(1)
  })

  it('只有开场白：返回 null 且不通知订阅者', () => {
    const store = createConversationStore({ messages: [msg('a0', 'assistant')] })
    let calls = 0
    store.subscribe(() => { calls += 1 })
    const before = store.snapshot()
    expect(store.removeLastTurn()).toBeNull()
    expect(calls).toBe(0)
    expect(store.snapshot()).toBe(before)
  })

  it('最后是 user 没有 assistant：删除 user，round 正确', () => {
    const store = createConversationStore({
      messages: [msg('a0', 'assistant'), msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user')],
    })
    const removed = store.removeLastTurn()!
    expect(removed.assistant).toBeUndefined()
    expect(removed.removed.map((m) => m.id)).toEqual(['u2'])
    expect(store.snapshot().round).toBe(1)
  })

  it('原子提交：只 emit 一次', () => {
    const store = createConversationStore({
      messages: [msg('a0', 'assistant'), msg('u1', 'user'), msg('a1', 'assistant')],
    })
    let calls = 0
    store.subscribe(() => { calls += 1 })
    store.removeLastTurn()
    expect(calls).toBe(1)
  })

  it('删除后 appendUser 重新可用（上限闸门随 round 下降解除）', () => {
    const store = createConversationStore({ maxRounds: 2, messages: [msg('a0', 'assistant')] })
    store.appendUser(user('u1'))
    store.appendUser(user('u2'))
    expect(() => store.appendUser(user('u3'))).toThrow(RangeError)
    store.removeLastTurn()
    expect(() => store.appendUser(user('u3'))).not.toThrow()
    expect(store.snapshot().round).toBe(2)
  })

  it('peekLastTurn 不 emit、不改变快照引用', () => {
    const store = createConversationStore({
      messages: [msg('a0', 'assistant'), msg('u1', 'user'), msg('a1', 'assistant')],
    })
    let calls = 0
    store.subscribe(() => { calls += 1 })
    const before = store.snapshot()
    const peek = store.peekLastTurn()!
    expect(peek.user.id).toBe('u1')
    expect(peek.assistant?.id).toBe('a1')
    expect(calls).toBe(0)
    expect(store.snapshot()).toBe(before)
  })
})
