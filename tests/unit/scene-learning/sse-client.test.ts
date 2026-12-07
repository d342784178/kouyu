/**
 * sse-client.ts 单元测试
 * 覆盖：单事件、跨 chunk 切碎、多行 data、event 字段、注释、末尾无空行。
 */
import { describe, it, expect } from 'vitest'
import { parseSSEChunk, parseEventData } from '@/lib/scene-learning/sse-client'

describe('parseSSEChunk', () => {
  it('解析单个 data 事件', () => {
    const r = parseSSEChunk('', 'data: hello\n\n')
    expect(r.events).toEqual([{ event: 'message', data: 'hello' }])
    expect(r.rest).toBe('')
  })

  it('解析带 event 字段的事件', () => {
    const r = parseSSEChunk('', 'event: delta\ndata: {"text":"hi"}\n\n')
    expect(r.events).toEqual([{ event: 'delta', data: '{"text":"hi"}' }])
  })

  it('多行 data 合并为一行', () => {
    const r = parseSSEChunk('', 'data: line1\ndata: line2\n\n')
    expect(r.events).toEqual([{ event: 'message', data: 'line1\nline2' }])
  })

  it('跨 chunk 切碎仍能正确还原', () => {
    const parts = ['data: hel', 'lo world\n\n', 'data: next\n\n']
    let buffer = ''
    const all: any[] = []
    for (const p of parts) {
      const r = parseSSEChunk(buffer, p)
      buffer = r.rest
      all.push(...r.events)
    }
    expect(all).toEqual([
      { event: 'message', data: 'hello world' },
      { event: 'message', data: 'next' },
    ])
    expect(buffer).toBe('')
  })

  it('忽略注释与心跳行', () => {
    const r = parseSSEChunk('', ': ping\ndata: ok\n\n')
    expect(r.events).toEqual([{ event: 'message', data: 'ok' }])
  })

  it('保留未完整的残片', () => {
    const r = parseSSEChunk('', 'data: partial')
    expect(r.events).toEqual([])
    expect(r.rest).toBe('data: partial')
  })

  it('\r\n 分隔也支持', () => {
    const r = parseSSEChunk('', 'event: meta\r\ndata: x\r\n\r\n')
    expect(r.events).toEqual([{ event: 'meta', data: 'x' }])
  })
})

describe('parseEventData', () => {
  it('解析合法 JSON', () => {
    expect(parseEventData('{"a":1}')).toEqual({ a: 1 })
  })
  it('解析失败返回 null', () => {
    expect(parseEventData('not json')).toBeNull()
  })
})
