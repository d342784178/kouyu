import { createHash } from 'node:crypto'

export const CONTENT_ENTITY_TYPES = [
  'topic', 'scene', 'sub_scene', 'qa_pair', 'practice_question',
  'phrase', 'phrase_example', 'vocabulary', 'dictionary',
] as const
export type ContentEntityType = (typeof CONTENT_ENTITY_TYPES)[number]

function pick(row: Record<string, any>, camel: string, snake?: string): any {
  return row[camel] ?? (snake ? row[snake] : undefined)
}

function stable(value: any): any {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, stable(value[key])]))
  }
  return value
}

/**
 * Fields that affect the meaning of localized overlays or judging.
 * Audio URLs, display order, timestamps and statistics are intentionally excluded.
 */
export function projectCanonicalForHash(entityType: ContentEntityType, row: Record<string, any>): Record<string, any> {
  switch (entityType) {
    case 'topic':
      return { id: pick(row, 'id'), name: pick(row, 'name'), description: pick(row, 'description') }
    case 'scene':
      return { id: pick(row, 'id'), name: pick(row, 'name'), description: pick(row, 'description'), tags: pick(row, 'tags') ?? [] }
    case 'sub_scene':
      return { id: pick(row, 'id'), name: pick(row, 'name'), description: pick(row, 'description') }
    case 'qa_pair': {
      const followUps = (pick(row, 'followUps', 'follow_ups') ?? []).map((x: any) => ({ id: x.id, text: x.text }))
      const alternatives = (pick(row, 'alternatives') ?? []).map((x: any) => ({ id: x.id, text: x.text, level: x.level }))
      const vocabulary = (pick(row, 'vocabulary') ?? []).map((x: any) => ({ id: x.id, word: x.word, meaning: x.meaning, level: x.level }))
      return {
        id: pick(row, 'id'),
        triggerText: pick(row, 'triggerText', 'trigger_text'),
        dialogueMode: pick(row, 'dialogueMode', 'dialogue_mode'),
        triggerSpeakerRole: pick(row, 'triggerSpeakerRole', 'trigger_speaker_role'),
        scenarioHint: pick(row, 'scenarioHint', 'scenario_hint') ?? null,
        usageNote: pick(row, 'usageNote', 'usage_note') ?? null,
        learningGoal: pick(row, 'learningGoal', 'learning_goal') ?? null,
        followUps,
        alternatives,
        vocabulary,
      }
    }
    case 'practice_question': {
      const content = pick(row, 'content') ?? {}
      return {
        id: pick(row, 'id'),
        qaId: pick(row, 'qaId', 'qa_id'),
        type: pick(row, 'type'),
        level: pick(row, 'level'),
        situation: content.situation ?? null,
        intent: content.intent ?? null,
        hint: content.hint ?? null,
        explanation: content.explanation ?? null,
        intentOptions: (content.intentOptions ?? []).map((x: any) => ({ id: x.id, text: x.text, isCorrect: x.isCorrect })),
        speakerText: content.speakerText ?? null,
        acceptedResponses: content.acceptedResponses ?? null,
        scaffold: content.scaffold ?? null,
        requiredSlots: content.requiredSlots ?? null,
        slotTruth: content.slotTruth ?? null,
        // Optional task metadata changes the canonical contract. Keep historical rows byte-identical when absent.
        ...(content.taskKind ? { taskKind: content.taskKind } : {}),
      }
    }
    case 'phrase':
      return { id: pick(row, 'id'), english: pick(row, 'english'), pronunciationTips: pick(row, 'pronunciationTips', 'pronunciation_tips') }
    case 'phrase_example':
      return {
        id: String(pick(row, 'id')),
        phraseId: pick(row, 'phraseId', 'phrase_id'),
        english: pick(row, 'english'),
        title: pick(row, 'title'),
        desc: pick(row, 'desc'),
        usage: pick(row, 'usage'),
      }
    case 'vocabulary': {
      const examples = (pick(row, 'examples') ?? []).map((x: any) => ({ id: x.id, en: x.en, from: x.from ?? null }))
      return { id: pick(row, 'id'), word: pick(row, 'word'), definition: pick(row, 'definition') ?? null, examples }
    }
    case 'dictionary':
      return { type: pick(row, 'type'), key: pick(row, 'key'), label: pick(row, 'label', 'en') }
  }
}

export function computeContentSourceHash(
  entityType: ContentEntityType,
  canonical: Record<string, any>,
  hashVersion: 'v1' = 'v1',
): string {
  const payload = stable({ hashVersion, entityType, projection: projectCanonicalForHash(entityType, canonical) })
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

export function dictionaryEntityId(type: string, key: string): string {
  return `${type}:${key}`
}
