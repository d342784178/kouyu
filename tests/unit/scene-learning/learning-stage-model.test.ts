import { describe, it, expect } from 'vitest'
import {
  advanceSentence,
  buildCompletionView,
  buildLearningCard,
  buildLearningCards,
  collectVocabularyHints,
  isPracticeSentence,
  levelLabelKey,
  parseAlternatives,
  parseFollowUps,
  parseVocabulary,
  studySentenceKey,
} from '@/app/[locale]/scene/[sceneId]/sub/[subSceneId]/learn/learning-stage-model'

const ask = {
  id: 'qa1',
  dialogueMode: 'user_asks',
  triggerText: 'Excuse me, how do I get to the train station?',
  triggerTranslation: '打扰一下，请问去火车站怎么走？',
  audioUrl: 'COS:/scene/a.mp3',
  order: 1,
  followUps: [
    { text: 'Go straight for two blocks.', translation: '直走两个街区。' },
    { text: 'Take the subway.', translation: '坐地铁。', audio_url: 'COS:/scene/b.mp3' },
  ],
  vocabulary: [
    { word: 'straight', meaning: '直走', level: 'basic' },
    { word: 'block', meaning: '街区', level: 'natural' },
  ],
  alternatives: [
    { text: 'Sorry, could you tell me the way to the station?', translation: '不好意思，能告诉我去车站的路吗？', level: 'polite' },
  ],
}

const respond = {
  id: 'qa2',
  dialogueMode: 'user_responds',
  triggerText: 'Do you have a reservation?',
  triggerTranslation: '您有预订吗？',
  order: 2,
  followUps: [{ text: 'Yes, under Lee.', translation: '有，姓李。' }],
  vocabulary: [],
  alternatives: [],
}

describe('buildLearningCard', () => {
  it('user_asks 的主目标是 trigger，跟读示范音用 trigger 的录音', () => {
    const card = buildLearningCard(ask)
    expect(card.mode).toBe('user_asks')
    expect(card.practiceKey).toBe('qa1:ask')
    expect(card.practice.text).toBe(ask.triggerText)
    expect(card.practice.demoAudioUrl).toBe('COS:/scene/a.mp3')
    expect(card.alternatives.map((a) => a.text)).toEqual([ask.alternatives[0].text])
  })

  it('user_asks 的「对方可能这样答」最多 3 条，并保留各自音频', () => {
    const card = buildLearningCard({
      ...ask,
      followUps: [1, 2, 3, 4].map((n) => ({ text: `reply ${n}`, translation: `回答 ${n}` })),
    })
    expect(card.followUps).toHaveLength(3)
    expect(buildLearningCard(ask).followUps[1].audioUrl).toBe('COS:/scene/b.mp3')
  })

  it('user_responds 的主目标是第一条 alternatives，而不是对方台词', () => {
    const card = buildLearningCard({
      ...respond,
      alternatives: [
        { text: 'Yes, it is under Lee.', translation: '有，订在李先生名下。', level: 'natural' },
        { text: 'Yes, I booked online.', translation: '有，我在网上订的。', level: 'basic' },
      ],
    })
    expect(card.practiceKey).toBe('qa2:alternative:0')
    expect(card.practice.text).toBe('Yes, it is under Lee.')
    expect(card.practice.translation).toBe('有，订在李先生名下。')
    expect(card.alternatives).toHaveLength(2)
  })

  it('旧数据 alternatives 为空时回退 followUps 作为可回应句', () => {
    const card = buildLearningCard(respond)
    expect(card.alternatives.map((a) => a.text)).toEqual(['Yes, under Lee.'])
    expect(card.practice.text).toBe('Yes, under Lee.')
    expect(card.practice.demoAudioUrl).toBeNull()
  })

  it('user_asks 没有 alternatives 时不编造换一种说法', () => {
    const card = buildLearningCard({ ...ask, alternatives: [] })
    expect(card.alternatives).toEqual([])
  })

  it('词汇为空时是空数组（页面据此隐藏该区块）', () => {
    expect(buildLearningCard(respond).vocabulary).toEqual([])
    expect(buildLearningCard(ask).vocabulary.map((v) => v.word)).toEqual(['straight', 'block'])
  })
})

describe('buildLearningCards', () => {
  it('按 order 排序，并按 failedQaIds 过滤', () => {
    const cards = buildLearningCards([respond, ask])
    expect(cards.map((c) => c.id)).toEqual(['qa1', 'qa2'])
    expect(buildLearningCards([respond, ask], ['qa2']).map((c) => c.id)).toEqual(['qa2'])
  })
})

describe('parsers', () => {
  it('忽略缺字段与非法档位，非法档位不进入 tag', () => {
    expect(parseFollowUps([{ text: 'hi' }, { text_cn: '没英文' }, null])).toEqual([
      { text: 'hi', translation: '', audioUrl: null },
    ])
    expect(parseAlternatives([{ text: 'ok', translation: '好', level: 'weird' }])).toEqual([
      { text: 'ok', translation: '好', level: undefined, audioUrl: null },
    ])
  })

  it('词汇按 word 去重', () => {
    const items = parseVocabulary([
      { word: 'block', meaning: '街区', level: 'basic' },
      { word: 'block', meaning: '街区', level: 'basic' },
    ])
    expect(items).toHaveLength(1)
  })

  it('档位标签三档齐全', () => {
    expect([levelLabelKey('basic'), levelLabelKey('natural'), levelLabelKey('polite')]).toEqual([
      'levels.basic', 'levels.natural', 'levels.polite',
    ])
  })
})

describe('collectVocabularyHints', () => {
  it('从每句自带的 vocabulary 汇总并按 word 去重', () => {
    const hints = collectVocabularyHints([
      ask,
      { ...respond, vocabulary: [{ word: 'block', meaning: '街区', level: 'basic' }] },
    ])
    expect(hints.map((h) => h.word)).toEqual(['straight', 'block'])
  })

  it('没有 vocabulary 的旧数据得到空词表', () => {
    expect(collectVocabularyHints([{ ...respond, vocabulary: undefined }])).toEqual([])
  })
})

describe('advanceSentence / buildCompletionView', () => {
  it('最后一句再点一次进入完成态，并停在最后一句', () => {
    expect(advanceSentence(0, 3)).toEqual({ index: 1, finished: false })
    expect(advanceSentence(2, 3)).toEqual({ index: 2, finished: true })
    expect(advanceSentence(0, 0)).toEqual({ index: 0, finished: true })
  })

  it('完成卡给出 N 个勾与下一步文案', () => {
    const view = buildCompletionView(3)
    expect(view.dots).toHaveLength(3)
    expect(view.dots.every(Boolean)).toBe(true)
    expect(view.titleKey).toBe('stage.completion.title')
    expect(view.subtitleKey).toBe('stage.completion.subtitle')
  })
})

describe('StudySentence：每句各有音频，跟读资格只归我方句', () => {
  it('我方句（ask / alternative）可跟读，对方句（utterance / reply）只听', () => {
    expect(isPracticeSentence('ask')).toBe(true)
    expect(isPracticeSentence('alternative')).toBe(true)
    expect(isPracticeSentence('utterance')).toBe(false)
    expect(isPracticeSentence('reply')).toBe(false)
  })

  it('user_asks 的句子顺序是 主句 → 对方可能这样答 → 换一种说法，key 带卡片 id', () => {
    const card = buildLearningCard(ask)
    expect(card.sentences.map((s) => s.role)).toEqual(['ask', 'reply', 'reply', 'alternative'])
    expect(card.sentences.map((s) => s.key)).toEqual([
      'qa1:ask',
      'qa1:reply:0',
      'qa1:reply:1',
      'qa1:alternative:0',
    ])
    expect(card.practiceKey).toBe('qa1:ask')
  })

  it('每一句只带自己的示范音，不共用主句录音', () => {
    const card = buildLearningCard(ask)
    expect(card.sentences.map((s) => s.audioUrl)).toEqual([
      'COS:/scene/a.mp3',
      null,
      'COS:/scene/b.mp3',
      null,
    ])
    expect(card.sentences.map((s) => s.translation)).toEqual([
      '打扰一下，请问去火车站怎么走？',
      '直走两个街区。',
      '坐地铁。',
      '不好意思，能告诉我去车站的路吗？',
    ])
  })

  it('user_responds 的句子是 对方说 → 可回应句，主目标是第一条回应', () => {
    const card = buildLearningCard({
      ...respond,
      alternatives: [
        { text: 'Yes, under Lee.', translation: '有，姓李。', level: 'basic' },
        { text: 'Yes, I booked a table for two.', translation: '有，我订了两人桌。', level: 'natural' },
      ],
    })
    expect(card.sentences.map((s) => s.role)).toEqual(['utterance', 'alternative', 'alternative'])
    expect(card.sentences.map((s) => s.key)).toEqual(['qa2:utterance', 'qa2:alternative:0', 'qa2:alternative:1'])
    expect(card.sentences[1].level).toBe('basic')
    expect(card.practiceKey).toBe('qa2:alternative:0')
  })

  it('旧数据没有 alternatives 时回退 followUps 当可回应句', () => {
    const card = buildLearningCard(respond)
    expect(card.sentences.map((s) => s.role)).toEqual(['utterance', 'alternative'])
    expect(card.practiceKey).toBe('qa2:alternative:0')
  })

  it('连可回应句都没有时没有主目标，句子只剩对方说', () => {
    const card = buildLearningCard({ ...respond, followUps: [], alternatives: [] })
    expect(card.sentences.map((s) => s.role)).toEqual(['utterance'])
    expect(card.practiceKey).toBe('')
    expect(card.practice.text).toBe('')
  })

  it('句级 key 由唯一函数生成，角色与序号决定', () => {
    expect(studySentenceKey('qa9', 'ask')).toBe('qa9:ask')
    expect(studySentenceKey('qa9', 'reply', 2)).toBe('qa9:reply:2')
    expect(studySentenceKey('qa9', 'alternative', 0)).not.toBe(studySentenceKey('qa10', 'alternative', 0))
  })
})
