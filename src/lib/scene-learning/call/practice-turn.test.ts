import { describe, expect, it } from 'vitest'
import { PracticeTurn } from './practice-turn'
import { createConversationStore } from '../conversation/conversation-store'
import type { UtteranceAnalysis } from '@/types'

/** 默认的分析桩：不发请求、不出结论，让"没分析"与"分析失败"在测试里可区分。 */
const noAnalyze = async () => null

function makeAnalysis(userText: string): UtteranceAnalysis {
  return {
    id: 'a1',
    userText,
    semanticPass: true,
    expression: { alternatives: [], appropriate: true },
    evaluated: true,
    status: 'pass',
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function pcm(): Int16Array {
  const frame = new Int16Array(2048)
  frame.fill(1000)
  return frame
}

describe('PracticeTurn', () => {
  it('用户 final 即计一轮，7 轮触发上限', async () => {
    const turn = new PracticeTurn({ assess: async () => null, analyze: noAnalyze })

    for (let i = 0; i < 6; i++) {
      turn.recordUser({ text: 'line ' + i })
      expect(turn.getRound()).toBe(i + 1)
    }
    expect(turn.isEnded()).toBe(false)

    turn.recordUser({ text: 'last' })
    expect(turn.getRound()).toBe(7)
    expect(turn.isEnded()).toBe(true)
    expect(turn.getEndReason()).toBe('rounds')

    // P1-1：上限成立后第 8 条必须被拒绝，轮次与消息数都不能再增长。
    expect(() => turn.recordUser({ text: 'eighth' })).toThrow(/轮次上限/)
    expect(turn.getRound()).toBe(7)
    expect(turn.getMessages()).toHaveLength(7)
  })

  it('继承 store 的历史与轮次：首个回合能引用文字练习的上下文', () => {
    // 模拟页面已完成 3 轮文字练习
    const store = createConversationStore({ maxRounds: 7 })
    store.appendAssistant({ role: 'assistant', content: 'Good morning!', timestamp: 1 })
    for (let i = 1; i <= 3; i++) {
      // 计轮在 appendUser 内部完成，不再手动 incrementRound
      store.appendUser({ role: 'user', content: 'text ' + i, timestamp: i * 2 })
      store.appendAssistant({ role: 'assistant', content: 'reply ' + i, timestamp: i * 2 + 1 })
    }
    expect(store.snapshot().round).toBe(3)

    const turn = new PracticeTurn({
      store,
      assess: async () => null,
      analyze: noAnalyze,
      newId: () => 'call-1',
    })

    expect(turn.getRound()).toBe(3)
    // 通话层送入 LLM 的历史必须包含文字练习的 7 条（1 开场 + 3 组问答）
    expect(turn.getHistory()).toHaveLength(7)
    expect(turn.getHistory()[0]).toEqual({ role: 'assistant', content: 'Good morning!' })

    turn.recordUser({ text: 'voice turn', pcm: pcm() })
    expect(turn.getRound()).toBe(4)
    // 同一条消息同时进入 store 与该回合历史，不存在两份副本
    expect(store.snapshot().messages.at(-1)?.content).toBe('voice turn')
    expect(turn.getMessages()).toHaveLength(store.snapshot().messages.length)
  })

  it('store 轮次达到上限即结束，且拒绝第 8 条', () => {
    const store = createConversationStore({ maxRounds: 7 })
    for (let i = 0; i < 7; i++) {
      // 计轮在 appendUser 内部完成（round ≡ 用户发言数）
      store.appendUser({ role: 'user', content: 'u' + i, timestamp: i })
    }
    const turn = new PracticeTurn({ store, assess: async () => null, analyze: noAnalyze })
    expect(turn.isEnded()).toBe(true)
    expect(turn.getEndReason()).toBe('rounds')
    expect(() => turn.recordUser({ text: 'eighth' })).toThrow(/轮次上限/)
  })

  it('服务端 isEnd 独立触发结束', () => {
    const turn = new PracticeTurn({ assess: async () => null, analyze: noAnalyze })
    turn.recordUser({ text: 'hi' })
    turn.markServerEnd()
    expect(turn.isEnded()).toBe(true)
    expect(turn.getEndReason()).toBe('server')
  })

  it('只发起发音评估，不阻塞 recordUser', async () => {
    const assessment = deferred<{ pronunciationBasis?: 'self' } | null>()
    let assessCalls = 0

    const turn = new PracticeTurn({
      assess: () => { assessCalls += 1; return assessment.promise },
      analyze: noAnalyze,
    })

    const recorded = turn.recordUser({ text: 'hello', pcm: pcm() })
    expect(recorded.message.isAnalyzing).toBe(true)
    expect(turn.getRound()).toBe(1)
    expect(assessCalls).toBe(1)

    let settled = false
    void recorded.settled.then(() => { settled = true })
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    assessment.resolve({ pronunciationBasis: 'self' })
    const message = await recorded.settled
    expect(settled).toBe(true)
    expect(message.isAnalyzing).toBe(false)
    // 采集这一刻只做发音：文本分析要等对方回应（见下一条用例）。
    expect(message.utteranceAnalysis).toBeUndefined()
  })

  it('报告素材包含轮次、逐轮文本与评估字段', async () => {
    const turn = new PracticeTurn({
      assess: async () => ({
        pronunciation: {
          accuracyScore: 90,
          fluencyScore: 88,
          prosodyScore: 80,
          completenessScore: 100,
          pronunciationScore: 89,
          wordFeedback: [],
        },
        pronunciationBasis: 'self',
        recordingUrl: 'blob://rec',
      }),
      analyze: noAnalyze,
      now: () => 111,
      newId: (() => { let n = 0; return () => 'id' + (++n) })(),
    })

    const first = turn.recordUser({ text: 'good morning', pcm: pcm() })
    await first.settled
    const reply = turn.recordAssistant('how can I help you?')
    turn.markServerEnd()

    const report = turn.buildReport()
    expect(report.rounds).toBe(1)
    expect(report.maxRounds).toBe(7)
    expect(report.endedBy).toBe('server')
    expect(report.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(report.messages[1].id).toBe(reply.id)
    expect(report.turns).toHaveLength(1)
    expect(report.turns[0]).toMatchObject({
      round: 1,
      userMessageId: first.message.id,
      userText: 'good morning',
      assistantMessageId: reply.id,
      assistantText: 'how can I help you?',
      recordingUrl: 'blob://rec',
    })
    expect(report.turns[0].pronunciation?.pronunciationScore).toBe(89)
    // 这个桩不出结论，所以报告里没有分析；有结论时由下一条用例覆盖。
    expect(report.turns[0].utteranceAnalysis).toBeUndefined()
  })

  it('assistant 落地后自动分析上一句，并把对方回应作为判据', async () => {
    const payloads: import('../utterance-context').AnalyzeUtterancePayload[] = []
    const turn = new PracticeTurn({
      assess: async () => null,
      analyze: async (payload) => {
        payloads.push(payload)
        return makeAnalysis(payload.userText)
      },
      now: () => 1,
      newId: (() => { let n = 0; return () => 'id' + (++n) })(),
    })

    const recorded = turn.recordUser({ text: 'Give me a room.' })
    await recorded.settled
    // 采集时不得发起文本分析：那时对方还没回应，判"接没接住"没有证据。
    expect(payloads).toHaveLength(0)

    turn.recordAssistant('Sure, may I see your passport?')
    await turn.analyzeTurn(recorded.message.id)

    expect(payloads).toHaveLength(1)
    expect(payloads[0].userText).toBe('Give me a room.')
    // 对方回应必须进入载荷：这是判语义通过与否的唯一证据。
    expect(payloads[0].aiResponse).toBe('Sure, may I see your passport?')

    const stored = turn.getMessages().find((m) => m.id === recorded.message.id)
    expect(stored?.utteranceAnalysis?.evaluated).toBe(true)
    expect(stored?.utteranceAnalysis?.status).toBe('pass')
  })

  it('同一句只分析一次：重复触发复用同一请求，不重复计费', async () => {
    let calls = 0
    const turn = new PracticeTurn({
      assess: async () => null,
      analyze: async (payload) => { calls += 1; return makeAnalysis(payload.userText) },
      newId: (() => { let n = 0; return () => 'id' + (++n) })(),
    })

    const recorded = turn.recordUser({ text: 'hello' })
    await recorded.settled
    turn.recordAssistant('hi there')

    await Promise.all([
      turn.analyzeTurn(recorded.message.id),
      turn.analyzeTurn(recorded.message.id),
    ])
    // 已出结论后再触发也不再请求。
    await turn.analyzeTurn(recorded.message.id)

    expect(calls).toBe(1)
  })

  it('分析失败不写回空结论，允许后续重试', async () => {
    let calls = 0
    let succeed = false
    const turn = new PracticeTurn({
      assess: async () => null,
      analyze: async (payload) => {
        calls += 1
        return succeed ? makeAnalysis(payload.userText) : null
      },
      newId: (() => { let n = 0; return () => 'id' + (++n) })(),
    })

    const recorded = turn.recordUser({ text: 'hello' })
    await recorded.settled
    turn.recordAssistant('hi there')

    const first = await turn.analyzeTurn(recorded.message.id)
    expect(first).toBeNull()
    // 失败绝不能落一条 evaluated=false 进 store：那会让点击路径以为"已有结果"。
    expect(turn.getMessages().find((m) => m.id === recorded.message.id)?.utteranceAnalysis)
      .toBeUndefined()

    succeed = true
    const second = await turn.analyzeTurn(recorded.message.id)
    expect(second?.utteranceAnalysis?.evaluated).toBe(true)
    expect(calls).toBe(2)
  })

  it('分析结果合并进报告，且不覆盖已有的发音评估', async () => {
    const turn = new PracticeTurn({
      assess: async () => ({
        pronunciation: {
          accuracyScore: 90,
          fluencyScore: 88,
          prosodyScore: 80,
          completenessScore: 100,
          pronunciationScore: 89,
          wordFeedback: [],
        },
        pronunciationBasis: 'self',
        recordingUrl: 'blob://rec',
      }),
      analyze: async (payload) => makeAnalysis(payload.userText),
      newId: (() => { let n = 0; return () => 'id' + (++n) })(),
    })

    const recorded = turn.recordUser({ text: 'good morning', pcm: pcm() })
    await recorded.settled
    turn.recordAssistant('how can I help you?')
    await turn.analyzeTurn(recorded.message.id)

    const report = turn.buildReport()
    expect(report.turns[0].utteranceAnalysis?.evaluated).toBe(true)
    // 两条链路各写各的字段：分析回来不能把发音抹掉。
    expect(report.turns[0].pronunciation?.pronunciationScore).toBe(89)
    expect(report.turns[0].recordingUrl).toBe('blob://rec')
  })
})
