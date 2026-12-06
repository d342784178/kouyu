import { describe, it, expect } from 'vitest'
import { extractJsonObject } from '@/lib/scene-learning/utterance'

describe('extractJsonObject', () => {
  it('提取纯 JSON', () => {
    expect(extractJsonObject('{"pass":true,"reason":"ok"}')).toEqual({ pass: true, reason: 'ok' })
  })

  it('提取前后带文字的 JSON', () => {
    const text = 'Here is my analysis:\n{"pass":false,"reason":"不匹配"}\nHope this helps!'
    expect(extractJsonObject(text)).toEqual({ pass: false, reason: '不匹配' })
  })

  it('跳过 reasoning 里的小对象，提取含目标键的 JSON', () => {
    const text = 'thinking {"step":1} then {"pass":true,"expression":{"natural":true}}'
    expect(extractJsonObject(text)).toEqual({ pass: true, expression: { natural: true } })
  })

  it('正确处理嵌套对象与字符串内的括号', () => {
    const text = '{"pass":true,"note":"a } brace { inside","expression":{"alternatives":[{"expression":"x"}]}}'
    const r = extractJsonObject<{ pass: boolean; note: string; expression: { alternatives: unknown[] } }>(text)
    expect(r?.pass).toBe(true)
    expect(r?.note).toBe('a } brace { inside')
    expect(r?.expression.alternatives).toHaveLength(1)
  })

  it('无目标 JSON 时返回 null', () => {
    expect(extractJsonObject('no json here')).toBeNull()
    expect(extractJsonObject('{"other":1}')).toBeNull()
  })

  it('自定义 requiredKey', () => {
    expect(extractJsonObject('prefix {"code":0,"data":"x"}', 'code')).toEqual({ code: 0, data: 'x' })
  })
})
