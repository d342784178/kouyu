import { describe, expect, it } from 'vitest'
import { compileControlledQuestion } from '../../../prepare/scene-v6/practice'
import {
  classifyChunk, extractAlternativeSpans, requirementText, slotRequirement,
} from '../../../prepare/scene-v6/practice'

describe('lead review: incomplete phrases and after-then controls', () => {
  it('rejects truncated adjective-headed phrases but accepts after-then direction verb blanks', () => {
    expect(classifyChunk('go to the main').category).toBe('unknown')
    expect(classifyChunk('the main').category).toBe('unknown')
    expect(classifyChunk('walk straight ahead')).toMatchObject({ category: 'verb_phrase', verbForm: 'base' })
    const route = 'I go to the main square and then turn left — is that correct?'
    const spans = extractAlternativeSpans(route)
    expect(spans).toContain('turn left')
    expect(spans).not.toContain('go to the main')
    const req = slotRequirement('I go to the main square and then ', ' — is that correct?')
    expect(req).toMatchObject({ verbForm: 'base' })
    expect(requirementText(req!, classifyChunk('turn left'))).toBeUndefined()
    expect(requirementText(req!, classifyChunk('turn around'))).toBeUndefined()
    expect(requirementText(req!, classifyChunk('go to the main'))).toContain('not allowed')
  })

  it('compiles the actual confirm-route QA on turn left rather than a malformed verb-prefix', () => {
    const routeQa: any = {
      dialogueMode: 'user_asks', triggerText: 'So I walk to the main square, then turn left — is that right?',
      alternatives: [
        { id: 'alt_1', text: 'I go to the main square and then turn left — is that correct?', level: 'basic' },
        { id: 'alt_2', text: 'So first I walk to the main square, then turn left — did I hear that right?', level: 'natural' },
      ],
      vocabulary: [
        { id: 'vocab_1', word: 'turn left', meaning: 'change direction to the left', level: 'basic' },
        { id: 'vocab_2', word: 'main square', meaning: 'the central public square', level: 'basic' },
      ],
    }
    const proposal: any = { type: 'CONTROLLED_OUTPUT', qaIndex: 1, content: {
      situation: 'You repeat the directions you heard and ask if they are correct.',
      intent: 'Confirm the route by repeating it.',
      slotProposals: [{ candidates: ['turn left', 'turn right', 'go straight'].map((text) => ({ text, category: 'verb_phrase', frame: 'direction' })) }],
    } }
    const out = compileControlledQuestion(routeQa, proposal, 1)
    expect(out.errors).toEqual([])
    expect(out.value!.content.scaffold.template).toBe('I go to the main square and then {direction_phrase} — is that correct?')
    expect(out.value!.content.slotTruth).toEqual({ direction_phrase: 'turn left' })
    expect(out.value!.content.scaffold.slots[0].candidates).toEqual(['turn left', 'turn right', 'go straight'])
    expect(out.value!.targets).toEqual(['Q1V1', 'Q1A1'])
  })
  it('compiles the real asking-distance QA with grammatical from/to/near spatial contrasts', () => {
    const qa: any = { dialogueMode: 'user_asks', triggerText: 'How far is it to walk to the museum?',
      alternatives: [
        { id: 'alt_1', text: 'How many meters do I have to walk from the station?', level: 'basic' },
        { id: 'alt_2', text: 'Could you tell me how long it takes to walk from the station?', level: 'polite' },
      ],
      vocabulary: [
        { id: 'vocab_1', word: 'how far', meaning: 'asking about distance', level: 'basic' },
        { id: 'vocab_2', word: 'to walk', meaning: 'the action of walking', level: 'basic' },
        { id: 'vocab_3', word: 'from the station', meaning: 'starting point is the station', level: 'basic' },
      ] }
    const compile = (candidates: unknown[]) => compileControlledQuestion(qa, { type: 'CONTROLLED_OUTPUT', qaIndex: 2, content: { situation: 'Ask the distance from the station.', intent: 'Ask how far the walk is starting at the station.', slotProposals: [{ candidates }] } } as any, 2)
    const actual5 = compile([{ text: 'from the station', category: 'prepositional_phrase', frame: 'origin' }, { text: 'to the station', category: 'prepositional_phrase', frame: 'destination' }, { text: 'near the station', category: 'prepositional_phrase', frame: 'location' }])
    expect(actual5.errors).toEqual([])
    expect(actual5.value!.content.scaffold.template).toBe('How many meters do I have to walk {origin_phrase}?')
    expect(actual5.value!.content.scaffold.slots[0].candidates).toEqual(['from the station', 'to the station', 'near the station'])
    expect(actual5.value!.content.slotTruth).toEqual({ origin_phrase: 'from the station' })
    const actual4 = compile([{ text: 'from the station', category: 'prepositional_phrase', frame: 'origin' }, { text: 'to the station', category: 'prepositional_phrase', frame: 'destination' }, { text: 'near the station', category: 'prepositional_phrase', frame: 'landmark' }])
    expect(actual4.errors).toEqual([])
    const noContrast = compile([{ text: 'from the station', category: 'prepositional_phrase', frame: 'origin' }, { text: 'central station', category: 'noun_phrase', frame: 'unknown' }])
    expect(noContrast.value).toBeUndefined()
    expect(noContrast.errors[0]).toContain('noun_phrase')
  })
  it('accepts the designated truth listed first without treating it as a bad distractor, and proves common light-verb direction phrases', () => {
    expect(classifyChunk('make a left')).toMatchObject({ category: 'verb_phrase', verbForm: 'base', frame: 'direction' })
    expect(classifyChunk('take a right')).toMatchObject({ category: 'verb_phrase', verbForm: 'base', frame: 'direction' })
    expect(classifyChunk('make a coffee')).toMatchObject({ category: 'unknown' })
    const qa: any = { dialogueMode: 'user_asks', triggerText: 'So I walk to the library, then left to Main Street?',
      alternatives: [{ id: 'alt_1', text: 'I walk to the library and then turn left onto Main Street?', level: 'basic' }, { id: 'alt_2', text: 'So I go to the library first, then turn left onto Main Street?', level: 'natural' }],
      vocabulary: [{ id: 'vocab_1', word: 'turn left', meaning: 'change direction to the left', level: 'basic' }] }
    const proposal: any = { type: 'CONTROLLED_OUTPUT', qaIndex: 1, content: { situation: 'You rephrase the walking directions to the library to check you heard them correctly.', intent: 'Confirm which way to turn at Main Street.', slotProposals: [{ candidates: ['turn left', 'go straight', 'turn right'].map((text) => ({ text, category: 'verb_phrase', frame: 'direction' })) }] } }
    const out = compileControlledQuestion(qa, proposal, 1)
    expect(out.errors).toEqual([])
    expect(out.value!.content.scaffold.template).toBe('I walk to the library and then {direction_phrase} onto Main Street?')
    expect(out.value!.content.slotTruth).toEqual({ direction_phrase: 'turn left' })
    expect(out.value!.content.scaffold.slots[0].candidates).toEqual(['turn left', 'go straight', 'turn right'])
    const synonymous = structuredClone(proposal); synonymous.content.slotProposals[0].candidates = ['turn left', 'go left', 'make a left'].map((text: string) => ({ text, category: 'verb_phrase', frame: 'direction' }))
    expect(compileControlledQuestion(qa, synonymous, 1).errors.join(' ')).toContain('duplicates the truth')
  })
})
