import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { computeContentSourceHash } from '@/lib/i18n/content-hash'

const state = vi.hoisted(() => ({
  question: null as Record<string, any> | null,
  localizedExplanation: null as string | null,
  recorded: [] as Record<string, any>[],
  userSequence: 0,
}))

vi.mock('@/lib/vocab/server/identity', () => ({
  getCurrentUser: async () => ({ id: `attempt-test-user-${++state.userSequence}` }),
}))

vi.mock('@/lib/db', () => ({
  sql: async () => [{ total: 1 }],
}))

vi.mock('@/lib/llm', () => ({
  callLLMForScene: vi.fn(async () => {
    throw new Error('LISTENING must be judged without an LLM call')
  }),
  LLMMessage: {},
}))

vi.mock('@/lib/db/sub-scenes', () => ({
  getPracticeQuestionById: async (id: string) => state.question?.id === id ? state.question : null,
  getUsablePracticeExplanation: async (_question: unknown, locale: string) =>
    locale === 'zh' ? state.localizedExplanation : null,
  getPracticeAttemptsWithQuestion: async (_subSceneId: string, _userId: string, locale: string) =>
    state.recorded.map((r) => ({
      id: r.id, questionId: r.questionId, rawAnswer: r.rawAnswer, verdict: r.verdict,
      hintLevel: r.hintLevel, attemptNo: r.attemptNo, reasoning: r.reasoning,
      createdAt: '2026-01-02T00:00:00.000Z', questionHash: r.questionHash, completed: r.completed,
      missingSlots: r.missingSlots, evidence: r.evidence, feedbackLocale: r.feedbackLocale,
      questionType: 'LISTENING', questionOrder: 1,
      // Mirrors localizePracticeContent for missing overlays: explanation falls back to English.
      questionContent: {
        ...content,
        ...(locale === 'zh' && state.localizedExplanation ? { explanation: state.localizedExplanation } : {}),
      },
      questionQaId: 'qa1', currentQuestionHash: r.questionHash,
      feedbackExplanation: locale === 'zh' ? state.localizedExplanation : null,
    })),
  recordPracticeAttempt: async (attempt: Record<string, any>) => {
    state.recorded.push(attempt)
  },
}))

import { POST } from '@/app/api/practice/attempt/route'
import { GET as getAttempts } from '@/app/api/sub-scenes/[subSceneId]/practice/attempts/route'

const content = {
  audioUrl: '/audio/gate.mp3',
  speakerText: 'Could you tell me where the gate is?',
  explanation: 'The speaker is asking for directions.',
  intentOptions: [
    { id: 'opt_wrong', text: 'Offer a drink.', isCorrect: false },
    { id: 'opt_right', text: 'Ask for directions.', isCorrect: true },
  ],
}

function submit(locale: string, rawAnswer: string) {
  return POST(new NextRequest(`http://localhost/api/practice/attempt?locale=${locale}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ questionId: 'q_listening', rawAnswer }),
  }))
}

describe('LISTENING 即时反馈的语言与落库一致性', () => {
  beforeEach(() => {
    state.question = {
      id: 'q_listening',
      subSceneId: 'sub1',
      type: 'LISTENING',
      qaId: 'qa1',
      order: 1,
      level: 'basic',
      content,
    }
    state.localizedExplanation = '说话者是在询问方向。'
    state.recorded = []
  })

  it('中文答错时展示并记录 zh overlay 的解释，判定仍使用 canonical 选项', async () => {
    const response = await submit('zh', 'opt_wrong')
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ evaluated: true, verdict: 'incorrect', reasoning: '说话者是在询问方向。' })
    expect(state.recorded).toHaveLength(1)
    expect(state.recorded[0]).toMatchObject({
      rawAnswer: 'opt_wrong',
      verdict: 'incorrect',
      reasoning: '说话者是在询问方向。',
      feedbackLocale: 'zh',
      completed: false,
      questionHash: computeContentSourceHash('practice_question', state.question),
    })
  })

  it('中文 overlay 缺失时使用中文兜底，不把 canonical 英文解释冒充中文反馈', async () => {
    state.localizedExplanation = null
    const response = await submit('zh', 'opt_wrong')
    const body = await response.json()
    expect(body.reasoning).toBe('这句话的目的不是这个，注意对方说的关键信息。')
    expect(body.reasoning).not.toContain('The speaker is asking for directions.')
    expect(state.recorded[0].reasoning).toBe(body.reasoning)
    expect(state.recorded[0].feedbackLocale).toBe('zh')
  })

  it('中文答对仍给出中文肯定反馈且不依赖 overlay', async () => {
    state.localizedExplanation = null
    const response = await submit('zh', 'opt_right')
    const body = await response.json()
    expect(body).toMatchObject({ verdict: 'correct', completed: true, reasoning: '你听出了对方这句话的目的。' })
    expect(state.recorded[0]).toMatchObject({ verdict: 'correct', feedbackLocale: 'zh', completed: true })
  })

  it('英文答错继续使用 canonical 英文解释并标记 feedbackLocale=en', async () => {
    const response = await submit('en', 'opt_wrong')
    const body = await response.json()
    expect(body.reasoning).toBe('The speaker is asking for directions.')
    expect(state.recorded[0]).toMatchObject({
      reasoning: 'The speaker is asking for directions.',
      feedbackLocale: 'en',
      verdict: 'incorrect',
    })
  })

  it('中文 overlay 缺失时，POST 的中文兜底落库后经 GET 重放仍为中文，且不泄露内部来源字段', async () => {
    state.localizedExplanation = null
    const posted = await (await submit('zh', 'opt_wrong')).json()
    expect(posted.reasoning).toBe('这句话的目的不是这个，注意对方说的关键信息。')

    const response = await getAttempts(
      new NextRequest('http://localhost/api/sub-scenes/sub1/practice/attempts?locale=zh'),
      { params: { subSceneId: 'sub1' } },
    )
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.attempts).toHaveLength(1)
    expect(body.attempts[0].reasoning).toBe(posted.reasoning)
    expect(body.attempts[0].reasoningStale).toBe(false)
    expect(body.attempts[0]).not.toHaveProperty('feedbackExplanation')
  })
})
