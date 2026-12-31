import { describe, expect, it } from 'vitest'
import {
  classifyChunk, compatibleWithTruth, extractAlternativeSpans, questionFrame, requirementText,
  scoreTeachability, slotRequirement, substitutionDefect,
} from '../../../prepare/scene-v6/practice'

describe('atomic substitution grammar', () => {
  it('classifies comparative adjectives, nouns and verbs separately', () => {
    expect(classifyChunk('words')).toMatchObject({ category: 'plural_noun', number: 'plural' })
    expect(classifyChunk('simpler')).toMatchObject({ category: 'comparative_adjective', degree: 'comparative' })
    expect(classifyChunk('easier')).toMatchObject({ category: 'comparative_adjective', degree: 'comparative' })
    expect(classifyChunk('more slowly')).toMatchObject({ category: 'adverb', degree: 'comparative', frame: 'manner' })
    expect(classifyChunk('walk from here')).toMatchObject({ category: 'verb_phrase', verbForm: 'base' })
    expect(classifyChunk('walking from here').category).toBe('gerund_phrase')
    expect(classifyChunk('Central Station').category).toBe('unknown')
    expect(classifyChunk('two blocks').category).toBe('unknown')
  })

  it('requires a noun head after an adjective modifier, rejecting comparative adjectives', () => {
    const req = slotRequirement('Can you explain it in easier ', '?')
    expect(req).toBeDefined()
    expect(requirementText(req!, classifyChunk('words'))).toBeUndefined()
    expect(requirementText(req!, classifyChunk('simpler'))).toContain('not allowed')
    expect(requirementText(req!, classifyChunk('easier'))).toContain('not allowed')
    expect(requirementText(req!, classifyChunk('more slowly'))).toContain('not allowed')
    expect(requirementText(req!, classifyChunk('directions'))).toBeUndefined()
  })

  it('enforces number after determiners and verb form after modals/inversion', () => {
    const singular = slotRequirement('Can I have a ', ' please?')
    expect(requirementText(singular!, classifyChunk('window seat'))).toBeUndefined()
    expect(requirementText(singular!, classifyChunk('window seats'))).toContain('plural noun')
    expect(requirementText(singular!, classifyChunk('simpler'))).toContain('not allowed')
    const modal = slotRequirement('Could you ', ' that again?')
    expect(requirementText(modal!, classifyChunk('repeat it'))).toBeUndefined()
    expect(requirementText(modal!, classifyChunk('repeating it'))).toContain('not allowed')
    expect(requirementText(modal!, classifyChunk('repeated it'))).toContain('not allowed')
  })

  it('enforces positive degree after more/less, blocking stacked comparatives', () => {
    const req = slotRequirement('Could you speak more ', '?')
    expect(requirementText(req!, classifyChunk('slowly'))).toBeUndefined()
    expect(requirementText(req!, classifyChunk('more slowly'))).toContain('positive')
    expect(requirementText(req!, classifyChunk('simpler'))).toContain('positive')
    expect(substitutionDefect('Could you say that more simpler?')).toContain('stacked degree')
  })

  it('enforces directional frame family for prepositional complements', () => {
    const origin = classifyChunk('from the station')
    expect(origin).toMatchObject({ category: 'prepositional_phrase', frame: 'origin' })
    expect(compatibleWithTruth(origin, classifyChunk('from the airport'))).toBeUndefined()
    // Locative contrasts are grammatical and meaningful distractors; non-spatial frame contrasts are not.
    expect(compatibleWithTruth(origin, classifyChunk('to the museum'))).toBeUndefined()
    expect(compatibleWithTruth(origin, classifyChunk('near the museum'))).toBeUndefined()
    // Non-locative semantic frames stay distinct: an origin phrase cannot become a purpose phrase.
    expect(compatibleWithTruth(origin, classifyChunk('for the ticket'))).toContain('frame mismatch')
    expect(compatibleWithTruth(classifyChunk('walk from here'), classifyChunk('walk from there'))).toBeUndefined()
    expect(compatibleWithTruth(origin, classifyChunk('central station'))).toContain('category mismatch')
    const req = slotRequirement('How far is it to walk ', ' to the museum?')
    expect(requirementText(req!, classifyChunk('from the station'))).toBeUndefined()
    expect(requirementText(req!, classifyChunk('to the museum'))).toContain('frame')
  })

  it('allows wh-frame minimal contrasts but never mixed wh heads', () => {
    const truth = classifyChunk('how far')
    expect(compatibleWithTruth(truth, classifyChunk('how long'))).toBeUndefined()
    expect(compatibleWithTruth(truth, classifyChunk('how much'))).toBeUndefined()
    expect(compatibleWithTruth(truth, classifyChunk('where is'))).toContain('must start with')
    expect(compatibleWithTruth(truth, classifyChunk('words'))).toContain('wh-question frame')
  })

  it('detects surface ill-formedness after substitution', () => {
    expect(substitutionDefect('in easier simpler')).toContain('comparative')
    expect(substitutionDefect('at the the station')).toContain('determiners')
    expect(substitutionDefect('from to the station')).toContain('prepositions')
    expect(substitutionDefect('walk walk from here')).toContain('repeated word')
    expect(substitutionDefect('Can you explain it in easier words?')).toBeUndefined()
  })

  it('distinguishes distance and duration frames deterministically', () => {
    expect(questionFrame('Ask about the walking distance from the station')).toBe('distance')
    expect(questionFrame('How long does it take to walk from the station to the museum?')).toBe('duration')
    expect(questionFrame('Can you explain it in easier words?')).toBeUndefined()
  })

  it('scores teachable frames above generic single words and raw facts', () => {
    const score = (s: string) => scoreTeachability(s, classifyChunk(s))
    expect(score('from the station').eligible).toBe(true)
    expect(score('the way to').eligible).toBe(true)
    expect(score('turn left').eligible).toBe(true)
    expect(score('how far').eligible).toBe(true)
    expect(score('red traffic light').eligible).toBe(true)
    expect(score('words').eligible).toBe(false)
    expect(score('simpler').eligible).toBe(false)
    expect(score('unclear').eligible).toBe(false)
    expect(score('walk').eligible).toBe(false)
    expect(score('in easier words').eligible).toBe(false)
    expect(score('Central Station').eligible).toBe(false)
    expect(score('unclear').reasons.join(' ')).toContain('vague/meta')
  })

  it('extracts bounded multiword spans from canonical alternatives', () => {
    const spans = extractAlternativeSpans('How far is it to walk from the station to the museum?')
    expect(spans).toContain('how far')
    expect(spans).toContain('from the station')
    expect(spans.every((s) => s.split(' ').length >= 2 && s.split(' ').length <= 4)).toBe(true)
  })
})
