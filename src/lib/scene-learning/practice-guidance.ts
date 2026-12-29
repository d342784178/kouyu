/**
 * Learner-readable names for internal practice facts (pure, locale-agnostic).
 *
 * Slot identifiers and slotTruth are contracts for the judge, never display copy.
 * Every visible label comes from the injected catalog translator (`practice` namespace),
 * with canonical English as the only code-level fallback.
 */
import type { TextTranslator } from '@/i18n/translator'
import { translatePracticeEnglish } from '@/lib/i18n/default-practice-translator'

/** Stable semantic keys shared by all catalogs (`practice.slots.*`). */
export const SLOT_KEY: Readonly<Record<string, string>> = {
  name: 'name', number: 'partySize', people: 'partySize', party_size: 'partySize',
  seat_type: 'seatPreference', seat: 'seatPreference', seating_preference: 'seatPreference', seat_number: 'seatNumber', seat_area: 'seatArea',
  time: 'arrivalTime', date: 'date', dish: 'dish', drink: 'drink', phone: 'phone', purpose: 'purpose', allergy: 'allergy', allergen: 'allergen', note: 'note',
  count: 'count', place: 'place', location: 'location', position: 'location', destination: 'destination', city: 'city', final_city: 'finalCity',
  transfer_city: 'transferCity', stopover_city: 'stopoverCity', direction: 'direction', ingredient: 'ingredient', main: 'mainDish', main_dish: 'mainDish',
  side: 'sideDish', first_course: 'firstCourse', second_course: 'mainDish', first_item: 'firstItem', second_item: 'secondItem', no_more_items: 'noMoreItems', menu: 'menu',
  language: 'language', doneness: 'doneness', spice_tolerance: 'spiceTolerance', best_item: 'bestItem', dish_attribute: 'dishAttribute', spice_level: 'spiceLevel',
  document: 'document', flight_number: 'flightNumber', bag_count: 'bagCount', weight: 'weight', claim_location: 'claimLocation', info_type: 'infoType', speed: 'speed',
  transport: 'transport', travel_mode: 'transport', manner: 'manner', service: 'service', fee: 'fee', duration: 'duration', payment_method: 'paymentMethod',
  reference_object: 'referenceObject', landmark: 'referenceObject', sights: 'sights', stop: 'stop', line_info: 'lineInfo', turn_direction: 'turnDirection',
  building: 'building', machine: 'machine', item_description: 'itemDescription', task: 'task', request: 'request', repetition_request: 'repetitionRequest', word_type: 'wordType',
  action_1: 'action1', action_2: 'action2', confirmation_phrase: 'confirmationPhrase', question_type: 'questionType', focus: 'focus',
  '状态表达': 'statusExpression', '请求方式': 'requestStyle',
}
const DIRECTIONAL_VALUE = /^(on\s+|at\s+)?(the\s+)?(left|right|corner|north|south|east|west)\b/i
const DIRECTIONAL_SLOTS = new Set(['side', 'position'])

function contextualKey(slot: string, value?: string): string | null {
  return DIRECTIONAL_SLOTS.has(slot) && DIRECTIONAL_VALUE.test((value ?? '').trim()) ? 'whichSide' : null
}

export function hasSlotLabel(slot: string): boolean {
  return Object.prototype.hasOwnProperty.call(SLOT_KEY, slot)
}

/** For internal logic only; visible labels must use slotLabelForLearner/scaffoldSlotLabel. */
export function slotLabel(slot: string, t: TextTranslator = translatePracticeEnglish): string {
  const key = SLOT_KEY[slot]
  return key ? t(`slots.${key}`) : slot
}

export function slotLabelForLearner(slot: string, value?: string, t: TextTranslator = translatePracticeEnglish): string {
  const contextual = contextualKey(slot, value)
  if (contextual) return t(`slots.${contextual}`)
  return hasSlotLabel(slot) ? slotLabel(slot, t) : t('slots.genericItem')
}

export function scaffoldSlotLabel(slot: string, index: number, value?: string, t: TextTranslator = translatePracticeEnglish): string {
  const contextual = contextualKey(slot, value)
  if (contextual) return t(`slots.${contextual}`)
  return hasSlotLabel(slot) ? slotLabel(slot, t) : t('slots.blankN', { index: index + 1 })
}

export function knownSlotLabels(slots: string[], truth?: Record<string, string>, t: TextTranslator = translatePracticeEnglish): string[] {
  return slots.filter(hasSlotLabel).map((slot) => {
    const contextual = contextualKey(slot, truth?.[slot])
    return contextual ? t(`slots.${contextual}`) : slotLabel(slot, t)
  })
}

export interface RoleFact {
  slot: string
  label: string | null
  value: string
}

export function roleFacts(requiredSlots: string[], truth: Record<string, string>, t: TextTranslator = translatePracticeEnglish): RoleFact[] {
  return requiredSlots
    .filter((slot) => (truth[slot] ?? '').trim().length > 0)
    .map((slot) => {
      const contextual = contextualKey(slot, truth[slot])
      return {
        slot,
        label: contextual ? t(`slots.${contextual}`) : hasSlotLabel(slot) ? slotLabel(slot, t) : null,
        value: truth[slot].trim(),
      }
    })
}

/** Replace only unambiguous internal identifiers; never rewrite the semantic content. */
export function humanizeJudgeText(text: string, t: TextTranslator = translatePracticeEnglish): string {
  if (!text) return ''
  return text
    .replace(/\s*slotTruth\s*(?:中(?:的)?信息)?/gi, t('judge.cleanScenarioDetails'))
    .replace(/requiredSlots/gi, t('judge.cleanRequired'))
    .replace(/missingSlots/gi, t('judge.cleanMissing'))
    .replace(/槽位/g, t('judge.cleanDetail'))
}
