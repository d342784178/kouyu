import { describe, expect, it, vi } from 'vitest'
import {
  EMPTY_FLOW_CONTRIBUTIONS,
  resolveFlowContributions,
  type DialogueFlowContribution,
} from '@/components/chat/stage/flow-contributions'

interface Snapshot {
  kind: 'idle' | 'next' | 'complete'
  focusId?: string
}

function contribution(
  id: string,
  order: number,
  overrides: Partial<DialogueFlowContribution<Snapshot>> = {},
): DialogueFlowContribution<Snapshot> {
  return {
    id,
    order,
    render: (snapshot) => `${id}:${snapshot.kind}`,
    ...overrides,
  }
}

describe('resolveFlowContributions', () => {
  it('按 order 升序、同 order 按声明顺序返回；不改动调用方数组', () => {
    const input = [
      contribution('later', 30),
      contribution('first-a', 10),
      contribution('first-b', 10),
    ]
    const snapshot: Snapshot = { kind: 'idle' }

    const resolved = resolveFlowContributions(input, snapshot)
    expect(resolved.map((item) => item.id)).toEqual(['first-a', 'first-b', 'later'])
    expect(resolved.map((item) => item.order)).toEqual([10, 10, 30])
    expect(input.map((item) => item.id)).toEqual(['later', 'first-a', 'first-b'])
  })

  it('when 为 false 的贡献不出现，且不调用其 contentKey/render', () => {
    const hiddenKey = vi.fn(() => 'hidden')
    const hiddenRender = vi.fn(() => 'hidden')
    const resolved = resolveFlowContributions([
      contribution('visible', 20, { contentKey: () => 'next:qa_2' }),
      contribution('hidden', 10, {
        when: () => false,
        contentKey: hiddenKey,
        render: hiddenRender,
      }),
    ], { kind: 'next', focusId: 'qa_2' })

    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({
      id: 'visible',
      order: 20,
      contentKey: 'next:qa_2',
    })
    expect(hiddenKey).not.toHaveBeenCalled()
    expect(hiddenRender).not.toHaveBeenCalled()
  })

  it('contentKey 缺省回退为贡献 id；render 使用同一份快照且惰性执行', () => {
    const render = vi.fn((snapshot: Snapshot) => snapshot.focusId ?? snapshot.kind)
    const [resolved] = resolveFlowContributions(
      [contribution('goal-guidance', 100, { render })],
      { kind: 'next', focusId: 'qa_7' },
    )
    expect(resolved.contentKey).toBe('goal-guidance')
    expect(render).not.toHaveBeenCalled()
    expect(resolved.render()).toBe('qa_7')
    expect(render).toHaveBeenCalledWith({ kind: 'next', focusId: 'qa_7' })
  })

  it('无贡献或全部被 when 过滤时返回共享只读空数组，避免渲染依赖抖动', () => {
    const snapshot: Snapshot = { kind: 'complete' }
    const empty = resolveFlowContributions([], snapshot)
    const filtered = resolveFlowContributions([
      contribution('goal-guidance', 100, { when: () => false }),
    ], snapshot)

    expect(empty).toBe(EMPTY_FLOW_CONTRIBUTIONS)
    expect(filtered).toBe(EMPTY_FLOW_CONTRIBUTIONS)
    expect(Object.isFrozen(EMPTY_FLOW_CONTRIBUTIONS)).toBe(true)
  })

  it('入场卡与完成态都由快照派生：换快照即消失，无需额外状态', () => {
    const input = [contribution('goal-guidance', 100, {
      when: (snapshot) => snapshot.kind === 'next',
    })]
    expect(resolveFlowContributions(input, { kind: 'next', focusId: 'qa_1' })).toHaveLength(1)
    expect(resolveFlowContributions(input, { kind: 'idle' })).toBe(EMPTY_FLOW_CONTRIBUTIONS)
    expect(resolveFlowContributions(input, { kind: 'complete' })).toBe(EMPTY_FLOW_CONTRIBUTIONS)
  })
})
