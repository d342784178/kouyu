import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDialogueFlow,
  diagnoseFlowAlignment,
  type DialogueFlowRuntime,
} from '@/lib/chat/flow/runtime'
import type {
  ActiveTurnHandle,
  DialogueFlowPlugin,
} from '@/lib/chat/flow/types'
import { createGoalGuidancePlugin } from '@/lib/chat/flow/plugins/goal-guidance'
import {
  coverageFlowPlugin,
  selectCoverage,
} from '@/lib/chat/flow/plugins/coverage'
import type {
  GoalFlowSlices,
  GoalTurnData,
} from '@/lib/chat/flow/goal-turn-data'

interface TestData {
  value: string
}
type TestSlices = Record<string, unknown>

afterEach(() => {
  vi.restoreAllMocks()
})

function begin(rt: DialogueFlowRuntime<TestSlices, TestData>, text = 'hello') {
  const begun = rt.beginTurn({ userText: text })
  if (!begun) throw new Error('expected beginTurn to succeed')
  return begun
}

function commitSuccess(
  rt: DialogueFlowRuntime<TestSlices, TestData>,
  handle: ActiveTurnHandle,
  value = 'ok',
  assistantText = 'reply',
) {
  return rt.commitTurn({
    handle,
    outcome: 'success',
    data: { value },
    assistantText,
  })
}

function goalData(overrides: Partial<GoalTurnData> = {}): GoalTurnData {
  return {
    coveredQaIds: [],
    newCoverage: [],
    complete: false,
    nextFocus: { id: 'qa_next', hint: '继续问' },
    ...overrides,
  }
}

describe('dialogue flow runtime — turn state machine', () => {
  it('拒绝连续 begin，且第二次不发布、不新增消息', () => {
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const listener = vi.fn()
    rt.subscribe(listener)
    const first = begin(rt, '第一句')
    expect(first).not.toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().phase).toBe('requesting')
    expect(rt.getSnapshot().messages).toHaveLength(2)

    listener.mockClear()
    expect(rt.beginTurn({ userText: '第二句' })).toBeNull()
    expect(listener).not.toHaveBeenCalled()
    expect(rt.getSnapshot().messages).toHaveLength(2)
    expect(rt.getSnapshot().activeTurn?.turnId).toBe(first.turnId)
  })

  it('delta 只更新草稿并切到 streaming，不通知插件；commit 才一次通知插件', () => {
    const reduce = vi.fn((state: number) => state + 1)
    const plugin: DialogueFlowPlugin<number, TestData> = {
      id: 'audit',
      order: 10,
      createInitialState: () => 0,
      reduce,
    }
    const rt = createDialogueFlow<TestSlices, TestData>([plugin])
    const listener = vi.fn()
    rt.subscribe(listener)
    const handle = begin(rt, '我想订票')
    expect(listener).toHaveBeenCalledTimes(1)

    expect(rt.patchAssistantDraft(handle, { text: '你好' })).toBe(true)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(rt.getSnapshot().phase).toBe('streaming')
    expect(rt.getSnapshot().messages[1].text).toBe('你好')
    expect(rt.patchAssistantDraft(handle, { text: '你好' })).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(reduce).not.toHaveBeenCalled()

    listener.mockClear()
    const turn = commitSuccess(rt, handle, 'covered', '最终回复')
    expect(turn).not.toBeNull()
    expect(reduce).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().phase).toBe('idle')
    expect(rt.getSnapshot().activeTurn).toBeNull()
    expect(rt.getSnapshot().messages[1]).toMatchObject({
      text: '最终回复',
      streaming: false,
    })
    expect(rt.getSnapshot().slices.audit).toBe(1)
    expect(rt.getSnapshot().health.audit).toEqual({ status: 'ok' })

    const event = reduce.mock.calls[0][1]
    expect(event).toMatchObject({
      type: 'turn/committed',
      userMessageText: '我想订票',
      data: { value: 'covered' },
      turn: { turnId: handle.turnId, seq: 1, userMessageId: handle.userMessageId, outcome: 'success' },
    })
    expect(reduce.mock.calls[0][2]).toEqual({
      turnId: handle.turnId,
      turnSeq: 1,
      flowEpoch: handle.epoch,
    })
  })

  it('失败 commit 写明 failure、兜底 tone，并给插件 data:null', () => {
    const reduce = vi.fn((state: number) => state + 1)
    const rt = createDialogueFlow<TestSlices, TestData>([{
      id: 'audit', order: 10, createInitialState: () => 0, reduce,
    }])
    const handle = begin(rt)
    rt.patchAssistantDraft(handle, { text: '半截' })
    const turn = rt.commitTurn({
      handle,
      outcome: 'failed',
      data: null,
      failure: 'no_result',
      assistantText: 'Sorry, could you say that again?',
      assistantPatch: { tone: 'hint' },
    })
    expect(turn).toMatchObject({ outcome: 'failed', failure: 'no_result', seq: 1 })
    expect(rt.getSnapshot().messages[1]).toMatchObject({
      text: 'Sorry, could you say that again?',
      tone: 'hint',
      streaming: false,
    })
    const event = reduce.mock.calls[0][1]
    expect(event.data).toBeNull()
    expect(event.turn).toMatchObject({ outcome: 'failed', failure: 'no_result' })

    const handle2 = begin(rt)
    const turn2 = rt.commitTurn({
      handle: handle2,
      outcome: 'failed',
      data: null,
      assistantText: 'fallback',
    })
    expect(turn2?.failure).toBe('transport')
  })

  it('成功 commit 缺 data 被拒绝，状态保持不变，之后仍可正常中止', () => {
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const listener = vi.fn()
    const handle = begin(rt)
    rt.subscribe(listener)
    expect(rt.commitTurn({
      handle,
      outcome: 'success',
      data: null,
      assistantText: 'x',
    })).toBeNull()
    expect(listener).not.toHaveBeenCalled()
    expect(rt.getSnapshot().activeTurn?.phase).toBe('requesting')
    expect(rt.abortTurn(handle)).toBe(true)
    expect(rt.commitTurn({
      handle,
      outcome: 'aborted',
      data: null,
      assistantText: '',
    })).toMatchObject({ outcome: 'aborted', failure: 'aborted' })
    expect(rt.getSnapshot().phase).toBe('idle')
  })

  it('abort 后 delta 无效、成功/失败 commit 被拒绝，aborted commit 收尾', () => {
    const reduce = vi.fn((state: number) => state + 1)
    const rt = createDialogueFlow<TestSlices, TestData>([{
      id: 'audit', order: 10, createInitialState: () => 0, reduce,
    }])
    const handle = begin(rt)
    expect(rt.patchAssistantDraft(handle, { text: '部分' })).toBe(true)
    const listener = vi.fn()
    rt.subscribe(listener)

    expect(rt.abortTurn(handle)).toBe(true)
    expect(rt.abortTurn(handle)).toBe(false)
    expect(rt.getSnapshot().phase).toBe('aborting')
    expect(listener).toHaveBeenCalledTimes(1)

    listener.mockClear()
    expect(rt.patchAssistantDraft(handle, { text: '晚到' })).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    expect(rt.commitTurn({
      handle, outcome: 'success', data: { value: 'late' }, assistantText: '晚到',
    })).toBeNull()
    expect(rt.commitTurn({
      handle, outcome: 'failed', data: null, failure: 'transport', assistantText: 'fallback',
    })).toBeNull()
    expect(reduce).not.toHaveBeenCalled()
    expect(rt.getSnapshot().activeTurn?.phase).toBe('aborting')

    const turn = rt.commitTurn({
      handle,
      outcome: 'aborted',
      data: null,
      assistantText: '',
    })
    expect(turn).toMatchObject({ outcome: 'aborted', failure: 'aborted' })
    expect(reduce).toHaveBeenCalledTimes(1)
    expect(reduce.mock.calls[0][1]).toMatchObject({
      type: 'turn/committed', data: null, turn: { outcome: 'aborted', failure: 'aborted' },
    })
    expect(rt.getSnapshot().messages[1]).toMatchObject({ text: '', streaming: false })
    expect(rt.getSnapshot().phase).toBe('idle')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('旧 handle 的草稿与提交被拒绝，新回合不受影响', () => {
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const oldHandle = begin(rt)
    rt.abortTurn(oldHandle)
    rt.commitTurn({ handle: oldHandle, outcome: 'aborted', data: null, assistantText: '' })

    const newHandle = begin(rt)
    const listener = vi.fn()
    rt.subscribe(listener)
    expect(rt.patchAssistantDraft(oldHandle, { text: '旧' })).toBe(false)
    expect(rt.abortTurn(oldHandle)).toBe(false)
    expect(rt.commitTurn({
      handle: oldHandle, outcome: 'success', data: { value: 'old' }, assistantText: '旧',
    })).toBeNull()
    expect(listener).not.toHaveBeenCalled()
    expect(rt.getSnapshot().activeTurn?.turnId).toBe(newHandle.turnId)
    expect(newHandle.epoch).toBeGreaterThan(oldHandle.epoch)
    expect(commitSuccess(rt, newHandle)).not.toBeNull()
  })

  it('撤销到第 k 轮：消息、轮次、插件切片原子截断，只发布一次且 epoch+1', () => {
    const events: string[] = []
    const plugin: DialogueFlowPlugin<string[], TestData> = {
      id: 'history',
      order: 10,
      createInitialState: () => [],
      reduce: (state, event) => {
        events.push(event.type)
        if (event.type === 'turn/committed') return [...state, `t${event.turn.seq}`]
        return state.slice(0, event.keepThroughSeq)
      },
    }
    const rt = createDialogueFlow<TestSlices, TestData>([plugin])
    const h1 = begin(rt, '一')
    commitSuccess(rt, h1)
    const h2 = begin(rt, '二')
    commitSuccess(rt, h2)
    const h3 = begin(rt, '三')
    commitSuccess(rt, h3)
    const epochBefore = rt.getSnapshot().epoch
    const listener = vi.fn()
    rt.subscribe(listener)

    const result = rt.undoFromTurn(2)
    expect(result).toMatchObject({
      turnIndex: 2,
      removedTurnCount: 2,
      removedTurnIds: [h2.turnId, h3.turnId],
    })
    expect(result?.removedMessageIds).toHaveLength(4)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().messages.map((m) => m.text)).toEqual(['一', 'reply'])
    expect(rt.getSnapshot().turns).toHaveLength(1)
    expect(rt.getSnapshot().turns[0].userMessageId).toBe(h1.userMessageId)
    expect(rt.getSnapshot().slices.history).toEqual(['t1'])
    expect(rt.getSnapshot().epoch).toBe(epochBefore + 1)
    expect(events).toEqual([
      'turn/committed', 'turn/committed', 'turn/committed', 'turns/truncated',
    ])
  })

  it('撤销非法参数/活跃回合中返回 null 且不发布；旧回合 handle 撤销后失效', () => {
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const active = begin(rt)
    const listener = vi.fn()
    rt.subscribe(listener)
    expect(rt.undoFromTurn(1)).toBeNull()
    expect(listener).not.toHaveBeenCalled()
    commitSuccess(rt, active)
    listener.mockClear()
    for (const bad of [0, -1, 2, 1.5, Number.NaN]) {
      expect(rt.undoFromTurn(bad)).toBeNull()
    }
    expect(listener).not.toHaveBeenCalled()

    const removed = rt.undoFromTurn(1)
    expect(removed?.removedTurnCount).toBe(1)
    expect(rt.getSnapshot().messages).toHaveLength(0)
    expect(rt.getSnapshot().turns).toHaveLength(0)

    const next = begin(rt)
    listener.mockClear()
    expect(rt.patchAssistantDraft(active, { text: 'late' })).toBe(false)
    expect(rt.commitTurn({
      handle: active, outcome: 'success', data: { value: 'late' }, assistantText: 'late',
    })).toBeNull()
    expect(rt.getSnapshot().activeTurn?.turnId).toBe(next.turnId)
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('dialogue flow runtime — plugins and isolation', () => {
  it('按 order 升序、同 order 按注册顺序执行 createInitialState 与 reduce', () => {
    const calls: string[] = []
    const make = (id: string, order: number): DialogueFlowPlugin<number, TestData> => ({
      id,
      order,
      createInitialState: () => {
        calls.push(`init:${id}`)
        return 0
      },
      reduce: (state, event, context) => {
        calls.push(`reduce:${id}:${event.type}:${context.turnSeq}`)
        return state + 1
      },
    })
    const rt = createDialogueFlow<TestSlices, TestData>([
      make('b', 20), make('a', 10), make('c', 10),
    ])
    expect(calls).toEqual(['init:a', 'init:c', 'init:b'])
    calls.length = 0
    const handle = begin(rt, 'hello')
    commitSuccess(rt, handle)
    expect(calls).toEqual([
      'reduce:a:turn/committed:1',
      'reduce:c:turn/committed:1',
      'reduce:b:turn/committed:1',
    ])
    expect(rt.getSnapshot().slices).toMatchObject({ a: 1, c: 1, b: 1 })
  })

  it('注册表校验重复 id、空 id、非有限 order', () => {
    const base = (id: string, order: number): DialogueFlowPlugin<number, TestData> => ({
      id, order, createInitialState: () => 0, reduce: (s) => s,
    })
    expect(() => createDialogueFlow<TestSlices, TestData>([base('x', 1), base('x', 2)])).toThrow(/重复/)
    expect(() => createDialogueFlow<TestSlices, TestData>([base(' ', 1)])).toThrow(/非空/)
    expect(() => createDialogueFlow<TestSlices, TestData>([base('x', Number.POSITIVE_INFINITY)])).toThrow(/有限/)
  })

  it('单插件抛错只隔离该插件：保留旧切片、标记 health、其他插件继续、后续事件跳过它', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const badReduce = vi.fn(() => {
      throw new Error('boom')
    })
    const goodReduce = vi.fn((state: number) => state + 1)
    const rt = createDialogueFlow<TestSlices, TestData>([
      { id: 'bad', order: 10, createInitialState: () => 7, reduce: badReduce },
      { id: 'good', order: 20, createInitialState: () => 0, reduce: goodReduce },
    ])
    const h1 = begin(rt, '敏感原话')
    const listener = vi.fn()
    rt.subscribe(listener)
    const turn = commitSuccess(rt, h1, 'x', 'reply')
    expect(turn).not.toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().slices.bad).toBe(7)
    expect(rt.getSnapshot().slices.good).toBe(1)
    expect(rt.getSnapshot().health.bad).toEqual({ status: 'failed', message: 'boom' })
    expect(rt.getSnapshot().health.good).toEqual({ status: 'ok' })
    expect(errorSpy).toHaveBeenCalled()
    const logged = JSON.stringify(errorSpy.mock.calls)
    expect(logged).toContain('bad')
    expect(logged).not.toContain('敏感原话')

    const h2 = begin(rt)
    commitSuccess(rt, h2)
    expect(badReduce).toHaveBeenCalledTimes(1)
    expect(goodReduce).toHaveBeenCalledTimes(2)
    expect(rt.getSnapshot().slices.bad).toBe(7)
    expect(rt.getSnapshot().slices.good).toBe(2)
  })

  it('撤销时插件抛错：该插件切片重置为初始态并标记失败，其他插件照常截断，仍发布一次', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let badInitCalls = 0
    const rt = createDialogueFlow<TestSlices, TestData>([
      {
        id: 'bad',
        order: 10,
        createInitialState: () => {
          badInitCalls += 1
          return 100
        },
        reduce: (state, event) => {
          if (event.type === 'turns/truncated') throw new Error('truncate failed')
          return state + 1
        },
      },
      {
        id: 'good',
        order: 20,
        createInitialState: () => 0,
        reduce: (state, event) =>
          event.type === 'turn/committed' ? state + 1 : event.keepThroughSeq,
      },
    ])
    const h1 = begin(rt)
    commitSuccess(rt, h1)
    const h2 = begin(rt)
    commitSuccess(rt, h2)
    expect(rt.getSnapshot().slices.bad).toBe(102)
    expect(rt.getSnapshot().slices.good).toBe(2)
    const listener = vi.fn()
    rt.subscribe(listener)

    const result = rt.undoFromTurn(2)
    expect(result?.removedTurnCount).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(badInitCalls).toBe(2)
    expect(rt.getSnapshot().slices.bad).toBe(100)
    expect(rt.getSnapshot().slices.good).toBe(1)
    expect(rt.getSnapshot().health.bad).toMatchObject({ status: 'failed' })
    expect(rt.getSnapshot().health.good).toEqual({ status: 'ok' })
    expect(errorSpy).toHaveBeenCalled()
  })

  it('patchMessage 只写既有消息的白名单注解，越界键整包拒绝，无变化不发布', () => {
    const reduce = vi.fn((state: number) => state + 1)
    const rt = createDialogueFlow<TestSlices, TestData>([{
      id: 'audit', order: 10, createInitialState: () => 0, reduce,
    }])
    const h1 = begin(rt)
    commitSuccess(rt, h1)
    reduce.mockClear()
    const listener = vi.fn()
    rt.subscribe(listener)

    expect(rt.patchMessage(h1.userMessageId, { recordingUrl: 'blob:r1' })).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().messages[0]).toMatchObject({
      id: h1.userMessageId,
      role: 'user',
      recordingUrl: 'blob:r1',
    })
    expect(rt.patchMessage(h1.userMessageId, { recordingUrl: 'blob:r1' })).toBe(false)
    expect(rt.patchMessage('missing', { recordingUrl: 'blob:r2' })).toBe(false)
    // 正文/角色/流式状态/音频等事务字段不属于消息级注解：类型与运行时都拒绝。
    // @ts-expect-error text 不在 MessageAnnotationPatch 白名单
    expect(rt.patchMessage(h1.userMessageId, { text: 'forged' })).toBe(false)
    // @ts-expect-error streaming 不在 MessageAnnotationPatch 白名单
    expect(rt.patchMessage(h1.userMessageId, { streaming: true })).toBe(false)
    // @ts-expect-error id/role 不在 MessageAnnotationPatch 白名单
    expect(rt.patchMessage(h1.userMessageId, { id: 'forged', role: 'assistant' })).toBe(false)
    // 合法键与越界键混在一起也整包拒绝，不做部分写入。
    expect(rt.patchMessage(h1.userMessageId, {
      recordingUrl: 'blob:forged',
      // @ts-expect-error tone 不在 MessageAnnotationPatch 白名单
      tone: 'hint',
    })).toBe(false)
    expect(rt.getSnapshot().messages[0]).toMatchObject({
      id: h1.userMessageId,
      role: 'user',
      recordingUrl: 'blob:r1',
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(reduce).not.toHaveBeenCalled()
  })

  it('单个订阅者抛错不阻断其他订阅者，也不回滚已提交状态', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const good = vi.fn()
    rt.subscribe(() => { throw new Error('listener boom') })
    rt.subscribe(good)
    const handle = begin(rt, 'hi')
    expect(good).toHaveBeenCalledTimes(1)
    expect(rt.getSnapshot().activeTurn?.turnId).toBe(handle.turnId)
    expect(errorSpy).toHaveBeenCalled()
  })

  it('dispose 只释放订阅；对齐诊断报告错位', () => {
    const rt = createDialogueFlow<TestSlices, TestData>([])
    const listener = vi.fn()
    rt.subscribe(listener)
    rt.dispose()
    const handle = begin(rt)
    commitSuccess(rt, handle)
    expect(listener).not.toHaveBeenCalled()
    expect(handle.turnId).toBe('turn_1')
    expect(diagnoseFlowAlignment({
      messages: rt.getSnapshot().messages,
      turns: rt.getSnapshot().turns,
    })).toBeNull()
    expect(diagnoseFlowAlignment({ messages: [], turns: [{ seq: 1, userMessageId: 'x' }] }))
      .toContain('不一致')
  })
})

describe('coverage flow plugin integration', () => {
  function makeGoalFlow(total = 2) {
    return createDialogueFlow<GoalFlowSlices, GoalTurnData>([
      coverageFlowPlugin,
      createGoalGuidancePlugin({ total }),
    ])
  }

  it('success 写入新覆盖标记与证据，失败/中止只留 tombstone，turnCount 只数成功', () => {
    const rt = makeGoalFlow(2)
    const h1 = begin(rt, '我要一杯咖啡')
    rt.commitTurn({
      handle: h1,
      outcome: 'success',
      data: goalData({
        coveredQaIds: ['qa_1'],
        newCoverage: [{ qaId: 'qa_1', evidence: '我要一杯咖啡', turn: 1 }],
      }),
      assistantText: 'What size?',
    })
    let ledger = selectCoverage(rt.getSnapshot())
    expect([...ledger.derived.once]).toEqual(['qa_1'])
    expect(ledger.derived.turnCount).toBe(1)
    expect(ledger.records[0]).toMatchObject({
      outcome: 'success',
      marks: { qa_1: 'fluent' },
      evidence: { qa_1: { evidence: '我要一杯咖啡', turn: 1 } },
    })

    const h2 = begin(rt, '大杯')
    rt.commitTurn({
      handle: h2, outcome: 'failed', data: null, failure: 'transport', assistantText: 'Sorry',
    })
    const h3 = begin(rt, '大杯谢谢')
    rt.commitTurn({ handle: h3, outcome: 'aborted', data: null, assistantText: '' })
    ledger = selectCoverage(rt.getSnapshot())
    expect(ledger.records.map((r) => r.outcome)).toEqual(['success', 'failed', 'aborted'])
    expect(ledger.derived.turnCount).toBe(1)
    expect(ledger.derived.wasHinted).toBe(true)

    const h4 = begin(rt, '再要一个可颂')
    rt.commitTurn({
      handle: h4,
      outcome: 'success',
      data: goalData({
        coveredQaIds: ['qa_1', 'qa_2'],
        newCoverage: [{ qaId: 'qa_2', evidence: '可颂', turn: 2 }],
        nextFocus: null,
        finishReason: 'achieved',
        complete: true,
      }),
      assistantText: 'Done',
    })
    ledger = selectCoverage(rt.getSnapshot())
    expect(ledger.records[3].marks).toEqual({ qa_2: 'prompted' })
    expect(ledger.records[3].nextFocus).toBeNull()
    expect(ledger.records[3].terminal).toBe('achieved')
    expect(ledger.derived.terminal).toBe('achieved')
    expect(ledger.derived.turnCount).toBe(2)
    expect(ledger.derived.isComplete).toBe(true)
  })

  it('coverage 插件直接收到缺 assistantMessageId 的成功事件时拒绝（runtime 隔离由上方通用用例覆盖）', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rt = makeGoalFlow(1)
    const handle = begin(rt, 'hi')
    // runtime 正常路径总会把 assistantMessageId 写进 turn；这里直接喂给插件，锁定
    // 「账本记录缺必填字段必须抛错而不是写入半截记录」这条防御。
    expect(() => coverageFlowPlugin.reduce(selectCoverage(rt.getSnapshot()), {
      type: 'turn/committed',
      turn: {
        turnId: 't', seq: 1, userMessageId: handle.userMessageId,
        outcome: 'success', committedAt: 0,
      },
      userMessageText: 'hi',
      data: goalData(),
    }, { turnId: 't', turnSeq: 1, flowEpoch: 1 })).toThrow()
    errorSpy.mockRestore()
  })
})
