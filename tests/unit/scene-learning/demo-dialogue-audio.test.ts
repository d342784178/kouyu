import { describe, it, expect } from 'vitest'
import { buildSubSceneAudioDialogue } from '@/lib/scene-learning/demo-dialogue'

describe('buildSubSceneAudioDialogue', () => {
  it('按 qa.order 出句；user_responds 第二句取 alternatives[0] 且无预生成音频', () => {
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
        followUps: [{ text: 'Certainly. This way.', text_cn: '好的，这边请。', audio_url: 'COS:/qa/responses/q1_r0.mp3' }],
        alternatives: [{ text: 'Yes, a table for two under Lee.', text_cn: '有，李订的两人桌。', level: 'natural' }],
        order: 1,
      },
    ] as never)
    expect(lines.map((l) => l.en)).toEqual([
      'Do you have a reservation?', 'Yes, a table for two under Lee.',
      'What time is breakfast?', 'From seven.',
    ])
    expect(lines.map((l) => l.speaker)).toEqual(['partner', 'learner', 'learner', 'partner'])
    expect(lines.map((l) => l.audioUrl)).toEqual([
      'COS:/qa/questions/q1.mp3', null,
      'COS:/qa/questions/q2.mp3', 'COS:/qa/responses/q2_r0.mp3',
    ])
  })

  it('user_responds 无 alternatives 时回退 followUps[0] 并沿用其音频', () => {
    const lines = buildSubSceneAudioDialogue([
      {
        dialogueMode: 'user_responds',
        triggerText: 'Hi',
        triggerTextCn: '嗨',
        audioUrl: null,
        followUps: [{ text: 'Hello', text_cn: '你好', audio_url: 'COS:/qa/responses/legacy.mp3' }],
        alternatives: [],
        order: 1,
      },
    ] as never)
    expect(lines[1]).toMatchObject({ speaker: 'learner', en: 'Hello', audioUrl: 'COS:/qa/responses/legacy.mp3' })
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
