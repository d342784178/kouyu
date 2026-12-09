/**
 * 统一消息模型的映射：两条来源链路（练习 store、open-test 页面）的字段差异
 * 只允许在这里收敛。若某处再写一遍映射，就会出现"气泡读 content、动作条读 text"
 * 这类缺陷。
 *
 * AI 对话页那条 role='ai' 的第三套结构已删除：它自己就生产 UiMessage，
 * 不再需要一条把 'ai' 翻成 'assistant' 的分支——留着只会让第二套角色词汇看起来合法。
 */
import { describe, it, expect } from 'vitest'
import { toUiMessage, toUiMessages } from '@/lib/chat/types'

describe('toUiMessage', () => {
  it('ConversationMessage：content → text，role/音频/分析原样保留', () => {
    const message = toUiMessage({
      id: 'm1',
      role: 'assistant',
      content: 'Good morning.',
      timestamp: 1700000000000,
      audioUrl: '/open.mp3',
      audioUrls: ['/s1.mp3', '/s2.mp3'],
    })
    expect(message).toEqual({
      id: 'm1',
      role: 'assistant',
      text: 'Good morning.',
      audioUrl: '/open.mp3',
      audioUrls: ['/s1.mp3', '/s2.mp3'],
      recordingUrl: undefined,
      pronunciationAssessment: undefined,
      utteranceAnalysis: undefined,
      isAnalyzing: undefined,
      timestamp: 1700000000000,
    })
  })

  it('open-test Message：与 store 结构同形，同样走 content → text', () => {
    const message = toUiMessage({
      id: 'm2',
      role: 'user',
      content: 'I need a room.',
      timestamp: 1,
      recordingUrl: 'blob:rec',
      isAnalyzing: true,
    })
    expect(message.text).toBe('I need a room.')
    expect(message.role).toBe('user')
    expect(message.recordingUrl).toBe('blob:rec')
    expect(message.isAnalyzing).toBe(true)
  })

  it('toUiMessages 批量映射保持顺序与身份', () => {
    const list = toUiMessages([
      { id: 'u1', role: 'user' as const, content: 'a' },
      { id: 'a1', role: 'assistant' as const, content: 'b' },
    ])
    expect(list.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(list.map((m) => m.text)).toEqual(['a', 'b'])
  })
})
