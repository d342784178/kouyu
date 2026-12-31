import { describe, expect, it } from 'vitest'
import { renderAttemptView } from '@/lib/scene-learning/attempt-view'
import { localizePhrase, localizePhraseExample, localizePracticeContent, localizeQaPair, localizeVocabulary, supportTranslation } from '@/lib/i18n/merge'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

const baseAttempt = {
  questionType: 'CONTROLLED_OUTPUT', verdict: 'incorrect', rawAnswer: 'I need a window.',
  questionContent: { requiredSlots: ['seatPreference', 'location'], intent: 'Ask for a window seat.' },
  reasoning: '还缺座位偏好，再试一次。', questionHash: 'h1', currentQuestionHash: 'h1',
  completed: false, missingSlots: ['seatPreference'], evidence: {}, feedbackLocale: 'zh',
}

describe('复盘理由按当前 locale 从结构化事实重渲染', () => {
  it('同一份结构化记录切换成英語后不再返回旧中文理由', () => {
    const view = renderAttemptView(baseAttempt, 'en')
    expect(view.reasoning).toBeTruthy()
    expect(view.reasoning).not.toMatch(/[\u3400-\u9fff]/)
    expect(view.reasoningStale).toBe(false)
  })

  it('听力选项 ID 用当前语言文案还原', () => {
    const view = renderAttemptView({
      ...baseAttempt, questionType: 'LISTENING', rawAnswer: 'opt_1',
      questionContent: { intentOptions: [{ id: 'opt_1', text: 'Ask for a refund.' }], explanation: 'The speaker wants their money back.' },
      completed: false, missingSlots: [],
    }, 'en')
    expect(view.displayAnswer).toBe('Ask for a refund.')
    expect(view.reasoning).toBe('The speaker wants their money back.')
  })

  it('旧记录或题面已变化时不把异语自由文本当作译文', () => {
    const legacy = renderAttemptView({ ...baseAttempt, questionHash: null }, 'en')
    expect(legacy.reasoning).toBeNull()
    expect(legacy.reasoningStale).toBe(true)
    const changed = renderAttemptView({ ...baseAttempt, currentQuestionHash: 'h2' }, 'en')
    expect(changed.reasoning).toBeNull()
    expect(changed.reasoningStale).toBe(true)
    const original = renderAttemptView({ ...baseAttempt, questionHash: null }, 'zh')
    expect(original.reasoning).toBe(baseAttempt.reasoning)
  })

  it('题面已变化的听力记录不回写当前选项文案，保留当时记录的原始答案', () => {
    const view = renderAttemptView({
      ...baseAttempt,
      questionType: 'LISTENING',
      rawAnswer: 'opt_1',
      questionHash: 'old-question-version',
      currentQuestionHash: 'new-question-version',
      reasoning: 'That is not the speaker\'s purpose. Listen for the key information.',
      questionContent: {
        intentOptions: [{ id: 'opt_1', text: 'This is today\'s wording for the same id.' }],
        explanation: 'A new explanation.',
      },
      completed: false,
      missingSlots: [],
      feedbackLocale: 'en',
    }, 'en')
    expect(view.displayAnswer).toBe('opt_1')
    // The stored reasoning was already produced in English, so it is truthful for an
    // English reader; only a version-dependent re-render is refused.
    expect(view.reasoning).toBe('That is not the speaker\'s purpose. Listen for the key information.')
    expect(view.reasoningStale).toBe(true)
  })

  it('跳过不生成语言相关的理由', () => {
    expect(renderAttemptView({ ...baseAttempt, verdict: 'skipped', reasoning: null }, 'en').reasoning).toBe('')
  })
})

describe('canonical 与 overlay 边界', () => {
  const canonical = { intent: 'Ask for a window seat.', explanation: 'Choose the option asking for a seat.', intentOptions: [{ id: 'opt_1', text: 'Ask for a window seat.', isCorrect: true }] }

  it('英文忽略 overlay，中文逐字段覆盖而判定字段不变', () => {
    const overlay = { intent: '想要靠窗座位', explanation: '选择请求靠窗座位的选项', intentOptions: [{ id: 'opt_1', text: '我想要靠窗的座位。' }] }
    const en = localizePracticeContent(canonical, 'en', overlay)
    expect(en).toEqual(canonical)
    const zh = localizePracticeContent(canonical, 'zh', overlay)
    expect(zh.intent).toBe(overlay.intent)
    expect(zh.intentOptions[0]).toEqual({ id: 'opt_1', text: '我想要靠窗的座位。', isCorrect: true })
    expect(localizePracticeContent(canonical, 'zh').intentOptions[0].text).toBe('Ask for a window seat.')
  })

  it('词表 overlay 按示例 ID 对齐，缺失时英文兜底，英文界面不返回翻译字段', () => {
    const row = { definition: 'a place', examples: [{ id: 'ex_1', en: 'A seat.' }, { id: 'ex_2', en: 'A table.' }] }
    const overlay = { meaning: '座位', examples: [{ id: 'ex_2', translation: '桌子' }] }
    const zh = localizeVocabulary(row, 'zh', overlay) as any
    expect(zh.examples.map((e: any) => e.translation)).toEqual(['A seat.', '桌子'])
    const en = localizeVocabulary(row, 'en', overlay) as any
    expect(en.meaning).toBe('a place')
    expect(en.examples[1].translation).toBeUndefined()
    expect(en.examples[1].zh).toBeUndefined()
  })

  it('QA 任一翻译字段缺失、空白或整份 overlay 缺失时，非英文界面回落到 canonical 英文', () => {
    const qa = {
      triggerText: 'Could I get a window seat?',
      followUps: [{ id: 'f1', text: 'Sure, here you are.' }],
      alternatives: [{ id: 'a1', text: 'Yes, please.' }],
      scenarioHint: 'At the airline counter.',
      usageNote: 'Polite request.',
      learningGoal: 'Ask for a window seat.',
      vocabulary: [{ id: 'v1', meaning: 'a seat next to the window' }],
    }
    const missing = localizeQaPair(qa, 'zh') as any
    expect(missing.triggerTranslation).toBe('Could I get a window seat?');
    expect(missing.followUps[0].translation).toBe('Sure, here you are.');
    expect(missing.alternatives[0].translation).toBe('Yes, please.');
    expect(missing.vocabulary[0].meaning).toBe('a seat next to the window');
    expect(missing.scenarioHint).toBe('At the airline counter.');
    expect(missing.usageNote).toBe('Polite request.');
    expect(missing.learningGoalText).toBe('Ask for a window seat.');
    const blank = localizeQaPair(qa, 'zh', {
      triggerTranslation: '   ',
      followUps: [{ id: 'f1', translation: '' }],
      alternatives: [{ id: 'a1', translation: ' ' }],
      scenarioHint: '', usageNote: '  ', learningGoal: '',
      vocabulary: [{ id: 'v1', meaning: ' ' }],
    }) as any
    expect(blank.triggerTranslation).toBe('Could I get a window seat?');
    expect(blank.followUps[0].translation).toBe('Sure, here you are.');
    expect(blank.alternatives[0].translation).toBe('Yes, please.');
    expect(blank.vocabulary[0].meaning).toBe('a seat next to the window');
    expect(blank.scenarioHint).toBe('At the airline counter.');
    const overlaid = localizeQaPair(qa, 'zh', {
      triggerTranslation: '可以给我一个靠窗座位吗？',
      followUps: [{ id: 'f1', translation: '当然，给您。' }],
      alternatives: [{ id: 'a1', translation: '好的，谢谢。' }],
      scenarioHint: '在航空公司柜台。', usageNote: '礼貌请求。', learningGoal: '请求靠窗座位。',
      vocabulary: [{ id: 'v1', meaning: '靠窗的座位' }],
    }) as any
    expect(overlaid.triggerTranslation).toBe('可以给我一个靠窗座位吗？');
    expect(overlaid.followUps[0].translation).toBe('当然，给您。');
    expect(overlaid.alternatives[0].translation).toBe('好的，谢谢。');
    expect(overlaid.vocabulary[0].meaning).toBe('靠窗的座位');
    expect(overlaid.scenarioHint).toBe('在航空公司柜台。');
    const englishUi = localizeQaPair(qa, 'en', { triggerTranslation: '可以给我一个靠窗座位吗？', followUps: [{ id: 'f1', translation: '当然。' }] }) as any
    expect(englishUi.triggerTranslation).toBeUndefined();
    expect(englishUi.followUps[0].translation).toBeUndefined();
    expect(englishUi.alternatives[0].translation).toBeUndefined();
  })

  it('短语、短语例句与支持译文助手遵循同一英文兜底规则', () => {
    const phrase = { english: 'window seat', pronunciationTips: 'WIN-doh seet' }
    expect((localizePhrase(phrase, 'zh') as any).translation).toBe('window seat');
    expect((localizePhrase(phrase, 'zh', { translation: '靠窗座位' }) as any).translation).toBe('靠窗座位');
    expect((localizePhrase(phrase, 'zh', { translation: ' ' }) as any).translation).toBe('window seat');
    expect((localizePhrase(phrase, 'en', { translation: '靠窗座位' }) as any).translation).toBeUndefined();
    const example = { english: 'Could I get a window seat?', title: 'At the counter', desc: '', usage: '' }
    expect((localizePhraseExample(example, 'zh') as any).translation).toBe('Could I get a window seat?');
    expect((localizePhraseExample(example, 'zh', { translation: '可以给我一个靠窗座位吗？' }) as any).translation).toBe('可以给我一个靠窗座位吗？');
    expect((localizePhraseExample(example, 'zh', { translation: '' }) as any).translation).toBe('Could I get a window seat?');
    expect((localizePhraseExample(example, 'en', { translation: '可以给我一个靠窗座位吗？' }) as any).translation).toBeUndefined();
    expect(supportTranslation('zh', undefined, 'Could I get a window seat?')).toBe('Could I get a window seat?');
    expect(supportTranslation('zh', '  ', 'Could I get a window seat?')).toBe('Could I get a window seat?');
    expect(supportTranslation('zh', '可以给我一个靠窗座位吗？', 'Could I get a window seat?')).toBe('可以给我一个靠窗座位吗？');
    expect(supportTranslation('en', '可以给我一个靠窗座位吗？', 'Could I get a window seat?')).toBeUndefined();
    expect(supportTranslation('en', undefined, 'Could I get a window seat?')).toBeUndefined();
  })

  it('源哈希随判定字段变化而变，与纯展示音频字段无关', () => {
    const row = { id: 'q1', type: 'LISTENING', content: { intent: 'Ask.', audioUrl: 'a.mp3', intentOptions: [{ id: 'o1', text: 'Ask.', isCorrect: true }] } }
    const hash = computeContentSourceHash('practice_question', row)
    expect(computeContentSourceHash('practice_question', { ...row, content: { ...row.content, audioUrl: 'b.mp3' } })).toBe(hash)
    expect(computeContentSourceHash('practice_question', { ...row, content: { ...row.content, intentOptions: [{ id: 'o1', text: 'Ask.', isCorrect: false }] } })).not.toBe(hash)
  })
})
