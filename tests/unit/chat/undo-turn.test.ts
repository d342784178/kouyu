/**
 * 撤销切分与可撤销性：L0 纯函数单测。
 *
 * 这些用例钉的是「最后一轮是谁、切完后还剩谁」这条事实，
 * 以及不可撤销状态的优先级——顺序错了，通话中/录音中就会给出误导文案。
 */
import { describe, it, expect } from 'vitest'
import {
  findLastTurn,
  previewUndoTurn,
  resolveUndoAvailability,
  splitLastTurn,
  swapMessagesWithRollback,
  truncateByCodePoints,
  type UndoAvailabilityInput,
} from '@/lib/chat/undo-turn'
import type { UiMessage } from '@/lib/chat/types'

function m(id: string, role: 'user' | 'assistant', text = id): UiMessage {
  return { id, role, text }
}

const base: UndoAvailabilityInput = {
  loading: false,
  hasUserTurn: true,
  generating: false,
  recording: false,
  callActive: false,
  reportLocked: false,
  undoing: false,
  inconsistent: false,
}

describe('findLastTurn / splitLastTurn', () => {
  it('只有开场白时返回 null', () => {
    const messages = [m('a0', 'assistant', 'hello')]
    expect(findLastTurn(messages)).toBeNull()
    expect(splitLastTurn(messages)).toBeNull()
  })

  it('user + assistant：removed 为两条，remaining 保留开场白', () => {
    const messages = [m('a0', 'assistant'), m('u1', 'user'), m('a1', 'assistant')]
    const split = splitLastTurn(messages)!
    expect(split.turn.user.id).toBe('u1')
    expect(split.turn.assistant?.id).toBe('a1')
    expect(split.removed.map((x) => x.id)).toEqual(['u1', 'a1'])
    expect(split.remaining.map((x) => x.id)).toEqual(['a0'])
  })

  it('最后是 user、没有 assistant：仍可撤销，removed 只含 user', () => {
    const split = splitLastTurn([m('a0', 'assistant'), m('u1', 'user')])!
    expect(split.turn.assistant).toBeUndefined()
    expect(split.removed.map((x) => x.id)).toEqual(['u1'])
  })

  it('尾部多个 assistant（异常形态）全部计入 removed，不留孤儿', () => {
    const split = splitLastTurn([
      m('a0', 'assistant'),
      m('u1', 'user'),
      m('a1', 'assistant'),
      m('a2', 'assistant'),
    ])!
    expect(split.removed.map((x) => x.id)).toEqual(['u1', 'a1', 'a2'])
    expect(split.turn.assistant?.id).toBe('a1')
  })

  it('相同文本的两轮只切最后一轮：按 id 定位，不按文本', () => {
    const messages = [
      m('u1', 'user', 'same'),
      m('a1', 'assistant', 'reply1'),
      m('u2', 'user', 'same'),
      m('a2', 'assistant', 'reply2'),
    ]
    const split = splitLastTurn(messages)!
    expect(split.turn.user.id).toBe('u2')
    expect(split.remaining.map((x) => x.id)).toEqual(['u1', 'a1'])
  })
})

describe('truncateByCodePoints / previewUndoTurn', () => {
  it('按码点截断，不截半个 emoji 或代理对', () => {
    expect(truncateByCodePoints('😀😀😀', 2)).toBe('😀😀')
    expect(truncateByCodePoints('中文字符', 2)).toBe('中文')
    expect(truncateByCodePoints('abc', 3)).toBe('abc')
    expect(truncateByCodePoints('', 3)).toBe('')
  })

  it('assistant 缺失或空文本时预览为「（无回复）」', () => {
    expect(previewUndoTurn({ user: m('u1', 'user', 'hi') }).assistantText).toBe('（无回复）')
    expect(
      previewUndoTurn({ user: m('u1', 'user', 'hi'), assistant: m('a1', 'assistant', '   ') })
        .assistantText,
    ).toBe('（无回复）')
  })

  it('预览截断文本但 user 原文仍由快照完整保存', () => {
    const long = '字'.repeat(80)
    const preview = previewUndoTurn(
      { user: m('u1', 'user', long), assistant: m('a1', 'assistant', long) },
      10,
    )
    expect(preview.userText).toHaveLength(10)
    expect(preview.assistantText).toHaveLength(10)
  })
})

describe('resolveUndoAvailability 优先级', () => {
  it('report_locked 压过一切且入口不可见', () => {
    const result = resolveUndoAvailability({ ...base, reportLocked: true, generating: true })
    expect(result).toEqual({ visible: false, enabled: false, reason: 'report_locked' })
  })

  it('loading 也不渲染入口', () => {
    const result = resolveUndoAvailability({ ...base, loading: true })
    expect(result.visible).toBe(false)
    expect(result.reason).toBe('loading')
  })

  it('undoing 压过生成（单飞期间不能再确认）', () => {
    expect(resolveUndoAvailability({ ...base, undoing: true, generating: true }).reason).toBe(
      'undoing',
    )
  })

  it('recording → call_active → inconsistent 的顺序固定', () => {
    expect(
      resolveUndoAvailability({ ...base, recording: true, callActive: true, inconsistent: true })
        .reason,
    ).toBe('recording')
    expect(
      resolveUndoAvailability({ ...base, callActive: true, inconsistent: true }).reason,
    ).toBe('call_active')
    expect(resolveUndoAvailability({ ...base, inconsistent: true }).reason).toBe('inconsistent')
  })

  it('opening_only 最后：没有用户轮次时禁用', () => {
    expect(resolveUndoAvailability({ ...base, hasUserTurn: false })).toEqual({
      visible: true,
      enabled: false,
      reason: 'opening_only',
    })
  })

  it('全部条件满足才 enabled', () => {
    expect(resolveUndoAvailability(base)).toEqual({ visible: true, enabled: true })
  })
})

describe('swapMessagesWithRollback（撤销提交的原子性）', () => {
  it('写成功：返回 true，不调用 onRollback', () => {
    let rolledBack = 0
    const ok = swapMessagesWithRollback(
      ['a'],
      ['a', 'b'],
      () => {},
      () => { rolledBack += 1 },
      () => {},
    )
    expect(ok).toBe(true)
    expect(rolledBack).toBe(0)
  })

  it('写剩余失败：先回写原始、仍执行 onRollback，并记 apply 阶段错误', () => {
    const stages: string[] = []
    let written: readonly string[] = []
    const ok = swapMessagesWithRollback(
      ['a'],
      ['a', 'b'],
      (next) => {
        if (next.length === 1) throw new Error('apply boom')
        written = next
      },
      () => stages.push('rollback'),
      (stage) => stages.push(stage),
    )
    expect(ok).toBe(false)
    expect(written).toEqual(['a', 'b'])
    expect(stages).toEqual(['apply', 'rollback'])
  })

  it('回写也失败：onRollback 仍必须执行（否则消息 N / 账本 N-1）', () => {
    const stages: string[] = []
    let rolledBack = 0
    const ok = swapMessagesWithRollback(
      ['a'],
      ['a', 'b'],
      () => { throw new Error('apply boom') },
      () => { rolledBack += 1 },
      (stage) => stages.push(stage),
    )
    expect(ok).toBe(false)
    expect(rolledBack).toBe(1)
    expect(stages).toEqual(['apply', 'rollback'])
  })
})
