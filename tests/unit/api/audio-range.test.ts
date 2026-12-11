/**
 * src/lib/audio-range.ts 单元测试
 * 覆盖 RFC 9110 单区间、后缀区间、越界钳位、不可满足与语法非法。
 */
import { describe, it, expect } from 'vitest'
import { parseByteRange } from '@/lib/audio-range'

const TOTAL = 1000

describe('parseByteRange', () => {
  it('bytes=0-1 → 前两字节', () => {
    expect(parseByteRange('bytes=0-1', TOTAL)).toEqual({ start: 0, end: 1 })
  })

  it('bytes=0- → 到结尾', () => {
    expect(parseByteRange('bytes=0-', TOTAL)).toEqual({ start: 0, end: 999 })
  })

  it('bytes=500- → 从中间到结尾', () => {
    expect(parseByteRange('bytes=500-', TOTAL)).toEqual({ start: 500, end: 999 })
  })

  it('bytes=-100 → 最后 100 字节', () => {
    expect(parseByteRange('bytes=-100', TOTAL)).toEqual({ start: 900, end: 999 })
  })

  it('后缀超过总长时退化为全量', () => {
    expect(parseByteRange('bytes=-5000', TOTAL)).toEqual({ start: 0, end: 999 })
  })

  it('end 越界时钳位到总长-1', () => {
    expect(parseByteRange('bytes=0-999999', TOTAL)).toEqual({ start: 0, end: 999 })
  })

  it('start 等于总长 → 不可满足（416）', () => {
    expect(parseByteRange('bytes=1000-', TOTAL)).toBe('unsatisfiable')
    expect(parseByteRange('bytes=2000-3000', TOTAL)).toBe('unsatisfiable')
  })

  it('bytes=-0 → 不可满足（416）', () => {
    expect(parseByteRange('bytes=-0', TOTAL)).toBe('unsatisfiable')
  })

  it('多段区间忽略（回 200 全量）', () => {
    expect(parseByteRange('bytes=0-1,3-4', TOTAL)).toBeNull()
  })

  it('语法非法忽略', () => {
    expect(parseByteRange('bytes=abc', TOTAL)).toBeNull()
    expect(parseByteRange('items=0-1', TOTAL)).toBeNull()
    expect(parseByteRange('bytes=5-3', TOTAL)).toBeNull()
    expect(parseByteRange('bytes=-', TOTAL)).toBeNull()
  })

  it('缺头或空文件忽略', () => {
    expect(parseByteRange(null, TOTAL)).toBeNull()
    expect(parseByteRange(undefined, TOTAL)).toBeNull()
    expect(parseByteRange('', TOTAL)).toBeNull()
    expect(parseByteRange('bytes=0-1', 0)).toBeNull()
  })

  it('容忍头前后空白', () => {
    expect(parseByteRange('  bytes=10-19  ', TOTAL)).toEqual({ start: 10, end: 19 })
  })
})
