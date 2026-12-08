import { describe, expect, it } from 'vitest'
import {
  buildAnalysisSystemPrompt,
  buildAnalysisUserPrompt,
  buildUtteranceAnalysis,
} from '@/lib/scene-learning/utterance-analysis'

const ctx = {
  userRole: '顾客',
  aiRole: '前台',
  dialogueGoal: '办理入住',
  sceneContext: '酒店：入住',
  difficultyLevel: 'hard',
}

describe('buildAnalysisSystemPrompt', () => {
  it('把双方身份、交际目的、场景与难度写进提示词', () => {
    const prompt = buildAnalysisSystemPrompt(ctx)
    expect(prompt).toContain('学习者扮演：顾客')
    expect(prompt).toContain('你（AI）扮演：前台')
    expect(prompt).toContain('本次交际目的：办理入住')
    expect(prompt).toContain('场景：酒店：入住')
    expect(prompt).toContain('语域得体')
  })

  it('要求三层判断互不替代', () => {
    const prompt = buildAnalysisSystemPrompt(ctx)
    expect(prompt).toContain('语用层')
    expect(prompt).toContain('语法层')
    expect(prompt).toContain('表达层')
  })

  it('缺身份时如实标注未指定，不编造角色', () => {
    const prompt = buildAnalysisSystemPrompt({})
    expect(prompt).toContain('（未指定）')
  })
})

describe('buildAnalysisUserPrompt', () => {
  it('带上对方回应，并要求据此判断是否达成目的', () => {
    const text = buildAnalysisUserPrompt({
      ...ctx,
      userText: 'Give me a room.',
      aiMessage: 'Good evening, how can I help you?',
      aiResponse: 'Sorry, could you repeat that?',
      conversationHistory: [{ role: 'assistant', content: 'Good evening, how can I help you?' }],
    })
    expect(text).toContain('对方听完这句之后的回应：Sorry, could you repeat that?')
    expect(text).toContain('pass 应为 false')
    expect(text).toContain('AI（前台）')
  })

  it('没有回应时不留悬空提示', () => {
    const text = buildAnalysisUserPrompt({ ...ctx, userText: 'hi' })
    expect(text).not.toContain('pass 应为 false')
  })

  it('历史超过窗口时保留开场白与最近若干条', () => {
    const history = [
      { role: 'assistant', content: 'opening line' },
      ...Array.from({ length: 20 }, (_, i) => ({ role: 'user', content: 'u' + i })),
    ]
    const text = buildAnalysisUserPrompt({ ...ctx, userText: 'now', conversationHistory: history })
    expect(text).toContain('opening line')
    expect(text).toContain('u19')
    expect(text).not.toContain('u0\n')
  })
})

describe('buildUtteranceAnalysis', () => {
  it('解析失败时诚实标记未评估，绝不给满分兜底', () => {
    const analysis = buildUtteranceAnalysis({ userText: 'hello', raw: '模型胡说八道', newId: () => 'x' })
    expect(analysis.evaluated).toBe(false)
    expect(analysis.status).toBe('unknown')
    expect(analysis.expression.correct).toBeUndefined()
    expect(analysis.expression.natural).toBeUndefined()
    expect(analysis.semanticPass).toBe(false)
  })

  it('正常解析时三层判定齐全，且清空替代表达（单一真源在 alternatives 接口）', () => {
    const raw = JSON.stringify({
      pass: true,
      reason: '回应了问候',
      hint: '',
      pragmatic: {
        appropriate: false,
        issue: '对前台用命令式不够礼貌',
        betterExpression: 'Could I have a room for tonight, please?',
        explanation: '对服务人员宜用委婉问句',
      },
      expression: {
        correct: true,
        natural: false,
        issue: '表达生硬',
        betterExpression: 'I would like a room for tonight.',
        explanation: '更自然的说法',
        alternatives: [{ expression: 'x', scenario: 'y' }],
      },
    })
    const analysis = buildUtteranceAnalysis({ userText: 'Give me a room.', raw, newId: () => 'x' })
    expect(analysis.evaluated).toBe(true)
    expect(analysis.status).toBe('pass')
    expect(analysis.expression.correct).toBe(true)
    expect(analysis.expression.natural).toBe(false)
    expect(analysis.expression.appropriate).toBe(false)
    expect(analysis.expression.pragmaticIssue).toContain('命令式')
    expect(analysis.expression.pragmaticFix).toContain('Could I')
    expect(analysis.expression.alternatives).toEqual([])
    expect(analysis.reason).toBe('回应了问候')
  })

  it('pass=false 时 status 为 warn 并保留 hint', () => {
    const raw = JSON.stringify({ pass: false, reason: '答非所问', hint: '先回答对方的问题' })
    const analysis = buildUtteranceAnalysis({ userText: 'blah', raw, newId: () => 'x' })
    expect(analysis.semanticPass).toBe(false)
    expect(analysis.status).toBe('warn')
    expect(analysis.hint).toBe('先回答对方的问题')
  })

  it('缺语用字段时不伪造判定', () => {
    const raw = JSON.stringify({ pass: true, expression: { correct: true, natural: true } })
    const analysis = buildUtteranceAnalysis({ userText: 'ok', raw, newId: () => 'x' })
    expect(analysis.expression.appropriate).toBeUndefined()
  })

  it('发音结果原样挂载，不被文本分析覆盖', () => {
    const pronunciation = {
      accuracyScore: 90, fluencyScore: 88, prosodyScore: 80,
      completenessScore: 100, pronunciationScore: 89, wordFeedback: [],
    }
    const analysis = buildUtteranceAnalysis({
      userText: 'hi',
      raw: JSON.stringify({ pass: true }),
      pronunciation,
      pronunciationBasis: 'self',
      recordingUrl: '/r.webm',
      newId: () => 'x',
    })
    expect(analysis.pronunciation?.pronunciationScore).toBe(89)
    expect(analysis.pronunciationBasis).toBe('self')
    expect(analysis.recordingUrl).toBe('/r.webm')
  })
})
