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