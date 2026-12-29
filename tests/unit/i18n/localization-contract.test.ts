import { describe, expect, it } from 'vitest'
import { renderAttemptView } from '@/lib/scene-learning/attempt-view'
import { localizePracticeContent, localizeVocabulary } from '@/lib/i18n/merge'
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

  it('词表 overlay 按示例 ID 对齐，英文不返回 zh 专用字段', () => {
    const row = { definition: 'a place', examples: [{ id: 'ex_1', en: 'A seat.' }, { id: 'ex_2', en: 'A table.' }] }
    const overlay = { meaning: '座位', examples: [{ id: 'ex_2', translation: '桌子' }] }
    const zh = localizeVocabulary(row, 'zh', overlay) as any
    expect(zh.examples.map((e: any) => e.translation)).toEqual([undefined, '桌子'])
    const en = localizeVocabulary(row, 'en', overlay) as any
    expect(en.meaning).toBe('a place')
    expect(en.examples[1].translation).toBeUndefined()
    expect(en.examples[1].zh).toBeUndefined()
  })

  it('源哈希随判定字段变化而变，与纯展示音频字段无关', () => {
    const row = { id: 'q1', type: 'LISTENING', content: { intent: 'Ask.', audioUrl: 'a.mp3', intentOptions: [{ id: 'o1', text: 'Ask.', isCorrect: true }] } }
    const hash = computeContentSourceHash('practice_question', row)
    expect(computeContentSourceHash('practice_question', { ...row, content: { ...row.content, audioUrl: 'b.mp3' } })).toBe(hash)
    expect(computeContentSourceHash('practice_question', { ...row, content: { ...row.content, intentOptions: [{ id: 'o1', text: 'Ask.', isCorrect: false }] } })).not.toBe(hash)
  })
})
