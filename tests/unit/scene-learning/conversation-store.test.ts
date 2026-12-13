/**
 * ConversationStore 不变量测试。
 *
 * 为什么这个文件必须存在：store 是「7 轮上限」的最后一道防线，而此前它只有
 * 页面层 E2E 间接覆盖——E2E 只会在"用户真的点了 8 次"时暴露问题，而 store 被
 * 改坏（比如把 throw 改成 return false、或让 patch 能改 role）时，页面根本不会报错，
 * 只是从某一天开始悄悄多聊一轮、或者 round 与实际发言脱节。所以这里钉的不是
 * 实现细节，而是四条不变量本身；注释里写的规则一旦与这里冲突，是注释该改。
 *
 * 四条不变量（与 conversation-store.ts 顶部注释一一对应）：
 *   1. round ≡ user 发言条数，且夹在 [0, maxRounds]；
 *   2. 上限是写入侧硬约束：第 maxRounds+1 条用户发言抛 RangeError，不是静默丢弃；
 *   3. patch 不能改 id 与 role（否则 round 的不变量会被 patch({role}) 绕过）；
 *   4. 无变化的 patch 必须不产生新快照（useSyncExternalStore 依赖引用稳定，
 *      每次渲染返回新对象会让 React 判定"变了"并无限重渲染）。
 *
 * 全部用例只碰 store：不渲染 React、不联网、不碰 DOM。
 */
import { describe, it, expect } from 'vitest'
import {
  createConversationStore,
  DEFAULT_MAX_ROUNDS,
  type ConversationMessage,
  type ConversationMessageInput,
} from '@/lib/scene-learning/conversation/conversation-store'

/** 造一条消息；id 显式给定，避免测试依赖 randomUUID 的可读性。 */
function msg(
  id: string,
  role: 'user' | 'assistant',
  content = `text-${id}`,
): ConversationMessage {
  return { id, role, content, timestamp: 1 }
}

function userInput(id: string, content?: string): ConversationMessageInput {
  return { id, role: 'user', content: content ?? `text-${id}` }
}

function assistantInput(id: string, content?: string): ConversationMessageInput {
  return { id, role: 'assistant', content: content ?? `text-${id}` }
}

/** 数一个监听器的调用次数；用来断言"有没有真的提交新快照"。 */
function countingListener() {
  const counter = { calls: 0 }
  return {
    counter,
    listener: () => {
      counter.calls += 1
    },
  }
}

describe('不变量 1：round 是 messages 的派生量', () => {
  it('每追加一条用户发言，round 加一；assistant 不计轮', () => {
    const store = createConversationStore()
    expect(store.snapshot().round).toBe(0)

    store.appendUser(userInput('u1'))
    expect(store.snapshot().round).toBe(1)

    store.appendAssistant(assistantInput('a1'))
    expect(store.snapshot().round).toBe(1)

    store.appendUser(userInput('u2'))
    expect(store.snapshot().round).toBe(2)
  })

  it('初始 messages 里的用户发言同样计入 round（开场白是 assistant，不计轮）', () => {
    const store = createConversationStore({
      messages: [msg('a0', 'assistant', '开场白'), msg('u1', 'user'), msg('a1', 'assistant')],
    })
    expect(store.snapshot().round).toBe(1)
  })

  it('round 被夹在 maxRounds：历史里用户发言多于上限时不会溢出上限', () => {
    const messages = Array.from({ length: 10 }, (_, i) => msg(`u${i}`, 'user'))
    const store = createConversationStore({ messages, maxRounds: 3 })
    expect(store.snapshot().round).toBe(3)
    // 消息本身不被裁剪：裁剪历史会让已经发生过的对话凭空消失。
    expect(store.snapshot().messages).toHaveLength(10)
  })

  it('maxRounds 非法（0 / NaN）时回落到默认 7 轮，而不是"永不放行"或"永不封顶"', () => {
    expect(createConversationStore({ maxRounds: 0 }).snapshot().maxRounds).toBe(DEFAULT_MAX_ROUNDS)
    expect(createConversationStore({ maxRounds: Number.NaN }).snapshot().maxRounds).toBe(DEFAULT_MAX_ROUNDS)
    expect(DEFAULT_MAX_ROUNDS).toBe(7)
  })

  it('maxRounds 为 (0,1) 的小数时向上取到 1 轮，而不是先 trunc 成 0 把闸门关掉', () => {
    const store = createConversationStore({ maxRounds: 0.5 })
    expect(store.snapshot().maxRounds).toBe(1)
    store.appendUser(userInput('u1'))
    expect(() => store.appendUser(userInput('u2'))).toThrow(RangeError)
  })
})

describe('不变量 2：轮次上限是写入侧硬约束', () => {
  it('第 maxRounds+1 条用户发言抛 RangeError', () => {
    const store = createConversationStore({ maxRounds: 2 })
    store.appendUser(userInput('u1'))
    store.appendUser(userInput('u2'))
    expect(store.snapshot().round).toBe(2)

    // 必须是异常而不是"返回 false"或静默丢：静默丢会让调用方以为这句已经进会话，
    // 后面还照常发请求、照常渲染"我说了这句"，用户看到的与实际保存的就不一致了。
    expect(() => store.appendUser(userInput('u3'))).toThrow(RangeError)
    expect(() => store.appendUser(userInput('u4'))).toThrow(/轮次上限/)
  })

  it('抛错后状态没有任何变化（不能"先写入再校验"）', () => {
    const store = createConversationStore({ maxRounds: 1 })
    store.appendUser(userInput('u1'))
    const before = store.snapshot()
    expect(() => store.appendUser(userInput('u2'))).toThrow(RangeError)
    const after = store.snapshot()
    expect(after).toBe(before)                       // 引用不变：没有提交新快照
    expect(after.messages).toHaveLength(1)           // 越界的那条没有被写进去
    expect(after.round).toBe(1)
  })

  it('上限只管用户发言，assistant 回复不受限（否则答完最后一句就收不到回复）', () => {
    const store = createConversationStore({ maxRounds: 1 })
    store.appendUser(userInput('u1'))
    expect(() => store.appendAssistant(assistantInput('a1'))).not.toThrow()
    expect(() => store.appendAssistant(assistantInput('a2'))).not.toThrow()
    expect(store.snapshot().messages).toHaveLength(3)
    expect(store.snapshot().round).toBe(1)
  })

  it('roundForRequest 在 0 轮时返回 1，之后就等于 round（不额外 +1）', () => {
    const store = createConversationStore()
    // 未发言时请求仍要带第 1 轮；发言后 state.round 就是本轮序号，
    // 再 +1 会让服务端以为少了一轮，7 轮上限提前触发（只能聊 6 轮）。
    expect(store.roundForRequest()).toBe(1)
    store.appendUser(userInput('u1'))
    expect(store.roundForRequest()).toBe(1)
    store.appendUser(userInput('u2'))
    expect(store.roundForRequest()).toBe(2)
  })
})

describe('不变量 3：patch 不能改 id 与 role', () => {
  it('patch({ role }) 被丢弃：role 不变，round 也不变', () => {
    const store = createConversationStore()
    store.appendAssistant(assistantInput('a1'))
    store.appendUser(userInput('u1'))
    const before = store.snapshot()

    // 这正是"通过 patch 绕过轮次上限"的堵口：若能把 assistant 改成 user，
    // 就能在不动 round 的前提下把发言条数堆过上限，闸门形同不存在。
    store.patch('a1', { role: 'user' })

    const after = store.snapshot()
    const patched = after.messages.find((m) => m.id === 'a1')
    expect(patched?.role).toBe('assistant')
    expect(after.round).toBe(1)
    // 这次 patch 什么都没改，所以不该产生新快照。
    expect(after).toBe(before)
  })

  it('patch({ id }) 被丢弃：历史引用不会失效', () => {
    const store = createConversationStore()
    store.appendUser(userInput('u1'))
    store.patch('u1', { id: 'renamed' })
    const snapshot = store.snapshot()
    expect(snapshot.messages[0].id).toBe('u1')
    expect(snapshot.messages.find((m) => m.id === 'renamed')).toBeUndefined()
  })

  it('patch 的非身份字段照常生效，且不影响 round', () => {
    const store = createConversationStore()
    store.appendAssistant(assistantInput('a1'))
    store.appendUser(userInput('u1'))

    store.patch('a1', { content: '改过的回复', audioUrl: '/a.mp3' })

    const patched = store.snapshot().messages.find((m) => m.id === 'a1')
    expect(patched?.content).toBe('改过的回复')
    expect(patched?.audioUrl).toBe('/a.mp3')
    expect(store.snapshot().round).toBe(1)
  })
})

describe('不变量 4：无变化的写入不产生新快照', () => {
  it('patch 找不到 id 时静默返回、不通知订阅者', () => {
    const store = createConversationStore()
    store.appendAssistant(assistantInput('a1'))
    const { counter, listener } = countingListener()
    const unsubscribe = store.subscribe(listener)
    const before = store.snapshot()

    // 静默而不是抛错：patch 的典型时机是"异步结果落地"，此时消息可能已被 reset 掉；
    // 抛错会让一个迟到的 onSegments 回调炸掉整条链路（这正是 F1 的隐性故障）。
    expect(() => store.patch('not-exist', { content: 'x' })).not.toThrow()
    expect(counter.calls).toBe(0)
    expect(store.snapshot()).toBe(before)

    unsubscribe()
    // 退订之后不再被通知：泄漏的监听器会在每次提交时重复执行副作用。
    store.appendUser(userInput('u1'))
    expect(counter.calls).toBe(0)
  })

  it('patch 写入值与原值全等时不提交快照（引用必须稳定）', () => {
    const store = createConversationStore()
    store.appendAssistant(assistantInput('a1', '同一句话'))
    const { counter, listener } = countingListener()
    const unsubscribe = store.subscribe(listener)
    const before = store.snapshot()

    // useSyncExternalStore 用 Object.is 比较快照引用；每次返回新对象会让 React
    // 判定"变了"，轻则白渲染，重则 getSnapshot 与渲染互相触发形成死循环。
    store.patch('a1', { content: '同一句话' })
    store.patch('a1', { isAnalyzing: undefined })   // undefined === undefined 也算全等
    store.patch('a1', { role: 'assistant' })

    expect(counter.calls).toBe(0)
    expect(store.snapshot()).toBe(before)
    unsubscribe()
  })

  it('patch 真的改了值时才通知一次（订阅者不能收到重复/遗漏通知）', () => {
    const store = createConversationStore()
    store.appendAssistant(assistantInput('a1', '原文'))
    const { counter, listener } = countingListener()
    const unsubscribe = store.subscribe(listener)

    store.patch('a1', { content: '新文' })
    expect(counter.calls).toBe(1)
    // append 也通知；清点总数确认没有"一次写入通知两次"。
    store.appendUser(userInput('u1'))
    expect(counter.calls).toBe(2)
    unsubscribe()
  })
})

describe('边界：historyForLLM 与 reset', () => {
  it('historyForLLM 过滤空白 content，但保留消息本身', () => {
    const store = createConversationStore({
      messages: [
        msg('a0', 'assistant', '开场白'),
        msg('u1', 'user', '   '),        // 纯空格：来自识别失败时的空草稿
        msg('a1', 'assistant', ''),      // 空串：流式占位
        msg('u2', 'user', '真实发言'),
      ],
    })
    // 空 content 发给 LLM 会被当成"用户说了句空白"，既浪费 token 也可能让模型
    // 顺着空话继续，所以历史必须过滤；但过滤只作用于这份视图，快照里仍在。
    expect(store.historyForLLM()).toEqual([
      { role: 'assistant', content: '开场白' },
      { role: 'user', content: '真实发言' },
    ])
    expect(store.snapshot().messages).toHaveLength(4)
  })

  it('reset 之后 round 按新 messages 重新派生，maxRounds 沿用上一次', () => {
    const store = createConversationStore({ maxRounds: 3 })
    store.appendUser(userInput('u1'))
    store.appendUser(userInput('u2'))
    expect(store.snapshot().round).toBe(2)

    store.reset({ messages: [msg('a0', 'assistant', '新一轮开场')] })
    expect(store.snapshot().round).toBe(0)
    expect(store.snapshot().messages).toHaveLength(1)
    // 沿用 maxRounds：reset 只换内容不该顺手放宽闸门，否则上一轮的配置会被悄悄改掉。
    expect(store.snapshot().maxRounds).toBe(3)

    store.reset()
    expect(store.snapshot().round).toBe(0)
    expect(store.snapshot().messages).toHaveLength(0)
    expect(store.snapshot().maxRounds).toBe(3)
  })

  it('reset 可以显式改写 maxRounds，并立即重新夹紧 round', () => {
    const store = createConversationStore({ maxRounds: 7 })
    store.reset({
      messages: [msg('u1', 'user'), msg('u2', 'user'), msg('u3', 'user')],
      maxRounds: 2,
    })
    expect(store.snapshot().maxRounds).toBe(2)
    expect(store.snapshot().round).toBe(2)
    // 新上限立刻生效：第 3 条用户发言就该被挡住。
    expect(() => store.appendUser(userInput('u4'))).toThrow(RangeError)
  })

  it('reset 会通知订阅者（页面要立刻清屏）', () => {
    const store = createConversationStore()
    store.appendUser(userInput('u1'))
    const { counter, listener } = countingListener()
    const unsubscribe = store.subscribe(listener)
    store.reset()
    expect(counter.calls).toBe(1)
    unsubscribe()
  })
})
