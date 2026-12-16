import { describe, it, expect } from 'vitest'
import { buildSubSceneAudioDialogue } from '@/lib/scene-learning/demo-dialogue'

describe('buildSubSceneAudioDialogue', () => {
  it('按 qa.order 出句，触发句取 qa.audioUrl、回应句取 followUps[0].audio_url', () => {
    const lines = buildSubSceneAudioDialogue([
      {
        dialogueMode: 'user_asks',
        triggerText: 'What time is breakfast?',
        triggerTextCn: '早餐几点？',
        audioUrl: 'COS:/qa/questions/q2.mp3',
        followUps: [{ text: 'From seven.', text_cn: '七点开始。', audio_url: 'COS:/qa/responses/q2_r0.mp3' }],
        order: 2,
      },
      {
        dialogueMode: 'user_responds',
        triggerText: 'Do you have a reservation?',
        triggerTextCn: '您有预订吗？',
        audioUrl: 'COS:/qa/questions/q1.mp3',
        followUps: [{ text: 'Yes, under Lee.', text_cn: '有，姓李。', audio_url: 'COS:/qa/responses/q1_r0.mp3' }],
        order: 1,
      },
    ] as never)
    expect(lines.map((l) => l.en)).toEqual([
      'Do you have a reservation?', 'Yes, under Lee.',
      'What time is breakfast?', 'From seven.',
    ])
    expect(lines.map((l) => l.speaker)).toEqual(['partner', 'learner', 'learner', 'partner'])
    expect(lines.map((l) => l.audioUrl)).toEqual([
      'COS:/qa/questions/q1.mp3', 'COS:/qa/responses/q1_r0.mp3',
      'COS:/qa/questions/q2.mp3', 'COS:/qa/responses/q2_r0.mp3',
    ])
  })

  it('音频缺失时保留台词且 audioUrl 为 null，不编造路径', () => {
    const lines = buildSubSceneAudioDialogue([
      {
        dialogueMode: 'user_responds',
        triggerText: 'Hi',
        triggerTextCn: '嗨',
        audioUrl: null,
        followUps: [{ text: 'Hello', text_cn: '你好' }],
        order: 1,
      },
    ] as never)
    expect(lines).toHaveLength(2)
    expect(lines.every((l) => l.audioUrl === null)).toBe(true)
  })
})
