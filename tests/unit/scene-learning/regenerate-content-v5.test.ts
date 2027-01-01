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

  it('词汇 2-3 条、不重复、level 合法、必须有释义，且必须出现在该 qa 的对话台词里', () => {
    const short = clone(resOf(qas[0])); short.vocabulary = short.vocabulary.slice(0, 1)
    expect(M.validateResourceItem(qas[0], short, []).join('|')).toMatch(/vocabulary 需 2-3/)
    const bad = clone(resOf(qas[0])); bad.vocabulary[1].word = 'Excuse me'; bad.vocabulary[2].level = 'advanced'
    expect(M.validateResourceItem(qas[0], bad, []).join('|')).toMatch(/重复词.*非法 level|非法 level.*重复词/)
    // 对方台词也是来源：traffic lights 只出现在对方回答里，仍然合法（学习者在对话里听到了）
    const inUps = clone(resOf(qas[0])); inUps.vocabulary[2].word = 'traffic lights'
    expect(M.validateResourceItem(qas[0], inUps, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
    // user_responds 的对方台词（trigger）同样是来源
    const inTrigger = clone(resOf(qas[1])); inTrigger.vocabulary[0].word = 'lost'
    expect(M.validateResourceItem(qas[1], inTrigger, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
    inTrigger.vocabulary[0].word = 'city museum'
    expect(M.validateResourceItem(qas[1], inTrigger, [])).toEqual([])
    // 整段对话里都没有的词仍然要拦
    const nowhere = clone(resOf(qas[0])); nowhere.vocabulary[2].word = 'umbrella'
    expect(M.validateResourceItem(qas[0], nowhere, []).join('|')).toMatch(/未出现在该 qa 对话台词/)
  })

  it('alternatives 1-2 条完整句，禁占位/禁词；重复只按逐字相同判定', () => {
    const empty = clone(resOf(qas[0])); empty.alternatives = []
    expect(M.validateResourceItem(qas[0], empty, []).join('|')).toMatch(/alternatives 需 1-2/)
    const slot = clone(resOf(qas[0])); slot.alternatives[0].text = 'Could you tell me how to get to the {place}?'
    expect(M.validateResourceItem(qas[0], slot, []).join('|')).toMatch(/花括号占位/)
    const ban = clone(resOf(qas[0])); ban.alternatives[0].text = 'I was wondering how to reach the train station?'
    expect(M.validateResourceItem(qas[0], ban, []).join('|')).toMatch(/B1\+/)
    // 逐字相同（归一化后）才算重复
    const dup = clone(resOf(qas[0])); dup.alternatives[1].text = dup.alternatives[0].text
    expect(M.validateResourceItem(qas[0], dup, []).join('|')).toMatch(/逐字相同/)
    // 「只换地名 / 只加礼貌框架」算不算另一种说法，是语义判断，代码不判（交给语义层）。
    const mini = { dialogueMode: 'user_asks', triggerText: 'Where is the train station, please?' }
    const swapped = { vocabulary: [{ word: 'train station', meaning: '火车站', level: 'basic' }, { word: 'please', meaning: '请', level: 'polite' }],
      alternatives: [{ text: 'Could you help me find the train station?', text_cn: '你能帮我找火车站吗？', level: 'basic' }, { text: 'Where is the bus station, please?', text_cn: '请问公交站在哪？', level: 'basic' }] }
    expect(M.validateResourceItem(mini, swapped, []).join('|')).not.toMatch(/同骨架|仅换词|换了目的地/)
  })

  it('user_responds 的新 followUps 允许 2-3 条且不与 alternatives 重复', () => {
    // 2 条是合法下限：只有两种真实走向的环节不该硬凑第三条。
    const two = clone(resOf(qas[1])); two.followUps = two.followUps.slice(0, 2)
    expect(M.validateResourceItem(qas[1], two, []).join('|')).not.toMatch(/需 2-3 条/)
    const one = clone(resOf(qas[1])); one.followUps = one.followUps.slice(0, 1)
    expect(M.validateResourceItem(qas[1], one, []).join('|')).toMatch(/需 2-3 条/)
    const four = clone(resOf(qas[1])); four.followUps = [...four.followUps, { text: 'Sorry, we are closed.', text_cn: '抱歉，我们打烊了。' }]
    expect(M.validateResourceItem(qas[1], four, []).join('|')).toMatch(/需 2-3 条/)
    const dup = clone(resOf(qas[1])); dup.followUps[0].text = 'Yes, please. Could you tell me how to get to the city museum?'
    expect(M.validateResourceItem(qas[1], dup, []).join('|')).toMatch(/与 alternatives 逐字相同/)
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

const qa3 = mkQa(3, 'user_asks', 'Sorry, could you say that again?', [], [{ word: 'repeat', meaning: '重复', level: 'basic' }, { word: 'again', meaning: '再', level: 'basic' }, { word: 'catch', meaning: '听清', level: 'natural' }], [{ text: 'Could you repeat that, please?', text_cn: '能请你再说一遍吗？', level: 'basic' }, { text: 'Sorry, I did not catch that. Could you say it again?', text_cn: '抱歉我没听清，能再说一遍吗？', level: 'polite' }])
const pqas = [qas[0], qas[1], qa3]
const subId = SUB
const listening = (qa: any) => ({ id: `${subId}_LISTENING_1`, subSceneId: subId, type: 'LISTENING', qaId: qa.id, order: 1, level: 'basic', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intentOptions: [{ id: 'opt_1', intentCn: '主动提出帮助', isCorrect: true }, { id: 'opt_2', intentCn: '要求出示地图', isCorrect: false }, { id: 'opt_3', intentCn: '警告道路封闭', isCorrect: false }, { id: 'opt_4', intentCn: '询问附近餐厅', isCorrect: false }], explanation: '对方主动提供帮助。' } })
const controlled = (qa: any, order: number, scaffold: any, accepted: string[], hint: string, truth: any, intent = '礼貌问路') => ({ id: `${subId}_CONTROLLED_OUTPUT_${order}`, subSceneId: subId, type: 'CONTROLLED_OUTPUT', qaId: qa.id, order, level: 'basic', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intent, situation: '向路人问路。', scaffold, hint, requiredSlots: Object.keys(truth), slotTruth: truth, acceptedResponses: accepted } })
const free = (qa: any) => ({ id: `${subId}_FREE_OUTPUT_1`, subSceneId: subId, type: 'FREE_OUTPUT', qaId: qa.id, order: 4, level: 'natural', content: { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: null, intent: '请对方再说一遍去汽车站的方向', situation: '你没听清，想再确认去汽车站怎么走。', requiredSlots: ['destination'], slotTruth: { destination: 'bus station' }, acceptedResponses: ['Could you say that again? I need the bus station.', 'Sorry, which way is the bus station?'] } })
// 3 个交际动作 → 1 听力 + 2 句型 + 1 自由：听力与 qa2 的句型题配对，FO 挂在 qa3，CO 分别挂 qa2 / qa1。
const rawQuestions = () => [
  listening(qas[1]),
  controlled(qas[1], 2, { template: 'Yes, please. Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['city museum', 'train station', 'airport'] }] }, ['Yes, please. Could you tell me how to get to the city museum?', 'Yes, please. How do I get to the city museum?'], '先答应，再问去市博物馆怎么走', { place: 'city museum' }, '回应对方并问去市博物馆怎么走'),
  controlled(qas[0], 3, { template: 'Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['train station', 'bus station', 'airport'] }] }, ['Could you tell me how to get to the train station?', 'Could you show me the way to the train station?'], '用 Could you tell me how to get to...? 礼貌问路', { place: 'train station' }),
  free(qa3),
]
const withTargets = () => { const qs = rawQuestions(); qs[1].targets = ['Q2A1', 'Q2V1']; qs[2].targets = ['Q1A1', 'Q1V2']; qs[3].targets = ['Q3A1']; return qs }

describe('practice 段校验', () => {
  it('生成阶段必须带复合编号 targets，物化时剥离', () => {
    const missing = M.validatePractice({ questions: rawQuestions() }, pqas).join('|')
    expect(missing).toMatch(/缺 targets/)
    const qs = withTargets()
    expect(M.validatePractice({ questions: qs }, pqas)).toEqual([])
    const materialized = M.materializePractice({ id: subId }, { questions: qs }, pqas)
    materialized.forEach((q: any) => expect(q).not.toHaveProperty('targets'))
    expect(M.validatePractice({ questions: materialized }, pqas, { requireTargets: false })).toEqual([])
    // 产物残留 targets 会被 validate-only 拒绝
    const residual = clone(materialized); residual[1].targets = ['Q2A1']
    expect(M.validatePractice({ questions: residual }, pqas, { requireTargets: false }).join('|')).toMatch(/不应保留 targets/)
  })

  it('targets 编号必须存在：越界 qaIndex / n、旧式 V1/P1 均报错', () => {
    for (const bad of [['Q1A9', 'Q1V2'], ['Q1A1', 'Q1V0'], ['Q9A1', 'Q1V2'], ['A1', 'V1'], ['P1']]) {
      const qs = withTargets(); qs[1].targets = bad
      expect(M.validatePractice({ questions: qs }, pqas).join('|')).toMatch(/编号无效/)
    }
  })

  it('覆盖矩阵：至少 2 条 alternatives 与 2 个词被 targets 覆盖', () => {
    const qs = rawQuestions()
    qs[1].targets = ['Q1A1', 'Q1V2']; qs[2].targets = ['Q1A1', 'Q1V2']; qs[3].targets = ['Q1A1', 'Q1V2']
    expect(M.validatePractice({ questions: qs }, pqas).join('|')).toMatch(/alternatives 至少 2 条/)
    expect(M.validatePractice({ questions: qs }, pqas).join('|')).toMatch(/词汇至少 2 个/)
    expect(M.validatePractice({ questions: withTargets() }, pqas)).toEqual([])
  })

  it('CONTROLLED_OUTPUT targets 必须指向本 qa 的 A（且是 scaffold 来源那条）与本 qa 的 V', () => {
    const wrongA = withTargets(); wrongA[1].targets = ['Q2A2', 'Q2V1']
    expect(M.validatePractice({ questions: wrongA }, pqas).join('|')).toMatch(/未指向 scaffold 来源/)
    const noV = withTargets(); noV[1].targets = ['Q2A1']
    expect(M.validatePractice({ questions: noV }, pqas).join('|')).toMatch(/至少含 1 个本 qa 的 V 编号/)
  })

  it('scaffold 必须由该 qa 的某条 alternative 抽出：slotTruth 填回后逐字一致', () => {
    const qs = withTargets(); qs[1].content.scaffold.template = 'How can I get to the {place} today?'
    expect(M.validatePractice({ questions: qs }, pqas).join('|')).toMatch(/不是由该 qa 的 alternative 抽出/)
    expect(M.fillTemplate('Could you tell me how to get to the {place}?', { place: 'train station' })).toBe(qas[0].alternatives[0].text)
  })

  it('空位只挖语言形式：地名/号码/数字写死在句型里，作为必答事实', () => {
    const raw = withTargets(); const c = raw[2].content
    c.slotTruth = { place: 'London' }
    c.scaffold.slots[0].candidates = ['London', 'Paris', 'Tokyo']
    const errs = M.validatePractice({ questions: raw }, pqas).join('|')
    expect(errs).toMatch(/空位挖了没有语言点的实参：place=London/)
    expect(errs).toMatch(/没有可练的语言形式/)

    const ok = withTargets(); const v = ok[2].content
    v.scaffold = {
      template: 'Could you tell me how to {ask_way} to the train station?',
      slots: [{ name: 'ask_way', candidates: ['get', 'walk', 'go'] }],
    }
    v.requiredSlots = ['ask_way', 'place']
    v.slotTruth = { ask_way: 'get', place: 'train station' }
    v.acceptedResponses = ['Could you tell me how to get to the train station?', 'Could you tell me how to get to the train station, please?']
    expect(M.validatePractice({ questions: ok }, pqas)).toEqual([])
  })

  it('模型挖错字面事实/用了说法名时，canonicalize 收敛回来源 alternative，不靠人工改数据', () => {
    const raw = withTargets(); const c = raw[2].content
    c.scaffold = {
      template: 'Could you tell me how to {action} to {place}?',
      slots: [
        { name: 'action', candidates: ['get', 'walk', 'go'] },
        { name: 'place', candidates: ['train station', 'bus station', 'airport'] },
      ],
    }
    c.requiredSlots = ['action', 'place']
    c.slotTruth = { action: 'get', place: 'train station' }
    c.acceptedResponses = ['Could you tell me how to get to the train station?', 'Could you show me how to get to the train station?']
    expect(M.validatePractice({ questions: raw }, pqas).join('|')).toMatch(/空位挖了没有语言点的实参|说法\/状态标签/)

    M.canonicalizePractice({ questions: raw }, pqas)
    expect(c.scaffold.template).toBe('Could you tell me how to {language_form} to the train station?')
    expect(c.scaffold.slots.map((s: any) => s.name)).toEqual(['language_form'])
    expect(c.requiredSlots).toEqual(['language_form', 'place'])
    expect(c.slotTruth).toEqual({ language_form: 'get', place: 'train station' })
    expect(M.validatePractice({ questions: raw }, pqas)).toEqual([])
  })

  it('按交际动作出题：每个 qa 一道产出题；听力与同 qa 的句型题配对；动作不足 4 个才补听力', () => {
    expect(M.practiceBlueprint(pqas)).toMatchObject({ n: 3, productionCount: 3, listeningCount: 1, minCo: 1, minFo: 1, listeningCandidates: [2] })
    const four = [...pqas, clone(qa3)]
    expect(M.practiceBlueprint(four)).toMatchObject({ n: 4, productionCount: 4, listeningCount: 0, minCo: 1, minFo: 1 })
    // 两题共用 qa1，qa2 没有产出题
    const dup = withTargets(); dup[1].qaId = qas[0].id; dup[1].targets = ['Q1A1', 'Q1V1']
    const errs = M.validatePractice({ questions: dup }, pqas).join('|')
    expect(errs).toMatch(/没有对应的产出题/)
    expect(errs).toMatch(/必须与同一 qa 的 CONTROLLED_OUTPUT 配对/)
    // 听力挂到学习者先开口的 qa1 上 → 既不是 user_responds，也没有配对句型题
    const badL = withTargets(); badL[0].qaId = qas[0].id
    const e2 = M.validatePractice({ questions: badL }, pqas).join('|')
    expect(e2).toMatch(/听力题必须用对方先开口/)
  })

  it('题型服从学习目标：没有值得挖的词块时可以把动作出成 FREE_OUTPUT，不再强制 3 CO', () => {
    // 把 qa1 的句型题换成自由表达（保留 qa2 的 CO + 听力），仍是合法骨架：1 CO + 2 FO。
    const qs = withTargets()
    const freed = clone(free(qas[0]))
    freed.content.requiredSlots = ['destination']
    freed.content.slotTruth = { destination: 'train station' }
    freed.content.acceptedResponses = ['Could you tell me how to get to the train station?', 'I need the train station, please.']
    freed.targets = ['Q1A1', 'Q1V2']
    qs[2] = freed
    expect(M.validatePractice({ questions: qs }, pqas)).toEqual([])
    // 全部出成 CO、没有 FO 则不合格。
    const noFo = withTargets()
    noFo[3] = clone(controlled(qas[0], 4, { template: 'Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['train station', 'bus station', 'airport'] }] }, ['Could you tell me how to get to the train station?', 'Could you show me the way to the train station?'], '礼貌问路', { place: 'train station' }))
    noFo[3].targets = ['Q1A1', 'Q1V2']
    expect(M.validatePractice({ questions: noFo }, pqas).join('|')).toMatch(/FREE_OUTPUT 至少 1 道/)
  })

  it('物化带 dialogueMode：只有对方先开口的题才携带 speakerText', () => {
    const materialized = M.materializePractice({ id: subId }, { questions: withTargets() }, pqas)
    expect(materialized[0].dialogueMode).toBe('user_responds')
    expect(materialized[0].content.speakerText).toBe(qas[1].triggerText)
    expect(materialized[1].content.speakerText).toBe(qas[1].triggerText)
    expect(materialized[2].dialogueMode).toBe('user_asks')
    expect(materialized[2].content).not.toHaveProperty('speakerText')
    expect(materialized[3].content).not.toHaveProperty('speakerText')
  })

  it('题面不得直接给出答案句；FREE 必须换新事实、槽位不得是说法标签', () => {
    const leak = withTargets(); leak[1].content.hint = '直接说 Yes, please. Could you tell me how to get to the city museum?'
    expect(M.validatePractice({ questions: leak }, pqas).join('|')).toMatch(/直接给出了英文答案句/)
    const sameFact = withTargets(); sameFact[3].content.slotTruth = { destination: 'train station' }; sameFact[3].content.acceptedResponses = ['Could you say that again? I need the train station.', 'Sorry, which way is the train station?']
    expect(M.validatePractice({ questions: sameFact }, pqas).join('|')).toMatch(/需换新事实/)
    const label = withTargets(); label[3].content.requiredSlots = ['focus']; label[3].content.slotTruth = { focus: 'again' }; label[3].content.acceptedResponses = ['Could you say that again?', 'Sorry, can you say it again?']
    expect(M.validatePractice({ questions: label }, pqas).join('|')).toMatch(/不是具体事实/)
  })
})

describe('候选词打乱（位置均匀且可复现）', () => {
  it('stableShuffle 同一 seed 结果稳定，不同 seed 覆盖所有位置', () => {
    expect(M.stableShuffle(['a', 'b', 'c'], 7)).toEqual(M.stableShuffle(['a', 'b', 'c'], 7))
    const firsts = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((seed) => M.stableShuffle(['a', 'b', 'c'], seed)[0]))
    expect(firsts.size).toBeGreaterThan(1)
    // 2 候选不能退化成「真值恒在第二位」
    const twoElem = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => M.stableShuffle(['x', 'y'], seed)[0]))
    expect(twoElem.size).toBe(2)
  })

  it('物化时同一输入可复现，且真值位置在不同槽位之间分散', () => {
    const sub = { id: SUB }
    const qa = qas[0]
    const mk = () => ({ questions: [{ type: 'CONTROLLED_OUTPUT', qaId: qa.id, level: 'basic', content: { situation: '问路。', intent: '问路', scaffold: { template: 'Could you tell me how to get to the {place}?', slots: [{ name: 'place', candidates: ['train station', 'bus station', 'airport'] }] }, hint: '礼貌问路', requiredSlots: ['place'], slotTruth: { place: 'train station' }, acceptedResponses: ['Could you tell me how to get to the train station?'] } }] })
    const first = M.materializePractice(sub, mk(), qas)
    const second = M.materializePractice(sub, mk(), qas)
    expect(first[0].content.scaffold.slots[0].candidates).toEqual(second[0].content.scaffold.slots[0].candidates)
    expect(first[0].content.scaffold.slots[0].candidates).toContain('train station')
    // 真值位置不能恒为同一个下标：换子场景 id 后位置应发生变化（否则等于换了个固定位置的泄漏）
    const positions = new Set([1, 2, 3, 4, 5, 6].map((n) => {
      const q = M.materializePractice({ id: `${SUB}_probe${n}` }, mk(), qas)[0]
      return q.content.scaffold.slots[0].candidates.indexOf('train station')
    }))
    expect(positions.size).toBeGreaterThan(1)
  })
})

describe('重复判定（只认逐字相同）', () => {
  it('逐字相同才算重复；「换了说法但还是一件事」不在代码里判', () => {
    const dup = clone(resOf(qas[0])); dup.alternatives[1].text = dup.alternatives[0].text
    expect(M.validateResourceItem(qas[0], dup, []).join('|')).toMatch(/逐字相同/)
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
    expect(M.validateResourceItem(qas[0], ok, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
  })

  it('词形还原后连续匹配放行变形词，仍拦完全无关的词', () => {
    const ok = clone(resOf(qas[1]))
    // qas[1] 的 alternatives 里有 the city museum；词条写 museum 命中内容词即可
    ok.vocabulary = [
      { word: 'museum', meaning: '博物馆', level: 'basic' },
      { word: 'looking for', meaning: '寻找', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[1], ok, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
    const bad = clone(resOf(qas[1]))
    bad.vocabulary = [
      { word: 'museum', meaning: '博物馆', level: 'basic' },
      { word: 'interruption', meaning: '打断', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[1], bad, []).join('|')).toMatch(/未出现在该 qa 对话台词/)
  })
})

describe('词汇来源（本 qa 双方台词：学习者说的 + 对方说的）', () => {
  it('user_asks 的词可来自 trigger 或 alternatives', () => {
    const ok = clone(resOf(qas[0]))
    // lost / looking for 只出现在新加的 alternative 里，不在原 trigger 里
    ok.alternatives = [{ text: 'Actually, I am a bit lost and looking for the train station.', text_cn: '我有点迷路，在找火车站', level: 'basic' }]
    ok.vocabulary = [
      { word: 'lost', meaning: '迷路的', level: 'basic' },
      { word: 'looking for', meaning: '寻找', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[0], ok, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
  })

  it('user_asks 的词也可以只来自对方的回应（followUps）', () => {
    const ok = clone(resOf(qas[0]))
    ok.vocabulary = [
      { word: 'train station', meaning: '火车站', level: 'basic' },
      { word: 'traffic lights', meaning: '红绿灯', level: 'basic' },
    ]
    // traffic lights 只在对方回答里：提问者/对方会说的词同样值得学
    expect(M.validateResourceItem(qas[0], ok, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
  })

  it('user_responds 的词可来自本轮新写的对方反应 followUps，但旧的学习者应答不算', () => {
    // qas[1] 的 qa.followUps 是「旧的学习者应答」，会被本轮 res.followUps 替换，不是台词
    const old = clone(resOf(qas[1]))
    delete old.followUps
    old.vocabulary = [
      { word: 'shop assistant', meaning: '店员', level: 'basic' },
      { word: 'kind', meaning: '友善的', level: 'natural' },
    ]
    // 旧应答里确实有 shop assistant，但它即将被替换 → 不能作为取材来源
    expect(M.validateResourceItem(qas[1], old, []).join('|')).toMatch(/未出现在该 qa 对话台词/)
    // 新写的 followUps 是对的反应，里面的词合法
    const fresh = clone(resOf(qas[1]))
    fresh.followUps = [{ text: 'No problem. The museum is next to the bank.', text_cn: '没问题，博物馆在银行旁边。', audio_url: null }]
    fresh.vocabulary = [
      { word: 'museum', meaning: '博物馆', level: 'basic' },
      { word: 'next to', meaning: '在……旁边', level: 'basic' },
    ]
    expect(M.validateResourceItem(qas[1], fresh, []).join('|')).not.toMatch(/未出现在该 qa 对话台词/)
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

  // 实测失败：user_responds 的 vocabulary 必须出自模型自己写的 alternatives，
  // 但模型每轮整段重写，上一轮能划到的词下一轮又消失，三轮全卡在同一个坑。
  // 修法是把已通过的 alternatives 锁住，下一轮作为既定文本喂回去。
  it('onlyVocabErrors 只认词汇维度的错（决定能否锁 alternatives）', () => {
    expect(M.onlyVocabErrors(['词不在该 qa 对话台词中（内容词无交集）：ready'])).toBe(true)
    expect(M.onlyVocabErrors(['vocabulary 需 2-3 条，实际 1'])).toBe(true)
    expect(M.onlyVocabErrors(['vocabulary[2] 与 vocabulary[1] 共享词，属同句碎片'])).toBe(true)
    // alternatives 自身不合格时不能锁，否则永远改不掉
    expect(M.onlyVocabErrors(['alternatives[1] 与原句仅换词/同骨架，不算换一种说法'])).toBe(false)
    expect(M.onlyVocabErrors(['词不在该 qa 对话台词中：x', 'alternatives 指向互斥的目标/意图'])).toBe(false)
    expect(M.onlyVocabErrors([])).toBe(false)
  })

  it('alternatives 定稿后不再交给模型重写，只让它划词', () => {
    const locked = new Map<number, { text: string; text_cn: string; level: string }[]>()
    locked.set(1, [{ text: 'I will have the beef pasta, please.', text_cn: '我要牛肉意面。', level: 'polite' }])
    const prompt = M.resourceUser(sceneA, subA, qas, [1], null, locked)
    expect(prompt).toMatch(/已定稿/)
    expect(prompt).toMatch(/原样保留，一个字都不要改/)
    expect(prompt).toContain('I will have the beef pasta, please.')
    expect(prompt).toMatch(/本轮只需给出 vocabulary/)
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
describe('语义复核层（GLM-4-flash）', () => {
  const SCRIPT = path.resolve(process.cwd(), 'prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs')

  // 语义层只在有 token 时启用。这里用「重新 require」拿到 SEMANTIC_ON=true 的实例，
  // 同时把 fetch 换成受控桩，避免测试真的打网络。
  const loadWithSemantic = () => {
    delete requireCjs.cache[SCRIPT]
    const prev = process.env.V5_SEMANTIC_TOKEN
    process.env.V5_SEMANTIC_TOKEN = 'test-token'
    const fresh: any = requireCjs(SCRIPT)
    if (prev === undefined) delete process.env.V5_SEMANTIC_TOKEN
    else process.env.V5_SEMANTIC_TOKEN = prev
    return fresh
  }
  const stubFetch = (impl: any) => {
    const orig = globalThis.fetch
    globalThis.fetch = impl as any
    return () => { globalThis.fetch = orig; delete requireCjs.cache[SCRIPT] }
  }

  it('system prompt 覆盖全部判断项，并明确「判不准就放过」', () => {
    const sys = M.semanticSystem()
    for (const code of ['same_intent', 'right_speech_act', 'vocab_is_chunk', 'slot_class', 'slot_concrete', 'scaffold_from_alt']) {
      expect(sys).toContain(code)
    }
    expect(sys).toMatch(/判不准时一律给 ok=true/)
    expect(sys).toMatch(/"issues"/)
  })

  it('user prompt 只送判断所需字段，并把学习者台词与对方台词分开', () => {
    const u = M.semanticUser({ id: 's', name: '问路' }, { id: 'x', name: '环节一' }, qas, withTargets())
    const payload = JSON.parse(u.slice(u.indexOf('{')))
    expect(payload.scene).toBe('问路')
    expect(payload.qa[0].dialogueMode).toBe('user_asks')
    expect(payload.qa[0].alternatives.length).toBeGreaterThan(0)
    expect(payload.qa[0].vocabulary.length).toBeGreaterThan(0)
    // user_asks：learnerLines 只放主句（alternatives 单独一个字段，不重复）
    expect(payload.qa[0].learnerLines).toEqual([qas[0].triggerText])
    expect(payload.qa[0].alternatives).toEqual(qas[0].alternatives.map((a: any) => a.text))
    expect(payload.qa[0].counterpartLines).toEqual(qas[0].followUps.map((f: any) => f.text))
    // user_responds：学习者只由 alternatives 承担，绝不能把 followUps（对方反应）当成学习者台词
    expect(payload.qa[1].learnerLines).toEqual([])
    expect(payload.qa[1].alternatives).toEqual(qas[1].alternatives.map((a: any) => a.text))
    expect(payload.qa[1].counterpartLines).toContain(qas[1].triggerText)
    expect(payload.qa[1].counterpartLines).toContain(qas[1].followUps[0].text)
    expect(payload.qa[0].learnerLine).toBeUndefined()
    expect(payload.practice[0].type).toBe('LISTENING')
    expect(payload.practice[1].scaffoldTemplate).toMatch(/\{place\}/)
    expect(payload.practice[1].slotTruth.place).toBe('city museum')
  })

  it('只把 ok=false 的项转成可读告警，ok=true 与空 reason 一律丢弃', async () => {
    const fresh = loadWithSemantic()
    const restore = stubFetch(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ issues: [
        { target: 'Q1A', code: 'same_intent', ok: false, reason: '第二条换了目的地' },
        { target: 'P1', code: 'slot_class', ok: true, reason: '同类' },
        { target: 'P2', code: 'slot_concrete', ok: false, reason: '' },
      ] }) } }] }),
    }))
    try {
      const issues = await fresh.judgeSemantics({ id: 's', name: 'n' }, { id: 'x' }, qas, [])
      expect(issues).toEqual(['Q1A same_intent：第二条换了目的地'])
    } finally { restore() }
  })

  it('语义服务不可用时降级为空结论，不抛异常（不阻断生成）', async () => {
    const fresh = loadWithSemantic()
    const restore = stubFetch(async () => { throw new Error('network down') })
    try {
      expect(await fresh.judgeSemantics({ id: 's', name: 'n' }, { id: 'x' }, qas, [])).toEqual([])
    } finally { restore() }
  })

  it('content 为空（思考型模型把正文放进 reasoning_content）时降级，不读思考过程', async () => {
    const fresh = loadWithSemantic()
    const restore = stubFetch(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '', reasoning_content: '我判断……' } }] }),
    }))
    try {
      expect(await fresh.judgeSemantics({ id: 's', name: 'n' }, { id: 'x' }, qas, [])).toEqual([])
    } finally { restore() }
  })
})
