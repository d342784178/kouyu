import { describe, expect, it, vi } from 'vitest'
import { createMessageSessionStore } from '@/lib/chat/message-session'
import type { UiMessage } from '@/lib/chat/types'

function makeSession(options?: { maxRounds?: number; ids?: string[] }) {
  const ids = [...(options?.ids ?? [])]
  return createMessageSessionStore<UiMessage>({
    maxRounds: options?.maxRounds,
    createId: ids.length > 0 ? () => ids.shift()! : undefined,
  })
}

describe('createMessageSessionStore（通用会话内核）', () => {
  it('round ≡ 用户发言条数：appendUser 计轮，appendAssistant 不计', () => {
    const session = makeSession()
    session.appendAssistant({ text: '开场白' })
    expect(session.snapshot().round).toBe(0)
    session.appendUser({ text: '第一句' })
    session.appendAssistant({ text: '回应' })
    expect(session.snapshot().round).toBe(1)
    session.appendUser({ text: '第二句' })
    expect(session.snapshot().round).toBe(2)
    expect(session.snapshot().messages.map((m) => m.role)).toEqual([
      'assistant', 'user', 'assistant', 'user',
    ])
  })

  it('未传 maxRounds = 不按轮次拦截（AI 对话页由完成条件管），round 如实计数', () => {
    const session = makeSession()
    for (let i = 1; i <= 12; i += 1) session.appendUser({ text: String(i) })
    expect(session.snapshot().round).toBe(12)
    expect(session.snapshot().maxRounds).toBe(Number.POSITIVE_INFINITY)
    expect(session.snapshot().messages).toHaveLength(12)
  })

  it('有限 maxRounds 是写入侧硬约束：第 max+1 条用户发言抛错，且不落库', () => {
    const session = makeSession({ maxRounds: 2 })
    session.appendUser({ text: 'a' })
    session.appendUser({ text: 'b' })
    expect(() => session.appendUser({ text: 'c' })).toThrow(RangeError)
    expect(session.snapshot().messages).toHaveLength(2)
    expect(session.snapshot().round).toBe(2)
  })

  it('patch 只改允许字段：text/tone/streaming 生效，id/role 被忽略', () => {
    const session = makeSession({ ids: ['m1'] })
    session.appendAssistant({ text: '', streaming: true })
    session.patch('m1', { text: '最终台词', streaming: false, tone: 'hint' })
    const message = session.snapshot().messages[0]
    expect(message).toMatchObject({ id: 'm1', role: 'assistant', text: '最终台词', streaming: false, tone: 'hint' })
    session.patch('m1', { id: 'hack', role: 'user' } as Partial<UiMessage>)
    expect(session.snapshot().messages[0]).toMatchObject({ id: 'm1', role: 'assistant' })
    expect(session.snapshot().round).toBe(0)
  })

  it('patch 相同值不通知；找不到 id 静默返回', () => {
    const session = makeSession({ ids: ['m1'] })
    session.appendAssistant({ text: 'x' })
    const listener = vi.fn()
    session.subscribe(listener)
    session.patch('m1', { text: 'x' })
    expect(listener).not.toHaveBeenCalled()
    session.patch('nope', { text: 'y' })
    expect(listener).not.toHaveBeenCalled()
    session.patch('m1', { text: 'z' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('removeFromTurn 原子截断：返回被删轮、round 重算、一次通知', () => {
    const session = makeSession({ maxRounds: 3 })
    session.appendUser({ text: 'a' })
    session.appendAssistant({ text: 'A' })
    session.appendUser({ text: 'b' })
    session.appendAssistant({ text: 'B' })
    const listener = vi.fn()
    session.subscribe(listener)
    const removed = session.removeFromTurn(2)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(removed?.user.text).toBe('b')
    expect(removed?.assistant?.text).toBe('B')
    expect(removed?.removed).toHaveLength(2)
    expect(removed?.roundBefore).toBe(2)
    expect(removed?.roundAfter).toBe(1)
    expect(session.snapshot().round).toBe(1)
    expect(session.snapshot().messages).toHaveLength(2)
  })

  it('removeFromTurn 越界返回 null 且不通知、不改状态', () => {
    const session = makeSession()
    session.appendUser({ text: 'a' })
    const listener = vi.fn()
    session.subscribe(listener)
    expect(session.removeFromTurn(2)).toBeNull()
    expect(session.removeFromTurn(0)).toBeNull()
    expect(listener).not.toHaveBeenCalled()
    expect(session.snapshot().messages).toHaveLength(1)
  })

  it('reset 缺省 maxRounds 时保留当前闸门，不让上限悄悄消失', () => {
    const session = makeSession({ maxRounds: 2 })
    session.appendUser({ text: 'a' })
    session.appendUser({ text: 'b' })
    session.reset({ messages: session.snapshot().messages.slice(0, 1) })
    expect(session.snapshot().maxRounds).toBe(2)
    expect(session.snapshot().round).toBe(1)
    session.appendUser({ text: 'b2' })
    expect(() => session.appendUser({ text: 'c' })).toThrow(RangeError)
  })

  it('id / timestamp 可注入；未注入时自动生成且互不相同', () => {
    const session = makeSession({ ids: ['fixed'] })
    const withId = session.appendUser({ id: 'given', text: 'a', timestamp: 123 })
    expect(withId).toMatchObject({ id: 'given', timestamp: 123 })
    const generated = session.appendAssistant({ text: 'b' })
    expect(generated.id).toBe('fixed')
    expect(typeof generated.timestamp).toBe('number')
  })

  it('退订后不再收到通知', () => {
    const session = makeSession()
    const listener = vi.fn()
    const unsubscribe = session.subscribe(listener)
    session.appendUser({ text: 'a' })
    unsubscribe()
    session.appendUser({ text: 'b' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('无写入时 snapshot 返回同一引用（useSyncExternalStore 的依据）', () => {
    const session = makeSession()
    session.appendUser({ text: 'a' })
    expect(session.snapshot()).toBe(session.snapshot())
    expect(session.snapshot().messages).toBe(session.snapshot().messages)
  })

  it('一次 append / patch / reset 各只通知一次', () => {
    const session = makeSession({ ids: ['m1'] })
    const listener = vi.fn()
    session.subscribe(listener)
    session.appendUser({ text: 'a' })
    expect(listener).toHaveBeenCalledTimes(1)
    session.appendAssistant({ text: 'b' })
    expect(listener).toHaveBeenCalledTimes(2)
    session.patch('m1', { text: 'c' })
    expect(listener).toHaveBeenCalledTimes(3)
    session.reset()
    expect(listener).toHaveBeenCalledTimes(4)
  })

  it('reset() 无参清空消息但保留当前上限', () => {
    const session = makeSession({ maxRounds: 1 })
    session.appendUser({ text: 'a' })
    session.reset()
    expect(session.snapshot().messages).toEqual([])
    expect(session.snapshot().round).toBe(0)
    expect(session.snapshot().maxRounds).toBe(1)
    session.appendUser({ text: 'b' })
    expect(() => session.appendUser({ text: 'c' })).toThrow(RangeError)
  })

  it('patch 只带 id / role 时既不生效也不通知（身份是消息不变量）', () => {
    const session = makeSession({ ids: ['m1'] })
    session.appendAssistant({ text: 'x' })
    const listener = vi.fn()
    session.subscribe(listener)
    session.patch('m1', { id: 'hack', role: 'user' } as never)
    expect(listener).not.toHaveBeenCalled()
    expect(session.snapshot().messages[0]).toMatchObject({ id: 'm1', role: 'assistant', text: 'x' })
  })
})
