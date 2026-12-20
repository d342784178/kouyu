import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  normalizeNextFocus,
  normalizeGoalDone,
  type GoalFlowSlices,
  type GoalTurnData,
} from '@/lib/chat/flow/goal-turn-data'
import {
  deriveGoalGuidance,
  selectGoalGuidance,
  type GoalGuidanceRecord,
} from '@/lib/chat/flow/plugins/goal-guidance'
import { createDialogueFlow } from '@/lib/chat/flow/runtime'
import { coverageFlowPlugin, selectCoverage } from '@/lib/chat/flow/plugins/coverage'
import { createGoalGuidancePlugin } from '@/lib/chat/flow/plugins/goal-guidance'

afterEach(() => {
  vi.restoreAllMocks()
})

function success(
  seq: number,
  overrides: Partial<Extract<GoalGuidanceRecord, { outcome: 'success' }>> = {},
): Extract<GoalGuidanceRecord, { outcome: 'success' }> {
  return {
    seq,
    outcome: 'success',
    coveredIds: [],
    complete: false,
    nextFocus: { id: `qa_${seq}`, hint: `目标 ${seq}` },
    ...overrides,
  }
}

describe('deriveGoalGuidance — 派生全表', () => {
  it('total 非正数或非有限时恒为 idle，不显示无意义进度', () => {
    for (const total of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(deriveGoalGuidance([success(1)], total)).toEqual({
        kind: 'idle', coveredCount: 0, total: 0,
      })
    }
  })

  it('没有成功记录（含只有失败/中止）时 idle', () => {
    expect(deriveGoalGuidance([], 4)).toEqual({ kind: 'idle', coveredCount: 0, total: 4 })
    expect(deriveGoalGuidance([
      { seq: 1, outcome: 'failed' },
      { seq: 2, outcome: 'aborted' },
    ], 4)).toEqual({ kind: 'idle', coveredCount: 0, total: 4 })
  })

  it('最新成功带有效 nextFocus 时出下一目标，覆盖数为所有成功记录的并集', () => {
    const guidance = deriveGoalGuidance([
      success(1, { coveredIds: ['qa_1', 'qa_2'] }),
      { seq: 2, outcome: 'failed' },
      success(3, { coveredIds: ['qa_2', 'qa_3'], nextFocus: { id: 'qa_4', hint: '问价格' } }),
    ], 5)
    expect(guidance).toEqual({
      kind: 'next',
      nextFocus: { id: 'qa_4', hint: '问价格' },
      coveredCount: 3,
      total: 5,
      sourceTurnSeq: 3,
    })
  })

  it('失败/中止不清空上一张已核验卡', () => {
    const guidance = deriveGoalGuidance([
      success(1),
      { seq: 2, outcome: 'failed' },
      { seq: 3, outcome: 'aborted' },
    ], 3)
    expect(guidance).toMatchObject({ kind: 'next', sourceTurnSeq: 1 })
  })

  it('最新成功 complete 时出完成态；terminal 缺失记 unknown', () => {
    expect(deriveGoalGuidance([
      success(1, { coveredIds: ['qa_1'] }),
      success(2, { coveredIds: ['qa_2'], complete: true, terminal: 'achieved' }),
    ], 3)).toEqual({
      kind: 'complete',
      finishReason: 'achieved',
      coveredCount: 2,
      total: 3,
      sourceTurnSeq: 2,
    })
    expect(deriveGoalGuidance([
      success(2, { complete: true }),
    ], 3)).toMatchObject({ kind: 'complete', finishReason: 'unknown' })
  })

  it('最新成功 nextFocus 为 null / 缺失 / 畸形均为 unavailable，不回退旧目标', () => {
    for (const nextFocus of [
      null,
      undefined,
      { id: '', hint: '目标' },
      { id: 'qa_9', hint: '' },
      'qa_9' as unknown as { id: string; hint: string },
    ]) {
      const guidance = deriveGoalGuidance([
        success(1, { nextFocus: { id: 'qa_old', hint: '旧目标' } }),
        success(2, { nextFocus }),
      ], 4)
      expect(guidance.kind).toBe('unavailable')
      expect(guidance).not.toHaveProperty('nextFocus')
      expect(guidance).toMatchObject({ coveredCount: 0, total: 4, sourceTurnSeq: 2 })
    }
  })
})

describe('normalizeGoalDone / normalizeNextFocus', () => {
  it('nextFocus 只在 id、hint 均为非空字符串时接受；null 保留为明确的“没有”', () => {
    expect(normalizeNextFocus(null)).toBeNull()
    expect(normalizeNextFocus(undefined)).toBeUndefined()
    expect(normalizeNextFocus({ id: 'qa_1', hint: '点单' })).toEqual({ id: 'qa_1', hint: '点单' })
    expect(normalizeNextFocus({ id: ' qa_1 ', hint: ' 点单 ' })).toEqual({ id: ' qa_1 ', hint: ' 点单 ' })
    expect(normalizeNextFocus({ id: '   ', hint: '点单' })).toBeUndefined()
    expect(normalizeNextFocus({ id: 'qa_1', hint: '  ' })).toBeUndefined()
    expect(normalizeNextFocus(['qa_1'])).toBeUndefined()
  })

  it('必填字段畸形直接抛错（由 L1 归为 no_result）', () => {
    expect(() => normalizeGoalDone(null)).toThrow()
    expect(() => normalizeGoalDone({ isComplete: false, coveredQaIds: [] })).toThrow()
    expect(() => normalizeGoalDone({ aiMessage: 'x', coveredQaIds: [] })).toThrow()
    expect(() => normalizeGoalDone({ aiMessage: 'x', isComplete: false })).toThrow()
    expect(() => normalizeGoalDone({ aiMessage: 'x', isComplete: false, coveredQaIds: [1] })).toThrow()
  })

  it('finishReason 只在 complete=true 时存在；achieved 绝对优先，其次原值，再 exhausted', () => {
    const base = { aiMessage: 'x', coveredQaIds: [] }
    expect(normalizeGoalDone({ ...base, isComplete: false, finishReason: 'achieved', goalAchieved: true }))
      .toMatchObject({ complete: false, finishReason: undefined })
    expect(normalizeGoalDone({ ...base, isComplete: true, goalAchieved: true, exhausted: true }))
      .toMatchObject({ complete: true, finishReason: 'achieved' })
    expect(normalizeGoalDone({ ...base, isComplete: true, exhausted: true }))
      .toMatchObject({ complete: true, finishReason: 'exhausted' })
    expect(normalizeGoalDone({
      ...base, isComplete: true, goalAchieved: true, finishReason: 'exhausted',
    })).toMatchObject({ complete: true, finishReason: 'achieved' })
    expect(normalizeGoalDone({
      ...base, isComplete: true, finishReason: 'invalid', goalAchieved: true,
    })).toMatchObject({ complete: true, finishReason: 'achieved' })
    expect(normalizeGoalDone({ ...base, isComplete: true }))
      .toMatchObject({ complete: true, finishReason: undefined })
  })

  it('过滤畸形 newCoverage，忽略非对象 evaluation，并原样保留 nextFocus 语义', () => {
    const result = normalizeGoalDone({
      aiMessage: 'ok',
      isComplete: false,
      coveredQaIds: ['qa_1'],
      newCoverage: [
        { qaId: 'qa_1', evidence: 'I want coffee', turn: 1 },
        { qaId: 'qa_2', evidence: '没有轮次' },
        { qaId: 3, evidence: 'bad', turn: 1 },
        'bad',
      ],
      nextFocus: null,
      evaluation: { evaluated: true, passed: true },
    })
    expect(result.text).toBe('ok')
    expect(result.coveredQaIds).toEqual(['qa_1'])
    expect(result.newCoverage).toEqual([{ qaId: 'qa_1', evidence: 'I want coffee', turn: 1 }])
    expect(result.nextFocus).toBeNull()
    expect(result.evaluation).toEqual({ evaluated: true, passed: true })

    expect(normalizeGoalDone({
      aiMessage: 'ok', isComplete: false, coveredQaIds: [], evaluation: ['bad'],
    }).evaluation).toBeUndefined()
  })
})

describe('goal-guidance 插件与撤销', () => {
  function makeFlow(total: number) {
    return createDialogueFlow<GoalFlowSlices, GoalTurnData>([
      coverageFlowPlugin,
      createGoalGuidancePlugin({ total }),
    ])
  }

  function turnData(overrides: Partial<GoalTurnData> = {}): GoalTurnData {
    return {
      coveredQaIds: [],
      newCoverage: [],
      complete: false,
      nextFocus: { id: 'qa_1', hint: '目标 1' },
      ...overrides,
    }
  }

  it('提交失败/中止不改引导；成功且非完成才推进目标', () => {
    const rt = makeFlow(3)
    const h1 = rt.beginTurn({ userText: '一' })
    expect(h1).not.toBeNull()
    rt.commitTurn({
      handle: h1!, outcome: 'success', data: turnData({ coveredQaIds: ['qa_1'] }),
      assistantText: 'reply 1',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({
      kind: 'next', nextFocus: { id: 'qa_1', hint: '目标 1' }, coveredCount: 1, total: 3, sourceTurnSeq: 1,
    })

    const h2 = rt.beginTurn({ userText: '二' })
    rt.commitTurn({
      handle: h2!, outcome: 'failed', data: null, failure: 'transport', assistantText: 'fallback',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({ kind: 'next', sourceTurnSeq: 1 })

    const h3 = rt.beginTurn({ userText: '三' })
    rt.commitTurn({ handle: h3!, outcome: 'aborted', data: null, assistantText: '' })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({ kind: 'next', sourceTurnSeq: 1 })

    const h4 = rt.beginTurn({ userText: '四' })
    rt.commitTurn({
      handle: h4!,
      outcome: 'success',
      data: turnData({
        coveredQaIds: ['qa_2'],
        nextFocus: { id: 'qa_2', hint: '目标 2' },
      }),
      assistantText: 'reply 4',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({
      kind: 'next', nextFocus: { id: 'qa_2', hint: '目标 2' }, coveredCount: 2, sourceTurnSeq: 4,
    })
  })

  it('total 传 getter 时每次提交读取最新值，插件对象无需重建', () => {
    let total = 2
    const plugin = createGoalGuidancePlugin({ total: () => total })
    const rt = createDialogueFlow<GoalFlowSlices, GoalTurnData>([coverageFlowPlugin, plugin])
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({ kind: 'idle', total: 2 })

    const h1 = rt.beginTurn({ userText: '一' })
    rt.commitTurn({
      handle: h1!, outcome: 'success', data: turnData({ coveredQaIds: ['qa_1'] }),
      assistantText: 'reply 1',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({ kind: 'next', total: 2 })

    total = 5
    const h2 = rt.beginTurn({ userText: '二' })
    rt.commitTurn({
      handle: h2!, outcome: 'success', data: turnData({ coveredQaIds: ['qa_1', 'qa_2'] }),
      assistantText: 'reply 2',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({
      kind: 'next', coveredCount: 2, total: 5, sourceTurnSeq: 2,
    })
  })

  it('最新成功 nextFocus 为 null 时不出卡；撤销回上一轮恢复上一张卡', () => {
    const rt = makeFlow(4)
    const h1 = rt.beginTurn({ userText: '一' })
    rt.commitTurn({
      handle: h1!, outcome: 'success',
      data: turnData({ nextFocus: { id: 'qa_1', hint: '目标 1' } }),
      assistantText: 'reply 1',
    })
    const h2 = rt.beginTurn({ userText: '二' })
    rt.commitTurn({
      handle: h2!, outcome: 'success',
      data: turnData({ nextFocus: null }),
      assistantText: 'reply 2',
    })
    expect(selectGoalGuidance(rt.getSnapshot()).kind).toBe('unavailable')

    expect(rt.undoFromTurn(2)?.removedTurnCount).toBe(1)
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({
      kind: 'next', nextFocus: { id: 'qa_1', hint: '目标 1' }, sourceTurnSeq: 1,
    })
    expect(selectCoverage(rt.getSnapshot()).records).toHaveLength(1)
  })

  it('完成态后撤销：完成卡消失，回到上一轮目标卡', () => {
    const rt = makeFlow(2)
    const h1 = rt.beginTurn({ userText: '一' })
    rt.commitTurn({
      handle: h1!, outcome: 'success',
      data: turnData({ coveredQaIds: ['qa_1'], nextFocus: { id: 'qa_2', hint: '目标 2' } }),
      assistantText: 'reply 1',
    })
    const h2 = rt.beginTurn({ userText: '二' })
    rt.commitTurn({
      handle: h2!, outcome: 'success',
      data: turnData({
        coveredQaIds: ['qa_2'], complete: true, finishReason: 'achieved', nextFocus: null,
      }),
      assistantText: 'done',
    })
    expect(selectGoalGuidance(rt.getSnapshot())).toEqual({
      kind: 'complete', finishReason: 'achieved', coveredCount: 2, total: 2, sourceTurnSeq: 2,
    })
    expect(selectCoverage(rt.getSnapshot()).derived.terminal).toBe('achieved')

    expect(rt.undoFromTurn(2)?.removedTurnCount).toBe(1)
    expect(selectGoalGuidance(rt.getSnapshot())).toMatchObject({
      kind: 'next', nextFocus: { id: 'qa_2', hint: '目标 2' }, coveredCount: 1, total: 2,
    })
    expect(selectCoverage(rt.getSnapshot()).derived.terminal).toBeUndefined()
  })

  it('撤销到第 0 轮清空所有记录回到 idle；非法 undo 不改状态', () => {
    const rt = makeFlow(2)
    const h1 = rt.beginTurn({ userText: '一' })
    rt.commitTurn({ handle: h1!, outcome: 'success', data: turnData(), assistantText: 'reply' })
    expect(rt.undoFromTurn(0)).toBeNull()
    expect(selectGoalGuidance(rt.getSnapshot()).kind).toBe('next')
    expect(rt.undoFromTurn(1)?.removedTurnCount).toBe(1)
    expect(selectGoalGuidance(rt.getSnapshot()).kind).toBe('idle')
    expect(selectCoverage(rt.getSnapshot()).records).toEqual([])
  })
})
