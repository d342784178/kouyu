

/** Shared pure types for the two-stage content pipeline (v6). No DB or SDK imports. */

export const LEVELS = ['basic', 'natural', 'polite'] as const
export type ExpressionLevel = (typeof LEVELS)[number]

export const PRACTICE_TYPES = ['CONTROLLED_OUTPUT', 'FREE_OUTPUT', 'LISTENING'] as const
export type PracticeType = (typeof PRACTICE_TYPES)[number]

export const DIALOGUE_MODES = ['user_asks', 'user_responds'] as const
export type DialogueMode = (typeof DIALOGUE_MODES)[number]

export const CANONICAL_PROMPT_VERSION = 'content-v6.1'
export const OVERLAY_PROMPT_VERSION = 'overlay-v6.1'

/** Types handled by the content overlay CLI. Dictionary/phrase/vocab pipelines are separate domains. */
export const OVERLAY_ENTITY_TYPES = ['topic', 'scene', 'sub_scene', 'qa_pair', 'practice_question'] as const
export type OverlayEntityType = (typeof OVERLAY_ENTITY_TYPES)[number]

export interface SubSceneContext {
  subSceneId: string
  subSceneName: string
  subSceneDescription: string
  sceneId: string
  sceneName: string
  sceneDescription: string
  category: string
}

/** Canonical English vocabulary item. `meaning` is an English learner-facing gloss. */
export interface CanonicalVocabulary { id: string; word: string; meaning: string; level: ExpressionLevel }
export interface CanonicalAlternative { id: string; text: string; level: ExpressionLevel }
export interface CanonicalFollowUp { id: string; text: string; audio_url: null }

export interface CanonicalQaPair {
  id: string
  subSceneId: string
  dialogueMode: DialogueMode
  triggerText: string
  triggerSpeakerRole: string
  scenarioHint: string
  usageNote: string
  learningGoal: string
  followUps: CanonicalFollowUp[]
  vocabulary: CanonicalVocabulary[]
  alternatives: CanonicalAlternative[]
  audioUrl: null
  order: number
}

export interface ControlledScaffold { template: string; slots: { name: string; candidates: string[] }[] }
export interface PracticeIntentOption { id: string; text: string; isCorrect: boolean }

export interface CanonicalPracticeQuestion {
  id: string
  subSceneId: string
  type: PracticeType
  qaId: string
  order: number
  level: ExpressionLevel
  content: Record<string, unknown>
}

export interface CanonicalSubSceneBundle {
  subSceneId: string
  qaPairs: CanonicalQaPair[]
  questions: CanonicalPracticeQuestion[]
}

/** The only input accepted by the overlay stage: a canonical row's database key, never source text. */
export interface OverlayRequest {
  entityType: OverlayEntityType
  canonicalId: string
  locale: string
}

export interface ModelReviewIssue {
  path: string
  code: string
  blocker: boolean
  reason: string
}

export interface OverlayGenerationResult {
  entityType: OverlayEntityType
  canonicalId: string
  locale: string
  payload: Record<string, unknown>
  sourceHash: string
  model: string
  promptVersion: string
}
