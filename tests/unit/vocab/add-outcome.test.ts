import { describe, expect, it } from 'vitest'
import { readAddOutcome } from '@/lib/vocab/add-outcome'

describe('readAddOutcome', () => {
  it('201 → created', () => {
    expect(readAddOutcome({ ok: true, status: 201, code: null })).toBe('created')
  })

  it('200 → existed（幂等，连点两次不是失败）', () => {
    expect(readAddOutcome({ ok: true, status: 200, code: null })).toBe('existed')
  })

  it('400 + UNKNOWN_WORD → skipped（业务可解释，要回滚 + 提示）', () => {
    expect(readAddOutcome({ ok: false, status: 400, code: 'UNKNOWN_WORD' })).toBe('skipped')
  })

  it('400 + INVALID_WORDS 不能当 skipped：那是请求写错了，不是「词没收录」', () => {
    expect(() => readAddOutcome({ ok: false, status: 400, code: 'INVALID_WORDS' })).toThrow(
      /book add failed: 400 INVALID_WORDS/
    )
  })

  it('400 + INVALID_BODY 同样抛错', () => {
    expect(() => readAddOutcome({ ok: false, status: 400, code: 'INVALID_BODY' })).toThrow(
      /book add failed: 400 INVALID_BODY/
    )
  })

  it('500 且无 code 也抛错，文案不带多余空格', () => {
    expect(() => readAddOutcome({ ok: false, status: 500, code: null })).toThrow(
      'book add failed: 500'
    )
  })
})
