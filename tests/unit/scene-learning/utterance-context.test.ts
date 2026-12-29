import { describe, expect, it } from 'vitest'
import {
  buildAnalyzePayload,
  difficultyRubric,
  formatDialogueForPrompt,
  selectHistoryWindow,
} from '@/lib/scene-learning/utterance-context'

const ctx = { userRole: '顾客', aiRole: '前台', dialogueGoal: '办理入住' }

describe('selectHistoryWindow', () => {
  it('短对话原样返回', () => {
    const messages = [{ role: 'assistant', content: 'a' }, { role: 'user', content: 'b' }]
    expect(selectHistoryWindow(messages, { recent: 8 })).toEqual(messages)
  })

  it('长对话同时保留开场白与末尾：身份不再被截掉', () => {
    const messages = [
      { role: 'assistant', content: 'opening' },
      ...Array.from({ length: 12 }, (_, i) => ({ role: 'user', content: 'u' + i })),
    ]
    const windowed = selectHistoryWindow(messages, { recent: 4 })
    expect(windowed[0].content).toBe('opening')
    expect(windowed).toHaveLength(5)
    expect(windowed.at(-1)?.content).toBe('u11')
  })

  it('keepLeading=0 时退化为纯尾部窗口', () => {
    const messages = [
      { role: 'assistant', content: 'opening' },
      ...Array.from({ length: 6 }, (_, i) => ({ role: 'user', content: 'u' + i })),
    ]
    const windowed = selectHistoryWindow(messages, { recent: 3, keepLeading: 0 })
    expect(windowed.map((m) => m.content)).toEqual(['u3', 'u4', 'u5'])
  })
})

describe('formatDialogueForPrompt', () => {
  it('历史里带角色名，模型能看见身份', () => {
    const text = formatDialogueForPrompt(
      [{ role: 'assistant', content: 'Good evening!' }, { role: 'user', content: 'Hi.' }],
      ctx,
    )
    expect(text).toContain('AI (前台): Good evening!')
    expect(text).toContain('Learner (顾客): Hi.')
  })

  it('缺角色名时退回中性称呼', () => {
    // 用 'assistant'：历史上的 'ai' 词汇已在适配器边界被转换，
    // 这里若还喂 'ai'，等于把「两套角色词汇」当成受支持的行为钉下来。
    const text = formatDialogueForPrompt([{ role: 'assistant', content: 'hello' }], {})
    expect(text).toBe('AI: hello')
  })

  it('跳过空内容，避免提示词里出现空行噪音', () => {
    expect(formatDialogueForPrompt([{ role: 'user', content: '   ' }], ctx)).toBe('')
  })
})

describe('buildAnalyzePayload', () => {
  it('把身份、目标、难度与历史窗口一次性组装完整', () => {
    const history = [
      { role: 'assistant', content: 'opening' },
      ...Array.from({ length: 10 }, (_, i) => ({ role: 'user', content: 'u' + i })),
    ]
    const payload = buildAnalyzePayload({
      userText: 'I would like a room.',
      context: { ...ctx, sceneContext: '酒店：入住', difficultyLevel: 'hard' },
      history,
      window: { recent: 4 },
    })
    expect(payload.userRole).toBe('顾客')
    expect(payload.aiRole).toBe('前台')
    expect(payload.dialogueGoal).toBe('办理入住')
    expect(payload.difficultyLevel).toBe('hard')
    expect(payload.sceneContext).toBe('酒店：入住')
    // aiMessage 取全量历史里最近的 assistant，不受窗口影响
    expect(payload.aiMessage).toBe('opening')
    expect(payload.conversationHistory?.[0].content).toBe('opening')
  })

  it('没有 assistant 时 aiMessage 为空，不伪造对方发言', () => {
    const payload = buildAnalyzePayload({
      userText: 'hello',
      context: ctx,
      history: [{ role: 'user', content: 'hi' }],
    })
    expect(payload.aiMessage).toBeUndefined()
  })
})

describe('difficultyRubric', () => {
  it('三档给出不同期望线', () => {
    expect(difficultyRubric('easy')).toContain('不要求语域得体')
    expect(difficultyRubric('hard')).toContain('语域得体')
    expect(difficultyRubric('medium')).toContain('表达自然')
    expect(difficultyRubric(undefined)).toContain('medium')
  })
})
