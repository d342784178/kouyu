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
  it('把双方身份、交际目的、场景与难度写进稳定的英文提示词', () => {
    const prompt = buildAnalysisSystemPrompt(ctx)
    expect(prompt).toContain('Learner role: 顾客. AI partner role: 前台.')
    expect(prompt).toContain('Communicative goal: 办理入住')
    expect(prompt).toContain('Scene: 酒店：入住')
    expect(prompt).toContain('focus on register and naturalness')
    expect(prompt).toContain('in clear, learner-friendly English')
  })

  it('要求三层判断互不替代', () => {
    const prompt = buildAnalysisSystemPrompt(ctx)
    expect(prompt).toContain('Judge three independent layers')
    expect(prompt).toContain('1) pragmatic')
    expect(prompt).toContain('2) accuracy')
    expect(prompt).toContain('3) naturalness')
  })

  it('缺身份时如实标注未指定，不编造角色', () => {
    const prompt = buildAnalysisSystemPrompt({})
    expect(prompt).toContain('Learner role: unspecified. AI partner role: unspecified.')
  })

  it('非英语界面只改变解释字段的输出语言，英语改写仍为练习目标', () => {
    const prompt = buildAnalysisSystemPrompt(ctx, 'zh')
    expect(prompt).toContain('in clear, learner-friendly Simplified Chinese')
    expect(prompt).toContain('Keep English example utterances, betterExpression and quoted evidence in English')
    expect(prompt).toContain('Learner role: 顾客')
  })
})

describe('buildAnalysisUserPrompt', () => {
  it('带上对方回应，并要求据此判断是否达成目的', () => {
    const text = buildAnalysisUserPrompt({
      ...ctx,
      userText: 'Give me a room.',
      aiMessage: 'Good evening, how can I help you?',
      aiResponse: 'Sorry, could you repeat that?',
      conversationHistory: [{ role: 'assistant', content: 'Good evening, how can I help you?' }, { role: 'user', content: 'Hello.' }],
    })
    expect(text).toContain('The other speaker responded: Sorry, could you repeat that?')
    expect(text).toContain('pass should be false')
    expect(text).toContain('AI (前台)')
    expect(text).toContain('Learner (顾客)')
    expect(text).toContain('Write every explanatory learner-facing field in English')
  })

  it('三层各有明确职责：语用看场合、语法只看形式、表达看地道', () => {
    const text = buildAnalysisSystemPrompt(ctx)
    expect(text).toContain('roles, relationship and setting')
    expect(text).toContain('tense, articles, prepositions, agreement, word class, sentence structure')
    expect(text).toContain('a native speaker would say it')
    // 得体与否不下硬规则：提示词只交代看哪些因素，判断权留给模型
    expect(text).not.toContain('no matter whether please is added')
  })

  it('没有回应时不留悬空提示', () => {
    const text = buildAnalysisUserPrompt({ ...ctx, userText: 'hi' })
    expect(text).not.toContain('pass should be false')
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
        // 语言形式的问题必须能指到句中片段，否则会被守卫退回"无结论"
        evidence: 'Give me',
        issue: '表达生硬',
        betterExpression: 'I would like a room for tonight.',
        explanation: '更自然的说法',
        alternatives: [{ expression: 'x', scenario: 'y' }],
      },
    })
    const analysis = buildUtteranceAnalysis({ userText: 'Give me a room.', raw, newId: () => 'x' })
    expect(analysis.evaluated).toBe(true)
    // 语言层有问题时不报 pass：徽标与弹层必须说同一件事。
    expect(analysis.status).toBe('warn')
    expect(analysis.expression.correct).toBe(true)
    expect(analysis.expression.natural).toBe(false)
    expect(analysis.expression.appropriate).toBe(false)
    // 语用结论原样来自模型，代码不改写它
    expect(analysis.expression.pragmaticIssue).toBe('对前台用命令式不够礼貌')
    expect(analysis.expression.pragmaticFix).toBe('Could I have a room for tonight, please?')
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

  it('语法层的负向判定指不到句中片段时，退回无结论而不是给错误标签', () => {
    // 这一句语法完全正确，模型却把"时机不对"写成了语法问题；
    // evidence 是"出示证件"这种句子里根本不存在的说法 → 判定无据，必须丢弃。
    const raw = JSON.stringify({
      pass: false,
      reason: '未回应证件要求',
      expression: {
        correct: false,
        natural: false,
        evidence: '出示证件',
        issue: '时机不对',
        betterExpression: 'Could I have a window seat, please?',
      },
    })
    const analysis = buildUtteranceAnalysis({
      userText: 'Give me a window seat now.',
      raw,
      newId: () => 'x',
    })
    expect(analysis.expression.correct).toBeUndefined()
    expect(analysis.expression.natural).toBeUndefined()
    expect(analysis.expression.issue).toBeUndefined()
    // 语义层照样保留：它说的是对话里的事实，与句中是否指得出片段无关
    expect(analysis.semanticPass).toBe(false)
    expect(analysis.reason).toBe('未回应证件要求')
  })

  it('把整句抄成 evidence 不算定位，语法负向判定照样被丢弃', () => {
    const raw = JSON.stringify({
      pass: true,
      expression: {
        correct: false,
        natural: false,
        evidence: 'Give me a window seat now.',
        issue: '语气不当',
      },
    })
    const analysis = buildUtteranceAnalysis({
      userText: 'Give me a window seat now.',
      raw,
      newId: () => 'x',
    })
    expect(analysis.expression.correct).toBeUndefined()
    expect(analysis.expression.natural).toBeUndefined()
  })

  it('语法层与语用层给出同一句修正时，语法层降级为无结论', () => {
    // 模型常把"Give me 太直接"这条语用建议抄进语法层，于是同一句既语法有误
    // 又给不出任何语法错误。两层说的是同一件事时，语法层那颗标签必须收回。
    const raw = JSON.stringify({
      pass: true,
      pragmatic: { appropriate: false, issue: '命令口气', betterExpression: 'Could I have a window seat, please?' },
      expression: {
        correct: false,
        natural: false,
        evidence: 'Give me',
        issue: '不够礼貌',
        betterExpression: 'Could I have a window seat, please?',
      },
    })
    const analysis = buildUtteranceAnalysis({
      userText: 'Give me a window seat now.',
      raw,
      newId: () => 'x',
    })
    expect(analysis.expression.correct).toBeUndefined()
    expect(analysis.expression.issue).toBeUndefined()
    // 语用层照旧：这条判断本身是对的
    expect(analysis.expression.appropriate).toBe(false)
    expect(analysis.expression.pragmaticFix).toBe('Could I have a window seat, please?')
  })

  it('appropriate=true 时清掉模型自带的"更得体的说法"，不给学生互相矛盾的提示', () => {
    const raw = JSON.stringify({
      pass: true,
      pragmatic: {
        appropriate: true,
        issue: '',
        betterExpression: 'Give me a window seat, please.',
        explanation: '直接而礼貌地请求座位，符合场合和身份。',
      },
      expression: { correct: true, natural: true },
    })
    const analysis = buildUtteranceAnalysis({ userText: 'Give me a window seat now.', raw, newId: () => 'x' })
    expect(analysis.expression.appropriate).toBe(true)
    expect(analysis.expression.pragmaticFix).toBeUndefined()
    expect(analysis.expression.pragmaticIssue).toBeUndefined()
    expect(analysis.status).toBe('pass')
  })

  it('语用得体与否完全由模型决定：代码不替它下这个结论', () => {
    // 同一句在服务人员面前、在朋友面前得体性不同，这个判断需要语境，只有模型能做。
    const raw = JSON.stringify({
      pass: true,
      pragmatic: { appropriate: true, issue: '', betterExpression: 'Give me a window seat now.' },
      expression: { correct: true, natural: true },
    })
    const analysis = buildUtteranceAnalysis({
      userText: 'Give me a window seat now.',
      raw,
      newId: () => 'x',
    })
    expect(analysis.expression.appropriate).toBe(true)
    // 空字符串没有信息量，统一归一成"没有这条结论"
    expect(analysis.expression.pragmaticIssue).toBeUndefined()
  })

  it('正向判定不需要 evidence：语法正确不因缺证据被抹掉', () => {
    const raw = JSON.stringify({
      pass: true,
      expression: { correct: true, natural: true, issue: '' },
    })
    const analysis = buildUtteranceAnalysis({ userText: 'hi', raw, newId: () => 'x' })
    expect(analysis.expression.correct).toBe(true)
    expect(analysis.expression.natural).toBe(true)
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
