/**
 * 两个协议适配器：只验「请求体字段」与「done 映射」，业务判定不在这里。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { openTestTransport, goalDialogueTransport } from '@/lib/chat/transports'
import type { DialogueRubricItem } from '@/types'

const rubric: DialogueRubricItem[] = [
  {
    id: 'qa_1',
    goal: '提出入住需求',
    expectedExpressions: ["I'd like a room"],
    referenceExpressions: ["I'd like a room"],
    dialogueMode: 'user_responds',
  },
]

function captureFetch(): { bodies: unknown[]; urls: string[] } {
  const bodies: unknown[] = []
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    urls.push(url)
    bodies.push(JSON.parse(String(init.body)))
    return new Response('', { status: 200 })
  }))
  return { bodies, urls }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('openTestTransport', () => {
  it('请求体按协议字段发出，round/maxRounds 原样传', async () => {
    const { bodies, urls } = captureFetch()
    const transport = openTestTransport({
      sceneId: 'scene_hotel',
      testId: 'practice_scene_hotel',
      conversation: [{ role: 'user', content: 'Hi' }],
      round: 2,
      maxRounds: 7,
      scene: '旅行',
      aiRole: '前台',
      userRole: '顾客',
      dialogueGoal: '办理入住',
      difficultyLevel: 'medium',
    })
    await transport.request(new AbortController().signal)
    expect(urls[0]).toBe('/api/open-test/continue')
    expect(bodies[0]).toMatchObject({
      sceneId: 'scene_hotel',
      testId: 'practice_scene_hotel',
      conversation: [{ role: 'user', content: 'Hi' }],
      round: 2,
      maxRounds: 7,
      aiRole: '前台',
      dialogueGoal: '办理入住',
    })
  })

  it('done → TurnResult：message→text，isEnd→complete，isComplete→serverComplete', () => {
    const transport = openTestTransport({
      sceneId: 's', testId: 't', conversation: [], round: 1, maxRounds: 7,
    })
    expect(transport.parseDone({ message: 'Sure.', isEnd: true, isComplete: false })).toEqual({
      text: 'Sure.',
      complete: true,
      serverComplete: false,
    })
  })

  it('isEnd 缺失时按未结束处理，不用真值兜底', () => {
    const transport = openTestTransport({
      sceneId: 's', testId: 't', conversation: [], round: 1, maxRounds: 7,
    })
    const result = transport.parseDone({ message: 'ok', isEnd: undefined as unknown as boolean })
    expect(result.complete).toBe(false)
  })
})

describe('goalDialogueTransport', () => {
  it('请求体用 ai-dialogue 协议，历史做浅拷贝不污染调用方', async () => {
    const { bodies, urls } = captureFetch()
    // 调用方传界面词汇：适配器负责转成协议要的 'ai'。
    const history = [{ role: 'assistant' as const, text: 'Good morning.' }]
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1',
      userMessage: 'I want coffee.',
      history,
      sceneGoal: '点单',
      rubric,
      coveredQaIds: ['qa_1'],
      turnCount: 3,
      maxTurns: 10,
    })
    await transport.request(new AbortController().signal)
    expect(urls[0]).toBe('/api/sub-scenes/sub_1/ai-dialogue')
    expect(bodies[0]).toMatchObject({
      userMessage: 'I want coffee.',
      conversationHistory: [{ role: 'ai', text: 'Good morning.' }], // 协议词汇
      sceneGoal: '点单',
      coveredQaIds: ['qa_1'],
      turnCount: 3,
      maxTurns: 10,
    })
    expect(bodies[0]).not.toBe(history)
  })

  it('done → TurnResult：aiMessage→text，并搬运覆盖/焦点/评估', () => {
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1', userMessage: 'x', history: [], sceneGoal: 'g',
      rubric, coveredQaIds: [], turnCount: 0, maxTurns: 10,
    })
    const evaluation = { evaluated: true, passed: true } as never
    const result = transport.parseDone({
      aiMessage: 'Here you go.',
      isComplete: true,
      coveredQaIds: ['qa_1', 'qa_2'],
      nextFocus: { id: 'qa_3', hint: '问价格' },
      evaluation,
    })
    expect(result).toEqual({
      text: 'Here you go.',
      complete: true,
      coverage: ['qa_1', 'qa_2'],
      nextFocus: { id: 'qa_3', hint: '问价格' },
      evaluation,
    })
  })

  it('兼容旧服务端 done：缺 goalAchieved/exhausted/finishReason 时不臆造终态', () => {
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1', userMessage: 'x', history: [], sceneGoal: 'g',
      rubric, coveredQaIds: [], turnCount: 0, maxTurns: 10,
    })
    const incomplete = transport.parseDone({
      aiMessage: 'ok', isComplete: false, coveredQaIds: [],
    })
    expect(incomplete).toEqual({ text: 'ok', complete: false, coverage: [] })
    expect(incomplete.finishReason).toBeUndefined()
    expect(incomplete.nextFocus).toBeUndefined()

    const legacyComplete = transport.parseDone({
      aiMessage: 'done', isComplete: true, coveredQaIds: ['qa_1'],
    })
    expect(legacyComplete).toEqual({
      text: 'done', complete: true, coverage: ['qa_1'],
    })
    expect(legacyComplete.finishReason).toBeUndefined()
  })

  it('新 done 透传 goalAchieved 优先的 finishReason、null nextFocus 与 newCoverage', () => {
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1', userMessage: 'x', history: [], sceneGoal: 'g',
      rubric, coveredQaIds: [], turnCount: 0, maxTurns: 10,
    })
    const both = transport.parseDone({
      aiMessage: 'all done',
      isComplete: true,
      coveredQaIds: ['qa_1'],
      newCoverage: [{ qaId: 'qa_1', evidence: 'I want coffee.', turn: 2 }],
      nextFocus: null,
      goalAchieved: true,
      exhausted: true,
      finishReason: 'exhausted',
    })
    expect(both).toEqual({
      text: 'all done',
      complete: true,
      coverage: ['qa_1'],
      nextFocus: null,
      finishReason: 'achieved',
    })
  })

  it('非完成态忽略 finishReason；缺失/畸形 nextFocus 归一化为不可用而非旧目标', () => {
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1', userMessage: 'x', history: [], sceneGoal: 'g',
      rubric, coveredQaIds: [], turnCount: 0, maxTurns: 10,
    })
    const notComplete = transport.parseDone({
      aiMessage: 'continue', isComplete: false, coveredQaIds: [],
      nextFocus: { id: '  ', hint: 'bad' },
      goalAchieved: true,
      finishReason: 'achieved',
    })
    expect(notComplete).toEqual({ text: 'continue', complete: false, coverage: [] })
    expect(notComplete.finishReason).toBeUndefined()
    expect(notComplete.nextFocus).toBeUndefined()

    const booleanNext = transport.parseDone({
      aiMessage: 'continue', isComplete: false, coveredQaIds: [],
      nextFocus: 'qa_1' as unknown as { id: string; hint: string },
    })
    expect(booleanNext.nextFocus).toBeUndefined()

    const exhaustedOnly = transport.parseDone({
      aiMessage: 'bye', isComplete: true, coveredQaIds: [], exhausted: true,
      goalAchieved: false, finishReason: 'exhausted', nextFocus: null,
    })
    expect(exhaustedOnly.finishReason).toBe('exhausted')
    expect(exhaustedOnly.nextFocus).toBeNull()
  })

  it('旧/新 done 缺必填字段或类型错误时抛错（不静默产出坏结果）', () => {
    const transport = goalDialogueTransport({
      subSceneId: 'sub_1', userMessage: 'x', history: [], sceneGoal: 'g',
      rubric, coveredQaIds: [], turnCount: 0, maxTurns: 10,
    })
    expect(() => transport.parseDone(null)).toThrow()
    expect(() => transport.parseDone({ isComplete: true, coveredQaIds: [] })).toThrow()
    expect(() => transport.parseDone({ aiMessage: 'x', isComplete: true })).toThrow()
    expect(() => transport.parseDone({ aiMessage: 'x', coveredQaIds: [] })).toThrow()
    expect(() => transport.parseDone({
      aiMessage: 'x', isComplete: false, coveredQaIds: 'qa_1',
    })).toThrow()
  })
})
