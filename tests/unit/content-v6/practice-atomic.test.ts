import { describe, expect, it } from 'vitest'
import { buildAtomicPracticeSystem, buildAtomicPracticeUser, compileControlledQuestion, extractQuestion, normalizeFreeOutputLabels } from '../../../prepare/scene-v6/practice'
const qa:any={dialogueMode:'user_asks',triggerText:'How far is the walk?',alternatives:[{id:'alt_1',text:'How far is the walk from there?',level:'basic'}],vocabulary:[{id:'vocab_1',word:'walk',meaning:'move on foot',level:'basic'},{id:'vocab_2',word:'how far',meaning:'asking about distance',level:'basic'}]}
const raw:any={type:'CONTROLLED_OUTPUT',qaIndex:1,targets:['bad'],content:{situation:'Ask about walking distance.',intent:'Ask the distance.',hint:'Say How far is the walk from there?',scaffold:{template:'How far is the walk from there?',slots:[{name:'distance_question',candidates:['how far','how long','how much']}]},requiredSlots:['distance_question'],slotTruth:{distance_question:'how far'},acceptedResponses:['How far is the walk from there?','So how far is the walk from there?']}}
describe('atomic controlled-output compiler', () => {
  it('derives template, slot, casing, targets and non-leaking hint from canonical text and model distractors', () => {
    const out=compileControlledQuestion(qa,raw,1); expect(out.errors).toEqual([]); const q=out.value!;
    expect(q.content.scaffold.template).toBe('{distance_question} is the walk from there?'); expect(q.content.requiredSlots).toEqual(['distance_question']); expect(q.content.slotTruth).toEqual({distance_question:'How far'}); expect(q.content.scaffold.slots[0].candidates).toEqual(['How far','How long','How much']); expect(q.targets).toEqual(['Q1V2','Q1A1']); expect(q.content.hint.toLowerCase()).not.toContain('how far'); expect(raw.content.scaffold.template).toBe('How far is the walk from there?');
  })
  it('accepts legacy single-element wrapper but never silently picks from a multi-question batch', () => {
    const q={type:'FREE_OUTPUT',qaIndex:1,content:{}}; expect(extractQuestion({question:q})).toEqual(q); expect(extractQuestion({questions:[q]})).toEqual(q); expect(extractQuestion(q)).toEqual(q); expect(extractQuestion({questions:[q,{...q,qaIndex:2}]})).toBeUndefined(); expect(extractQuestion({answer:'oops'})).toBeUndefined();
  })
  it('anchors a controlled blank only on a teachable resource chunk present in an accepted learner alternative', () => {
    const qaWithTriggerOnly:any={dialogueMode:'user_responds',triggerText:'Just follow me.',alternatives:[{id:'alt_1',text:'Sorry, can you show me the way to the museum?',level:'polite'}],vocabulary:[{id:'vocab_1',word:'follow me',meaning:'walk behind me',level:'natural'},{id:'vocab_2',word:'the way to',meaning:'the route to',level:'polite'}]};
    const draft2:any={type:'CONTROLLED_OUTPUT',qaIndex:1,content:{scaffold:{slots:[{name:'x',candidates:['the way to','the route to','the path to']}]}}}; const ok=compileControlledQuestion(qaWithTriggerOnly,draft2,1);expect(ok.errors).toEqual([]);expect(ok.value!.targets).toEqual(['Q1V2','Q1A1']);expect(ok.value!.content.scaffold.template).toBe('Sorry, can you show me {object_phrase} the museum?');
    const none=compileControlledQuestion({...qaWithTriggerOnly,vocabulary:[{id:'vocab_1',word:'follow me',meaning:'walk behind me',level:'natural'}]},draft2,1);expect(none.errors[0]).toContain('occurs in an accepted alternative');
  })
  it('relabels a forbidden meta slot only when its truth is a validated vocabulary target, never generic prose', () => {
    const qaPairs=[{vocabulary:[{word:'repeat'}]}]; const q={type:'FREE_OUTPUT',qaIndex:1,content:{requiredSlots:['action','place'],slotTruth:{action:'repeat',place:'station'},acceptedResponses:[]}}; const fixed=normalizeFreeOutputLabels(q,qaPairs); expect(fixed.content.requiredSlots).toEqual(['target_word','place']); expect(fixed.content.slotTruth).toEqual({target_word:'repeat',place:'station'}); expect(q.content.requiredSlots).toEqual(['action','place']);
    const prose={...q,content:{requiredSlots:['action'],slotTruth:{action:'ask for directions'}}}; expect(normalizeFreeOutputLabels(prose,qaPairs)).toBe(prose);
  })
  it('keeps same-kind verb and deictic alternatives while rejecting only inflectional variants', () => {
    const walking:any={dialogueMode:'user_responds',triggerText:'Where is the museum?',alternatives:[{id:'alt_1',text:'Just walk from here three blocks.',level:'basic'}],vocabulary:[{id:'vocab_1',word:'walk from here',meaning:'go on foot from this spot',level:'basic'}]};
    const draft:any={type:'CONTROLLED_OUTPUT',qaIndex:1,content:{situation:'Tell a visitor how to get to the museum.',intent:'Describe going on foot from this spot.',scaffold:{slots:[{name:'x',candidates:['walk from here','run from here','walk from there','walking from here']}]}}};
    const out=compileControlledQuestion(walking,draft,1); expect(out.errors).toEqual([]); expect(out.value!.content.scaffold.template).toBe('Just {action_phrase} three blocks.'); expect(out.value!.content.scaffold.slots[0].candidates).toEqual(['walk from here','run from here','walk from there']);
    const framed:any={dialogueMode:'user_asks',triggerText:'Where is the museum?',alternatives:[{id:'alt_1',text:'How far is it to walk from the station to the museum?',level:'basic'}],vocabulary:[{id:'vocab_1',word:'from the station',meaning:'the starting point',level:'basic'}]};
    const choices:any={type:'CONTROLLED_OUTPUT',qaIndex:1,content:{situation:'Ask about walking from the station.',intent:'Ask the walking distance.',scaffold:{slots:[{name:'x',candidates:['from the station','from the airport','from the museum','to the museum','central station']}]}}};
    const filtered=compileControlledQuestion(framed,choices,1); expect(filtered.errors).toEqual([]); expect(filtered.value!.content.scaffold.slots[0].candidates).toEqual(['from the station','from the airport','from the museum']);
    const broken=structuredClone(choices); broken.content.scaffold.slots[0].candidates=['from the station','to the museum','central station']; expect(compileControlledQuestion(framed,broken,1).errors.length).toBe(1);
    const inflections=structuredClone(draft); inflections.content.scaffold.slots[0].candidates=['walk from here','walking from here','walked from here']; expect(compileControlledQuestion(walking,inflections,1).errors.length).toBe(1);
  })
  it('does not accept missing/context-word distractors as candidates', () => {
    const bad=structuredClone(raw); bad.content.scaffold.slots[0].candidates=['how far']; const out=compileControlledQuestion(qa,bad,1); expect(out.errors.length).toBe(1); expect(out.value).toBeUndefined();
  })
})

  it('derives an atomic prompt with slotProposals and removes conflicting legacy scaffold schema', () => {
    const system = buildAtomicPracticeSystem()
    expect(system).toContain('Three closing braces are required')
    expect(system).toContain('SINGLE-ITEM MODE')
    expect(system).toContain('content.slotProposals')
    expect(system).not.toContain('scaffold{template,slots')
    expect(system).not.toContain('- Output {"questions":[{"type":"CONTROLLED_OUTPUT"')
    expect(system).toContain('FREE_OUTPUT content fields')
    expect(system).toContain('FUNCTIONAL REHEARSAL')
    expect(system).toContain('LISTENING content fields')
    expect(system).not.toContain('exactly four questions')
    expect(system).not.toContain('Across all four questions')
    expect(system).not.toContain('legacy whole-batch only')
    expect(system).not.toContain('FACTUAL FREE_OUTPUT')
    expect(system).not.toContain('SINGLE-QA MODE overrides')
    const onlyFirst:any=[{dialogueMode:'user_responds',triggerText:'FIRST QA ONLY?',learningGoal:'ask first',alternatives:[{code:'Q1A1',text:'One?',level:'basic'}],vocabulary:[{code:'Q1V1',word:'one',meaning:'number',level:'basic'}],followUps:[{text:'reply'}]},{dialogueMode:'user_asks',triggerText:'SECOND SECRET',learningGoal:'other',alternatives:[{text:'Two',level:'basic'}],vocabulary:[{word:'two',meaning:'number',level:'basic'}],followUps:[]}]
    const user=buildAtomicPracticeUser({subSceneName:'Hotel',subSceneDescription:'Check in',sceneName:'Travel',category:'travel'},onlyFirst,2)
    expect(user).toContain('REQUESTED ITEM ONLY: qaIndex=2')
    expect(user).toContain('SECOND SECRET')
    expect(user).not.toContain('FIRST QA ONLY')
    expect(user).not.toContain('BLUEPRINT')
    expect(user).not.toContain('total=4')
  })
describe('atomic controlled-output grammar gates', () => {
  const redLightQa: any = {
    dialogueMode: 'user_responds', triggerText: 'Turn at the corner.',
    alternatives: [{ id: 'alt_1', text: 'Could you show me the red traffic light?', level: 'polite' }],
    vocabulary: [{ id: 'vocab_1', word: 'red traffic light', meaning: 'the red light that controls traffic', level: 'basic' }, { id: 'vocab_2', word: 'left at', meaning: 'turn beside', level: 'natural' }],
  }
  const nounProposals = (texts: string[], category = 'noun_phrase') => ({
    type: 'CONTROLLED_OUTPUT', qaIndex: 1,
    content: { situation: 'Ask the staff to point out the red traffic light.', intent: 'Identify the red traffic light.',
      slotProposals: [{ candidates: texts.map((text) => ({ text, category })) }] },
  })

  it('structurally rejects comparative adjectives for a noun-head truth (in easier words failure)', () => {
    const badQa: any = {
      dialogueMode: 'user_asks', triggerText: 'Could you say that in simpler words?',
      alternatives: [{ id: 'alt_1', text: 'Can you explain it in easier words?', level: 'basic' }],
      vocabulary: [{ id: 'vocab_1', word: 'simpler', meaning: 'more simple', level: 'basic' }, { id: 'vocab_2', word: 'words', meaning: 'language units', level: 'basic' }],
    }
    const out = compileControlledQuestion(badQa, { type: 'CONTROLLED_OUTPUT', qaIndex: 1, content: { situation: 'Ask for an easier explanation.', intent: 'Ask for simpler words.' } }, 1)
    expect(out.value).toBeUndefined()
    expect(out.errors[0]).toContain('no verifiable teachable chunk')
    expect(out.errors[0]).toContain('vague/meta')
  })

  it('verifies declared categories instead of trusting model self-approval', () => {
    const ok = compileControlledQuestion(redLightQa, nounProposals(['red traffic light', 'blue traffic light', 'red street light']), 1)
    expect(ok.errors).toEqual([])
    expect(ok.value!.content.scaffold.template).toBe('Could you show me the {object_phrase}?')
    expect(ok.value!.content.scaffold.slots[0].candidates).toEqual(['red traffic light', 'blue traffic light', 'red street light'])
    expect(ok.value!.targets).toEqual(['Q1V1', 'Q1A1'])
    const misdeclared = compileControlledQuestion(redLightQa, nounProposals(['red traffic light', 'simpler', 'easier'], 'noun_phrase'), 1)
    expect(misdeclared.value).toBeUndefined()
    expect(misdeclared.errors[0]).toContain('declared as')
    expect(misdeclared.errors[0]).toContain('comparative_adjective')
  })

  it('rejects unverifiable out-of-lexicon words rather than passing them on trust', () => {
    const draft = nounProposals(['red traffic light', 'flibbertigibbet', 'blue traffic light'])
    const out = compileControlledQuestion(redLightQa, draft, 1)
    expect(out.errors.length).toBe(1)
    expect(out.errors[0]).toContain('cannot be deterministically classified')
    expect(out.errors[0]).toContain('content.slotProposals')
  })

  it('blocks stacked degree and cross-category distractors after more/less', () => {
    const qa: any = {
      dialogueMode: 'user_asks', triggerText: 'Could you speak more slowly?',
      alternatives: [{ id: 'alt_1', text: 'Could you speak more slowly, please?', level: 'polite' }],
      vocabulary: [{ id: 'vocab_1', word: 'more slowly', meaning: 'at a slower speed', level: 'polite' }, { id: 'vocab_2', word: 'speak', meaning: 'talk', level: 'basic' }],
    }
    const draft: any = { type: 'CONTROLLED_OUTPUT', qaIndex: 1, content: { slotProposals: [{ candidates: [
      { text: 'more slowly', category: 'adverb' }, { text: 'more clearly', category: 'adverb' }, { text: 'more simply', category: 'adverb' }] }] } }
    const ok = compileControlledQuestion(qa, draft, 1)
    expect(ok.errors).toEqual([])
    expect(ok.value!.content.scaffold.template).toBe('Could you speak {manner_expression}, please?')
    const bad = structuredClone(draft); bad.content.slotProposals[0].candidates = [{ text: 'more slowly', category: 'adverb' }, { text: 'more simpler', category: 'adverb' }, { text: 'simpler', category: 'comparative_adjective' }]
    const out = compileControlledQuestion(qa, bad, 1)
    expect(out.value).toBeUndefined()
    expect(out.errors[0]).toContain('comparative_adjective')
  })

  it('rejects generic single-word and functional targets as teachable blanks', () => {
    const qa: any = {
      dialogueMode: 'user_asks', triggerText: 'Sorry, that is unclear.',
      alternatives: [{ id: 'alt_1', text: 'Sorry, that is unclear to me.', level: 'basic' }],
      vocabulary: [{ id: 'vocab_1', word: 'unclear', meaning: 'hard to understand', level: 'basic' }, { id: 'vocab_2', word: 'sorry', meaning: 'apologising', level: 'basic' }],
    }
    const out = compileControlledQuestion(qa, {}, 1)
    expect(out.value).toBeUndefined()
    expect(out.errors[0]).toContain('no verifiable teachable chunk')
    expect(out.errors[0]).toContain('2-4 word transferable')
  })
})

describe('real atomic draft regressions', () => {
  const readDraft = (name: string) => JSON.parse(require('fs').readFileSync(require('node:path').resolve(process.cwd(), 'tests/unit/content-v6/fixtures/atomic-drafts', name), 'utf8'))

  it('fixes the distance/duration mismatch in transit.city.1_sub_2 Q2 by choosing the aligned alternative', () => {
    const draft = readDraft('transit.city.1_sub_2.json')
    const qa = draft.subScene.qaPairs[1]
    const oldCo = draft.subScene.questions.find((q: any) => q.type === 'CONTROLLED_OUTPUT')
    const legacy = { type: 'CONTROLLED_OUTPUT', qaIndex: 2, content: { situation: oldCo.content.situation, intent: oldCo.content.intent, scaffold: { slots: [{ candidates: oldCo.content.scaffold.slots[0].candidates }] } } }
    const rejected = compileControlledQuestion(qa, legacy, 2)
    expect(rejected.value).toBeUndefined()
    expect(rejected.errors[0]).toContain('wh-frame contrast')
    const fixed = { ...legacy, content: { ...legacy.content, slotProposals: [{ candidates: ['how far', 'how long', 'how much'].map((text) => ({ text, category: 'wh_frame' })) }] } }
    const out = compileControlledQuestion(qa, fixed, 2)
    expect(out.errors).toEqual([])
    expect(out.value!.content.scaffold.template).toBe('Could you tell me {distance_question} it is on foot from Central Station?')
    expect(out.value!.content.slotTruth).toEqual({ distance_question: 'how far' })
    expect(out.value!.content.scaffold.slots[0].candidates).toEqual(['how far', 'how long', 'how much'])
  })

  it('selects a teachable target on transit.city.1_sub_5 Q4 instead of the bad Q2 words blank', () => {
    const draft = readDraft('transit.city.1_sub_5.json')
    const qa2 = draft.subScene.qaPairs[1]
    expect(compileControlledQuestion(qa2, {}, 2).errors[0]).toContain('no verifiable teachable chunk')
    const qa4 = draft.subScene.qaPairs[3]
    const proposed = { type: 'CONTROLLED_OUTPUT', qaIndex: 4, content: { situation: 'Confirm the turn at the red traffic light.', intent: 'State that you turn left at the red traffic light.',
      slotProposals: [{ candidates: ['turn left', 'turn right', 'go straight'].map((text) => ({ text, category: 'verb_phrase', frame: 'direction' })) }] } }
    const out = compileControlledQuestion(qa4, proposed, 4)
    expect(out.errors).toEqual([])
    expect(out.value!.content.scaffold.template).toBe('So I {direction_phrase} where the traffic light is red.')
    expect(out.value!.content.slotTruth).toEqual({ direction_phrase: 'turn left' })
    expect(out.value!.content.scaffold.slots[0].candidates).toEqual(['turn left', 'turn right', 'go straight'])
    expect(out.value!.targets).toContain('Q4A2')
  })
})


describe('multi-question wrapper recovery', () => {
  const co = { type: 'CONTROLLED_OUTPUT', qaIndex: 2, content: { situation: 'Ask about the distance.', intent: 'Ask about the walk.' } }
  const fo = { type: 'FREE_OUTPUT', qaIndex: 1, content: {} }
  const listening = { type: 'LISTENING', qaIndex: 2, content: {} }

  it('recovers the unique question matching expected qaIndex and type from a multi-question batch', () => {
    expect(extractQuestion({ questions: [fo, co, listening] }, { qaIndex: 2, type: 'CONTROLLED_OUTPUT' })).toEqual(co)
    expect(extractQuestion({ questions: [fo, co, listening] }, { qaIndex: 2, type: 'LISTENING' })).toEqual(listening)
    expect(extractQuestion([fo, co], { qaIndex: 1, type: 'FREE_OUTPUT' })).toEqual(fo)
    expect(extractQuestion({ question: co }, { qaIndex: 2, type: 'CONTROLLED_OUTPUT' })).toEqual(co)
    expect(extractQuestion(co, { qaIndex: 2, type: 'CONTROLLED_OUTPUT' })).toEqual(co)
  })

  it('rejects zero matches and ambiguous duplicate matches', () => {
    expect(extractQuestion({ questions: [fo, co, listening] }, { qaIndex: 3, type: 'CONTROLLED_OUTPUT' })).toBeUndefined()
    expect(extractQuestion({ questions: [fo, co, listening] }, { qaIndex: 2, type: 'FREE_OUTPUT' })).toBeUndefined()
    expect(extractQuestion({ questions: [co, { ...co }] }, { qaIndex: 2, type: 'CONTROLLED_OUTPUT' })).toBeUndefined()
    expect(extractQuestion({ questions: [fo, co] })).toBeUndefined()
  })
})


describe('compiler-owned distractor fallback', () => {
  it('derives grammar-proven same-kind distractors from canonical QA spans when the model supplies none', () => {
    const stripped = structuredClone(raw)
    stripped.content.slotProposals = []
    stripped.content.scaffold = { template: '', slots: [] }
    const out = compileControlledQuestion(qa, stripped, 1, { allowCompilerFallback: true })
    expect(out.errors).toEqual([])
    const candidates = out.value!.content.scaffold.slots[0].candidates
    expect(candidates.length).toBe(3)
    expect(new Set(candidates).size).toBe(3)
    expect(candidates).not.toContain('vocab_chunk')
  })
})

describe('distractor semantic non-equivalence', () => {
  it('rejects a same-meaning direction phrase even when grammar accepts it', () => {
    const equivalent = structuredClone(raw)
    equivalent.content.slotProposals = [{ name: 'vocab_chunk', candidates: ['go ahead', 'turn right', 'turn left'] }]
    equivalent.content.scaffold = { template: '', slots: [] }
    const out = compileControlledQuestion(qa, equivalent, 1, { allowCompilerFallback: true })
    expect(out.errors).toEqual([])
    expect(out.value!.content.scaffold.slots[0].candidates).not.toContain('Go ahead')
  })
})
