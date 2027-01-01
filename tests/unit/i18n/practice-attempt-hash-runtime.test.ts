import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

const state = vi.hoisted(() => ({
  questions: [] as Record<string, any>[],
  attempts: [] as Record<string, any>[],
  questionOverlays: {} as Record<string, Record<string, any>>,
}))

vi.mock('@/lib/db/index', async () => {
  const schema = await import('@/lib/db/schema')
  return {
    db: {
      select: (selection?: Record<string, unknown>) => ({
        from: (table: unknown) => ({
          where: () => ({
            orderBy: async () => table === schema.practiceQuestions ? state.questions : [],
          }),
          innerJoin: () => ({
            where: () => ({
              orderBy: async () => state.attempts,
            }),
          }),
        }),
      }),
    },
  }
})

vi.mock('@/lib/db/cache', () => ({
  cachedCatalog: (_keyParts: string[], load: (...args: unknown[]) => Promise<unknown>) => load,
}))

vi.mock('@/lib/db/localizations', () => ({
  loadUsableOverlays: async (entityType: string) =>
    entityType === 'practice_question' ? new Map(Object.entries(state.questionOverlays)) : new Map(),
}))

import { getPracticeAttemptsWithQuestion } from '@/lib/db/sub-scenes'
import { renderAttemptView } from '@/lib/scene-learning/attempt-view'
import { practiceT } from '../../helpers/catalog-translator'

const content = {
  audioUrl: '/audio/test.mp3',
  speakerText: 'Could you tell me where the gate is?',
  explanation: 'The speaker is asking for directions.',
  intentOptions: [
    { id: 'opt_wrong', text: 'Offer a drink.', isCorrect: false },
    { id: 'opt_right', text: 'Ask for directions.', isCorrect: true },
  ],
}

describe('作答读取的 currentQuestionHash 与写入合同一致', () => {
  beforeEach(() => {
    state.questionOverlays = {}
    state.questions = [{
      id: 'sub1_LISTENING_1',
      subSceneId: 'sub1',
      type: 'LISTENING',
      qaId: 'qa1',
      order: 1,
      level: 'basic',
      content,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    }]
    const writeHash = computeContentSourceHash('practice_question', state.questions[0])
    state.attempts = [{
      id: 'attempt-1',
      questionId: 'sub1_LISTENING_1',
      rawAnswer: 'opt_wrong',
      verdict: 'incorrect',
      hintLevel: 0,
      attemptNo: 1,
      reasoning: 'That is not the speaker\'s purpose. Listen for the key information.',
      createdAt: new Date('2026-01-02T00:00:00Z'),
      questionHash: writeHash,
      completed: false,
      missingSlots: [],
      evidence: null,
      feedbackLocale: 'en',
      questionType: 'LISTENING',
      questionOrder: 1,
      questionContent: content,
      questionQaId: 'qa1',
    }]
  })

  it('英文读取用完整 canonical 题算哈希，使最新记录仍为 current 并可重渲染', async () => {
    const [attempt] = await getPracticeAttemptsWithQuestion('sub1', 'user-1', 'en')
    const expected = computeContentSourceHash('practice_question', state.questions[0])
    expect(attempt.questionHash).toBe(expected)
    expect(attempt.currentQuestionHash).toBe(expected)

    const view = renderAttemptView(attempt, 'en')
    expect(view.reasoningStale).toBe(false)
    expect(view.reasoning).toBe('The speaker is asking for directions.')
    expect(view.displayAnswer).toBe('Offer a drink.')
  })

  it('题面随后更新时，同一记录的 current 变为新哈希而不是固定常量', async () => {
    const oldHash = state.attempts[0].questionHash
    state.questions[0] = {
      ...state.questions[0],
      content: { ...content, explanation: 'The speaker wants to know the gate location.' },
    }
    const [attempt] = await getPracticeAttemptsWithQuestion('sub1', 'user-1', 'en')
    expect(attempt.questionHash).toBe(oldHash)
    expect(attempt.currentQuestionHash).toBe(computeContentSourceHash('practice_question', state.questions[0]))
    expect(attempt.currentQuestionHash).not.toBe(oldHash)
    expect(attempt.currentQuestionHash).not.toBe(computeContentSourceHash('practice_question', content))
    expect(renderAttemptView(attempt, 'en').reasoningStale).toBe(true)
  })

  it('中文听力复盘缺少可用 overlay 时，不把题面里的英文 canonical 回退当作中文解释', async () => {
    state.attempts[0] = { ...state.attempts[0], feedbackLocale: 'zh', reasoning: '这句话的目的不是这个，注意对方说的关键信息。' }
    const [attempt] = await getPracticeAttemptsWithQuestion('sub1', 'user-1', 'zh')
    // The display merge still honestly falls back to English when no zh overlay exists…
    expect((attempt.questionContent as Record<string, any>).explanation).toBe(content.explanation)
    // …but only a validated overlay may supply localized LISTENING feedback.
    expect(attempt.feedbackExplanation).toBeNull()
    const view = renderAttemptView(attempt, 'zh', practiceT.zh)
    expect(view.reasoningStale).toBe(false)
    expect(view.reasoning).toBe('这句话的目的不是这个，注意对方说的关键信息。')
    expect(view.reasoning).not.toContain('The speaker is asking for directions.')
  })

  it('中文听力复盘有可用 overlay 时使用校验后的中文解释', async () => {
    state.attempts[0] = { ...state.attempts[0], feedbackLocale: 'zh', reasoning: '这句话的目的不是这个，注意对方说的关键信息。' }
    state.questionOverlays = {
      [state.questions[0].id]: { explanation: '说话者是在询问方向。' },
    }
    const [attempt] = await getPracticeAttemptsWithQuestion('sub1', 'user-1', 'zh')
    expect(attempt.feedbackExplanation).toBe('说话者是在询问方向。')
    const view = renderAttemptView(attempt, 'zh', practiceT.zh)
    expect(view.reasoning).toBe('说话者是在询问方向。')
    expect(view.reasoningStale).toBe(false)
  })
})
