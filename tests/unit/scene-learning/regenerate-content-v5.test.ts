import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'

// 生成脚本是离线 CommonJS 工具：直接加载真实校验/物化函数，不起 LLM、不连数据库。
const requireCjs = createRequire(import.meta.url)
const M: any = requireCjs(path.resolve(process.cwd(), 'prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs'))

const SUB = 'travel_055_sub_1'
const mkQa = (n: number, mode: 'user_asks' | 'user_responds', triggerText: string, followUps: string[], vocabulary: any[], alternatives: any[]) => ({
  id: `${SUB}_qa_${n}`, subSceneId: SUB, dialogueMode: mode, triggerText, triggerTextCn: '中文',
  triggerSpeakerRole: mode === 'user_asks' ? 'customer' : 'staff', scenarioHint: null, scenarioHintCn: '在街上向路人问路。',
  followUps: followUps.map((text) => ({ text, text_cn: '中文', audio_url: null })), vocabulary, alternatives,
  usageNote: '礼貌问路。', audioUrl: null, order: n,
})

const qas = [
  mkQa(1, 'user_asks', 'Excuse me, sorry to stop you. Where is the train station, please?',
    ["Sure! Go straight and turn left at the traffic lights. It's about five minutes away.", "Sorry, I don't know this area. Maybe ask in that shop over there.", "I'm in a hurry, but it's that big building behind you, next to the post office."],
    [{ word: 'Excuse me', meaning: '劳驾', level: 'polite' }, { word: 'train station', meaning: '火车站', level: 'basic' }, { word: 'stop', meaning: '拦下', level: 'natural' }],
    [{ text: 'Could you tell me how to get to the train station?', text_cn: '您能告诉我怎么去火车站吗？', level: 'basic' }, { text: "I'm trying to find the train station, so could you point me in the right direction?", text_cn: '我在找火车站，您能指个方向吗？', level: 'polite' }]),
  mkQa(2, 'user_responds', 'Hi, you look a little lost. Do you need some help?',
    ['Sure. Go straight ahead and turn left at the bank. The museum is next to it.', "Sorry, I'm new here too. Maybe ask the shop assistant over there.", "Of course. It's on the left, next to the post office."],
    [{ word: 'museum', meaning: '博物馆', level: 'basic' }, { word: 'kind', meaning: '友善的', level: 'natural' }, { word: 'looking for', meaning: '寻找', level: 'basic' }],
    [{ text: 'Yes, please. Could you tell me how to get to the city museum?', text_cn: '需要，谢谢。您能告诉我怎么去市博物馆吗？', level: 'basic' }, { text: "That's very kind of you. I'm looking for the city museum.", text_cn: '您真好。我正在找市博物馆。', level: 'polite' }]),
]
const clone = (o: any) => JSON.parse(JSON.stringify(o))
const resOf = (q: any) => ({ vocabulary: q.vocabulary, alternatives: q.alternatives, followUps: q.followUps })

describe('regenerate-sub-scene-content-v5 逐句资源校验', () => {
  it('合法的 user_asks / user_responds 资源通过', () => {
    expect(M.validateResourceItem(qas[0], resOf(qas[0]), [])).toEqual([])
    expect(M.validateResourceItem(qas[1], resOf(qas[1]), ['Yes, please. How do I get to the city museum?'])).toEqual([])
  })

  it('词汇 2-3 条、不重复、level 合法、必须有释义，且必须出现在该 qa 学习者台词里', () => {
    const short = clone(resOf(qas[0])); short.vocabulary = short.vocabulary.slice(0, 1)
    expect(M.validateResourceItem(qas[0], short, []).join('|')).toMatch(/vocabulary 需 2-3/)
    const bad = clone(resOf(qas[0])); bad.vocabulary[1].word = 'Excuse me'; bad.vocabulary[2].level = 'advanced'
    expect(M.validateResourceItem(qas[0], bad, []).join('|')).toMatch(/重复词.*非法 level|非法 level.*重复词/)
    // user_asks 的学习者台词是 trigger：词只出现在 followUps 里不算
    const inUps = clone(resOf(qas[0])); inUps.vocabulary[2].word = 'traffic lights'
    expect(M.validateResourceItem(qas[0], inUps, []).join('|')).toMatch(/不在该 qa 学习者台词/)
    // user_responds 的学习者台词是 alternatives：trigger 里的词不算，alternatives 里的才算
    const inTrigger = clone(resOf(qas[1])); inTrigger.vocabulary[0].word = 'lost'
    expect(M.validateResourceItem(qas[1], inTrigger, []).join('|')).toMatch(/不在该 qa 学习者台词/)
    inTrigger.vocabulary[0].word = 'city museum'
    expect(M.validateResourceItem(qas[1], inTrigger, [])).toEqual([])
  })

  it('alternatives 1-2 条完整句，禁占位/禁词，禁止原句只换地名的同句，放行真正改句式', () => {
    const empty = clone(resOf(qas[0])); empty.alternatives = []
    expect(M.validateResourceItem(qas[0], empty, []).join('|')).toMatch(/alternatives 需 1-2/)
    const slot = clone(resOf(qas[0])); slot.alternatives[0].text = 'Could you tell me how to get to the {place}?'
    expect(M.validateResourceItem(qas[0], slot, []).join('|')).toMatch(/花括号占位/)
    const ban = clone(resOf(qas[0])); ban.alternatives[0].text = 'I was wondering how to reach the train station?'
    expect(M.validateResourceItem(qas[0], ban, []).join('|')).toMatch(/B1\+/)
    const mini = { dialogueMode: 'user_asks', triggerText: 'Where is the train station, please?' }
    const swapped = { vocabulary: [{ word: 'train station', meaning: '火车站', level: 'basic' }, { word: 'please', meaning: '请', level: 'polite' }],
      alternatives: [{ text: 'Could you help me find the train station?', text_cn: '你能帮我找火车站吗？', level: 'basic' }, { text: 'Where is the bus station, please?', text_cn: '请问公交站在哪？', level: 'basic' }] }
    expect(M.validateResourceItem(mini, swapped, []).join('|')).toMatch(/同骨架|仅换词/)
    // 分句变体：去掉开场白只留问句换地名，同样拦截
    const withOpener = { dialogueMode: 'user_asks', triggerText: 'Excuse me, sorry to stop you. Where is the train station, please?' }
    const partial = clone(swapped); partial.alternatives[1].text = 'Where is the bus station, please?'
    expect(M.validateResourceItem(withOpener, partial, []).join('|')).toMatch(/同骨架|仅换词/)
    // 只加礼貌框架是合法改写
    const polite = { dialogueMode: 'user_responds', triggerText: 'Hi, you look a little lost. Do you need some help?' }
    const politeRes = { vocabulary: [{ word: 'museum', meaning: '博物馆', level: 'basic' }, { word: 'city', meaning: '城市', level: 'basic' }], alternatives: [{ text: 'Could you tell me how to get to the city museum?', text_cn: '您能告诉我怎么去市博物馆吗？', level: 'polite' }] }
    expect(M.validateResourceItem(polite, politeRes, ['Yes, please. How do I get to the city museum?']).join('|')).not.toMatch(/同骨架|仅换词/)
  })

  it('user_responds 的新 followUps 恰好 3 条且不与 alternatives 重复', () => {
    const two = clone(resOf(qas[1])); two.followUps = two.followUps.slice(0, 2)
    expect(M.validateResourceItem(qas[1], two, []).join('|')).toMatch(/恰好 3 条/)
    const dup = clone(resOf(qas[1])); dup.followUps[0].text = 'Yes, please. Could you tell me how to get to the city museum?'
    expect(M.validateResourceItem(qas[1], dup, []).join('|')).toMatch(/不得与 alternatives 重复/)
    const self = clone(resOf(qas[1])); self.followUps[1].text = self.followUps[0].text
    expect(M.validateResourceItem(qas[1], self, []).join('|')).toMatch(/重复/)
  })
})

describe('物化与产物校验', () => {
  it('applyResources 替换 user_responds 的 followUps，保留 user_asks 的 followUps；子场景不写 vocabulary/patterns', () => {
    const copy = clone(qas)
    const oldAsks = clone(copy[0].followUps)
    const newUps = clone(copy[1].followUps)
    copy[1].followUps = [{ text: 'Yes, please. How do I get to the city museum?', text_cn: '旧应答', audio_url: null }]
    copy.forEach((q: any) => { delete q.vocabulary; delete q.alternatives })
    const raw = { resources: qas.map((q, i) => ({ qaIndex: i + 1, vocabulary: q.vocabulary, alternatives: q.alternatives, ...(q.dialogueMode === 'user_responds' ? { followUps: newUps } : {}) })) }
    const out = M.applyResources(copy, raw)
    expect(out[0].followUps).toEqual(oldAsks)
    expect(out[1].followUps).toEqual(newUps)
    expect(out[1].alternatives).toEqual(qas[1].alternatives)
    expect(M.validateStoredResources({ qaPairs: out })).toEqual([])
    const materialized = M.materializeQa({ id: SUB }, { qaPairs: [{ dialogueMode: 'user_responds', triggerText: qas[1].triggerText, triggerTextCn: '中文', followUps: [{ text: 'Sure.', text_cn: '当然', situation: '顺利解决' }], scenarioHintCn: '情境', usageNote: '说明' }] })
    expect(materialized[0]).not.toHaveProperty('vocabulary')
    expect(materialized[0]).not.toHaveProperty('patterns')
    expect(materialized[0].followUps).toEqual([{ text: 'Sure.', text_cn: '当然', audio_url: null }])
  })

  it('validateStoredResources 不因 resources 为空跳过：缺 vocabulary/alternatives 一律报错', () => {
    expect(M.validateStoredResources({ qaPairs: [] }).join('|')).toMatch(/qaPairs 为空/)
    const old = clone(qas); old.forEach((q: any) => { delete q.vocabulary; delete q.alternatives })
    const errs = M.validateStoredResources({ qaPairs: old }).join('|')
    expect(errs).toMatch(/缺 vocabulary/)
    expect(errs).toMatch(/缺 alternatives/)
  })
})

const subId = SUB
const listening = (qa: any) => ({ id: `${subId}_LISTENING_1`, subSceneId: subId, type: 'LISTENING', qaId: qa.id, order: 1, level: 'basic', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intentOptions: [{ id: 'opt_1', intentCn: '主动提出帮助', isCorrect: true }, { id: 'opt_2', intentCn: '要求出示地图', isCorrect: false }, { id: 'opt_3', intentCn: '警告道路封闭', isCorrect: false }, { id: 'opt_4', intentCn: '询问附近餐厅', isCorrect: false }], explanation: '对方主动提供帮助。' } })
const controlled = (qa: any, order: number, scaffold: any, accepted: string[], hint: string, truth: any) => ({ id: `${subId}_CONTROLLED_OUTPUT_${order}`, subSceneId: subId, type: 'CONTROLLED_OUTPUT', qaId: qa.id, order, level: 'basic', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intent: '礼貌问路', situation: '向路人问路。', scaffold, hint, requiredSlots: Object.keys(truth), slotTruth: truth, acceptedResponses: accepted } })
const free = (qa: any) => ({ id: `${subId}_FREE_OUTPUT_1`, subSceneId: subId, type: 'FREE_OUTPUT', qaId: qa.id, order: 4, level: 'natural', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intent: '确认火车站方向', situation: '你没听清，想再确认一次。', requiredSlots: ['train'], slotTruth: { train: 'train' }, acceptedResponses: ['Could you say that again? I need the train station.', 'Sorry, which way is the train station?'] } })
const rawQuestions = () => [
  listening(qas[1]),
  controlled(qas[0], 2, { template: 'Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['train station', 'bus station', 'airport'] }] }, ['Could you tell me how to get to the train station?', 'Could you show me the way to the train station?'], '用 Could you tell me how to get to...? 礼貌问路', { place: 'train station' }),
  controlled(qas[0], 3, { template: 'Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['train station', 'bus station', 'airport'] }] }, ['Could you tell me how to get to the train station?', 'Do you know where the train station is?'], '同样问火车站', { place: 'train station' }),
  free(qas[0]),
]
const withTargets = () => { const qs = rawQuestions(); qs[1].targets = ['Q1A1', 'Q1V2']; qs[2].targets = ['Q1A1', 'Q1V1']; qs[3].targets = ['Q1A2']; return qs }

describe('practice 段校验', () => {
  it('生成阶段必须带复合编号 targets，物化时剥离', () => {
    const missing = M.validatePractice({ questions: rawQuestions() }, qas).join('|')
    expect(missing).toMatch(/缺 targets/)
    const qs = withTargets()
    expect(M.validatePractice({ questions: qs }, qas)).toEqual([])
    const materialized = M.materializePractice({ id: subId }, { questions: qs }, qas)
    materialized.forEach((q: any) => expect(q).not.toHaveProperty('targets'))
    expect(M.validatePractice({ questions: materialized }, qas, { requireTargets: false })).toEqual([])
    // 产物残留 targets 会被 validate-only 拒绝
    const residual = clone(materialized); residual[1].targets = ['Q1A1']
    expect(M.validatePractice({ questions: residual }, qas, { requireTargets: false }).join('|')).toMatch(/不应保留 targets/)
  })

  it('targets 编号必须存在：越界 qaIndex / n、旧式 V1/P1 均报错', () => {
    for (const bad of [['Q1A9', 'Q1V2'], ['Q1A1', 'Q1V0'], ['Q9A1', 'Q1V2'], ['A1', 'V1'], ['P1']]) {
      const qs = withTargets(); qs[1].targets = bad
      expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/编号无效/)
    }
  })

  it('覆盖矩阵：至少 2 条 alternatives 与 2 个词被 targets 覆盖', () => {
    const qs = rawQuestions()
    // 全部题目只指向 Q1A1 / Q1V2 → 仅覆盖 1 条 alternative、1 个词
    qs[1].targets = ['Q1A1', 'Q1V2']; qs[2].targets = ['Q1A1', 'Q1V2']; qs[3].targets = ['Q1A1', 'Q1V2']
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/alternatives 至少 2 条/)
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/词汇至少 2 个/)
    // 两条 alternatives（Q1A1 与 Q1A2）与两个词（Q1V1、Q1V2）均被覆盖即可通过
    expect(M.validatePractice({ questions: withTargets() }, qas)).toEqual([])
  })

  it('CONTROLLED_OUTPUT targets 必须指向本 qa 的 A（且是 scaffold 来源那条）与本 qa 的 V', () => {
    const wrongA = withTargets(); wrongA[1].targets = ['Q1A2', 'Q1V2']; wrongA[2].targets = ['Q1A1', 'Q1V1']
    expect(M.validatePractice({ questions: wrongA }, qas).join('|')).toMatch(/未指向 scaffold 来源/)
    const noV = withTargets(); noV[1].targets = ['Q1A1']; noV[2].targets = ['Q1A1']
    expect(M.validatePractice({ questions: noV }, qas).join('|')).toMatch(/至少含 1 个本 qa 的 V 编号/)
  })

  it('scaffold 必须由该 qa 的某条 alternative 抽出：slotTruth 填回后内容词 Jaccard >= 0.7', () => {
    const qs = withTargets(); qs[1].content.scaffold.template = 'How can I get to the {place} today?'
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/不是由该 qa 的 alternative 抽出/)
    expect(M.scaffoldOverlap('Could you tell me how to get to the {place}?', { place: 'train station' }, qas[0].alternatives[0].text)).toBeGreaterThanOrEqual(0.7)
  })
})

describe('同句判据工具', () => {
  it('只换地名的同句被拦截，真正换句式不被拦截', () => {
    expect(M.isDuplicatePhrasing('Where is the bus station, please?', 'Where is the train station, please?')).toBe(true)
    expect(M.isDuplicatePhrasing('Could you tell me how to get to the train station?', qas[0].triggerText)).toBe(false)
    expect(M.skeletonRatio('Where is the bus station, please?', 'Where is the train station, please?')).toBeGreaterThanOrEqual(0.8)
  })
})

describe('词形还原匹配（治「词不在台词」误杀）', () => {
  it('lemmatizeToken 处理不规则动词、单复数、时态、冠词归一', () => {
    expect(M.lemmatizeToken('stations')).toBe('station')
    expect(M.lemmatizeToken('caught')).toBe('catch')
    expect(M.lemmatizeToken('looking')).toBe('look')
    expect(M.lemmatizeToken('your')).toBe('@det')
    expect(M.lemmatizeToken('the')).toBe('@det')
  })

  it('containsWordLoose 匹配变形词与冠词差异，但仍拒绝语义无关的词', () => {
    expect(M.containsWordLoose('I am looking for the museum', 'look for')).toBe(true)
    expect(M.containsWordLoose('turning left at the bank', 'turn left')).toBe(true)
    expect(M.containsWordLoose('it is on the right', 'on your right')).toBe(true)
    expect(M.containsWordLoose('I caught the bus', 'catch')).toBe(true)
    expect(M.containsWordLoose('I am looking for the museum', 'train station')).toBe(false)
  })

  it('词形还原放宽后，validateResourceItem 接受台词里是变形的词条', () => {
    const ok = clone(resOf(qas[0]))
    ok.vocabulary = [
      { word: 'stop', meaning: '停下', level: 'basic' },
      { word: 'train station', meaning: '火车站', level: 'basic' },
    ]
    // qas[0] trigger 里是 "sorry to stop you. Where is the train station" —— stop/station 原形即可
    expect(M.validateResourceItem(qas[0], ok, []).join('|')).not.toMatch(/不在该 qa 学习者台词/)
  })

  it('内容词交集放行语义相关但措辞不同的词条，仍拦完全无关的词', () => {
    const ok = clone(resOf(qas[1]))
    // qas[1] 的 alternatives 里有 the city museum；词条写 museum 命中内容词即可
    ok.vocabulary = [
      { word: 'museum', meaning: '博物馆', level: 'basic' },
      { word: 'looking for', meaning: '寻找', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[1], ok, []).join('|')).not.toMatch(/不在该 qa 学习者台词/)
    const bad = clone(resOf(qas[1]))
    bad.vocabulary = [
      { word: 'museum', meaning: '博物馆', level: 'basic' },
      { word: 'interruption', meaning: '打断', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[1], bad, []).join('|')).toMatch(/不在该 qa 学习者台词/)
  })
})

describe('语义锚（治「换说法变换场景」）', () => {
  it('entityAnchors 只抽有区分度的实体词，不含通用后缀 station', () => {
    const anchors = M.entityAnchors('Where is the train station, please?')
    expect(anchors.has('train')).toBe(true)
    expect(anchors.has('station')).toBe(false)
    expect(M.entityAnchors('city museum').has('city')).toBe(true)
  })

  it('user_asks 的 alternative 换目的地被拦，换句式保留实体则放行', () => {
    const swapped = clone(resOf(qas[0]))
    swapped.alternatives = [{ text: 'Could you tell me how to get to the bus station?', text_cn: '您能告诉我怎么去公交站吗？', level: 'basic' }]
    expect(M.validateResourceItem(qas[0], swapped, []).join('|')).toMatch(/换了目的地/)
    const kept = clone(resOf(qas[0]))
    kept.alternatives = [{ text: 'Could you tell me the way to the train station?', text_cn: '您能告诉我去火车站的路吗？', level: 'basic' }]
    expect(M.validateResourceItem(qas[0], kept, []).join('|')).not.toMatch(/换了目的地/)
  })

  it('user_asks 的词可来自 trigger 或 alternatives（学习者会说的所有话）', () => {
    const ok = clone(resOf(qas[0]))
    // lost / looking for 只出现在新加的 alternative 里，不在原 trigger 里
    ok.alternatives = [{ text: 'Actually, I am a bit lost and looking for the train station.', text_cn: '我有点迷路，在找火车站', level: 'basic' }]
    ok.vocabulary = [
      { word: 'lost', meaning: '迷路的', level: 'basic' },
      { word: 'looking for', meaning: '寻找', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[0], ok, []).join('|')).not.toMatch(/不在该 qa 学习者台词/)
  })

  it('user_responds 的 alternatives 之间换目的地被拦', () => {
    const swapped = clone(resOf(qas[1]))
    swapped.alternatives = [
      { text: 'Yes, please. I am looking for the city museum.', text_cn: '是的，我在找城市博物馆。', level: 'basic' },
      { text: 'Could you show me how to get to the post office?', text_cn: '你能告诉我怎么去邮局吗？', level: 'natural' },
    ]
    expect(M.validateResourceItem(qas[1], swapped, []).join('|')).toMatch(/alternatives 之间换了目的地/)
  })
})

describe('填空真值可替换（治「挖形容词填回原词」）', () => {
  it('isSlotWorthy 拒绝形容词/抽象词，放行地点/数量/人名/时间', () => {
    expect(M.isSlotWorthy('kind')).toBe(false)
    expect(M.isSlotWorthy('helpful')).toBe(false)
    expect(M.isSlotWorthy('very')).toBe(false)
    expect(M.isSlotWorthy('interruption')).toBe(false)
    expect(M.isSlotWorthy('action')).toBe(false)
    expect(M.isSlotWorthy('request')).toBe(false)
    expect(M.isSlotWorthy('train station')).toBe(true)
    expect(M.isSlotWorthy('3')).toBe(true)
    expect(M.isSlotWorthy('Chen')).toBe(true)
    expect(M.isSlotWorthy('3 pm')).toBe(true)
  })

  it('validatePractice 拦截形容词真值的 scaffold', () => {
    const qs = withTargets()
    qs[1].content.scaffold.template = 'You are very {kind}.'
    qs[1].content.slotTruth = { kind: 'kind' }
    qs[1].content.requiredSlots = ['kind']
    qs[1].content.scaffold.slots = [{ name: 'kind', candidates: ['kind', 'nice'] }]
    qs[1].content.acceptedResponses = ['You are very kind.', 'You are very nice.']
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/slot 真值不可替换/)
  })
})

describe('词汇粒度（治「半句话当词条/同句拆碎片」）', () => {
  it('isSentenceFragment 拦句子片段，tokenOverlap 抓同句碎片', () => {
    expect(M.isSentenceFragment('Could you show me')).toBe(true)
    expect(M.isSentenceFragment('train station')).toBe(false)
    expect(M.tokenOverlap('help', 'for your help')).toBe(true)
    expect(M.tokenOverlap('Excuse me', 'train station')).toBe(false)
  })

  it('validateResourceItem 拦句子片段与共享词的碎片', () => {
    const frag = clone(resOf(qas[0]))
    frag.vocabulary = [
      { word: 'Could you show me', meaning: '你能给我看', level: 'basic' },
      { word: 'train station', meaning: '火车站', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[0], frag, []).join('|')).toMatch(/句子片段/)
    const overlap = clone(resOf(qas[0]))
    overlap.vocabulary = [
      { word: 'station', meaning: '车站', level: 'basic' },
      { word: 'train station', meaning: '火车站', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[0], overlap, []).join('|')).toMatch(/共享词/)
  })
})

describe('prompt cache：静态 system 前缀稳定', () => {
  const sceneA = { id: 'travel_055', name: '机场问路', category: 'travel', description: '在机场问路' }
  const sceneB = { id: 'social_076', name: '社交闲聊', category: '社交', description: '和朋友聊天' }
  const subA = { id: 'sub_1', name: '礼貌打断', description: '搭话' }
  const subB = { id: 'sub_2', name: '道谢离开', description: '告别' }

  it('三段 system 跨场景/环节完全一致（缓存命中的必要条件）', () => {
    expect(M.qaSystem()).toBe(M.qaSystem())
    expect(M.resourceSystem()).toBe(M.resourceSystem())
    expect(M.practiceSystem()).toBe(M.practiceSystem())
    // system 取值不接受任何场景/环节参数，天然与场景无关
    expect(M.qaSystem.length).toBe(0)
    expect(M.resourceSystem.length).toBe(0)
    expect(M.practiceSystem.length).toBe(0)
  })

  it('角色值随场景变化，但只出现在 user prompt，不污染 system', () => {
    const qaSys = M.qaSystem()
    expect(qaSys).not.toMatch(/customer/)
    expect(qaSys).not.toMatch(/peer/)
    // 非社交场景 user 里是 customer/staff，社交场景是 peer
    expect(M.qaUser(sceneA, subA)).toMatch(/customer/)
    expect(M.qaUser(sceneA, subA)).toMatch(/staff/)
    expect(M.qaUser(sceneB, subB)).toMatch(/peer/)
  })

  it('动态场景数据只出现在 user prompt', () => {
    expect(M.qaUser(sceneA, subA)).toMatch(/机场问路/)
    expect(M.qaUser(sceneA, subA)).toMatch(/礼貌打断/)
    expect(M.qaSystem()).not.toMatch(/机场问路/)
    expect(M.resourceUser(sceneA, subA, qas)).toMatch(/机场问路/)
    expect(M.resourceSystem()).not.toMatch(/机场问路/)
    expect(M.practiceUser(sceneA, subA, qas)).toMatch(/机场问路/)
    expect(M.practiceSystem()).not.toMatch(/机场问路/)
  })

  it('feedback 只追加在 user prompt（重试不改 system 前缀）', () => {
    const withoutFb = M.resourceUser(sceneA, subA, qas)
    const withFb = M.resourceUser(sceneA, subA, qas, null, ['Q1 词汇不在台词'])
    expect(withFb).toContain(withoutFb)
    expect(withFb).toMatch(/上一版未通过质检/)
    expect(M.resourceSystem()).not.toMatch(/上一版未通过质检/)
  })

  it('搬迁后关键规则未丢失（system 含各段核心约束与输出格式）', () => {
    expect(M.qaSystem()).toMatch(/至少要有 1 段/)
    expect(M.qaSystem()).toMatch(/输出格式/)
    expect(M.resourceSystem()).toMatch(/换说法不换目的地/)
    expect(M.resourceSystem()).toMatch(/输出格式/)
    expect(M.practiceSystem()).toMatch(/slotTruth/)
    expect(M.practiceSystem()).toMatch(/输出格式/)
  })

  it('输出格式 JSON 模板合法（无笔误）', () => {
    for (const sys of [M.qaSystem(), M.resourceSystem(), M.practiceSystem()]) {
      const tmpl = sys.split('\n').find((l: string) => l.trim().startsWith('{"'))
      expect(tmpl).toBeTruthy()
      expect(() => JSON.parse(tmpl.trim())).not.toThrow()
    }
  })
})

describe('填空槽位名具体化（Claude 评审：治「挖 landmark/thing 复述上下文」）', () => {
  it('isGenericSlotName 拦泛化占位，放行具体语义角色', () => {
    expect(M.isGenericSlotName('thing')).toBe(true)
    expect(M.isGenericSlotName('landmark')).toBe(true)
    expect(M.isGenericSlotName('something')).toBe(true)
    expect(M.isGenericSlotName('object')).toBe(true)
    expect(M.isGenericSlotName('place')).toBe(false)
    expect(M.isGenericSlotName('destination')).toBe(false)
    expect(M.isGenericSlotName('time_amount')).toBe(false)
    expect(M.isGenericSlotName('direction')).toBe(false)
  })

  it('validatePractice 拦泛化槽位名（Claude 指出的 bank/map 两道）', () => {
    const qs = withTargets()
    const c = qs[1].content
    c.scaffold.template = 'Sorry, did you say turn left at the {landmark}?'
    c.scaffold.slots = [{ name: 'landmark', candidates: ['bank', 'post office'] }]
    c.slotTruth = { landmark: 'bank' }
    c.requiredSlots = ['landmark']
    c.acceptedResponses = ['Sorry, did you say turn left at the bank?', 'Did you say turn left at the post office?']
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/槽位名泛化/)
  })
})

describe('user_asks alternatives 不换说话人（Claude 评审：治「问法写成对方回答」）', () => {
  it('user_asks 的 alternative 与对方回答近似被拦', () => {
    const qa = qas[0] // user_asks, followUps 里有 "Sure! Go straight..."
    const res = clone(resOf(qa))
    // 保留 train 实体（避开语义锚）但明显是对方的回答口吻
    res.alternatives = [{ text: 'Sure! The train station is about five minutes away.', text_cn: '当然，火车站大约五分钟就到', level: 'basic' }]
    expect(M.validateResourceItem(qa, res, []).join('|')).toMatch(/换了说话人/)
  })

  it('user_responds 的 alternatives 本就是学员回应，不受此规则误伤', () => {
    const qa = qas[1] // user_responds：trigger 是对方问，alternatives 是学员答
    const res = clone(resOf(qa))
    // 这两条都是学员回应，不应因「像回答」被拦
    expect(M.validateResourceItem(qa, res, []).join('|')).not.toMatch(/换了说话人/)
  })
})

describe('槽位名语义对齐（Claude 二评：治「place=phone card」错配）', () => {
  it('slotNameValueMismatch 拦地点槽位填非地点词，放行地点词', () => {
    expect(M.slotNameValueMismatch('place', 'phone card')).toBe(true)
    expect(M.slotNameValueMismatch('destination', 'movie ticket')).toBe(true)
    expect(M.slotNameValueMismatch('place', 'train station')).toBe(false)
    expect(M.slotNameValueMismatch('landmark', 'the traffic lights')).toBe(false)
    expect(M.slotNameValueMismatch('place', 'corner')).toBe(false)
    // 非地点槽位不检查
    expect(M.slotNameValueMismatch('direction', 'left')).toBe(false)
    expect(M.slotNameValueMismatch('time_amount', 'a minute')).toBe(false)
  })

  it('validatePractice 拦地点槽位错配真值', () => {
    const qs = withTargets()
    const c = qs[1].content
    c.scaffold.template = "Yes, I'm looking for a shop. Where can I buy a {place} near here?"
    c.scaffold.slots = [{ name: 'place', candidates: ['phone card', 'train station'] }]
    c.slotTruth = { place: 'phone card' }
    c.requiredSlots = ['place']
    c.acceptedResponses = ["Where can I buy a phone card near here?", "Where can I buy a phone card here?"]
    expect(M.validatePractice({ questions: qs }, qas).join('|')).toMatch(/语义类别错配/)
  })
})

describe('alternatives 意图一致性（Claude 二评：治「互斥意图分裂」）', () => {
  it('goalEntities 抽取目标实体', () => {
    const a = M.goalEntities("I'm looking for a place to eat. Where is the restaurant?")
    expect(a.has('restaurant')).toBe(true)
    expect(a.has('eat')).toBe(true)
    expect(M.goalEntities('Where can I buy a phone card?').has('phone')).toBe(true)
  })

  it('user_responds 两条 alternatives 互斥意图被拦', () => {
    const qa = qas[1] // user_responds
    const res = clone(resOf(qa))
    res.alternatives = [
      { text: "I'm looking for a place to eat. Where is the nearest restaurant?", text_cn: '我找吃饭的地方', level: 'basic' },
      { text: "Yes, I'm looking for a shop. Where can I buy a phone card near here?", text_cn: '我找商店买电话卡', level: 'basic' },
    ]
    expect(M.validateResourceItem(qa, res, []).join('|')).toMatch(/互斥的目标\/意图/)
  })

  it('同一意图的两种说法不误伤（共享目标实体）', () => {
    const qa = qas[0]
    const res = clone(resOf(qa))
    res.alternatives = [
      { text: 'Where is the train station?', text_cn: '火车站在哪', level: 'basic' },
      { text: 'How can I get to the train station?', text_cn: '怎么去火车站', level: 'natural' },
    ]
    expect(M.validateResourceItem(qa, res, []).join('|')).not.toMatch(/互斥的目标\/意图/)
  })
})
