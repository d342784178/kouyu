import { describe, expect, it } from 'vitest'
import { HOTEL_CONTEXT, PRACTICE_PROPOSAL, QA_PROPOSAL, RESOURCE_PROPOSAL } from './fixtures'
import { mergeResources } from '../../../prepare/scene-v6/validate'
import { expectedTriggerRole, practiceBlueprint, resolveTarget, validatePracticeProposal, validateQaProposal, validateResourceProposal } from '../../../prepare/scene-v6/validate'

type Mutable = any
function mutate<T>(source: T, change: (draft: Mutable) => void): T { const draft = structuredClone(source) as Mutable; change(draft); return draft as T }
function expectError(errors: readonly string[], fragment: string) { expect(errors.join('\n').toLowerCase()).toContain(fragment.toLowerCase()) }

describe('canonical vocabulary: dialogue skeleton gate', () => {
  it('accepts the English fixture and derives the expected role contract', () => {
    const checked = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL)
    expect(checked.errors).toEqual([])
    expect(checked.pairs).toHaveLength(3)
    expect(checked.pairs[0]).toMatchObject({ dialogueMode: 'user_asks', triggerSpeakerRole: 'customer' })
    expect(checked.pairs[1]).toMatchObject({ dialogueMode: 'user_responds', triggerSpeakerRole: 'staff' })
    expect(expectedTriggerRole({ category: 'travel' }, 'user_asks')).toBe('customer')
    expect(expectedTriggerRole({ category: 'social' }, 'user_responds')).toBe('peer')
  })
  it('requires three to five complete pairs with at least one learner response', () => {
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs.pop() })).errors, 'qaPairs must contain 3-5')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[1].dialogueMode = 'user_asks' })).errors, "triggerSpeakerRole must be 'customer'")
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[1].dialogueMode = 'user_asks' })).errors, 'at least one qaPair must be user_responds')
    expectError(validateQaProposal(HOTEL_CONTEXT, { qaPairs: [] }).errors, 'qaPairs must contain 3-5')
    expectError(validateQaProposal(HOTEL_CONTEXT, { qaPairs: 'not-an-array' }).errors, 'qaPairs must contain 3-5')
  })
  it('rejects wrong speaker roles and non-English canonical fields', () => {
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].triggerSpeakerRole = 'staff' })).errors, "triggerSpeakerRole must be 'customer'")
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[1].triggerSpeakerRole = 'customer' })).errors, "triggerSpeakerRole must be 'staff'")
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].triggerText = '我现在可以入住吗？' })).errors, 'triggerText must be English')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].usageNote = '办理入住时使用。' })).errors, 'usageNote must be written in English')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].learningGoal = '入住登记' })).errors, 'learningGoal must be written in English')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].scenarioHint = '刚到酒店' })).errors, 'scenarioHint must be written in English')
  })
  it('enforces word budgets, banned structures, real notes and distinct follow-ups', () => {
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].triggerText = 'Can I check in now please at the front desk of this hotel today please before my meeting starts?' })).errors, 'triggerText exceeds 16 words')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].triggerText = 'I was wondering if I can check in now?' })).errors, 'triggerText uses a banned')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].usageNote = 'N/A' })).errors, 'usageNote must teach a real pragmatic point')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].learningGoal = 'N/A' })).errors, 'learningGoal must name a real communicative goal')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].followUps = [d.qaPairs[0].followUps[0]] })).errors, 'followUps must contain 2-3')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].followUps[1].text = d.qaPairs[0].followUps[0].text })).errors, 'followUps contains duplicate wording')
    expect(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].followUps[1].situation = d.qaPairs[0].followUps[0].situation })).errors).toEqual([])
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[0].followUps[0].text = 'I was wondering if you could help?' })).errors, 'followUps[0].text uses a banned')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[2].triggerText = d.qaPairs[0].triggerText })).errors, 'triggerText duplicates another trigger')
    expectError(validateQaProposal(HOTEL_CONTEXT, mutate(QA_PROPOSAL, (d) => { d.qaPairs[1].scenarioHint = '' })).errors, 'qaPairs[1].scenarioHint is empty')
  })
})

describe('canonical vocabulary: resources gate', () => {
  const draftPairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
  const check = (raw: unknown) => validateResourceProposal(draftPairs, raw, [1, 2, 3])
  it('accepts alternatives, vocabulary, and replacement reactions for the learner-response QA', () => {
    const checked = check(RESOURCE_PROPOSAL)
    expect(checked.errors).toEqual([])
    expect([...checked.resources.keys()]).toEqual([1, 2, 3])
    expect(checked.resources.get(2)?.followUps.map((f) => f.text)).toEqual(['Great. Please tap your card on the machine.', 'Sorry, our card machine is not working. You need to pay in cash.'])
    expect(checked.resources.get(1)).not.toHaveProperty('followUps')
  })
  it('requires exactly the requested indexes with strict integer typing and no duplicates', () => {
    expectError(check({ resources: [] }).errors, 'missing qaIndex 1')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources.pop() })).errors, 'missing qaIndex 3')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].qaIndex = '1' })).errors, 'invalid qaIndex')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources.push(structuredClone(d.resources[0])) })).errors, 'duplicate qaIndex 1')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].qaIndex = 4 })).errors, 'unexpected qaIndex 4')
  })
  it('guards alternatives as complete, English, original, within budget and level-valid', () => {
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = 'check in' })).errors, 'must be a complete sentence')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = '我想办理入住。' })).errors, 'must be English')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = 'I would like to check in, please.'; d.resources[0].alternatives[1].text = 'I would like to check in, please!' })).errors, 'duplicates another alternative')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = 'I was wondering if I could check in now, please?' })).errors, 'uses a banned')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = 'I would like to check in now because my flight was very long and I am extremely tired today.' })).errors, 'exceeds 18 words')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].level = 'advanced' })).errors, 'level must be basic, natural, or polite')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives = [] })).errors, 'alternatives must contain 1-2')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].alternatives[0].text = 'I would like to {verb}, please.' })).errors, 'brace placeholders')
  })
  it('only the learner-response QA replaces counterpart reactions, with distinct valid lines', () => {
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].followUps = [{ text: 'Okay.' }, { text: 'Fine.' }] })).errors, 'must not be rewritten for user_asks')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { delete d.resources[1].followUps })).errors, 'followUps (the counterpart\'s reactions) must contain 2-3')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[1].followUps[1].text = d.resources[1].followUps[0].text })).errors, 'followUps contains duplicate reactions')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[1].followUps[0].text = d.resources[1].alternatives[0].text })).errors, 'repeats a learner alternative')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[1].followUps[0].text = '抱歉，我们的机器坏了。' })).errors, 'must be English')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[1].followUps[0].text = 'Please wait here while I ask my colleague to come over right away and help us with the machine today.' })).errors, 'exceeds 18 words')
  })
  it('teaches short, distinct, contextual vocabulary that really occurs in the dialogue', () => {
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[1].word = 'receipt' })).errors, "does not occur (as the same lemma sequence) in this qa's actual dialogue")
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[1].word = 'check' })).errors, 'overlaps another vocabulary item')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[0].word = 'I would like to check in' })).errors, 'must be a word or fixed chunk of at most 4 words')
  })
  it('rejects bad meanings, sentence-like entries, overlaps and count violations', () => {
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[0].meaning = '告诉酒店你已经到达' })).errors, 'contextual meaning must be written in English')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[0].word = 'I would like to check in'; d.resources[0].vocabulary[0].meaning = 'arrived' })).errors, 'sentence fragment, not a lexical item')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary[1].word = 'passport'; d.resources[0].vocabulary[0].word = 'passports' })).errors, 'overlaps another vocabulary item')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary.pop() })).errors, 'vocabulary must contain 2-3')
    expectError(check(mutate(RESOURCE_PROPOSAL, (d) => { d.resources[0].vocabulary.forEach((v: Mutable) => { v.level = 'native' }) })).errors, 'level must be basic, natural, or polite')
  })
})

describe('canonical vocabulary: practice gate', () => {
  const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
  const resources = validateResourceProposal(pairs, RESOURCE_PROPOSAL, [1, 2, 3]).resources
  const finalized = mergeResources(pairs, resources)
  const check = (raw: unknown) => validatePracticeProposal(finalized, raw)
  it('plans coverage from dialogue mode rather than a blind fixed question template', () => {
    expect(practiceBlueprint(pairs)).toEqual({ n: 3, total: 4, productionIndexes: [1, 2, 3], listeningCount: 1, listeningCandidates: [2], minCo: 1, minFo: 1, insufficient: false })
    expect(practiceBlueprint([{ dialogueMode: 'user_asks' }, { dialogueMode: 'user_responds' }, { dialogueMode: 'user_asks' }, { dialogueMode: 'user_responds' }])).toMatchObject({ productionIndexes: [1, 2, 3, 4], listeningCount: 0, listeningCandidates: [2, 4], insufficient: false })
    expect(practiceBlueprint([{ dialogueMode: 'user_asks' }, { dialogueMode: 'user_asks' }])).toMatchObject({ productionIndexes: [1, 2], listeningCount: 0, listeningCandidates: [], minCo: 1, minFo: 1, insufficient: true })
    expect(practiceBlueprint([...pairs, { dialogueMode: 'user_responds' }, { dialogueMode: 'user_responds' }])).toMatchObject({ n: 5, productionIndexes: [1, 2, 3, 4], listeningCount: 0, insufficient: false })
  })
  it('resolves targets against the supplied key and rejects string-coerced indexes', () => {
    expect(resolveTarget('Q1A1', finalized)).toMatchObject({ qaIndex: 1, kind: 'A', n: 1, value: 'I would like to check in, please.' })
    expect(resolveTarget('Q2V1', finalized)).toMatchObject({ qaIndex: 2, kind: 'V', n: 1, value: 'pay by card' })
    expect(resolveTarget('Q9A1', finalized)).toBeNull()
    expect(resolveTarget('check in', finalized)).toBeNull()
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].qaIndex = '1' })).errors, 'qaIndex is missing or out of range')
  })
  it('requires four questions and covers every production QA exactly once with a valid type mix', () => {
    const baseline = check(PRACTICE_PROPOSAL)
    expect(baseline.errors).toEqual([])
    expect(baseline.questions.map((q: Mutable) => q.type)).toEqual(['CONTROLLED_OUTPUT', 'CONTROLLED_OUTPUT', 'LISTENING', 'FREE_OUTPUT'])
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions.pop() })).errors, 'questions must contain exactly 4 items')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].type = 'OPINION' })).errors, 'type is invalid')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].qaIndex = 2 })).errors, 'Production questions must cover each of Q1,2,3 exactly once')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].qaIndex = 2 })).errors, 'each QA may have only one production question')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].type = 'CONTROLLED_OUTPUT' })).errors, 'At least 1 FREE_OUTPUT question(s) required')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[1].type = 'FREE_OUTPUT' })).errors, 'LISTENING on Q2 must pair with a CONTROLLED_OUTPUT on the same QA')
  })
  it('checks target ownership, coverage and scaffold fill-back against the source expressions', () => {
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].targets = ['Q1A1'] })).errors, 'targets must include at least one vocabulary item')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].targets = ['Q1A1', 'Q2A1', 'Q1V1'] })).errors, 'belongs to Q2, not this question\'s Q1')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].targets.push('Q1A9') })).errors, 'invalid target Q1A9')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].targets = ['Q1A1'] })).errors, 'At least 2 distinct vocabulary')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.template = 'I would like to {arrival_action}, now.' })).errors, 'which is not verbatim one of this QA\'s alternatives')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.slots[0].name = 'action' })).errors, 'template placeholders and scaffold.slots names must be identical')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.template = 'I would like to check in, please.' })).errors, 'scaffold.template needs at least one {placeholder}')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.requiredSlots = []; d.questions[0].content.slotTruth = {} })).errors, 'requiredSlots is empty')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { delete d.questions[0].content.slotTruth.arrival_action })).errors, "slotTruth['arrival_action'] is missing")
  })
  it('rejects raw-fact blanks, numeric aliases, throwaway candidates and hint leakage', () => {
    const rawFact = check(mutate(PRACTICE_PROPOSAL, (d) => { const c = d.questions[0].content; c.slotTruth.arrival_action = 'room 405'; c.scaffold.slots[0].candidates = ['room 405', 'check in', 'check out'] })).errors
    expectError(rawFact, "blank 'arrival_action'='room 405' is a raw fact/number/proper noun")
    expectError(rawFact, 'every blank in this controlled question must target a teachable language chunk')
    const numeric = check(mutate(PRACTICE_PROPOSAL, (d) => { const c = d.questions[0].content; c.slotTruth.arrival_action = '2'; c.scaffold.slots[0].candidates = ['2', 'two', 'three'] })).errors
    expectError(numeric, 'numeric aliases in candidates')
    expectError(numeric, 'exactly one candidate for \'arrival_action\' must equal the truth')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.slots[0].candidates = ['check in', 'room 405', 'check out'] })).errors, "candidate 'room 405' is not a teachable language chunk")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.slots[0].candidates = ['check in', '办理入住', 'check out'] })).errors, 'must be English')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.slots[0].candidates = ['pay by card', 'pay in cash', 'check out'] })).errors, "must include the correct value 'check in'")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.scaffold.slots[0].candidates = ['check in', 'check in', 'check out'] })).errors, 'contain duplicates')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.hint = 'Choose the phrase check in for this situation.' })).errors, "hint reveals candidate 'check in'")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.hint = 'I would like to check in, please.' })).errors, 'hint gives away a full accepted answer')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.hint = '' })).errors, 'hint must be a non-empty English teaching hint')
  })
  it('enforces teachable non-speech-act slots and English canonical prose', () => {
    const renamed = check(mutate(PRACTICE_PROPOSAL, (d) => { const c = d.questions[0].content; c.requiredSlots = ['intent']; c.slotTruth = { intent: 'check in' }; c.scaffold.template = 'I would like to {intent}, please.'; c.scaffold.slots[0].name = 'intent' })).errors
    expectError(renamed, "slot 'intent' names a speech act/state, not concrete content")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.situation = '你刚到酒店，想办理入住。' })).errors, 'must be English canonical')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.intent = '请服务员分开结账。' })).errors, 'must be English canonical')
    const longTruth = check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.slotTruth.arrival_action = 'check in at the front desk now' })).errors
    expectError(longTruth, 'is too long')
  })
  it('requires 2-3 informative model answers that are original, safe, in budget and convey every truth', () => {
    const omitted = check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses = ['I would like to arrive now, please.', 'Could I get my room at this desk, please?'] })).errors
    expectError(omitted, "acceptedResponses[0] omits required content 'arrival_action' = 'check in'")
    expectError(omitted, "acceptedResponses[1] omits required content 'arrival_action' = 'check in'")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses = ['I would like to check in, please.'] })).errors, 'acceptedResponses must contain 2-3 model answers')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses = ['I would like to check in, please.', 'I would like to check in, please!'] })).errors, 'acceptedResponses contains duplicates')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses[1] = 'I was wondering if I could check in at this desk, please?' })).errors, 'uses a banned B1+ structure')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses[1] = 'Check in' })).errors, 'is not a complete English sentence')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[0].content.acceptedResponses[1] = 'Could I check in at this desk and ask whether my room might be ready yet today please right now?' })).errors, 'exceeds 18 words')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[1].content.acceptedResponses[1] = 'Would you like to pay by card?' })).errors, 'merely repeats the displayed counterpart line')
  })
  it('grounds free-output facts only in visible material, never hidden accepted alternatives or the learner own unspoken request', () => {
    const c = () => structuredClone((PRACTICE_PROPOSAL.questions[3] as any).content);
    const hiddenOnly = c(); hiddenOnly.situation = 'You are at a restaurant with two friends. You have finished your meal and want to settle the bill. Ask the server how to divide it.'; hiddenOnly.requiredSlots = ['payment_split']; hiddenOnly.slotTruth = { payment_split: 'separately' }; hiddenOnly.acceptedResponses = ['Could we pay separately, please?', 'Can we each pay separately?'];
    const rejected = check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content = hiddenOnly })).errors; expectError(rejected, "truth 'payment_split'='separately' is not stated in the material visible to the learner");
    // Displayed counterpart utterances are public input on user_responds items and may legitimately supply facts.
    const qas:any[] = structuredClone(finalized);
    // Q2 already uses a CO in this fixture; test grounding via a fresh three-QA set where Q3 is a user_responds QA with no production slot yet.
    const fresh:any=structuredClone(qas); fresh[2]={...fresh[2],dialogueMode:'user_responds',triggerSpeakerRole:'staff',triggerText:'Would you like to pay by card?',alternatives:[{text:'Yes, I would like to pay by card.',level:'basic'}],vocabulary:[{word:'pay by card',meaning:'settle the bill with a bank card',level:'basic'}]};
    const qlist=[{type:'CONTROLLED_OUTPUT',qaIndex:1,targets:['Q1A1','Q1V1'],content:PRACTICE_PROPOSAL.questions[0].content},{type:'FREE_OUTPUT',qaIndex:2,targets:['Q2A1','Q2V1'],content:{...PRACTICE_PROPOSAL.questions[1].content,scaffold:undefined,requiredSlots:['payment_method'],slotTruth:{payment_method:'pay by card'},acceptedResponses:['Yes, I would like to pay by card.', 'Sure, I would like to pay by card.']}},{type:'CONTROLLED_OUTPUT',qaIndex:3,targets:['Q3A1','Q3V1'],content:{situation:'The server asks whether you want to settle by card. Accept that offer.',hint:'Choose how to accept.',intent:'Accept paying by card.',scaffold:{template:'Yes, I would like to {payment_method}.',slots:[{name:'payment_method',candidates:['pay by card','pay in cash','pay by check']}]},requiredSlots:['payment_method'],slotTruth:{payment_method:'pay by card'},acceptedResponses:['Yes, I would like to pay by card.', 'Sure, I would like to pay by card.']}}];
    const accepted=validatePracticeProposal(fresh,{questions:qlist}); const groundErrors=accepted.errors.filter((e:string)=>e.includes('material visible')); expect(groundErrors).toEqual([]);
  })
  it('requires transfer facts for free output that are new, grounded and not gave away by situation or wording rules', () => {
    const reused = check(mutate(PRACTICE_PROPOSAL, (d) => { const c = d.questions[3].content; c.requiredSlots = ['payment_method']; c.slotTruth = { payment_method: 'pay by card' } })).errors
    expectError(reused, 'FREE_OUTPUT reuses only controlled-question facts')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.slotTruth.payment_split = 'together' })).errors, "truth 'payment_split'='together' is not stated in the material visible to the learner")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.requiredSlots = ['action']; d.questions[3].content.slotTruth = { action: 'separately' } })).errors, "slot 'action' names a speech act/state, not concrete content")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.slotTruth.payment_split = 'please' })).errors, 'is a politeness/sequence phrase')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.slotTruth.payment_split = 'this' })).errors, 'starts with a vague referent')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.requiredSlots = ['payment_split']; d.questions[3].content.slotTruth = { payment_split: 'payment_split' } })).errors, "truth repeats the slot label 'payment_split'")
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].targets = [] })).errors, 'FREE_OUTPUT targets must cite at least one alternative or vocabulary item')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.situation += ' Could we pay separately, please?' })).errors, 'situation gives away an accepted free-response answer verbatim')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { d.questions[3].content.slotTruth.payment_split = 'separately'; d.questions[3].content.acceptedResponses = ['Could we pay together, please?', 'Can we each pay together?'] })).errors, 'omits required content')
  })
  it('enforces listening pairing, option uniqueness and a correct-answer distribution without giveaway length cues', () => {
    const listening = (d: Mutable) => d.questions[2]
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).qaIndex = 1 })).errors, 'LISTENING requires a user_responds QA')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).targets = ['Q2A1'] })).errors, 'LISTENING must not declare teaching targets')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions.pop() })).errors, 'intentOptions must contain 4 items')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[0].isCorrect = false })).errors, 'exactly one option must have isCorrect=true; got 0')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[1].isCorrect = true })).errors, 'exactly one option must have isCorrect=true; got 2')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[0].text = 'The speaker asks you to leave.' })).errors, 'options must be distinct')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[1].text = '说话人让你离开。' })).errors, 'options must be written in English')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { delete listening(d).content.explanation })).errors, 'explanation must be a non-empty English rationale')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[0].text = 'The speaker is offering a convenient way to settle the bill by card.' })).errors, 'the correct option must not stand out as uniquely longest')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[1].text = 'The speaker asks you to leave the restaurant and wait outside for the bill.' })).errors, 'option word counts differ too much')
    expectError(check(mutate(PRACTICE_PROPOSAL, (d) => { listening(d).content.intentOptions[1].text = 'Extraordinary incomprehensible internationalization representatives characteristically misunderstand.' })).errors, 'option lengths are visibly unbalanced')
  })
})


describe('pure count normalization', () => {
  it('keeps the best two valid alternatives when the model offers three, without lowering any content gate', () => {
    const pairs = validateQaProposal(HOTEL_CONTEXT, QA_PROPOSAL).pairs
    const extra = structuredClone(RESOURCE_PROPOSAL) as any
    extra.resources[0].alternatives.push({ text: 'Could I check in now, please?', level: 'polite' })
    const checked = validateResourceProposal(pairs, extra, [1, 2, 3], { conditional: true })
    expect(checked.errors.filter((e) => e.includes('alternatives must contain'))).toEqual([])
    expect(checked.resources.get(1)!.alternatives).toHaveLength(2)
    const broken = structuredClone(extra); broken.resources[0].alternatives[2].text = 'check in now'
    const strict = validateResourceProposal(pairs, broken, [1, 2, 3], { conditional: true })
    expect(strict.resources.get(1)!.alternatives).toHaveLength(2)
  })
})

describe('metadata title normalization', () => {
  it('normalizes slash/hyphen title punctuation without spending extra model attempts', async () => {
    const events: Record<string, unknown>[] = []
    const client: any = { model: 'writer', reviewer: false, requests: 0, async complete() { this.requests++; return { name: 'Check-in / Self Check-in', description: 'Show your ID at the airport counter, confirm flight details, and complete check-in smoothly.' } } }
    const { generateMetadata } = await import('../../../prepare/scene-v6/pipeline')
    const result = await generateMetadata({ name: 'Airport' } as any, { id: 's1', sceneId: 'airport.1', name: 'Check-in', description: 'Check in at airport' } as any, client, 3, (e) => events.push(e))
    expect(client.requests).toBe(1)
    expect(result.name).toBe('Check in & Self Check in')
    expect(events.some((e) => e.event === 'metadata_normalized')).toBe(true)
  })
})
