/**
 * analyzeCompletedTurn：一次分析怎么做。
 *  - 载荷必须经 buildPayloadForMessage 组装（带上一句 AI 与之后的第一句回应）；
 *  - 发音结果必须合并进结论（否则点开弹层发音页永远是空的）；
 *  - 失败不写回结论（失败是一次性事件，不该被缓存成永久无结论）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { analyzeCompletedTurn } from '@/lib/chat/useTurnAnalysis'
import type { UtteranceAnalysis } from '@/types'

const messages = [
  { id: 'm1', role: 'assistant' as const, text: 'Good morning, welcome.' },
  { id: 'm2', role: 'user' as const, text: 'Give me a room.', recordingUrl: 'blob:rec' },
  { id: 'm3', role: 'assistant' as const, text: 'Sorry, could you rephrase?' },
]

const serverAnalysis: UtteranceAnalysis = {
  id: 'utt_1',
  userText: 'Give me a room.',
  semanticPass: false,
  reason: '对方没听懂',
  expression: { alternatives: [] },
  evaluated: true,
  status: 'warn',
}

afterEach(() => { vi.unstubAllGlobals() })

describe('analyzeCompletedTurn', () => {
  it('经 buildPayloadForMessage 组装载荷：带上文与对方回应，并按 id 写回', async () => {
    let sent: any = null
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body))
      return new Response(JSON.stringify(serverAnalysis), { status: 200 })
    }))
    const patches: Array<[string, unknown]> = []
    const result = await analyzeCompletedTurn({
      messages,
      targetId: 'm2',
      context: { userRole: '顾客', aiRole: '前台', dialogueGoal: '办理入住' },
      patch: (id, patch) => patches.push([id, patch]),
    })
    expect(sent.userText).toBe('Give me a room.')
    expect(sent.aiMessage).toBe('Good morning, welcome.')
    expect(sent.aiResponse).toBe('Sorry, could you rephrase?')
    expect(sent.userRole).toBe('顾客')
    expect(result?.id).toBe('utt_1')
    // 先标"分析中"，再写结论——顺序决定按钮有没有转圈的机会。
    expect(patches[0]).toEqual(['m2', { isAnalyzing: true }])
    expect((patches[1][1] as { utteranceAnalysis: UtteranceAnalysis }).utteranceAnalysis.id).toBe('utt_1')
  })

  it('发音结果合并进结论，并把 recordingUrl 带过去', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(serverAnalysis), { status: 200 })))
    const patches: Array<[string, any]> = []
    await analyzeCompletedTurn({
      messages,
      targetId: 'm2',
      context: {},
      patch: (id, patch) => patches.push([id, patch]),
      getPronunciation: async () => ({
        pronunciation: { pronunciationScore: 88 } as never,
        recordingUrl: 'blob:fresh',
      }),
    })
    const written = patches[1][1].utteranceAnalysis as UtteranceAnalysis
    expect(written.pronunciation?.pronunciationScore).toBe(88)
    expect(written.recordingUrl).toBe('blob:fresh')
  })

  it('服务端没给结论（非 2xx）→ 不写回 utteranceAnalysis，只收掉 isAnalyzing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    const patches: Array<[string, any]> = []
    const result = await analyzeCompletedTurn({
      messages,
      targetId: 'm2',
      context: {},
      patch: (id, patch) => patches.push([id, patch]),
    })
    expect(result).toBeNull()
    expect(patches).toEqual([
      ['m2', { isAnalyzing: true }],
      ['m2', { isAnalyzing: false }],
    ])
  })

  it('消息不存在时返回 null，不发请求', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    const result = await analyzeCompletedTurn({
      messages,
      targetId: 'missing',
      context: {},
      patch: () => {},
    })
    expect(result).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })
})
