/**
 * 覆盖账本：逐轮重建的纯逻辑测试。
 *
 * 核心不变量：turnCount 只计 success；撤销失败轮不能弹出上一成功轮；
 * 所有派生量必须等于「剩余记录从零重放」，禁止减一补丁。
 */
import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import {
  appendCoverageTurn,
  diagnoseCoverageLedger,
  emptyCoverageLedger,
  popCoverageTurn,
  rebuildCoverageLedger,
  type CoverageTurnDraft,
  type CoverageTurnRecord,
} from '@/lib/chat/coverage-ledger'

function success(
  userMessageId: string,
  qaIds: string[] = [],
  overrides: Partial<Extract<CoverageTurnDraft, { outcome: 'success' }>> = {},
): CoverageTurnDraft {
  return {
    outcome: 'success',
    userMessageId,
    assistantMessageId: 'a-' + userMessageId,
    coveredQaIds: qaIds,
    marks: Object.fromEntries(qaIds.map((id) => [id, 'fluent' as const])),
    evidence: Object.fromEntries(qaIds.map((id) => [id, { evidence: 'e-' + id, turn: 1 }])),
    userTextByQa: Object.fromEntries(qaIds.map((id) => [id, 'text-' + id])),
    completeAfter: false,
    wasHintedAfter: false,
    ...overrides,
  }
}

const failed = (userMessageId: string): CoverageTurnDraft => ({
  outcome: 'failed',
  userMessageId,
  failure: 'transport',
})

const aborted = (userMessageId: string): CoverageTurnDraft => ({
  outcome: 'aborted',
  userMessageId,
  failure: 'aborted',
})

describe('appendCoverageTurn / rebuild', () => {
  it('成功→失败→成功：撤销最后成功轮后只回到第 1 轮', () => {
    let ledger = emptyCoverageLedger()
    ledger = appendCoverageTurn(ledger, success('u1', ['q1'], { completeAfter: false }))
    ledger = appendCoverageTurn(ledger, failed('u2'))
    ledger = appendCoverageTurn(
      ledger,
      success('u3', ['q2'], { completeAfter: true, wasHintedAfter: false }),
    )
    expect(ledger.derived.turnCount).toBe(2)
    expect(ledger.derived.isComplete).toBe(true)

    const popped = popCoverageTurn(ledger, 'u3')!
    expect(popped.removed.outcome).toBe('success')
    expect(popped.ledger.derived.turnCount).toBe(1)
    expect([...popped.ledger.derived.once]).toEqual(['q1'])
    expect(popped.ledger.derived.isComplete).toBe(false)

    // 再撤销失败轮：turnCount 与覆盖都不变，不会误弹第 1 轮成功记录。
    const poppedFailed = popCoverageTurn(popped.ledger, 'u2')!
    expect(poppedFailed.removed.outcome).toBe('failed')
    expect(poppedFailed.ledger.derived.turnCount).toBe(1)
    expect([...poppedFailed.ledger.derived.once]).toEqual(['q1'])
  })

  it('成功→中止轮：撤销中止轮后 turnCount、isComplete、覆盖均不变', () => {
    let ledger = emptyCoverageLedger()
    ledger = appendCoverageTurn(ledger, success('u1', ['q1'], { completeAfter: true }))
    ledger = appendCoverageTurn(ledger, aborted('u2'))
    expect(ledger.derived.turnCount).toBe(1)
    expect(ledger.derived.isComplete).toBe(true)
    const popped = popCoverageTurn(ledger, 'u2')!
    expect(popped.ledger.derived.turnCount).toBe(1)
    expect(popped.ledger.derived.isComplete).toBe(true)
    expect([...popped.ledger.derived.once]).toEqual(['q1'])
  })

  it('失败轮强制清空覆盖字段、completeAfter=false、wasHintedAfter=true', () => {
    const ledger = appendCoverageTurn(emptyCoverageLedger(), failed('u1'))
    const record = ledger.records[0]
    expect(record.coveredQaIds).toEqual([])
    expect(record.marks).toEqual({})
    expect(record.evidence).toEqual({})
    expect(record.userTextByQa).toEqual({})
    expect(record.completeAfter).toBe(false)
    expect(record.wasHintedBefore).toBe(false)
    expect(record.wasHintedAfter).toBe(true)
    expect(ledger.derived.wasHinted).toBe(true)
  })

  it('中止轮 wasHintedAfter 等于 before', () => {
    const ledger = appendCoverageTurn(emptyCoverageLedger(), aborted('u1'))
    expect(ledger.records[0].wasHintedBefore).toBe(false)
    expect(ledger.records[0].wasHintedAfter).toBe(false)
  })

  it('提示后成功：marks 落 afterHint，rebuild 恢复 wasHinted=true', () => {
    const ledger = appendCoverageTurn(
      emptyCoverageLedger(),
      success('u1', ['q1'], {
        marks: { q1: 'prompted' },
        wasHintedAfter: true,
      }),
    )
    expect([...ledger.derived.afterHint]).toEqual(['q1'])
    expect(ledger.derived.wasHinted).toBe(true)
  })

  it('重复 qaId 只认第一次 success 出现', () => {
    let ledger = emptyCoverageLedger()
    ledger = appendCoverageTurn(ledger, success('u1', ['q1'], { marks: { q1: 'fluent' } }))
    ledger = appendCoverageTurn(ledger, success('u2', ['q1'], { marks: { q1: 'prompted' } }))
    expect([...ledger.derived.once]).toEqual(['q1'])
    expect(ledger.derived.afterHint.size).toBe(0)
  })

  it('success 缺必填字段时 append 抛错（运行期防御）', () => {
    const broken = {
      outcome: 'success',
      userMessageId: 'u1',
      coveredQaIds: [],
      marks: {},
      evidence: {},
      userTextByQa: {},
    } as unknown as CoverageTurnDraft
    expect(() => appendCoverageTurn(emptyCoverageLedger(), broken)).toThrow()
  })
})

describe('popCoverageTurn', () => {
  it('空账本返回 null', () => {
    expect(popCoverageTurn(emptyCoverageLedger())).toBeNull()
  })

  it('expectedUserMessageId 不匹配时返回 null 且账本不变', () => {
    const ledger = appendCoverageTurn(emptyCoverageLedger(), success('u1', ['q1']))
    expect(popCoverageTurn(ledger, 'other')).toBeNull()
    expect(ledger.derived.turnCount).toBe(1)
  })
})

describe('diagnoseCoverageLedger', () => {
  it('数量/顺序/id 不一致能报出；正常返回 null', () => {
    let ledger = emptyCoverageLedger()
    ledger = appendCoverageTurn(ledger, success('u1'))
    ledger = appendCoverageTurn(ledger, failed('u2'))
    expect(diagnoseCoverageLedger(ledger.records, [{ id: 'u1' }, { id: 'u2' }])).toBeNull()
    expect(diagnoseCoverageLedger(ledger.records, [{ id: 'u1' }])).toContain('不一致')
    expect(diagnoseCoverageLedger(ledger.records, [{ id: 'u2' }, { id: 'u1' }])).toContain(
      '不一致',
    )
  })
})

describe('属性：重建等于顺序追加，弹出前缀等于截断重建', () => {
  const outcomeArb = fc.constantFrom<'success' | 'failed' | 'aborted'>(
    'success',
    'failed',
    'aborted',
  )

  it('任意 outcome 序列：rebuild(records) 等于逐个 append 后的 derived', () => {
    fc.assert(
      fc.property(fc.array(outcomeArb, { maxLength: 12 }), (outcomes) => {
        let ledger = emptyCoverageLedger()
        outcomes.forEach((outcome, index) => {
          const draft =
            outcome === 'success'
              ? success('u' + index, ['q' + (index % 3)])
              : outcome === 'failed'
                ? failed('u' + index)
                : aborted('u' + index)
          ledger = appendCoverageTurn(ledger, draft)
        })
        const rebuilt = rebuildCoverageLedger(ledger.records)
        expect([...rebuilt.once]).toEqual([...ledger.derived.once])
        expect([...rebuilt.afterHint]).toEqual([...ledger.derived.afterHint])
        expect(rebuilt.turnCount).toBe(ledger.derived.turnCount)
        expect(rebuilt.wasHinted).toBe(ledger.derived.wasHinted)
        expect(rebuilt.isComplete).toBe(ledger.derived.isComplete)
      }),
    )
  })

  it('连续 pop 到第 M 条等于只保留前 M 条的从零重建', () => {
    fc.assert(
      fc.property(fc.array(outcomeArb, { minLength: 1, maxLength: 10 }), (outcomes) => {
        let ledger = emptyCoverageLedger()
        outcomes.forEach((outcome, index) => {
          ledger = appendCoverageTurn(
            ledger,
            outcome === 'success'
              ? success('u' + index, ['q' + (index % 2)])
              : outcome === 'failed'
                ? failed('u' + index)
                : aborted('u' + index),
          )
        })
        const keep = Math.floor(outcomes.length / 2)
        let popped = ledger
        while (popped.records.length > keep) {
          popped = popCoverageTurn(popped)!.ledger
        }
        const rebuilt = rebuildCoverageLedger(popped.records as CoverageTurnRecord[])
        expect([...rebuilt.once]).toEqual([...popped.derived.once])
        expect(rebuilt.turnCount).toBe(popped.derived.turnCount)
        expect(rebuilt.wasHinted).toBe(popped.derived.wasHinted)
        expect(rebuilt.isComplete).toBe(popped.derived.isComplete)
      }),
    )
  })
})
