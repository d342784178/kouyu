import { describe, expect, it } from 'vitest'
import { PracticeTurn } from './practice-turn'
import type { UtteranceAnalysis } from '@/types'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeAnalysis(text: string): UtteranceAnalysis {
  return {
    id: 'a1',
    userText: text,
    semanticPass: true,
    expression: {} as UtteranceAnalysis['expression'],
    status: 'pass',
  }
}

function pcm(): Int16Array {
  const frame = new Int16Array(2048)
  frame.fill(1000)
  return frame
}

describe('PracticeTurn', () => {
  it('用户 final 即计一轮，7 轮触发上限', async () => {
    const turn = new PracticeTurn({
      analyze: async () => null,
      assess: async () => null,
    })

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

  it('服务端 isEnd 独立触发结束', () => {
    const turn = new PracticeTurn({ analyze: async () => null, assess: async () => null })
    turn.recordUser({ text: 'hi' })
    turn.markServerEnd()
    expect(turn.isEnded()).toBe(true)
    expect(turn.getEndReason()).toBe('server')
  })

  it('文本分析与发音评估并行发起，且不阻塞 recordUser', async () => {
    const analysis = deferred<UtteranceAnalysis | null>()
    const assessment = deferred<{ pronunciationBasis?: 'self' } | null>()
    let analyzeCalls = 0
    let assessCalls = 0

    const turn = new PracticeTurn({
      analyze: () => { analyzeCalls += 1; return analysis.promise },
      assess: () => { assessCalls += 1; return assessment.promise },
    })

    const recorded = turn.recordUser({ text: 'hello', pcm: pcm() })
    expect(recorded.message.isAnalyzing).toBe(true)
    expect(turn.getRound()).toBe(1)
    expect(analyzeCalls).toBe(1)
    expect(assessCalls).toBe(1)

    let settled = false
    void recorded.settled.then(() => { settled = true })
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(false)

    analysis.resolve(makeAnalysis('hello'))
    await Promise.resolve()
    expect(settled).toBe(false)

    assessment.resolve({ pronunciationBasis: 'self' })
    const message = await recorded.settled
    expect(settled).toBe(true)
    expect(message.isAnalyzing).toBe(false)
    expect(message.utteranceAnalysis?.userText).toBe('hello')
    expect(message.utteranceAnalysis?.pronunciationBasis).toBe('self')
  })

  it('报告素材包含轮次、逐轮文本与评估字段', async () => {
    const turn = new PracticeTurn({
      analyze: async (payload) => makeAnalysis(payload.userText),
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
    expect(report.turns[0].utteranceAnalysis?.userText).toBe('good morning')
  })
})
